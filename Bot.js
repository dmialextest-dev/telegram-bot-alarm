const TelegramBot = require('node-telegram-bot-api');
const sqlite3 = require('sqlite3').verbose();
const cron = require('node-cron');
require('dotenv').config();

// Конфигурация
const TOKEN = process.env.BOT_TOKEN;
const ALLOWED_USER_ID = parseInt(process.env.USER_ID);

// Создаём бота
const bot = new TelegramBot(TOKEN, { polling: true });

// База данных
const db = new sqlite3.Database('./database.db');

// Инициализация таблиц
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS settings (
    user_id INTEGER PRIMARY KEY,
    interval INTEGER DEFAULT 60,
    work_start INTEGER DEFAULT 7,
    work_end INTEGER DEFAULT 20,
    practice_active INTEGER DEFAULT 0,
    pause_until INTEGER DEFAULT 0
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    date TEXT,
    type TEXT,
    timestamp INTEGER
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    date TEXT,
    note TEXT,
    timestamp INTEGER
  )`);

  db.run(`INSERT OR IGNORE INTO settings (user_id) VALUES (?)`, [ALLOWED_USER_ID]);
});

// Фразы для напоминаний
const PHRASES = [
  "Работаю СКВОЗЬ работу, а не В работе!",
  "Присутствую, но не вовлекаюсь в драму!",
  "Не кормить проблемы вниманием!",
  "Ты - наблюдатель, а не думатель",
  "Отпусти. Всё течёт само.",
  "Сейчас. Здесь. Без истории.",
  "Мысли проплывают. Не цепляйся.",
  "Работа происходит. Ты просто присутствуешь.",
  "Выдох. Пространство. Тишина внутри.",
  "Не решать. Не исправлять. Просто быть."
];

function getRandomPhrase() {
  return PHRASES[Math.floor(Math.random() * PHRASES.length)];
}

// Получить настройки
function getSettings(userId, callback) {
  db.get('SELECT * FROM settings WHERE user_id = ?', [userId], callback);
}

// Обновить настройки
function updateSetting(userId, field, value, callback) {
  db.run(`UPDATE settings SET ${field} = ? WHERE user_id = ?`, [value, userId], callback || (() => {}));
}

// Добавить статистику
function addStat(userId, type) {
  const date = new Date().toISOString().split('T')[0];
  const timestamp = Date.now();
  db.run('INSERT INTO stats (user_id, date, type, timestamp) VALUES (?, ?, ?, ?)', 
    [userId, date, type, timestamp]);
}

// Получить статистику за сегодня
function getTodayStats(userId, callback) {
  const today = new Date().toISOString().split('T')[0];
  db.all(`SELECT type, COUNT(*) as count FROM stats 
          WHERE user_id = ? AND date = ? 
          GROUP BY type`, [userId, today], callback);
}

// Получить общую статистику
function getTotalStats(userId, callback) {
  db.all(`SELECT 
    COUNT(DISTINCT date) as days,
    SUM(CASE WHEN type = 'remember' THEN 1 ELSE 0 END) as remember_count,
    SUM(CASE WHEN type = 'forgot' THEN 1 ELSE 0 END) as forgot_count
    FROM stats WHERE user_id = ?`, [userId], (err, rows) => {
    if (err) {
      callback(err);
    } else {
      callback(null, rows[0]);
    }
  });
}

// Клавиатуры
const mainKeyboard = {
  keyboard: [
    ['▶️ Начать практику', '⏹️ Остановить'],
    ['📊 Статистика', '⚙️ Настройки'],
    ['💭 Фразы', '📝 Дневник']
  ],
  resize_keyboard: true
};

const reminderKeyboard = {
  inline_keyboard: [
    [
      { text: '✅ Помню', callback_data: 'remember' },
      { text: '💭 Забыл', callback_data: 'forgot' }
    ],
    [
      { text: '⏸️ Пауза 1 час', callback_data: 'pause' }
    ]
  ]
};

// Команда /start
bot.onText(/\/start/, (msg) => {
  const userId = msg.from.id;
  
  if (userId !== ALLOWED_USER_ID) {
    bot.sendMessage(userId, '❌ У вас нет доступа к этому боту.');
    return;
  }

  const welcomeMessage = `👋 Привет, Александр!

Я помогу тебе помнить о практике не-вовлечения во время вахты.

🔹 Используй кнопки ниже для управления
🔹 Напоминания будут приходить по расписанию
🔹 Отмечай "Помню" или "Забыл" для статистики

Готов начать практику?`;

  bot.sendMessage(userId, welcomeMessage, { reply_markup: mainKeyboard });
});

// Обработка текстовых кнопок
bot.on('message', (msg) => {
  const userId = msg.from.id;
  const text = msg.text;

  if (userId !== ALLOWED_USER_ID) return;
  if (text.startsWith('/')) return;

  if (text === '▶️ Начать практику') {
    handleBegin(userId);
  } else if (text === '⏹️ Остановить') {
    handleStop(userId);
  } else if (text === '📊 Статистика') {
    showStats(userId);
  } else if (text === '⚙️ Настройки') {
    showSettings(userId);
  } else if (text === '💭 Фразы') {
    showPhrases(userId);
  } else if (text === '📝 Дневник') {
    showDiary(userId);
  } else {
    // Сохранить как заметку
    saveNote(userId, text);
  }
});

// Начать практику
function handleBegin(userId) {
  updateSetting(userId, 'practice_active', 1, () => {
    getSettings(userId, (err, settings) => {
      if (err) return;
      
      const message = `✅ Практика началась!

⏰ Интервал: ${settings.interval} мин
🕐 Рабочие часы: ${settings.work_start}:00 - ${settings.work_end}:00

Буду напоминать в течение дня.
Хорошей вахты! 🚛`;
      
      bot.sendMessage(userId, message);
    });
  });
}

// Остановить практику
function handleStop(userId) {
  updateSetting(userId, 'practice_active', 0, () => {
    bot.sendMessage(userId, '⏹️ Практика остановлена. Отдыхай! 😊');
  });
}

// Показать статистику
function showStats(userId) {
  getTodayStats(userId, (err, todayStats) => {
    if (err) return;
    
    getTotalStats(userId, (err2, totalStats) => {
      if (err2) return;
      
      let rememberToday = 0;
      let forgotToday = 0;
      
      todayStats.forEach(stat => {
        if (stat.type === 'remember') rememberToday = stat.count;
        if (stat.type === 'forgot') forgotToday = stat.count;
      });
      
      const total = rememberToday + forgotToday;
      const percentage = total > 0 ? Math.round((rememberToday / total) * 100) : 0;
      
      const message = `📊 СТАТИСТИКА

📅 Сегодня:
✅ Помню: ${rememberToday}
💭 Забыл: ${forgotToday}
📈 Осознанность: ${percentage}%

🗓️ Всего:
📆 Дней практики: ${totalStats.days || 0}
✅ Всего "Помню": ${totalStats.remember_count || 0}
💭 Всего "Забыл": ${totalStats.forgot_count || 0}`;
      
      bot.sendMessage(userId, message);
    });
  });
}

// Показать настройки
function showSettings(userId) {
  getSettings(userId, (err, settings) => {
    if (err) return;
    
    const keyboard = {
      inline_keyboard: [
        [
          { text: '⏱️ 3 мин', callback_data: 'interval_3' },
          { text: '⏱️ 10 мин', callback_data: 'interval_10' }
        ],
        [
          { text: '⏱️ 30 мин', callback_data: 'interval_30' },
          { text: '⏱️ 60 мин', callback_data: 'interval_60' }
        ],
        [
          { text: '✏️ Свой интервал', callback_data: 'interval_custom' }
        ]
      ]
    };
    
    const message = `⚙️ НАСТРОЙКИ

⏰ Текущий интервал: ${settings.interval} мин
🕐 Рабочие часы: ${settings.work_start}:00 - ${settings.work_end}:00

Выбери новый интервал:`;
    
    bot.sendMessage(userId, message, { reply_markup: keyboard });
  });
}

// Показать фразы
function showPhrases(userId) {
  let message = '💭 ФРАЗЫ ДЛЯ НАПОМИНАНИЙ:\n\n';
  PHRASES.forEach((phrase, index) => {
    message += `${index + 1}. ${phrase}\n\n`;
  });
  
  bot.sendMessage(userId, message);
}

// Показать дневник
function showDiary(userId) {
  db.all('SELECT * FROM notes WHERE user_id = ? ORDER BY timestamp DESC LIMIT 7', 
    [userId], (err, notes) => {
    if (err) return;
    
    let message = '📝 ДНЕВНИК\n\n';
    
    if (notes.length === 0) {
      message += 'Записей пока нет.\n\nНапиши что-нибудь, и я сохраню это как заметку!';
    } else {
      notes.forEach(note => {
        const date = new Date(note.timestamp).toLocaleDateString('ru-RU');
        message += `📅 ${date}\n${note.note}\n\n`;
      });
    }
    
    bot.sendMessage(userId, message);
  });
}

// Сохранить заметку
function saveNote(userId, text) {
  const date = new Date().toISOString().split('T')[0];
  const timestamp = Date.now();
  
  db.run('INSERT INTO notes (user_id, date, note, timestamp) VALUES (?, ?, ?, ?)',
    [userId, date, text, timestamp], () => {
      bot.sendMessage(userId, '✅ Заметка сохранена в дневник!');
    });
}

// Обработка callback кнопок
bot.on('callback_query', (query) => {
  const userId = query.from.id;
  const data = query.data;
  
  if (userId !== ALLOWED_USER_ID) return;
  
  if (data === 'remember') {
    addStat(userId, 'remember');
    bot.answerCallbackQuery(query.id, { text: '✅ Отлично! Продолжай!' });
  } else if (data === 'forgot') {
    addStat(userId, 'forgot');
    bot.answerCallbackQuery(query.id, { text: '💭 Ничего, сейчас вспомнил!' });
  } else if (data === 'pause') {
    const pauseUntil = Date.now() + (60 * 60 * 1000);
    updateSetting(userId, 'pause_until', pauseUntil, () => {
      bot.answerCallbackQuery(query.id, { text: '⏸️ Пауза на 1 час' });
    });
  } else if (data.startsWith('interval_')) {
    const interval = data.split('_')[1];
    
    if (interval === 'custom') {
      bot.sendMessage(userId, 'Введи интервал в минутах (например: 45):');
    } else {
      updateSetting(userId, 'interval', parseInt(interval), () => {
        bot.answerCallbackQuery(query.id, { text: `⏱️ Интервал: ${interval} мин` });
        showSettings(userId);
      });
    }
  }
});

// Система напоминаний
cron.schedule('* * * * *', () => {
  getSettings(ALLOWED_USER_ID, (err, settings) => {
    if (err || !settings || !settings.practice_active) return;
    
    const now = new Date();
    const currentHour = now.getHours();
    const currentMinute = now.getMinutes();
    
    // Проверяем рабочие часы
    if (currentHour < settings.work_start || currentHour >= settings.work_end) {
      return;
    }
    
    // Проверяем паузу
    if (settings.pause_until && Date.now() < settings.pause_until) {
      return;
    }
    
    // Проверяем интервал
    if (currentMinute % settings.interval === 0) {
      sendReminder(ALLOWED_USER_ID);
    }
  });
});

// Отправить напоминание
function sendReminder(userId) {
  const phrase = getRandomPhrase();
  const message = `🔔 Напоминание\n\n${phrase}`;
  
  bot.sendMessage(userId, message, { reply_markup: reminderKeyboard });
}

// Вечернее резюме в 21:00
cron.schedule('0 21 * * *', () => {
  getTodayStats(ALLOWED_USER_ID, (err, stats) => {
    if (err) return;
    
    let rememberCount = 0;
    let forgotCount = 0;
    
    stats.forEach(stat => {
      if (stat.type === 'remember') rememberCount = stat.count;
      if (stat.type === 'forgot') forgotCount = stat.count;
    });
    
    const total = rememberCount + forgotCount;
    const percentage = total > 0 ? Math.round((rememberCount / total) * 100) : 0;
    
    const message = `🌙 ВЕЧЕРНЕЕ РЕЗЮМЕ

Сегодня ты:
✅ Помнил: ${rememberCount} раз
💭 Забывал: ${forgotCount} раз
📈 Осознанность: ${percentage}%

Что заметил сегодня?
Можешь написать заметку - я сохраню её в дневник.`;
    
    bot.sendMessage(ALLOWED_USER_ID, message);
  });
});

console.log('🤖 Бот запущен!');
console.log('Ожидание сообщений...');

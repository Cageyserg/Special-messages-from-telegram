// Канал определяется ТОЛЬКО переменной окружения CHANNEL_USERNAME — базы данных нет.
// Регистрационных и настроечных команд у бота тоже нет: имя канала задаётся в .env
// или в переменных окружения Render.

// Публичное имя канала по правилам Telegram: 5–32 символа, латиница, цифры и подчёркивание.
export const CHANNEL_NAME_PATTERN = /^[A-Za-z0-9_]{5,32}$/;

export function normalizeChannelName(raw) {
  const name = String(raw ?? '').trim().replace(/^@+/, '');
  return name ? name.toLowerCase() : null;
}

// Имя канала из CHANNEL_USERNAME: без '@' и в нижнем регистре. Некорректное имя
// (не подходит под формат Telegram) — null, бот на нём не работает.
export function resolveChannelName(env = process.env) {
  const name = normalizeChannelName(env.CHANNEL_USERNAME);
  return name && CHANNEL_NAME_PATTERN.test(name) ? name : null;
}

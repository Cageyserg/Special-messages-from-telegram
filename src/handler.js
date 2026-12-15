import { clampText, formatForwardedMessage } from './format.js';
import { upsertUser } from './users.js';

// Пользовательские тексты: короткие, без внутреннего устройства.
export const ERROR_NOT_TEXT = 'Отправьте текстовое сообщение.';
export const ERROR_NO_CHANNEL = 'Канал ещё не настроен — напишите администратору.';
export const ERROR_SEND_FAILED = 'Сообщение не отправлено: бот не админ канала или канал недоступен.';

// Зависимости инжектируются, чтобы логику можно было тестировать без Telegram и MongoDB.
// channel() — функция чтения имени канала, send(chatId, text, options) — отправка,
// reply(text) — ответ отправителю.
export function createMessageHandler({ users, channel, send, log = console.error }) {
  return async function handle({ chatId, from, text, reply = () => {} }) {
    const plain = String(text ?? '').trim();
    if (!from?.id || !plain) {
      await reply(ERROR_NOT_TEXT);
      return null;
    }

    // Отправитель сохраняется всегда, даже если канал ещё не настроен.
    await upsertUser(users, { telegramId: from.id, username: from.username ?? null });

    const username = await channel();
    if (!username) {
      await reply(ERROR_NO_CHANNEL);
      return null;
    }

    const message = formatForwardedMessage(clampText(plain));
    try {
      await send(`@${username}`, message.text, { parse_mode: message.parse_mode });
    } catch (err) {
      log(`Не удалось отправить в @${username}: ${err?.message ?? err}`);
      await reply(ERROR_SEND_FAILED);
      return null;
    }

    return message;
  };
}

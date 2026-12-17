import { clampText, formatForwardedMessage } from './format.js';

// Ответы отправителю: короткие, на русском, без деталей канала.
export const ERROR_NOT_TEXT = 'Отправьте текстовое сообщение.';
export const ERROR_SEND_FAILED = 'Сообщение не отправлено: бот не админ канала или канал недоступен.';
// Отдельное сообщение, когда текст пользователя был обрезан (t1#5). Формат самого
// пересылаемого сообщения при этом не меняется.
export const NOTICE_TRUNCATED = 'Текст был обрезан до лимита Telegram (4096 символов).';

// Зависимости инжектируются, чтобы логику можно было тестировать без Telegram.
// channel — имя канала из CHANNEL_USERNAME (уже нормализованное), send(chatId, text, options)
// — отправка, reply(text) — ответ отправителю, chatType — тип чата апдейта (ctx.chat.type).
export function createMessageHandler({ channel, send, log = console.error }) {
  return async function handle({ chatType, text, reply = () => {} }) {
    // Анонимные сообщения принимаются только в личке (t1#4): групповые и канальные
    // сообщения игнорируются полностью, ответа отправителю не будет.
    if (chatType !== 'private') return null;

    const plain = String(text ?? '').trim();
    if (!plain) {
      await reply(ERROR_NOT_TEXT);
      return null;
    }

    // Лимитом владеет format.js (r2): здесь обрезка нужна только чтобы знать, была ли она,
    // и предупредить отправителя (t1#5).
    const truncated = clampText(plain) !== plain;

    const message = formatForwardedMessage(plain);
    try {
      await send(`@${channel}`, message, { parse_mode: 'HTML' });
    } catch (err) {
      log(`Не удалось отправить в канал @${channel}: ${err?.message ?? err}`);
      await reply(ERROR_SEND_FAILED);
      return null;
    }

    if (truncated) await reply(NOTICE_TRUNCATED);

    return message;
  };
}

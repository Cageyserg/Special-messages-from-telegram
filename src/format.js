// Формирование текста пересылаемого сообщения.
// Шаблон зафиксирован контрактом и проверяется тестами — менять его можно только вместе с тестами.

export const HEADER = 'Пришло анонимное сообщение от вашего фаната';
export const FOOTER = 'И помните: мы заботимся о вас';

// Ограничение Bot API на длину текста сообщения.
export const BOT_API_MAX_MESSAGE_LENGTH = 4096;

// Длина пользовательского текста, при которой собранное сообщение не превышает лимит:
// 4096 − 43 (шапка) − 28 (подвал) − 2 переноса строки = 4023, берём 4022 с одним символом
// запаса. При лимите 4096 текст этой длины уже сам по себе даёт собранное сообщение больше
// 4096 символов, и отправка падала с ERROR_SEND_FAILED.
export const MAX_TEXT_LENGTH = 4022;

// Bot API (parse_mode=HTML) требует экранировать &, <, > и ".
// Экранирование снимает возможность HTML/Markdown-инъекции в канал.
const HTML_ESCAPES = new Map([
  ['&', '&amp;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['"', '&quot;'],
]);

export function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (char) => HTML_ESCAPES.get(char));
}

export function clampText(text, limit = MAX_TEXT_LENGTH) {
  const value = String(text);
  return value.length > limit ? value.slice(0, limit) : value;
}

// Возвращает готовое к отправке сообщение.
// `text` — HTML для parse_mode=HTML, `entities` — то же самое в виде entity-формата
// (Telegram считает offset/length по декодированному тексту, поэтому длины считаются
// по исходному тексту, а не по экранированному).
export function formatForwardedMessage(text) {
  // Обрезка до MAX_TEXT_LENGTH гарантирует, что собранное сообщение (шапка + цитата + подвал)
  // укладывается в 4096 символов. Обрезка делается до экранирования, чтобы не разрезать
  // HTML-сущность (&amp;, &lt;, ...) посередине.
  const plain = clampText(text, MAX_TEXT_LENGTH);
  const html = `${HEADER}\n<blockquote>${escapeHtml(plain)}</blockquote>\n${FOOTER}`;

  return {
    text: html,
    parse_mode: 'HTML',
    entities: [{ type: 'blockquote', offset: HEADER.length + 1, length: plain.length }],
  };
}

// Формирование текста пересылаемого сообщения.
// Шаблон зафиксирован контрактом и проверяется тестами — менять его можно только вместе с тестами.

export const HEADER = 'Пришло анонимное сообщение от вашего фаната';
export const FOOTER = 'И помните: мы заботимся о вас';

// Ограничение Bot API на длину текста сообщения.
export const BOT_API_MAX_MESSAGE_LENGTH = 4096;

// Максимальная длина пользовательского текста: 4096 − 43 (шапка) − 29 (подвал)
// − 2 переноса строки = 4022. Это точная граница: лимит Bot API считается по тексту после
// разбора HTML, теги в него не входят, поэтому при 4022 разобранный текст ровно 4096 символов.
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

// Обрезка по кодпоинтам. `.length` и `slice` работают с единицами UTF-16, поэтому
// обычный `slice` может разрезать суррогатную пару (эмодзи) пополам и дать битый символ.
export function clampText(text, limit = MAX_TEXT_LENGTH) {
  const value = String(text);
  const chars = Array.from(value);
  return chars.length > limit ? chars.slice(0, limit).join('') : value;
}

// Возвращает готовый к отправке HTML: цитату делает тег <blockquote> при parse_mode=HTML.
// Обрезка выполняется до экранирования — так не режется ни HTML-сущность (&amp;, &lt;, ...),
// ни суррогатная пара.
export function formatForwardedMessage(text) {
  const plain = clampText(text, MAX_TEXT_LENGTH);
  return `${HEADER}\n<blockquote>${escapeHtml(plain)}</blockquote>\n${FOOTER}`;
}

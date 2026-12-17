import test from 'node:test';
import assert from 'node:assert/strict';

import { BOT_API_MAX_MESSAGE_LENGTH, FOOTER, HEADER, MAX_TEXT_LENGTH, clampText, escapeHtml, formatForwardedMessage } from '../src/format.js';

// Шаблон из контракта — проверяется буквально, без производных от реализации.
const TEMPLATE =
  'Пришло анонимное сообщение от вашего фаната\n<blockquote>{escaped}</blockquote>\nИ помните: мы заботимся о вас';

// Так Telegram видит текст после разбора HTML: лимит считается по декодированному тексту.
function decodeHtml(html) {
  return html
    .replace('<blockquote>', '')
    .replace('</blockquote>', '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

test('точный шаблон сообщения', () => {
  const userText = 'привет, это анонимно';
  const message = formatForwardedMessage(userText);

  assert.equal(message, TEMPLATE.replace('{escaped}', escapeHtml(userText)));
  assert.equal(HEADER, 'Пришло анонимное сообщение от вашего фаната');
  assert.equal(FOOTER, 'И помните: мы заботимся о вас');
  assert.equal(FOOTER.length, 29);
});

test('format возвращает HTML-строку: цитату делает тег, entity-поверхности нет (f2)', () => {
  const userText = 'a & b <c> "d"';
  const message = formatForwardedMessage(userText);

  assert.equal(typeof message, 'string');
  assert.equal(message, `${HEADER}\n<blockquote>a &amp; b &lt;c&gt; &quot;d&quot;</blockquote>\n${FOOTER}`);
  assert.equal(decodeHtml(message), `${HEADER}\n${userText}\n${FOOTER}`);
});

test('HTML-экранирование: пользовательский текст не становится разметкой', () => {
  assert.equal(escapeHtml('& < > "'), '&amp; &lt; &gt; &quot;');

  const message = formatForwardedMessage('<script>alert(1)</script>');
  assert.ok(message.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!message.includes('<script>'), 'сырой HTML-тег не должен попасть в разметку');
});

test('Markdown-инъекция невозможна: синтаксис остаётся обычным текстом', () => {
  const userText = '*жирный* _курсив_ `код` [ссылка](https://example.com) [](x)';
  const message = formatForwardedMessage(userText);

  // При parse_mode=HTML символы Markdown не имеют смысла, а экранирование ничего не меняет.
  assert.equal(escapeHtml(userText), userText);
  assert.equal(decodeHtml(message), `${HEADER}\n${userText}\n${FOOTER}`);
});

test('переносы строк пользователя сохраняются внутри цитаты', () => {
  const userText = 'первая строка\nвторая строка';
  assert.equal(
    formatForwardedMessage(userText),
    `${HEADER}\n<blockquote>первая строка\nвторая строка</blockquote>\n${FOOTER}`,
  );
});

test('длинные тексты обрезаются, чтобы сообщение не превышало лимит Bot API', () => {
  assert.equal(BOT_API_MAX_MESSAGE_LENGTH, 4096);
  // 4096 − 43 (шапка) − 29 (подвал) − 2 переноса строки = 4022 — точная граница.
  assert.equal(MAX_TEXT_LENGTH, 4022);

  const long = 'а'.repeat(MAX_TEXT_LENGTH + 10);
  assert.equal(clampText(long).length, MAX_TEXT_LENGTH);
  assert.equal(clampText(long), 'а'.repeat(MAX_TEXT_LENGTH));
  assert.equal(clampText('короткий'), 'короткий');

  const message = formatForwardedMessage(long);
  // Лимит Bot API считается по разобранному тексту: 43 + 1 + 4022 + 1 + 29 = 4096 символов.
  const decoded = decodeHtml(message);
  assert.equal(decoded, `${HEADER}\n${'а'.repeat(MAX_TEXT_LENGTH)}\n${FOOTER}`);
  assert.equal(decoded.length, HEADER.length + 1 + MAX_TEXT_LENGTH + 1 + FOOTER.length);
  assert.equal(decoded.length, BOT_API_MAX_MESSAGE_LENGTH);
});

test('обрезка не режет HTML-сущности: она выполняется до экранирования', () => {
  const long = '&'.repeat(MAX_TEXT_LENGTH + 50);
  const message = formatForwardedMessage(long);

  assert.ok(message.includes('&amp;'.repeat(MAX_TEXT_LENGTH)));
  assert.ok(decodeHtml(message).length <= BOT_API_MAX_MESSAGE_LENGTH);
});

test('обрезка считает текст по кодпоинтам и не режет суррогатную пару (f5)', () => {
  const emoji = '😀'; // один кодпоинт, две единицы UTF-16

  // Обычный UTF-16-срез на этой строке оставил бы одиночный суррогат на конце.
  const onlyEmoji = emoji.repeat(MAX_TEXT_LENGTH + 10);
  const clamped = clampText(onlyEmoji);
  assert.equal(Array.from(clamped).length, MAX_TEXT_LENGTH);
  assert.equal(clamped, emoji.repeat(MAX_TEXT_LENGTH));
  assert.equal(Array.from(clamped).at(-1), emoji, 'последний кодпоинт — целая суррогатная пара');

  // Граница обрезки приходится на середину пары: целая пара сохраняется, следующий кодпоинт теряется.
  const middle = 'a'.repeat(MAX_TEXT_LENGTH - 1) + emoji + 'z';
  assert.equal(clampText(middle), 'a'.repeat(MAX_TEXT_LENGTH - 1) + emoji);

  // Текст короче лимита по кодпоинтам, но длиннее по единицам UTF-16 — обрезки нет.
  const mixed = 'a'.repeat(MAX_TEXT_LENGTH - 22) + emoji.repeat(22);
  assert.ok(mixed.length > MAX_TEXT_LENGTH, 'по единицам UTF-16 текст длиннее лимита');
  assert.equal(clampText(mixed), mixed);
});

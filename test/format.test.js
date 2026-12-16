import test from 'node:test';
import assert from 'node:assert/strict';

import { BOT_API_MAX_MESSAGE_LENGTH, FOOTER, HEADER, MAX_TEXT_LENGTH, clampText, escapeHtml, formatForwardedMessage } from '../src/format.js';

// Шаблон из контракта — проверяется буквально, без производных от реализации.
const TEMPLATE =
  'Пришло анонимное сообщение от вашего фаната\n<blockquote>{escaped}</blockquote>\nИ помните: мы заботимся о вас';

// Так Telegram видит текст после разбора HTML: entity-offsets считаются по декодированному тексту.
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

  assert.equal(message.text, TEMPLATE.replace('{escaped}', escapeHtml(userText)));
  assert.equal(message.parse_mode, 'HTML');
  assert.equal(HEADER, 'Пришло анонимное сообщение от вашего фаната');
  assert.equal(FOOTER, 'И помните: мы заботимся о вас');
});

test('Blockquote entity покрывает текст пользователя', () => {
  const userText = 'a & b <c> "d"';
  const message = formatForwardedMessage(userText);

  assert.deepEqual(message.entities, [{ type: 'blockquote', offset: HEADER.length + 1, length: userText.length }]);

  // Entity ссылается на декодированный текст, а не на HTML-теги.
  const decoded = decodeHtml(message.text);
  const quoted = decoded.slice(message.entities[0].offset, message.entities[0].offset + message.entities[0].length);
  assert.equal(quoted, userText);
});

test('HTML-экранирование: пользовательский текст не становится разметкой', () => {
  assert.equal(escapeHtml('& < > "'), '&amp; &lt; &gt; &quot;');

  const message = formatForwardedMessage('<script>alert(1)</script>');
  assert.ok(message.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!message.text.includes('<script>'), 'сырой HTML-тег не должен попасть в разметку');
});

test('Markdown-инъекция невозможна: синтаксис остаётся обычным текстом', () => {
  const userText = '*жирный* _курсив_ `код` [ссылка](https://example.com) [](x)';
  const message = formatForwardedMessage(userText);

  // При parse_mode=HTML символы Markdown не имеют смысла, а экранирование ничего не меняет.
  assert.equal(escapeHtml(userText), userText);
  assert.equal(message.entities.length, 1);
  assert.equal(message.entities[0].type, 'blockquote');
  assert.equal(decodeHtml(message.text).includes(userText), true);
});

test('переносы строк пользователя сохраняются внутри цитаты', () => {
  const userText = 'первая строка\nвторая строка';
  const message = formatForwardedMessage(userText);

  assert.equal(
    message.text,
    `${HEADER}\n<blockquote>первая строка\nвторая строка</blockquote>\n${FOOTER}`,
  );
  assert.equal(message.entities[0].length, userText.length);
});

test('длинные тексты обрезаются, чтобы сообщение не превышало лимит Bot API', () => {
  assert.equal(BOT_API_MAX_MESSAGE_LENGTH, 4096);
  assert.equal(MAX_TEXT_LENGTH, 4022);

  const long = 'а'.repeat(MAX_TEXT_LENGTH + 10);
  assert.equal(clampText(long).length, MAX_TEXT_LENGTH);
  assert.equal(clampText(long).startsWith('а'.repeat(MAX_TEXT_LENGTH)), true);
  assert.equal(clampText('короткий'), 'короткий');

  // Текст пользователя обрезается внутри format, поэтому entity соответствует отправленному тексту.
  const message = formatForwardedMessage(long);
  assert.equal(message.entities[0].length, MAX_TEXT_LENGTH);

  // Лимит Bot API считается по разобранному тексту: 43 + 1 + 4022 + 1 + 28 = 4095 символов.
  assert.equal(decodeHtml(message.text).length, HEADER.length + 1 + MAX_TEXT_LENGTH + 1 + FOOTER.length);
  assert.ok(decodeHtml(message.text).length <= BOT_API_MAX_MESSAGE_LENGTH);
  assert.equal(decodeHtml(message.text), `${HEADER}\n${'а'.repeat(MAX_TEXT_LENGTH)}\n${FOOTER}`);
});

test('обрезка не режет HTML-сущности: она выполняется до экранирования', () => {
  const long = '&'.repeat(MAX_TEXT_LENGTH + 50);
  const message = formatForwardedMessage(long);

  assert.equal(message.entities[0].length, MAX_TEXT_LENGTH);
  assert.equal(message.text.includes('&amp;'.repeat(MAX_TEXT_LENGTH)), true);
  // Разобранный текст остаётся в пределах лимита.
  assert.ok(decodeHtml(message.text).length <= BOT_API_MAX_MESSAGE_LENGTH);
});

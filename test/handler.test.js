import test from 'node:test';
import assert from 'node:assert/strict';

import { createMessageHandler, ERROR_NOT_TEXT, ERROR_SEND_FAILED, NOTICE_TRUNCATED } from '../src/handler.js';
import { BOT_API_MAX_MESSAGE_LENGTH, FOOTER, HEADER, MAX_TEXT_LENGTH } from '../src/format.js';
import { resolveChannelName } from '../src/channel.js';

function mockDeps({ channel = 'my_channel', sendError = null } = {}) {
  const sent = [];
  const replies = [];
  const log = [];

  const send = async (chatId, text, options) => {
    sent.push({ chatId, text, options });
    if (sendError) throw sendError;
    return { message_id: 1 };
  };

  return {
    handle: createMessageHandler({ channel, send, log: (msg) => log.push(msg) }),
    sent,
    replies,
    reply: async (text) => replies.push(text),
    log,
  };
}

// Личный чат — единственный вход для анонимных сообщений (t1#4).
const PRIVATE = { chatType: 'private' };

test('сообщение уходит в канал цитатой, ответа отправителю нет', async () => {
  const deps = mockDeps();
  const userText = 'привет, это анонимно';

  const message = await deps.handle({ ...PRIVATE, text: userText, reply: deps.reply });

  assert.equal(deps.sent.length, 1);
  assert.equal(deps.sent[0].chatId, '@my_channel');
  assert.equal(
    deps.sent[0].text,
    'Пришло анонимное сообщение от вашего фаната\n<blockquote>привет, это анонимно</blockquote>\nИ помните: мы заботимся о вас',
  );
  assert.equal(deps.sent[0].options.parse_mode, 'HTML');
  assert.equal(message, deps.sent[0].text);
  assert.deepEqual(deps.replies, []);
});

test('канал приходит только из CHANNEL_USERNAME (нормализованное имя без @)', async () => {
  const channel = resolveChannelName({ CHANNEL_USERNAME: '@My_Channel' });
  assert.equal(channel, 'my_channel');

  const deps = mockDeps({ channel });
  await deps.handle({ ...PRIVATE, text: 'текст', reply: deps.reply });

  assert.equal(deps.sent[0].chatId, '@my_channel');
});

test('пустое сообщение не пересылается', async () => {
  const deps = mockDeps();
  await deps.handle({ ...PRIVATE, text: '   \n  ', reply: deps.reply });

  assert.deepEqual(deps.replies, [ERROR_NOT_TEXT]);
  assert.equal(deps.sent.length, 0);
});

test('сообщение из группы или канала игнорируется — только личка (t1#4)', async () => {
  for (const chatType of ['group', 'supergroup', 'channel']) {
    const deps = mockDeps();
    await deps.handle({ chatType, text: 'текст в группе', reply: deps.reply });

    assert.deepEqual(deps.replies, [], `игнорируется без ответа: ${chatType}`);
    assert.equal(deps.sent.length, 0);
  }

  // Без типа чата тоже ничего не происходит — личка должна быть названа явно.
  const deps = mockDeps();
  await deps.handle({ text: 'текст', reply: deps.reply });
  assert.deepEqual(deps.replies, []);
  assert.equal(deps.sent.length, 0);
});

test('ошибка отправки не роняет обработчик и даёт пользователю короткий ответ', async () => {
  const deps = mockDeps({ sendError: new Error('403: Forbidden: the bot is not chat administrator') });

  await deps.handle({ ...PRIVATE, text: 'текст', reply: deps.reply });

  assert.deepEqual(deps.replies, [ERROR_SEND_FAILED]);
  assert.equal(deps.log.length, 1);
  assert.match(deps.log[0], /@my_channel/);
  assert.match(deps.log[0], /403: Forbidden/);
});

test('длинный текст обрезается до лимита Bot API, отправитель получает предупреждение (t1#5)', async () => {
  const deps = mockDeps();
  const long = 'б'.repeat(4100);

  await deps.handle({ ...PRIVATE, text: long, reply: deps.reply });

  const sentText = deps.sent[0].text;
  assert.equal(sentText, `${HEADER}\n<blockquote>${'б'.repeat(MAX_TEXT_LENGTH)}</blockquote>\n${FOOTER}`);
  // Лимит Bot API считается по разобранному тексту: 43 + 1 + 4022 + 1 + 29 = 4096 символов.
  const parsedLength = sentText.replace('<blockquote>', '').replace('</blockquote>', '').length;
  assert.equal(parsedLength, HEADER.length + 1 + MAX_TEXT_LENGTH + 1 + FOOTER.length);
  assert.ok(parsedLength <= BOT_API_MAX_MESSAGE_LENGTH);

  // Предупреждение — отдельное сообщение после успешной отправки.
  assert.deepEqual(deps.replies, [NOTICE_TRUNCATED]);
});

test('короткий текст не даёт предупреждение об обрезке', async () => {
  const deps = mockDeps();
  await deps.handle({ ...PRIVATE, text: 'a'.repeat(MAX_TEXT_LENGTH), reply: deps.reply });

  assert.deepEqual(deps.replies, []);
  assert.equal(deps.sent[0].text, `${HEADER}\n<blockquote>${'a'.repeat(MAX_TEXT_LENGTH)}</blockquote>\n${FOOTER}`);
});

test('обрезка считает кодпоинты, а не единицы UTF-16 (f5)', async () => {
  const deps = mockDeps();
  const emoji = '😀';
  const long = emoji.repeat(MAX_TEXT_LENGTH + 5);

  await deps.handle({ ...PRIVATE, text: long, reply: deps.reply });

  assert.equal(deps.sent[0].text, `${HEADER}\n<blockquote>${emoji.repeat(MAX_TEXT_LENGTH)}</blockquote>\n${FOOTER}`);
  assert.deepEqual(deps.replies, [NOTICE_TRUNCATED]);
});

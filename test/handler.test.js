import test from 'node:test';
import assert from 'node:assert/strict';

import { createMessageHandler, ERROR_NO_CHANNEL, ERROR_NOT_TEXT, ERROR_SEND_FAILED } from '../src/handler.js';
import { BOT_API_MAX_MESSAGE_LENGTH, FOOTER, HEADER, MAX_TEXT_LENGTH } from '../src/format.js';

function mockDeps({ channelUsername = 'my_channel', sendError = null } = {}) {
  const upserts = [];
  const sent = [];
  const replies = [];

  const users = {
    async findOneAndUpdate(filter, update, options) {
      upserts.push({ filter, update, options });
      return { telegram_id: filter.telegram_id, ...update.$set, message_count: 1 };
    },
  };

  const send = async (chatId, text, options) => {
    sent.push({ chatId, text, options });
    if (sendError) throw sendError;
    return { message_id: 1 };
  };

  return {
    handle: createMessageHandler({ users, channel: async () => channelUsername, send }),
    upserts,
    sent,
    replies,
    reply: async (text) => replies.push(text),
  };
}

const FROM = { id: 42, username: 'fan' };

test('отправитель сохраняется и сообщение уходит в канал цитатой', async () => {
  const deps = mockDeps();
  const userText = 'привет, это анонимно';

  await deps.handle({ chatId: 100, from: FROM, text: userText, reply: deps.reply });

  assert.equal(deps.upserts.length, 1);
  assert.equal(deps.upserts[0].filter.telegram_id, 42);
  assert.equal(deps.upserts[0].options.upsert, true);

  assert.equal(deps.sent.length, 1);
  assert.equal(deps.sent[0].chatId, '@my_channel');
  assert.equal(
    deps.sent[0].text,
    'Пришло анонимное сообщение от вашего фаната\n<blockquote>привет, это анонимно</blockquote>\nИ помните: мы заботимся о вас',
  );
  assert.equal(deps.sent[0].options.parse_mode, 'HTML');
  assert.equal(deps.replies.length, 0);
});

test('канал читается из MongoDB по имени, а не из конфигурации', async () => {
  const deps = mockDeps({ channelUsername: 'kanal' });
  await deps.handle({ chatId: 100, from: FROM, text: 'текст', reply: deps.reply });
  assert.equal(deps.sent[0].chatId, '@kanal');
});

test('без настроенного канала — короткая ошибка пользователю', async () => {
  const deps = mockDeps({ channelUsername: null });
  await deps.handle({ chatId: 100, from: FROM, text: 'текст', reply: deps.reply });

  assert.deepEqual(deps.replies, [ERROR_NO_CHANNEL]);
  assert.equal(deps.sent.length, 0);
  // Отправитель всё равно попадает в коллекцию users.
  assert.equal(deps.upserts.length, 1);
});

test('пустое сообщение не пересылается', async () => {
  const deps = mockDeps();
  await deps.handle({ chatId: 100, from: FROM, text: '   \n  ', reply: deps.reply });

  assert.deepEqual(deps.replies, [ERROR_NOT_TEXT]);
  assert.equal(deps.sent.length, 0);
  assert.equal(deps.upserts.length, 0);
});

test('ошибка отправки не роняет обработчик и даёт пользователю короткий ответ', async () => {
  const deps = mockDeps({ sendError: new Error('403: Forbidden: the bot is not chat administrator') });
  const log = [];
  const handle = createMessageHandler({
    users: { async findOneAndUpdate(f, u, o) { return null; } },
    channel: async () => 'my_channel',
    send: async () => {
      throw new Error('403: Forbidden: the bot is not chat administrator');
    },
    log: (msg) => log.push(msg),
  });

  await handle({ chatId: 100, from: FROM, text: 'текст', reply: async (t) => deps.replies.push(t) });

  assert.deepEqual(deps.replies, [ERROR_SEND_FAILED]);
  assert.equal(log.length, 1);
  assert.match(log[0], /403: Forbidden/);
});

test('длинный текст обрезается до лимита Bot API перед отправкой', async () => {
  const deps = mockDeps();
  const long = 'б'.repeat(4100);

  await deps.handle({ chatId: 100, from: FROM, text: long, reply: deps.reply });

  const sentText = deps.sent[0].text;
  assert.equal(sentText, `${HEADER}\n<blockquote>${'б'.repeat(MAX_TEXT_LENGTH)}</blockquote>\n${FOOTER}`);
  // Лимит Bot API считается по разобранному тексту: 43 + 1 + 4022 + 1 + 28 = 4095 символов.
  const parsedLength = sentText.replace('<blockquote>', '').replace('</blockquote>', '').length;
  assert.equal(parsedLength, HEADER.length + 1 + MAX_TEXT_LENGTH + 1 + FOOTER.length);
  assert.ok(parsedLength <= BOT_API_MAX_MESSAGE_LENGTH);
});

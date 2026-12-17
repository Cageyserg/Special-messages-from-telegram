import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createMessageHandler,
  ERROR_NOT_TEXT,
  ERROR_MODERATION_FAILED,
  NOTICE_RECEIVED,
  NOTICE_TRUNCATED,
  START_GREETING,
  formatNewUserNotice,
} from '../src/handler.js';
import { MAX_TEXT_LENGTH } from '../src/format.js';

function mockDeps({ submitBehavior = null, submitResult = true } = {}) {
  const submissions = [];
  const replies = [];
  const newUsers = [];
  const log = [];

  const moderation = {
    submit: async (payload) => {
      submissions.push(payload);
      if (submitBehavior) submitBehavior(payload);
      return submitResult;
    },
  };

  return {
    handle: createMessageHandler({
      moderation,
      notifyNewUser: (payload) => newUsers.push(payload),
      log: (msg) => log.push(msg),
    }),
    submissions,
    replies,
    newUsers,
    reply: async (text) => replies.push(text),
    log,
  };
}

// Личный чат — единственный вход для анонимных сообщений (t1#4).
const PRIVATE = { chatType: 'private' };

test('личное сообщение уходит на модерацию, напрямую в канал ничего не отправляется (t20)', async () => {
  const deps = mockDeps();

  await deps.handle({ ...PRIVATE, text: 'привет, это анонимно', senderId: '999', username: 'fan', reply: deps.reply });

  assert.equal(deps.submissions.length, 1);
  assert.deepEqual(deps.submissions[0], { text: 'привет, это анонимно', senderId: '999', username: 'fan', media: null });
  // Прямых отправок в канал у обработчика больше нет: публикация — после ✅ в moderation.js.
  // Отправителю приходит только подтверждение «принято» (m01321).
  assert.deepEqual(deps.replies, [NOTICE_RECEIVED]);
});

test('текст обрезается до пересылки модератору только по лимиту шаблона канала', async () => {
  const deps = mockDeps();

  await deps.handle({ ...PRIVATE, text: 'б'.repeat(MAX_TEXT_LENGTH), senderId: '1', username: undefined, reply: deps.reply });

  // Ровно на границе — обрезки нет, предупреждения нет; подтверждение «принято» есть.
  assert.equal(deps.submissions[0].text.length, MAX_TEXT_LENGTH);
  assert.deepEqual(deps.replies, [NOTICE_RECEIVED]);

  // На кодпоинт длиннее лимита — подтверждение + предупреждение об обрезке
  // (replies накапливаются за тест: первое сообщение уже дало своё подтверждение).
  const long = '😀'.repeat(MAX_TEXT_LENGTH + 5);
  await deps.handle({ ...PRIVATE, text: long, senderId: '1', username: undefined, reply: deps.reply });
  assert.deepEqual(deps.replies, [NOTICE_RECEIVED, NOTICE_RECEIVED, NOTICE_TRUNCATED]);
});

test('пустое сообщение не ставится на проверку', async () => {
  const deps = mockDeps();
  await deps.handle({ ...PRIVATE, text: '   \n  ', reply: deps.reply });

  assert.deepEqual(deps.replies, [ERROR_NOT_TEXT]);
  assert.equal(deps.submissions.length, 0);
});

test('сообщение из группы или канала игнорируется — только личка (t1#4, фильтр не изменился)', async () => {
  for (const chatType of ['group', 'supergroup', 'channel']) {
    const deps = mockDeps();
    await deps.handle({ chatType, text: 'текст в группе', reply: deps.reply });

    assert.deepEqual(deps.replies, [], `игнорируется без ответа: ${chatType}`);
    assert.equal(deps.submissions.length, 0);
  }

  // Без типа чата тоже ничего не происходит — личка должна быть названа явно.
  const deps = mockDeps();
  await deps.handle({ text: 'текст', reply: deps.reply });
  assert.deepEqual(deps.replies, []);
  assert.equal(deps.submissions.length, 0);
});

test('сбой модерации не роняет обработчик и даёт пользователю короткий ответ', async () => {
  const deps = mockDeps({ submitBehavior: () => { throw new Error('send failed'); } });

  await deps.handle({ ...PRIVATE, text: 'текст', senderId: '1', username: undefined, reply: deps.reply });

  assert.deepEqual(deps.replies, [ERROR_MODERATION_FAILED]);
  assert.equal(deps.log.length, 1);
  assert.match(deps.log[0], /send failed/);
});

test('submit вернул false (модератор недоступен) — короткий ответ отправителю', async () => {
  const deps = mockDeps({ submitResult: false });

  await deps.handle({ ...PRIVATE, text: 'текст', senderId: '1', username: undefined, reply: deps.reply });

  assert.deepEqual(deps.replies, [ERROR_MODERATION_FAILED]);
});

// /start (t28, требование пользователя m01378): приветствие отправителю,
// уведомление о новом пользователе модератору и зеркалу, на модерацию — ничего.
test('/start не уходит на модерацию: приветствие + уведомление о новом пользователе', async () => {
  const deps = mockDeps();

  await deps.handle({
    ...PRIVATE,
    text: '/start',
    senderId: '123456789',
    username: 'fan',
    firstName: 'Иван',
    reply: deps.reply,
  });

  assert.deepEqual(deps.replies, [START_GREETING]);
  assert.equal(deps.submissions.length, 0);
  assert.deepEqual(deps.newUsers, [{ senderId: '123456789', username: 'fan', firstName: 'Иван' }]);
});

test('/start с упоминанием бота и в верхнем регистре обрабатывается так же', async () => {
  for (const text of ['/start@VeryAnonimAlice_bot', '/START', ' /start ']) {
    const deps = mockDeps();
    await deps.handle({ ...PRIVATE, text, senderId: '1', username: undefined, firstName: undefined, reply: deps.reply });

    assert.deepEqual(deps.replies, [START_GREETING], `текст: ${text}`);
    assert.equal(deps.submissions.length, 0);
    assert.equal(deps.newUsers.length, 1);
  }
});

test('formatNewUserNotice: id, юзернейм и имя; без юзернейма — «нет»', () => {
  const full = formatNewUserNotice({ senderId: '42', username: 'fan', firstName: 'Иван' });
  assert.match(full, /Новый пользователь/);
  assert.match(full, /ID: <code>42<\/code>/);
  assert.match(full, /Юзернейм: @fan/);
  assert.match(full, /Имя: Иван/);

  const anon = formatNewUserNotice({ senderId: '42', username: undefined, firstName: undefined });
  assert.match(anon, /Юзернейм: нет/);
  assert.match(anon, /Имя: нет/);
});

test('/start из группы игнорируется — фильтр личек не изменился', async () => {
  const deps = mockDeps();
  await deps.handle({ chatType: 'group', text: '/start', senderId: '1', reply: deps.reply });

  assert.deepEqual(deps.replies, []);
  assert.equal(deps.submissions.length, 0);
  assert.equal(deps.newUsers.length, 0);
});

// Медиа (m01449): фото/видео/стикеры проходят через ту же модерацию.
const PHOTO = { kind: 'photo', fileId: 'file_123' };
const STICKER = { kind: 'sticker', fileId: 'sticker_456' };

test('медиа с подписью уходит на модерацию вместе с подписью', async () => {
  const deps = mockDeps();

  await deps.handle({
    ...PRIVATE,
    text: 'подпись к фото',
    senderId: '999',
    username: 'fan',
    media: PHOTO,
    reply: deps.reply,
  });

  assert.equal(deps.submissions.length, 1);
  assert.deepEqual(deps.submissions[0], { text: 'подпись к фото', senderId: '999', username: 'fan', media: PHOTO });
  assert.deepEqual(deps.replies, [NOTICE_RECEIVED]);
});

test('медиа без текста (стикер) принимается — ошибка «не текст» не выдаётся', async () => {
  const deps = mockDeps();

  await deps.handle({ ...PRIVATE, text: undefined, senderId: '1', username: undefined, media: STICKER, reply: deps.reply });

  assert.equal(deps.submissions.length, 1);
  assert.deepEqual(deps.submissions[0], { text: '', senderId: '1', username: undefined, media: STICKER });
  assert.deepEqual(deps.replies, [NOTICE_RECEIVED]);
});

test('для медиа предупреждение об обрезке текста не отправляется', async () => {
  const deps = mockDeps();

  await deps.handle({
    ...PRIVATE,
    text: 'ы'.repeat(MAX_TEXT_LENGTH + 500),
    senderId: '1',
    username: undefined,
    media: PHOTO,
    reply: deps.reply,
  });

  assert.deepEqual(deps.replies, [NOTICE_RECEIVED]);
});

test('медиа из группы игнорируется — фильтр личок не изменился', async () => {
  const deps = mockDeps();
  await deps.handle({ chatType: 'group', text: 'фото в группе', senderId: '1', media: PHOTO, reply: deps.reply });

  assert.deepEqual(deps.replies, []);
  assert.equal(deps.submissions.length, 0);
});

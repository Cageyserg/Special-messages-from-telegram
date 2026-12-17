import test from 'node:test';
import assert from 'node:assert/strict';

import {
  APPROVAL_BODY_LIMIT,
  APPROVAL_CAPTION_LIMIT,
  APPROVAL_HEADER,
  APPROVE_PREFIX,
  APPROVER_ID_DEFAULT,
  CALLBACK_STALE,
  DECISION_APPROVED,
  DECISION_REJECTED,
  DECISION_SEND_FAILED,
  MIRROR_ID_DEFAULT,
  REJECT_PREFIX,
  buildApprovalKeyboard,
  createModerationFlow,
  formatMirrorCaption,
  formatMirrorMessage,
  mirrorFooter,
  parseCallbackData,
  resolveModerationIds,
} from '../src/moderation.js';
import { BOT_API_MAX_MESSAGE_LENGTH, MAX_TEXT_LENGTH, escapeHtml, formatForwardedMessage } from '../src/format.js';
import { CAPTION_LIMIT } from '../src/media.js';

function decodeHtml(html) {
  return html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

function mockDeps({ sendErrorChatIds = new Set(), editError = null } = {}) {
  const sent = [];
  const mediaSent = [];
  const edits = [];
  const captionEdits = [];
  const log = [];

  const send = async (chatId, text, options) => {
    if (sendErrorChatIds.has(String(chatId))) throw new Error('403: Forbidden');
    sent.push({ chatId: String(chatId), text, options });
    return { message_id: sent.length };
  };

  const sendMedia = async (chatId, kind, fileId, options) => {
    if (sendErrorChatIds.has(String(chatId))) throw new Error('403: Forbidden');
    mediaSent.push({ chatId: String(chatId), kind, fileId, options });
    return { message_id: sent.length + mediaSent.length };
  };

  const editMessage = async (chatId, messageId, text) => {
    if (editError) throw editError;
    edits.push({ chatId: String(chatId), messageId, text });
    return {};
  };

  const editCaption = async (chatId, messageId, caption) => {
    if (editError) throw editError;
    captionEdits.push({ chatId: String(chatId), messageId, caption });
    return {};
  };

  const flow = createModerationFlow({
    channel: 'my_channel',
    approverId: APPROVER_ID_DEFAULT,
    mirrorId: MIRROR_ID_DEFAULT,
    send,
    sendMedia,
    editMessage,
    editCaption,
    log: (msg) => log.push(msg),
  });

  return { flow, sent, mediaSent, edits, captionEdits, log, reply: () => {} };
}

// --- 1. resolveModerationIds: значения по умолчанию и проверка env ---

test('APPROVER_ID и MIRROR_ID по умолчанию — id из требований пользователя', () => {
  assert.equal(APPROVER_ID_DEFAULT, '1472833105');
  assert.equal(MIRROR_ID_DEFAULT, '369745517');

  assert.deepEqual(resolveModerationIds({}), { approverId: '1472833105', mirrorId: '369745517' });
  assert.deepEqual(resolveModerationIds({ APPROVER_ID: '', MIRROR_ID: '  ' }), {
    approverId: '1472833105',
    mirrorId: '369745517',
  });
});

test('env перекрывает значения по умолчанию; некорректный id — конфигурационная ошибка', () => {
  assert.deepEqual(resolveModerationIds({ APPROVER_ID: ' 111 ', MIRROR_ID: '222' }), {
    approverId: '111',
    mirrorId: '222',
  });
  // '@222' — не положительное целое, это ошибка конфигурации.
  assert.deepEqual(resolveModerationIds({ APPROVER_ID: '111', MIRROR_ID: '@222' }), null);
  assert.deepEqual(resolveModerationIds({ APPROVER_ID: 'abc', MIRROR_ID: MIRROR_ID_DEFAULT }), null);
});

// --- 2. Копия зеркала: подвал с id и юзернеймом, бюджет длины ---

test('зеркало: экранированный текст + подвал с id и @username снизу', () => {
  const footer = mirrorFooter('123456789', 'fan_one');
  assert.equal(footer, '\nОтправитель: 123456789 (@fan_one)');

  const message = formatMirrorMessage({ text: 'a & b <c>', senderId: '123456789', username: 'fan_one' });
  assert.equal(message, `${escapeHtml('a & b <c>')}\nОтправитель: 123456789 (@fan_one)`);
  assert.equal(decodeHtml(message).split('\n').at(-1), 'Отправитель: 123456789 (@fan_one)');
});

test('зеркало: без юзернейма — пометка в подвале', () => {
  const message = formatMirrorMessage({ text: 'текст', senderId: '42', username: undefined });
  assert.equal(message, `текст${mirrorFooter('42', undefined)}`);
  assert.equal(message.split('\n').at(-1), 'Отправитель: 42 (без юзернейма)');
});

test('зеркало: бюджет подвала резервируется до обрезки — разобранный текст не длиннее 4096', () => {
  // Длинный username растягивает подвал; тело должно ужиматься, чтобы сумма влезла в лимит.
  const longName = 'x'.repeat(1000);
  const text = 'т'.repeat(MAX_TEXT_LENGTH + 500);
  const message = formatMirrorMessage({ text, senderId: '123456789', username: longName });

  const decoded = decodeHtml(message);
  assert.ok(decoded.length <= BOT_API_MAX_MESSAGE_LENGTH, `разобранный текст ${decoded.length} > ${BOT_API_MAX_MESSAGE_LENGTH}`);

  // Обрезка по кодпоинтам: суррогатная пара не режется.
  const emoji = '😀';
  const withEmoji = formatMirrorMessage({ text: emoji.repeat(5000), senderId: '1', username: 'u' });
  const firstLine = withEmoji.split('\n')[0];
  assert.equal(Array.from(firstLine).at(-1), emoji, 'последний кодпоинт тела — целая суррогатная пара');
  assert.ok(Array.from(withEmoji).length <= BOT_API_MAX_MESSAGE_LENGTH);

  // Экранирование удлиняет (& → &amp;): тело режется уже по экранированной длине,
  // чтобы итоговая длина после разбора влезала в 4096.
  const amps = formatMirrorMessage({ text: '&'.repeat(5000), senderId: '1', username: 'u' });
  assert.ok(decodeHtml(amps).length <= BOT_API_MAX_MESSAGE_LENGTH);
});

test('зеркало: текст из "&" ровно на границе бюджета — повторная обрезка по экранированной длине', () => {
  // '&' → '&amp;' (5x). Текст построен так, что экранированный результат ровно
  // равен бюджету; повторная обрезка не срабатывает — лимит соблюдён точно.
  const footer = mirrorFooter('1', 'u');
  const budget = BOT_API_MAX_MESSAGE_LENGTH - Array.from(footer).length;
  const text = '&'.repeat((budget - 1) / 5) + 'a';
  const message = formatMirrorMessage({ text, senderId: '1', username: 'u' });

  // Лимит Bot API считается по экранированному (отправляемому) тексту: без разбора.
  assert.equal(Array.from(message).length, BOT_API_MAX_MESSAGE_LENGTH);
  assert.ok(Array.from(message.replace(/&amp;/g, '&')).length <= BOT_API_MAX_MESSAGE_LENGTH);
});

test('зеркало: экранированный текст на 1 кодпоинт длиннее бюджета — хвост отрезается целиком', () => {
  // '&' в конце: экранированный текст превышает бюджет на 1 кодпоинт ('&amp;' → '&am').
  // Повторная обрезка отрезает весь хвост: лимит соблюдён ровно, обрезка не рвёт
  // сущности посередине (тело заканчивается на '&').
  const footer = mirrorFooter('1', 'u');
  const budget = BOT_API_MAX_MESSAGE_LENGTH - Array.from(footer).length;
  const text = '&'.repeat((budget - 1) / 5) + '&';
  const message = formatMirrorMessage({ text, senderId: '1', username: 'u' });

  // Лимит Bot API считается по экранированному (отправляемому) тексту: без разбора.
  assert.equal(Array.from(message).length, BOT_API_MAX_MESSAGE_LENGTH);
  const footerText = mirrorFooter('1', 'u');
  assert.ok(message.endsWith(footerText), 'подвал — последние символы сообщения');
  const escaped = message.slice(0, message.length - Array.from(footerText).length);
  assert.ok(escaped.endsWith('&'), 'тело заканчивается на & — сущность не обрезана посередине');
});

test('зеркало: короткий текст не обрезается, подвал добавляется как есть', () => {
  const message = formatMirrorMessage({ text: 'короткий', senderId: '7', username: 'nick' });
  assert.equal(message, `короткий\nОтправитель: 7 (@nick)`);
});

// --- 3. Карточка модератора: кнопки, бюджет, submit ---

test('submit: модератор получает карточку с ✅/❌, канал не получает ничего', async () => {
  const deps = mockDeps();

  const queued = await deps.flow.submit({ text: 'привет', senderId: '999', username: 'fan' });

  assert.equal(queued, true);
  assert.equal(deps.sent.length, 2);

  const mirror = deps.sent.find((s) => s.chatId === MIRROR_ID_DEFAULT);
  assert.equal(mirror.text, `привет\nОтправитель: 999 (@fan)`);
  assert.equal(mirror.options.parse_mode, 'HTML');
  assert.equal(mirror.options.reply_markup, undefined, 'зеркало без кнопок');

  const approver = deps.sent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  assert.equal(approver.text, `${APPROVAL_HEADER}\n\nпривет`);
  assert.equal(approver.options.parse_mode, 'HTML');

  const keyboard = approver.options.reply_markup;
  assert.equal(keyboard.inline_keyboard.length, 1);
  const [approve, reject] = keyboard.inline_keyboard[0];
  assert.equal(approve.text, '✅');
  assert.ok(approve.callback_data.startsWith(APPROVE_PREFIX));
  assert.equal(reject.text, '❌');
  assert.ok(reject.callback_data.startsWith(REJECT_PREFIX));
  // Ключ один и тот же, кнопка ✅ не пересылает текст в канал сама по себе.
  assert.equal(approve.callback_data.split(':')[1], reject.callback_data.split(':')[1]);

  // Канал не получал ничего до решения модератора.
  assert.equal(deps.sent.some((s) => s.chatId === '@my_channel'), false);
});

test('карточка модератора: текст из "&" режется по экранированной длине — карточка+вердикт ≤ 4096', async () => {
  const deps = mockDeps();

  // '&'.repeat(N) → N x '&amp;' (5x): экранированный текст выходит за бюджет,
  // повторная обрезка по экранированной длине удерживает карточку в лимите.
  await deps.flow.submit({ text: '&'.repeat(APPROVAL_BODY_LIMIT + 100), senderId: '1', username: undefined });

  const approver = deps.sent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  const body = approver.text.slice(APPROVAL_HEADER.length + 2);
  assert.ok(decodeHtml(body).length <= APPROVAL_BODY_LIMIT);
  // Карточка + вердикт после разбора HTML не длиннее 4096.
  const decoded = decodeHtml(approver.text) + DECISION_APPROVED;
  assert.ok(decoded.length <= BOT_API_MAX_MESSAGE_LENGTH);
});

test('карточка модератора: текст обрезается по бюджету с запасом на вердикт', async () => {
  const deps = mockDeps();

  await deps.flow.submit({ text: 'я'.repeat(BOT_API_MAX_MESSAGE_LENGTH + 100), senderId: '1', username: undefined });

  const approver = deps.sent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  // Карточка: 'Заголовок\n\n<тело>' — срезаем заголовок вместе с двумя переносами.
  const body = approver.text.slice(APPROVAL_HEADER.length + 2);
  assert.ok(decodeHtml(body).length <= BOT_API_MAX_MESSAGE_LENGTH);
  // С запасом на вердикт: заголовок (22) + 2 переноса + тело + 21 символ вердикта <= 4096.
  assert.ok(decodeHtml(body).length <= APPROVAL_BODY_LIMIT);
  // Тело ровно по бюджету: обрезка сработала до упора.
  assert.equal(decodeHtml(body).length, APPROVAL_BODY_LIMIT);
});

test('submit: недоступное зеркало не блокирует модерацию, запись в журнал есть', async () => {
  const deps = mockDeps({ sendErrorChatIds: new Set([MIRROR_ID_DEFAULT]) });

  const queued = await deps.flow.submit({ text: 'текст', senderId: '1', username: undefined });

  assert.equal(queued, true);
  assert.equal(deps.sent.some((s) => s.chatId === APPROVER_ID_DEFAULT), true);
  assert.equal(deps.log.length, 1);
  assert.match(deps.log[0], new RegExp(MIRROR_ID_DEFAULT));
});

test('submit: недоступный модератор — submit возвращает false', async () => {
  const deps = mockDeps({ sendErrorChatIds: new Set([APPROVER_ID_DEFAULT]) });

  const queued = await deps.flow.submit({ text: 'текст', senderId: '1', username: undefined });

  assert.equal(queued, false);
  // Зеркало свою копию получило (это разрешено — оно не блокирует модерацию),
  // карточки модератора нет и ключа в очереди нет.
  assert.equal(deps.sent.some((s) => s.chatId === APPROVER_ID_DEFAULT), false);
  assert.equal(deps.sent.filter((s) => s.chatId === MIRROR_ID_DEFAULT).length, 1);
});

// --- 4. parseCallbackData: разбор кнопки ---

test('parseCallbackData: ✅/❌ и мусор', () => {
  assert.deepEqual(parseCallbackData(`${APPROVE_PREFIX}abc`), { action: 'approve', key: 'abc' });
  assert.deepEqual(parseCallbackData(`${REJECT_PREFIX}abc`), { action: 'reject', key: 'abc' });
  assert.equal(parseCallbackData('whatever'), null);
  assert.equal(parseCallbackData(undefined), null);
});

// --- 5. ✅: пересылка в канал по шаблону + правка карточки ---

test('✅: сообщение уходит в канал шаблоном, карточка получает вердикт', async () => {
  const deps = mockDeps();

  await deps.flow.submit({ text: 'секретный текст', senderId: '999', username: 'fan' });
  const approver = deps.sent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  const [, buttons] = approver.options.reply_markup.inline_keyboard[0];
  const key = buttons.callback_data.slice(REJECT_PREFIX.length);

  const sentBeforeApprove = deps.sent.length;
  const result = await deps.flow.handleCallback({
    fromId: Number(APPROVER_ID_DEFAULT),
    data: `${APPROVE_PREFIX}${key}`,
  });

  assert.deepEqual(result, {
    handled: true,
    action: 'approve',
    message: formatForwardedMessage('секретный текст'),
  });

  // В канал ушёл готовый шаблон с parse_mode=HTML — после решения модератора.
  const toChannel = deps.sent.find((s) => s.chatId === '@my_channel');
  assert.equal(toChannel.text, formatForwardedMessage('секретный текст'));
  assert.equal(toChannel.options.parse_mode, 'HTML');
  // До нажатия ✅ в канал не уходило ничего: приросла ровно одна отправка.
  assert.equal(deps.sent.length, sentBeforeApprove + 1);
  assert.equal(deps.sent[sentBeforeApprove].chatId, '@my_channel');

  // Карточка модератора дописана вердиктом.
  assert.equal(deps.edits.length, 1);
  assert.equal(deps.edits[0].text, `${approver.text}${DECISION_APPROVED}`);
  assert.equal(deps.edits[0].messageId, 2); // mockDeps проставляет message_id по порядку отправок

  // Повторное нажатие — кнопка устарела, второй пересылки нет.
  const repeat = await deps.flow.handleCallback({ fromId: Number(APPROVER_ID_DEFAULT), data: `${APPROVE_PREFIX}${key}` });
  assert.deepEqual(repeat, { handled: true, stale: true });
  assert.equal(deps.sent.filter((s) => s.chatId === '@my_channel').length, 1);
});

test('✅: канал недоступен — обработчик не падает, вердикт «не отправлено»', async () => {
  const sent = [];
  const edits = [];
  const log = [];

  // Канал падает, модератор и зеркало — нет.
  const flow = createModerationFlow({
    channel: 'my_channel',
    approverId: APPROVER_ID_DEFAULT,
    mirrorId: MIRROR_ID_DEFAULT,
    send: async (chatId, text, options) => {
      if (String(chatId) === '@my_channel') throw new Error('403: Forbidden: the bot is not chat administrator');
      sent.push({ chatId: String(chatId), text, options });
      return { message_id: sent.length };
    },
    editMessage: async (chatId, messageId, text) => {
      edits.push({ chatId: String(chatId), messageId, text });
      return {};
    },
    log: (msg) => log.push(msg),
  });

  const queued = await flow.submit({ text: 'текст', senderId: '1', username: undefined });
  assert.equal(queued, true);

  const approver = sent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  const [approveBtn] = approver.options.reply_markup.inline_keyboard[0];
  const key = approveBtn.callback_data.slice(APPROVE_PREFIX.length);

  const result = await flow.handleCallback({
    fromId: Number(APPROVER_ID_DEFAULT),
    data: `${APPROVE_PREFIX}${key}`,
  });

  assert.deepEqual(result, { handled: true, action: 'approve_failed' });
  assert.equal(sent.some((s) => s.chatId === '@my_channel'), false);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].text, `${approver.text}${DECISION_SEND_FAILED}`);
  assert.match(log.join('\n'), /@my_channel/);
  assert.match(log.join('\n'), /403/);

  // После неудачи кнопка больше не активна: повторный нажатие — «устарела».
  const repeat = await flow.handleCallback({
    fromId: Number(APPROVER_ID_DEFAULT),
    data: `${APPROVE_PREFIX}${key}`,
  });
  assert.deepEqual(repeat, { handled: true, stale: true });
});

// --- 6. ❌: в канал ничего, карточка дописана вердиктом ---

test('❌: канал не получает ничего, карточка получает «отклонено»', async () => {
  const deps = mockDeps();

  await deps.flow.submit({ text: 'мусор', senderId: '999', username: 'fan' });
  const approver = deps.sent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  const [, rejectBtn] = approver.options.reply_markup.inline_keyboard[0];
  const key = rejectBtn.callback_data.slice(REJECT_PREFIX.length);

  const result = await deps.flow.handleCallback({
    fromId: APPROVER_ID_DEFAULT,
    data: `${REJECT_PREFIX}${key}`,
  });

  assert.deepEqual(result, { handled: true, action: 'reject' });
  assert.equal(deps.sent.some((s) => s.chatId === '@my_channel'), false);
  assert.equal(deps.edits.length, 1);
  assert.equal(deps.edits[0].text, `${approver.text}${DECISION_REJECTED}`);
});

// --- 7. Защита: кнопку нажимает только модератор ---

test('кнопку нажимает только модератор: чужой нажим игнорируется', async () => {
  const deps = mockDeps();

  await deps.flow.submit({ text: 'текст', senderId: '1', username: undefined });
  const approver = deps.sent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  const [approveBtn] = approver.options.reply_markup.inline_keyboard[0];
  const key = approveBtn.callback_data.slice(APPROVE_PREFIX.length);

  const result = await deps.flow.handleCallback({
    fromId: 42,
    data: `${APPROVE_PREFIX}${key}`,
  });

  assert.deepEqual(result, { handled: false, forbidden: true });
  assert.equal(deps.sent.some((s) => s.chatId === '@my_channel'), false);
  assert.equal(deps.edits.length, 0);
  assert.equal(deps.log.length, 1);
  assert.match(deps.log[0], /42/);

  // Модератор после этого всё ещё может нажать — сообщение в очереди.
  const ok = await deps.flow.handleCallback({ fromId: Number(APPROVER_ID_DEFAULT), data: `${APPROVE_PREFIX}${key}` });
  assert.equal(ok.action, 'approve');
  assert.equal(deps.sent.some((s) => s.chatId === '@my_channel'), true);
});

test('несуществующий ключ — ответ «кнопка устарела»', async () => {
  const deps = mockDeps();

  const answers = [];
  const result = await deps.flow.handleCallback({
    fromId: Number(APPROVER_ID_DEFAULT),
    data: `${APPROVE_PREFIX}unknown-key`,
    answer: (text) => answers.push(text),
  });

  assert.deepEqual(result, { handled: true, stale: true });
  assert.deepEqual(answers, [CALLBACK_STALE]);
});

// --- 8. Медиа (m01449): фото/видео/стикеры проходят через ту же модерацию ---

const PHOTO = { kind: 'photo', fileId: 'AgACAgQ_photo_123' };
const STICKER = { kind: 'sticker', fileId: 'CAACAgI_sticker_456' };

test('formatMirrorCaption: подпись + подвал в бюджете 1024', () => {
  const caption = formatMirrorCaption({ caption: 'моё фото', senderId: '42', username: 'fan' });
  assert.equal(caption, `моё фото\nОтправитель: 42 (@fan)`);
  assert.ok(Array.from(caption).length <= CAPTION_LIMIT);

  // Длинная подпись режется до подвала: сумма не превышает 1024.
  const long = formatMirrorCaption({ caption: 'я'.repeat(5000), senderId: '42', username: 'fan' });
  assert.ok(Array.from(long).length <= CAPTION_LIMIT);
  assert.ok(long.endsWith(mirrorFooter('42', 'fan')));
});

test('submit с медиа: зеркало и модератор получают медиа с подписью, канал — ничего', async () => {
  const deps = mockDeps();

  const queued = await deps.flow.submit({ text: 'подпись к фото', senderId: '999', username: 'fan', media: PHOTO });

  assert.equal(queued, true);
  assert.equal(deps.sent.length, 0, 'текстовых отправок нет');

  const mirror = deps.mediaSent.find((s) => s.chatId === MIRROR_ID_DEFAULT);
  assert.equal(mirror.kind, 'photo');
  assert.equal(mirror.fileId, PHOTO.fileId);
  assert.equal(mirror.options.caption, `подпись к фото\nОтправитель: 999 (@fan)`);
  assert.equal(mirror.options.reply_markup, undefined, 'зеркало без кнопок');

  const approver = deps.mediaSent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  assert.equal(approver.kind, 'photo');
  assert.equal(approver.options.caption, `${APPROVAL_HEADER}\n\nподпись к фото`);
  const keyboard = approver.options.reply_markup;
  const [approve, reject] = keyboard.inline_keyboard[0];
  assert.equal(approve.text, '✅');
  assert.equal(reject.text, '❌');

  assert.equal(deps.mediaSent.some((s) => s.chatId === '@my_channel'), false);
});

test('submit со стикером без подписи работает', async () => {
  const deps = mockDeps();

  const queued = await deps.flow.submit({ text: '', senderId: '1', username: undefined, media: STICKER });

  assert.equal(queued, true);
  const approver = deps.mediaSent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  assert.equal(approver.kind, 'sticker');
  // Карточка со стикером: заголовок + пустая подпись.
  assert.equal(approver.options.caption, `${APPROVAL_HEADER}\n\n`);
});

test('✅ с медиа: медиа уходит в канал с подписью пользователя, карточка правится через editCaption', async () => {
  const deps = mockDeps();

  await deps.flow.submit({ text: 'видео с подписью', senderId: '999', username: 'fan', media: PHOTO });
  const approver = deps.mediaSent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  const [approveBtn] = approver.options.reply_markup.inline_keyboard[0];
  const key = approveBtn.callback_data.slice(APPROVE_PREFIX.length);

  const result = await deps.flow.handleCallback({
    fromId: Number(APPROVER_ID_DEFAULT),
    data: `${APPROVE_PREFIX}${key}`,
  });

  assert.equal(result.action, 'approve');
  assert.deepEqual(result.media, PHOTO);
  assert.equal(result.caption, 'видео с подписью');

  const toChannel = deps.mediaSent.find((s) => s.chatId === '@my_channel');
  assert.ok(toChannel, 'медиа ушло в канал');
  assert.equal(toChannel.kind, 'photo');
  assert.equal(toChannel.options.caption, 'видео с подписью');

  // Вердикт дописан в подпись карточки через editCaption (не editMessage).
  assert.equal(deps.captionEdits.length, 1);
  assert.equal(deps.captionEdits[0].caption, `${approver.options.caption}${DECISION_APPROVED}`);
  assert.equal(deps.edits.length, 0);
});

test('❌ с медиа: канал не получает ничего, вердикт в подпись карточки', async () => {
  const deps = mockDeps();

  await deps.flow.submit({ text: 'фото', senderId: '1', username: undefined, media: PHOTO });
  const approver = deps.mediaSent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  const [, rejectBtn] = approver.options.reply_markup.inline_keyboard[0];
  const key = rejectBtn.callback_data.slice(REJECT_PREFIX.length);

  const result = await deps.flow.handleCallback({
    fromId: Number(APPROVER_ID_DEFAULT),
    data: `${REJECT_PREFIX}${key}`,
  });

  assert.deepEqual(result, { handled: true, action: 'reject' });
  assert.equal(deps.mediaSent.some((s) => s.chatId === '@my_channel'), false);
  assert.equal(deps.captionEdits.length, 1);
  assert.equal(deps.captionEdits[0].caption, `${approver.options.caption}${DECISION_REJECTED}`);
});

test('медиа-карточка: подпись из "&" режется по экранированной длине — карточка+вердикт ≤ 1024', async () => {
  const deps = mockDeps();

  await deps.flow.submit({ text: '&'.repeat(APPROVAL_CAPTION_LIMIT + 100), senderId: '1', username: undefined, media: PHOTO });

  const approver = deps.mediaSent.find((s) => s.chatId === APPROVER_ID_DEFAULT);
  const body = approver.options.caption.slice(APPROVAL_HEADER.length + 2);
  assert.ok(decodeHtml(body).length <= APPROVAL_CAPTION_LIMIT);
  const decoded = decodeHtml(approver.options.caption) + DECISION_APPROVED;
  assert.ok(Array.from(decoded).length <= CAPTION_LIMIT);
});

test('submit с медиа: недоступный модератор — submit возвращает false', async () => {
  const deps = mockDeps({ sendErrorChatIds: new Set([APPROVER_ID_DEFAULT]) });

  const queued = await deps.flow.submit({ text: 'фото', senderId: '1', username: undefined, media: PHOTO });

  assert.equal(queued, false);
  assert.equal(deps.mediaSent.some((s) => s.chatId === '@my_channel'), false);
});
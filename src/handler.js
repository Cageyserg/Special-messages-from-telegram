// Обработка входящих личных сообщений (t20): сообщение уходит на модерацию
// (копия модератору с кнопками ✅/❌ + немедленная копия зеркалу). Напрямую в
// канал ничего не отправляется — публикация выполняется в moderation.js после ✅.
// Команда /start перехватывается до модерации (t28): отправителю приходит
// приветствие, зеркалу — уведомление о новом пользователе. Модератору id и
// юзернеймы отправителей не передаются (требование пользователя m01430).

import { MAX_TEXT_LENGTH, clampText } from './format.js';

// Приветствие для /start (требование пользователя m01378, одобрено). HTML-разметка.
export const START_GREETING =
  '👋 <b>Привет! Это бот для отправки анонимных сообщений.</b>\n\n' +
  'Просто напиши то, что хочешь, — твоё имя останется втайне. ✉️\n\n' +
  'Сообщение попадёт в канал только после проверки модератором.';

// Уведомление о новом пользователе для модератора и зеркала (m01378).
export function formatNewUserNotice({ senderId, username, firstName }) {
  const handle = username ? `@${username}` : 'нет';
  const name = firstName ? firstName : 'нет';
  return `🆕 <b>Новый пользователь</b>\n\nID: <code>${senderId}</code>\nЮзернейм: ${handle}\nИмя: ${name}`;
}

export const ERROR_NOT_TEXT = 'Отправьте текстовое сообщение.';
export const ERROR_MODERATION_FAILED = 'Сообщение не принято: не удалось отправить его на проверку. Попробуйте позже.';
// Подтверждение отправителю (требование пользователя m01321): сообщение принято
// и уйдёт в канал только после одобрения модератором. Отправляется сразу после
// постановки на проверку.
export const NOTICE_RECEIVED = 'Сообщение получено ✅ После прохождения модерации оно будет отправлено в канал.';
// Отдельное сообщение, когда текст пользователя был обрезан (t1#5). Отправляется
// сразу после постановки на проверку: модерация может пройти позже, и ответ
// отправителю в момент публикации уже не дать. Число берётся из MAX_TEXT_LENGTH
// (порог публикации), чтобы текст не расходился с фактическим лимитом.
export const NOTICE_TRUNCATED = `Текст был обрезан до лимита Telegram (${MAX_TEXT_LENGTH} символов).`;

// Зависимости инжектируются, чтобы логику можно было тестировать без Telegram.
// moderation — объект с submit({ text, senderId, username }) (см. src/moderation.js),
// notifyNewUser({ senderId, username, firstName }) — уведомление о /start
// (модератору и зеркалу), reply(text) — ответ отправителю, chatType — тип чата
// апдейта (ctx.chat.type).
export function createMessageHandler({ moderation, notifyNewUser = () => {}, log = console.error }) {
  return async function handle({ chatType, text, senderId, username, firstName, media = null, reply = () => {} }) {
    // Анонимные сообщения принимаются только в личке (t1#4): групповые и канальные
    // сообщения игнорируются полностью, ответа отправителю не будет. Модерация и
    // зеркало тоже получают только личные сообщения — фильтр не изменился.
    if (chatType !== 'private') return null;

    const plain = String(text ?? '').trim();
    // Медиа (фото/видео/стикер и т.п., m01449) принимается и без текста: подпись
    // необязательна. Пустой текст без медиа — ошибка.
    if (!plain && !media) {
      await reply(ERROR_NOT_TEXT);
      return null;
    }

    // /start (в том числе с упоминанием бота) — не сообщение на модерацию:
    // приветствие отправителю + уведомление модератору и зеркалу (m01378).
    if (/^\/start(?:@\w+)?$/i.test(plain)) {
      await reply(START_GREETING);
      await notifyNewUser({ senderId, username, firstName });
      return null;
    }

    let queued = false;
    try {
      queued = await moderation.submit({ text: plain, senderId, username, media });
    } catch (err) {
      log(`Не удалось поставить сообщение на проверку: ${err?.message ?? err}`);
    }

    if (!queued) {
      await reply(ERROR_MODERATION_FAILED);
      return null;
    }

    // Подтверждение «принято, пойдёт в канал после модерации» — сразу (m01321).
    await reply(NOTICE_RECEIVED);

    // Предупреждение об обрезке — только для текста: у медиа подпись режется по
    // своему бюджету 1024 (см. src/media.js), отдельное предупреждение не нужно.
    if (!media && clampText(plain, MAX_TEXT_LENGTH) !== plain) await reply(NOTICE_TRUNCATED);

    return null;
  };
}
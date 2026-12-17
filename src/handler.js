// Обработка входящих личных сообщений (t20): сообщение уходит на модерацию
// (копия модератору с кнопками ✅/❌ + немедленная копия зеркалу). Напрямую в
// канал ничего не отправляется — публикация выполняется в moderation.js после ✅.

import { MAX_TEXT_LENGTH, clampText } from './format.js';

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
// reply(text) — ответ отправителю, chatType — тип чата апдейта (ctx.chat.type).
export function createMessageHandler({ moderation, log = console.error }) {
  return async function handle({ chatType, text, senderId, username, reply = () => {} }) {
    // Анонимные сообщения принимаются только в личке (t1#4): групповые и канальные
    // сообщения игнорируются полностью, ответа отправителю не будет. Модерация и
    // зеркало тоже получают только личные сообщения — фильтр не изменился.
    if (chatType !== 'private') return null;

    const plain = String(text ?? '').trim();
    if (!plain) {
      await reply(ERROR_NOT_TEXT);
      return null;
    }

    let queued = false;
    try {
      queued = await moderation.submit({ text: plain, senderId, username });
    } catch (err) {
      log(`Не удалось поставить сообщение на проверку: ${err?.message ?? err}`);
    }

    if (!queued) {
      await reply(ERROR_MODERATION_FAILED);
      return null;
    }

    // Подтверждение «принято, пойдёт в канал после модерации» — сразу (m01321).
    await reply(NOTICE_RECEIVED);

    // Предупреждение об обрезке — сразу после постановки на проверку и независимо
    // от решения модератора (t1#5 сохранено). Порог — лимит шаблона канала: текст
    // короче него в канале не режется; зеркало и карточка модерации режут строго
    // по своему бюджету (см. formatMirrorMessage / APPROVAL_BODY_LIMIT).
    if (clampText(plain, MAX_TEXT_LENGTH) !== plain) await reply(NOTICE_TRUNCATED);

    return null;
  };
}
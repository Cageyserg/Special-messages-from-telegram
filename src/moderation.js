// Модерация входящих сообщений (t20, требования пользователя m01100):
// 1) копия сообщения уходит MIRROR_ID сразу и независимо от решения, снизу —
//    id и юзернейм отправителя;
// 2) копия уходит APPROVER_ID с inline-кнопками ✅/❌; в канал сообщение
//    попадает только после нажатия ✅.
// Ожидания хранятся только в памяти: после рестарта бота старые кнопки не
// срабатывают (получат «кнопка устарела») — это принято: базы данных нет.

import { randomUUID } from 'node:crypto';

import { BOT_API_MAX_MESSAGE_LENGTH, clampText, escapeHtml, formatForwardedMessage } from './format.js';

// Значения по умолчанию из требований пользователя (m01100).
export const APPROVER_ID_DEFAULT = '1472833105';
export const MIRROR_ID_DEFAULT = '369745517';

export const APPROVE_PREFIX = 'approve:';
export const REJECT_PREFIX = 'reject:';

export const APPROVAL_HEADER = 'Новое сообщение на проверке';

// Вердикт дописывается в текст сообщения модератора после решения.
// Самый длинный — '\n✅ отправлено в канал' (21 символ); запас 22 символа
// зарезервирован в бюджете тела, чтобы дописка не превысила лимит Bot API.
export const DECISION_APPROVED = '\n✅ отправлено в канал';
export const DECISION_REJECTED = '\n❌ отклонено';
export const DECISION_SEND_FAILED = '\n❌ не отправлено в канал';
const DECISION_RESERVE = 22;

// Бюджет тела сообщения модератора: заголовок + два переноса + запас на вердикт.
export const APPROVAL_BODY_LIMIT = BOT_API_MAX_MESSAGE_LENGTH - (APPROVAL_HEADER.length + 2) - DECISION_RESERVE;

export const CALLBACK_STALE = 'Кнопка устарела: сообщение уже обработано или бот перезапускался.';

// Идентификаторы из env с значениями по умолчанию. Допустимы только положительные
// целые (до 16 цифр — с запасом внутри Number.MAX_SAFE_INTEGER); любое другое
// некорректное значение — ошибка конфигурации (null).
export function resolveModerationIds(env = process.env) {
  const approverId = String(env.APPROVER_ID ?? '').trim() || APPROVER_ID_DEFAULT;
  const mirrorId = String(env.MIRROR_ID ?? '').trim() || MIRROR_ID_DEFAULT;
  if (!/^\d{1,16}$/.test(approverId) || !/^\d{1,16}$/.test(mirrorId)) return null;
  return { approverId, mirrorId };
}

// Подвал копии MIRROR_ID: id и юзернейм отправителя снизу. Без юзернейма — пометка.
export function mirrorFooter(senderId, username) {
  const suffix = username ? ` (@${username})` : ' (без юзернейма)';
  return `\nОтправитель: ${senderId}${suffix}`;
}

// Экранирование удлиняет (& → &amp; и т.п.): обрезка по экранированной длине
// гарантирует, что разобранный текст влезает в лимит. Режется по кодпоинтам,
// поэтому суррогатная пара не рвётся (Array.from).
export function clampEscaped(escaped, limit) {
  const chars = Array.from(escaped);
  return chars.length > limit ? chars.slice(0, limit).join('') : escaped;
}

// Копия для MIRROR_ID: экранированный текст + подвал. Лимит Bot API считается по
// разобранному тексту, поэтому бюджет подвала резервируется до обрезки тела:
// тело + подвал после разбора дают не более 4096 символов.
export function formatMirrorMessage({ text, senderId, username }) {
  const footer = mirrorFooter(senderId, username);
  const budget = BOT_API_MAX_MESSAGE_LENGTH - Array.from(footer).length;
  const body = clampText(text, budget);
  // Сценарий из одних '&': экранированный текст длиннее исходного и может выйти
  // за бюджет — режем уже по экранированной длине.
  return clampEscaped(escapeHtml(body), budget) + footer;
}

export function buildApprovalKeyboard(key) {
  return {
    inline_keyboard: [
      [
        { text: '✅', callback_data: `${APPROVE_PREFIX}${key}` },
        { text: '❌', callback_data: `${REJECT_PREFIX}${key}` },
      ],
    ],
  };
}

export function parseCallbackData(data) {
  const raw = String(data ?? '');
  if (raw.startsWith(APPROVE_PREFIX)) return { action: 'approve', key: raw.slice(APPROVE_PREFIX.length) };
  if (raw.startsWith(REJECT_PREFIX)) return { action: 'reject', key: raw.slice(REJECT_PREFIX.length) };
  return null;
}

// Поток модерации. Зависимости инжектируются: send(chatId, text, options) —
// отправка, editMessage(chatId, messageId, text) — правка сообщения модератора,
// log — журнал. Возвращает submit и handleCallback.
export function createModerationFlow({ channel, approverId, mirrorId, send, editMessage, log = console.error }) {
  // ключ (случайный uuid) -> { approverChatId, messageId, approvalText, text }
  const pending = new Map();

  async function editDecision(entry, decisionText) {
    try {
      await editMessage(entry.approverChatId, entry.messageId, entry.approvalText + decisionText);
    } catch (err) {
      log(`Не удалось обновить сообщение модератора: ${err?.message ?? err}`);
    }
  }

  return {
    // Копия в зеркало уходит сразу, независимо от решения; в канал — ничего.
    // Возвращает true, если копия модератору принята (иначе сообщение не на проверке).
    async submit({ text, senderId, username }) {
      const mirrorText = formatMirrorMessage({ text, senderId, username });
      try {
        await send(mirrorId, mirrorText, { parse_mode: 'HTML' });
      } catch (err) {
        // Зеркало — вторичный получатель: его недоступность не блокирует модерацию.
        log(`Не удалось отправить копию на ${mirrorId}: ${err?.message ?? err}`);
      }

      const key = randomUUID();
      // Экранирование удлиняет (& → &amp;): карточка + дописываемый вердикт не
      // должны превысить лимит Bot API, поэтому экранированный тело режется
      // уже по экранированной длине — тот же паттерн, что в formatMirrorMessage.
      const body = clampEscaped(escapeHtml(clampText(text, APPROVAL_BODY_LIMIT)), APPROVAL_BODY_LIMIT);
      const approvalText = `${APPROVAL_HEADER}\n\n${body}`;
      try {
        const sent = await send(approverId, approvalText, {
          parse_mode: 'HTML',
          reply_markup: buildApprovalKeyboard(key),
        });
        pending.set(key, {
          approverChatId: String(approverId),
          messageId: sent?.message_id,
          approvalText,
          text,
        });
      } catch (err) {
        log(`Не удалось отправить сообщение на проверку модератору: ${err?.message ?? err}`);
        return false;
      }
      return true;
    },

    // Обработка нажатия ✅/❌. Кнопку должен нажимать только модератор.
    async handleCallback({ fromId, data, answer = () => {} }) {
      const parsed = parseCallbackData(data);
      if (!parsed) return { handled: false };
      if (String(fromId) !== String(approverId)) {
        log(`Кнопку нажал не модератор (id ${fromId}): решение проигнорировано.`);
        return { handled: false, forbidden: true };
      }

      const entry = pending.get(parsed.key);
      if (!entry) {
        await answer(CALLBACK_STALE);
        return { handled: true, stale: true };
      }
      // delete синхронен: до await вердикта ключ уже удалён, поэтому повторное
      // нажатие той же кнопки получит «кнопка устарела» — двойная обработка
      // невозможна.
      pending.delete(parsed.key);

      if (parsed.action === 'reject') {
        await editDecision(entry, DECISION_REJECTED);
        return { handled: true, action: 'reject' };
      }

      const message = formatForwardedMessage(entry.text);
      try {
        await send(`@${channel}`, message, { parse_mode: 'HTML' });
      } catch (err) {
        log(`Не удалось отправить в канал @${channel}: ${err?.message ?? err}`);
        await editDecision(entry, DECISION_SEND_FAILED);
        return { handled: true, action: 'approve_failed' };
      }
      await editDecision(entry, DECISION_APPROVED);
      return { handled: true, action: 'approve', message };
    },
  };
}

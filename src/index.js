import { Bot, GrammyError, HttpError } from 'grammy';

import { loadDotEnv, requiredEnv } from './env.js';
import { startKeepAliveServer, closeKeepAliveServer } from './http.js';
import { createMessageHandler, formatNewUserNotice } from './handler.js';
import { extractMedia } from './media.js';
import { resolveChannelName } from './channel.js';
import { createModerationFlow, resolveModerationIds } from './moderation.js';

loadDotEnv();

let server = null;

async function main() {
  const token = requiredEnv('BOT_TOKEN');
  const channel = resolveChannelName();
  if (!channel) {
    throw new Error('Переменная окружения CHANNEL_USERNAME не задана или имя канала некорректно (см. .env.example).');
  }
  const moderationIds = resolveModerationIds();
  if (!moderationIds) {
    throw new Error('APPROVER_ID или MIRROR_ID некорректны: ожидается положительное целое Telegram id (см. .env.example).');
  }
  const { approverId, mirrorId } = moderationIds;
  const port = Number(process.env.PORT) || 3000;

  // HTTP keep-alive поднимается до старта опроса: UptimeRobot получает 200, пока бот
  // только начинает long polling.
  server = startKeepAliveServer(port);

  const bot = new Bot(token);

  const send = (chatId, text, options) => bot.api.sendMessage(chatId, text, options);
  // Правка карточки модератора намеренно без parse_mode/reply_markup: после
  // решения кнопки должны стать инертными, а текст вердикта — обычным. При
  // переданном parse_mode Telegram сохранил бы HTML-разбор исходной карточки.
  const editMessage = (chatId, messageId, text) => bot.api.editMessageText(chatId, messageId, text);
  // Правка подписи медиа-карточки (вердикт модератора дописывается в подпись).
  const editCaption = (chatId, messageId, caption) => bot.api.editMessageCaption(chatId, messageId, { caption });

  // Отправка медиа по типу (m01449). Подпись в Bot API поддерживают фото, видео,
  // анимация и аудио; у стикеров, голосовых, документов и видео-кружжек подписи
  // нет — caption отбрасывается, чтобы не слать лишний параметр.
  const sendMedia = (chatId, kind, fileId, options = {}) => {
    const { caption, ...rest } = options;
    switch (kind) {
      case 'photo': return bot.api.sendPhoto(chatId, fileId, { caption, ...rest });
      case 'video': return bot.api.sendVideo(chatId, fileId, { caption, ...rest });
      case 'animation': return bot.api.sendAnimation(chatId, fileId, { caption, ...rest });
      case 'audio': return bot.api.sendAudio(chatId, fileId, { caption, ...rest });
      case 'voice': return bot.api.sendVoice(chatId, fileId, rest);
      case 'document': return bot.api.sendDocument(chatId, fileId, rest);
      case 'video_note': return bot.api.sendVideoNote(chatId, fileId, rest);
      case 'sticker': return bot.api.sendSticker(chatId, fileId, rest);
      default: throw new Error(`Неизвестный тип медиа: ${kind}`);
    }
  };

  const moderation = createModerationFlow({
    channel,
    approverId,
    mirrorId,
    send,
    sendMedia,
    editMessage,
    editCaption,
  });

  const handle = createMessageHandler({
    moderation,
    // /start: уведомление о новом пользователе уходит ТОЛЬКО зеркалу (m01378,
    // уточнение m01430: модератору id и юзернеймы отправителей не передаются ни
    // при каких обстоятельствах). Сбой уведомления не блокирует приветствие.
    notifyNewUser: async ({ senderId, username, firstName }) => {
      const notice = formatNewUserNotice({ senderId, username, firstName });
      try {
        await send(mirrorId, notice, { parse_mode: 'HTML' });
      } catch (err) {
        console.error(`Не удалось отправить уведомление о новом пользователе на ${mirrorId}: ${err?.message ?? err}`);
      }
    },
  });

  // Только личные сообщения (t1#4): групповые и канальные апдейты игнорируются.
  // channel_post (публикации канала, который бот админит) не обрабатывается —
  // бот начал бы пересылать сам себе. Медиа (фото/видео/стикеры и т.п., m01449)
  // извлекаются и проходят через тот же поток модерации, что и текст.
  bot.on('message', (ctx) =>
    handle({
      chatType: ctx.chat?.type,
      text: ctx.message?.text ?? ctx.message?.caption,
      senderId: ctx.from?.id,
      username: ctx.from?.username,
      firstName: ctx.from?.first_name,
      media: extractMedia(ctx.message),
      reply: (text) => ctx.reply(text, { parse_mode: 'HTML' }),
    }),
  );

  // Кнопки ✅/❌ у карточки модератора (t20).
  bot.on('callback_query:data', (ctx) =>
    moderation.handleCallback({
      fromId: ctx.from?.id,
      data: ctx.callbackQuery?.data,
      answer: () => ctx.answerCallbackQuery().catch(() => {}),
    }),
  );

  bot.catch((err) => {
    const reason = err.error instanceof GrammyError || err.error instanceof HttpError ? err.error.message : err.error;
    console.error(`Ошибка обработки апдейта #${err.ctx?.updateId}: ${reason}`);
  });

  console.log(`Канал: @${channel}; модератор: ${approverId}; зеркало: ${mirrorId}`);

  async function shutdown(signal) {
    console.log(`Получен ${signal}, останавливаю бота.`);
    try {
      await bot.stop();
    } catch (err) {
      console.error(`Не удалось остановить бота: ${err?.message ?? err}`);
    }
    await closeKeepAliveServer(server).catch((err) => console.error(`Не удалось закрыть HTTP: ${err?.message ?? err}`));
    process.exit(0);
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // Долгий опрос (long polling) — вебхук и внешний cron не нужны.
  await bot.start();
}

main().catch(async (err) => {
  console.error(`Бот не запущен: ${err?.message ?? err}`);
  if (server) await closeKeepAliveServer(server).catch(() => {});
  process.exit(1);
});
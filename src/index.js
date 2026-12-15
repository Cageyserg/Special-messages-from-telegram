import { Bot, GrammyError, HttpError } from 'grammy';
import { MongoClient } from 'mongodb';

import { loadDotEnv, requiredEnv } from './env.js';
import { startKeepAliveServer } from './http.js';
import { createMessageHandler } from './handler.js';
import { CHANNEL_COLLECTION, getChannelUsername } from './channel.js';
import { USERS_COLLECTION } from './users.js';

loadDotEnv();

let server = null;

async function main() {
  const token = requiredEnv('BOT_TOKEN');
  const mongoUri = requiredEnv('MONGODB_URI');
  const port = Number(process.env.PORT) || 3000;

  // Сначала HTTP keep-alive: UptimeRobot отвечает даже пока MongoDB недоступна.
  server = startKeepAliveServer(port);

  const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 10000 });
  await client.connect();

  // Имя базы берётся из MONGODB_URI; если его нет в URI, MongoDB использует test.
  const db = client.db();
  const users = db.collection(USERS_COLLECTION);
  const channelCollection = db.collection(CHANNEL_COLLECTION);

  const bot = new Bot(token);

  const handle = createMessageHandler({
    users,
    channel: () => getChannelUsername(channelCollection),
    send: (chatId, text, options) => bot.api.sendMessage(chatId, text, options),
  });

  // Только обычные сообщения: channel_post (публикации канала, который бот админит)
  // пересылать нельзя — бот начал бы пересылать сам себе.
  bot.on('message', (ctx) =>
    handle({
      chatId: ctx.chat?.id,
      from: ctx.from,
      text: ctx.message?.text,
      reply: (text) => ctx.reply(text),
    }),
  );

  bot.catch((err) => {
    const reason = err.error instanceof GrammyError || err.error instanceof HttpError ? err.error.message : err.error;
    console.error(`Ошибка обработки апдейта #${err.ctx?.updateId}: ${reason}`);
  });

  const channelName = await getChannelUsername(channelCollection);
  console.log(
    channelName
      ? `Канал: @${channelName}`
      : 'Канал не настроен — сообщения будут отклоняться. Задайте его через scripts/set-channel.js.',
  );

  async function shutdown(signal) {
    console.log(`Получен ${signal}, останавливаю бота.`);
    try {
      await bot.stop();
    } catch (err) {
      console.error(`Не удалось остановить бота: ${err?.message ?? err}`);
    }
    server.close();
    await client.close().catch((err) => console.error(`Не удалось закрыть MongoDB: ${err?.message ?? err}`));
    process.exit(0);
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // Долгий опрос (long polling) — вебхук и внешний cron не нужны.
  await bot.start();
}

main().catch(async (err) => {
  console.error(`Бот не запущен: ${err?.message ?? err}`);
  if (server) server.close();
  process.exit(1);
});

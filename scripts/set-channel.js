#!/usr/bin/env node
// Единственный способ задать канал: вставить или обновить документ в коллекции `channel`.
// Пример: node scripts/set-channel.js my_channel
// Без аргумента — показать текущий канал.

import { MongoClient } from 'mongodb';
import { loadDotEnv, requiredEnv } from '../src/env.js';
import { CHANNEL_COLLECTION, getChannelUsername, setChannelUsername } from '../src/channel.js';

loadDotEnv();

async function main() {
  const mongoUri = requiredEnv('MONGODB_URI');
  const arg = process.argv[2];

  const client = new MongoClient(mongoUri);
  try {
    await client.connect();
    const channelCollection = client.db().collection(CHANNEL_COLLECTION);

    if (!arg) {
      const current = await getChannelUsername(channelCollection);
      console.log(current ? `Текущий канал: @${current}` : 'Канал не настроен.');
      return;
    }

    const username = await setChannelUsername(channelCollection, arg);
    if (!username) {
      console.error('Не удалось понять имя канала. Пример: node scripts/set-channel.js my_channel');
      process.exitCode = 1;
      return;
    }

    console.log(`Канал записан: @${username}`);
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(`set-channel: ${err?.message ?? err}`);
  process.exitCode = 1;
});

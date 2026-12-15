// Канал определяется ТОЛЬКО документом в MongoDB.
// Регистрационных и настроечных команд у бота нет — канал записывает scripts/set-channel.js.

export const CHANNEL_COLLECTION = 'channel';

export function normalizeUsername(raw) {
  const name = String(raw ?? '').trim().replace(/^@+/, '');
  return name ? name.toLowerCase() : null;
}

// Чтение канала. Никаких записей отсюда не производится.
export async function getChannelUsername(collection) {
  const doc = await collection.findOne({});
  return normalizeUsername(doc?.username);
}

// Used only by scripts/set-channel.js.
export async function setChannelUsername(collection, raw, now = new Date()) {
  const username = normalizeUsername(raw);
  if (!username) return null;

  await collection.updateOne(
    { username },
    { $set: { username }, $setOnInsert: { created_at: now } },
    { upsert: true },
  );

  return username;
}

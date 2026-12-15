// Коллекция пользователей: id, username, first_seen, last_seen, message_count.

export const USERS_COLLECTION = 'users';

export async function upsertUser(collection, { telegramId, username, now = new Date() }) {
  const doc = await collection.findOneAndUpdate(
    { telegram_id: telegramId },
    {
      $set: { username: username ?? null, last_seen: now },
      $setOnInsert: { first_seen: now },
      $inc: { message_count: 1 },
    },
    { upsert: true, returnDocument: 'after' },
  );

  return doc;
}

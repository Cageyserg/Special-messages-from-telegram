import test from 'node:test';
import assert from 'node:assert/strict';

import { USERS_COLLECTION, upsertUser } from '../src/users.js';

// Мок коллекции: сохраняет filter/update/options и умеет «вставлять» документ.
function mockCollection(existing = null) {
  const calls = [];
  let doc = existing;
  return {
    calls,
    async findOneAndUpdate(filter, update, options) {
      calls.push({ filter, update, options });
      if (!doc) {
        // В MongoDB при upsert в документ попадают поля фильтра и $setOnInsert.
        doc = { _id: 'new', ...filter, ...update.$setOnInsert, ...update.$set, message_count: update.$inc.message_count };
      } else {
        doc = { ...doc, ...update.$set, message_count: doc.message_count + update.$inc.message_count };
      }
      return doc;
    },
  };
}

test('имя коллекции пользователей', () => {
  assert.equal(USERS_COLLECTION, 'users');
});

test('новый отправитель создаётся с first_seen, last_seen и message_count', async () => {
  const collection = mockCollection(null);
  const now = new Date('2026-01-01T00:00:00.000Z');

  const doc = await upsertUser(collection, { telegramId: 42, username: 'fan', now });

  assert.equal(collection.calls[0].filter.telegram_id, 42);
  assert.equal(collection.calls[0].options.upsert, true);
  assert.deepEqual(collection.calls[0].update.$set, { username: 'fan', last_seen: now });
  assert.deepEqual(collection.calls[0].update.$setOnInsert, { first_seen: now });
  assert.equal(collection.calls[0].update.$inc.message_count, 1);

  assert.equal(doc.telegram_id, 42);
  assert.equal(doc.username, 'fan');
  assert.equal(doc.first_seen, now);
  assert.equal(doc.last_seen, now);
  assert.equal(doc.message_count, 1);
});

test('существующий отправитель обновляется, first_seen не меняется', async () => {
  const collection = mockCollection({
    _id: 'x',
    telegram_id: 42,
    username: 'fan',
    first_seen: new Date('2025-12-01T00:00:00.000Z'),
    last_seen: new Date('2025-12-20T00:00:00.000Z'),
    message_count: 3,
  });
  const now = new Date('2026-01-05T00:00:00.000Z');

  const doc = await upsertUser(collection, { telegramId: 42, username: 'fan', now });

  assert.equal(doc.first_seen.getTime(), new Date('2025-12-01T00:00:00.000Z').getTime());
  assert.equal(doc.last_seen, now);
  assert.equal(doc.message_count, 4);
});

test('отправитель без username сохраняется с null', async () => {
  const collection = mockCollection(null);
  const now = new Date('2026-01-01T00:00:00.000Z');

  const doc = await upsertUser(collection, { telegramId: 7, now });
  assert.equal(doc.username, null);
  assert.equal(doc.telegram_id, 7);
});

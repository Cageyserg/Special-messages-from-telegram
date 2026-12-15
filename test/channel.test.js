import test from 'node:test';
import assert from 'node:assert/strict';

import { CHANNEL_COLLECTION, getChannelUsername, normalizeUsername, setChannelUsername } from '../src/channel.js';

// Канал читается только из MongoDB; запись делает scripts/set-channel.js.
function mockCollection(doc) {
  const calls = [];
  return {
    calls,
    async findOne(filter) {
      calls.push({ method: 'findOne', filter });
      return doc;
    },
    updateOne(filter, update, options) {
      calls.push({ method: 'updateOne', filter, update, options });
      return { acknowledged: true, upsertedId: doc ? null : { id: 'new' } };
    },
  };
}

test('имя коллекции канала', () => {
  assert.equal(CHANNEL_COLLECTION, 'channel');
});

test('normalizeUsername приводит имя к каноническому виду', () => {
  assert.equal(normalizeUsername('@My_Channel'), 'my_channel');
  assert.equal(normalizeUsername(' my_channel '), 'my_channel');
  assert.equal(normalizeUsername('my_channel'), 'my_channel');
  assert.equal(normalizeUsername('@@my_channel'), 'my_channel');
  assert.equal(normalizeUsername(''), null);
  assert.equal(normalizeUsername(null), null);
  assert.equal(normalizeUsername(undefined), null);
});

test('канал читается документом из MongoDB', async () => {
  const collection = mockCollection({ _id: 'x', username: 'My_Channel' });
  assert.equal(await getChannelUsername(collection), 'my_channel');
  assert.deepEqual(collection.calls, [{ method: 'findOne', filter: {} }]);
});

test('без документа канала — null', async () => {
  const collection = mockCollection(null);
  assert.equal(await getChannelUsername(collection), null);
});

test('чтение канала ничего не пишет', async () => {
  const collection = mockCollection({ username: 'my_channel' });
  collection.updateOne = () => {
    throw new Error('читатель канала не должен писать в коллекцию');
  };
  assert.equal(await getChannelUsername(collection), 'my_channel');
  assert.deepEqual(collection.calls, [{ method: 'findOne', filter: {} }]);
});

test('set-channel.js записывает документ канала (upsert)', async () => {
  const collection = mockCollection(null);
  const username = await setChannelUsername(collection, '@My_Channel');

  assert.equal(username, 'my_channel');
  assert.equal(collection.calls[0].method, 'updateOne');
  assert.deepEqual(collection.calls[0].filter, { username: 'my_channel' });
  assert.equal(collection.calls[0].options.upsert, true);
  assert.equal(collection.calls[0].update.$set.username, 'my_channel');
});

test('пустое имя канала не записывается', async () => {
  const collection = mockCollection(null);
  assert.equal(await setChannelUsername(collection, '   '), null);
  assert.equal(collection.calls.length, 0);
});

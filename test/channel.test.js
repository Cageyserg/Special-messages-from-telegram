import test from 'node:test';
import assert from 'node:assert/strict';

import { CHANNEL_NAME_PATTERN, normalizeChannelName, resolveChannelName } from '../src/channel.js';

test("normalizeChannelName: имя без '@' и в нижнем регистре", () => {
  assert.equal(normalizeChannelName('@My_Channel'), 'my_channel');
  assert.equal(normalizeChannelName(' my_channel '), 'my_channel');
  assert.equal(normalizeChannelName('my_channel'), 'my_channel');
  assert.equal(normalizeChannelName('@@my_channel'), 'my_channel');
  assert.equal(normalizeChannelName(''), null);
  assert.equal(normalizeChannelName(null), null);
  assert.equal(normalizeChannelName(undefined), null);
});

test('resolveChannelName: канал берётся только из CHANNEL_USERNAME', () => {
  assert.equal(resolveChannelName({ CHANNEL_USERNAME: '@My_Channel' }), 'my_channel');
  assert.equal(resolveChannelName({ CHANNEL_USERNAME: '  kanal  ' }), 'kanal');
});

test('resolveChannelName: пустое или некорректное имя — null', () => {
  assert.equal(resolveChannelName({}), null);
  assert.equal(resolveChannelName({ CHANNEL_USERNAME: '   ' }), null);
  assert.equal(resolveChannelName({ CHANNEL_USERNAME: '@' }), null);
  // Публичные имена Telegram: минимум 5 символов, только латиница, цифры и '_'.
  assert.equal(resolveChannelName({ CHANNEL_USERNAME: 'abcd' }), null);
  assert.equal(resolveChannelName({ CHANNEL_USERNAME: 'a-b' }), null);
  assert.equal(resolveChannelName({ CHANNEL_USERNAME: 'м_канал' }), null);
  assert.equal(resolveChannelName({ CHANNEL_USERNAME: 'a'.repeat(33) }), null);
});

test('CHANNEL_NAME_PATTERN принимает корректные имена 5–32 символов', () => {
  assert.ok(CHANNEL_NAME_PATTERN.test('kanal'));
  assert.ok(CHANNEL_NAME_PATTERN.test('a'.repeat(32)));
  assert.ok(CHANNEL_NAME_PATTERN.test('My_Channel_2'));
  assert.ok(!CHANNEL_NAME_PATTERN.test('abcd'));
  assert.ok(!CHANNEL_NAME_PATTERN.test('a'.repeat(33)));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

import { closeKeepAliveServer, createKeepAliveHandler, startKeepAliveServer } from '../src/http.js';

function mockRes() {
  return {
    status: null,
    headers: null,
    body: '',
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

test('GET отвечает 200', () => {
  const res = mockRes();
  createKeepAliveHandler()({ method: 'GET', url: '/' }, res);

  assert.equal(res.status, 200);
  assert.equal(res.body, 'OK\n');
  assert.equal(res.headers['Content-Type'], 'text/plain; charset=utf-8');
  assert.equal(res.headers.Connection, 'keep-alive');
});

test('любой путь GET отвечает 200 — UptimeRobot ходит по корню', () => {
  const res = mockRes();
  createKeepAliveHandler()({ method: 'GET', url: '/health' }, res);
  assert.equal(res.status, 200);
});

test('не-GET отвечает 405', () => {
  const res = mockRes();
  createKeepAliveHandler()({ method: 'POST', url: '/' }, res);
  assert.equal(res.status, 405);
  assert.equal(res.headers.Allow, 'GET');
});

test('сервер на PORT отвечает 200 и держит соединение (keep-alive)', async () => {
  const server = startKeepAliveServer(0, () => {});
  await once(server, 'listening');
  const port = server.address().port;
  const agent = new http.Agent({ keepAlive: true });

  const get = (method, path) =>
    new Promise((resolve, reject) => {
      const req = http.request({ port, method, path, agent }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode, body, socket: res.socket }));
      });
      req.on('error', reject);
      req.end();
    });

  try {
    const first = await get('GET', '/');
    const second = await get('GET', '/');

    assert.equal(first.status, 200);
    assert.equal(first.body, 'OK\n');
    assert.equal(second.status, 200);
    assert.equal(second.socket, first.socket, 'второй запрос пошёл по тому же keep-alive соединению');

    const post = await get('POST', '/');
    assert.equal(post.status, 405);
  } finally {
    agent.destroy();
    server.close();
  }
});

test('без аргументов сервер слушает PORT', async () => {
  const previous = process.env.PORT;
  process.env.PORT = '40017';
  const server = startKeepAliveServer(undefined, () => {});
  try {
    await once(server, 'listening');
    assert.equal(server.address().port, 40017);
  } finally {
    await closeKeepAliveServer(server);
    if (previous === undefined) delete process.env.PORT;
    else process.env.PORT = previous;
  }
});

test('ошибка порта завершает процесс кодом 1 — Render перезапустит сервис (f6)', async () => {
  const first = startKeepAliveServer(0, () => {});
  await once(first, 'listening');
  const port = first.address().port;

  const log = [];
  const exits = [];
  const second = startKeepAliveServer(port, (msg) => log.push(msg), (code) => exits.push(code));
  await once(second, 'error');

  assert.deepEqual(exits, [1]);
  assert.match(log[0], /HTTP keep-alive/);

  await closeKeepAliveServer(first);
});

test('close ожидает фактического закрытия сервера (f6)', async () => {
  const server = startKeepAliveServer(0, () => {});
  await once(server, 'listening');

  await closeKeepAliveServer(server);
  assert.equal(server.listening, false);

  // Повторное закрытие сообщает об этом ошибкой — остановка перехватывает её и не падает.
  await assert.rejects(() => closeKeepAliveServer(server), /not running/i);
});

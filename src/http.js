import http from 'node:http';

// Ответ на GET нужен, чтобы Render не засыпал: UptimeRobot пингует этот эндпоинт.
export function createKeepAliveHandler() {
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET' });
      res.end('Method Not Allowed\n');
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Connection': 'keep-alive',
    });
    res.end('OK\n');
  };
}

export function startKeepAliveServer(port = Number(process.env.PORT) || 3000, log = console.log, exit = process.exit) {
  const server = http.createServer(createKeepAliveHandler());

  server.listen(port, () => log(`HTTP keep-alive слушает порт ${port}`));
  // Ошибка сервера (порт занят, права на прослушивание) — процесс завершается с кодом 1,
  // иначе Render считает сервис живым, но без HTTP. `exit` инжектируется для тестов.
  server.on('error', (err) => {
    log(`HTTP keep-alive: ${err.message}`);
    exit(1);
  });

  return server;
}

// server.close как promise, чтобы остановка ждала фактического закрытия соединений.
export function closeKeepAliveServer(server) {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

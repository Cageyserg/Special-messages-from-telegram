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

export function startKeepAliveServer(port = Number(process.env.PORT) || 3000, log = console.log) {
  const server = http.createServer(createKeepAliveHandler());

  server.listen(port, () => log(`HTTP keep-alive слушает порт ${port}`));
  server.on('error', (err) => log(`HTTP keep-alive: ${err.message}`));

  return server;
}

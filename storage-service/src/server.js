// Модуль хранения версий: HTTP-сервер и маршрутизация
import http from 'node:http';
import crypto from 'node:crypto';
import { openDb } from './db.js';
import { FileStore } from './files.js';
import { createRoutes } from './routes.js';
import { sendError } from './http.js';

const ROUTES = [
  ['POST',   /^\/storage\/v1\/documents\/(\d+)\/lock$/, 'lock'],
  ['DELETE', /^\/storage\/v1\/documents\/(\d+)\/lock$/, 'unlock'],
  ['GET',    /^\/storage\/v1\/documents\/(\d+)\/lock$/, 'lockState'],
  ['POST',   /^\/storage\/v1\/documents\/(\d+)\/versions$/, 'upload'],
  ['GET',    /^\/storage\/v1\/documents\/(\d+)\/versions$/, 'history'],
  ['GET',    /^\/storage\/v1\/documents\/(\d+)\/versions\/(\d+)\/content$/, 'content'],
  ['POST',   /^\/storage\/v1\/documents\/(\d+)\/versions\/(\d+)\/freeze$/, 'freeze'],
];

export function createStorageServer({ dataDir, serviceToken }) {
  const db = openDb(dataDir);
  const files = new FileStore(dataDir);
  const routes = createRoutes({ db, files });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);

    if (url.pathname === '/storage/v1/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('ok');
    }
    // ФТ-09, запросы принимаются только от модуля документооборота
    if (req.headers.authorization !== `Bearer ${serviceToken}`) {
      return sendError(res, 401, 'UNAUTHORIZED', 'Отсутствует или недействителен сервисный токен');
    }
    const userId = Number(req.headers['x-user-id']);
    if (!userId) return sendError(res, 400, 'NO_USER', 'Не передан заголовок X-User-Id');
    const ctx = {
      requestId,
      userId,
      userLogin: decodeURIComponent(req.headers['x-user-login'] || String(userId)),
    };

    for (const [method, re, name] of ROUTES) {
      const m = url.pathname.match(re);
      if (m && req.method === method) {
        try {
          return await routes[name](req, res, ctx, Number(m[1]), m[2] ? Number(m[2]) : undefined);
        } catch (err) {
          console.error(`[storage] ${requestId}`, err);
          if (err.status === 400) return sendError(res, 400, 'TOO_LARGE', 'Размер файла больше 50 МБ');
          return sendError(res, 500, 'INTERNAL', 'Внутренняя ошибка модуля хранения');
        }
      }
    }
    sendError(res, 404, 'NOT_FOUND', 'Адрес не найден');
  });
  server.on('close', () => db.close());
  return server;
}

// Запуск как самостоятельного сервиса
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.STORAGE_PORT || 4002);
  const server = createStorageServer({
    dataDir: process.env.STORAGE_DATA_DIR || './data/storage',
    serviceToken: process.env.SERVICE_TOKEN || 'dev-service-token',
  });
  server.listen(port, () => console.log(`Модуль хранения версий запущен на порту ${port}`));
}

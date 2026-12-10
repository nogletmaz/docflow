// Модуль документооборота: HTTP-сервер, маршрутизация и выдача веб-интерфейса
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openDb } from './db.js';
import { createAuth } from './auth.js';
import { createRoutes } from './routes.js';
import { StorageClient } from './storageClient.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

function sendJson(res, status, body) {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length });
  res.end(data);
}

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

async function readForm(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return new Request('http://local/', {
    method: 'POST',
    headers: { 'content-type': req.headers['content-type'] || '' },
    body: Buffer.concat(chunks),
  }).formData();
}

function serveStatic(res, webDir, pathname) {
  const safe = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let file = path.join(webDir, safe);
  if (!file.startsWith(webDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(webDir, 'index.html');
  }
  if (!fs.existsSync(file)) {
    res.writeHead(404);
    return res.end('Веб-интерфейс не собран, выполните npm run build');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

export function createDocflowServer({ dataDir, storageUrl, serviceToken, webDir, storageOptions = {} }) {
  const db = openDb(dataDir);
  const auth = createAuth(db);
  const storage = new StorageClient({ baseUrl: storageUrl, token: serviceToken, ...storageOptions });
  const api = createRoutes({ db, storage });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);

    if (!p.startsWith('/api/')) return serveStatic(res, webDir, p);

    try {
      if (p === '/api/v1/login' && req.method === 'POST') {
        const body = await readJson(req);
        const result = auth.login(body.login, body.password);
        if (!result) return sendJson(res, 401, { code: 'BAD_LOGIN', message: 'Неверный логин или пароль' });
        return sendJson(res, 200, result);
      }
      const user = auth.userByToken(req.headers.authorization);
      if (!user) return sendJson(res, 401, { code: 'UNAUTHORIZED', message: 'Требуется вход в систему' });

      if (p === '/api/v1/logout' && req.method === 'POST') { auth.logout(req.headers.authorization); return sendJson(res, 200, { ok: true }); }
      if (p === '/api/v1/me') return sendJson(res, 200, user);
      if (p === '/api/v1/users') return sendJson(res, 200, api.users());
      if (p === '/api/v1/documents' && req.method === 'GET') return sendJson(res, 200, api.list(user));
      if (p === '/api/v1/documents' && req.method === 'POST') return sendJson(res, 201, api.create(user, await readJson(req)));

      let m = p.match(/^\/api\/v1\/documents\/(\d+)(\/.*)?$/);
      if (m) {
        const id = Number(m[1]);
        const sub = m[2] || '';
        if (sub === '' && req.method === 'GET') return sendJson(res, 200, await api.card(user, id, requestId));
        if (sub === '/edit' && req.method === 'POST') return sendJson(res, 200, await api.edit(user, id, requestId));
        if (sub === '/edit' && req.method === 'DELETE') return sendJson(res, 200, await api.cancelEdit(user, id, requestId));
        if (sub === '/versions' && req.method === 'GET') return sendJson(res, 200, await api.history(user, id, requestId));
        if (sub === '/versions' && req.method === 'POST') {
          const r = await api.upload(user, id, await readForm(req), req.headers['idempotency-key'], requestId);
          return sendJson(res, r.status, r.version);
        }
        if (sub === '/submit' && req.method === 'POST') return sendJson(res, 200, await api.submit(user, id, requestId));
        if (sub === '/decision' && req.method === 'POST') return sendJson(res, 200, api.decide(user, id, await readJson(req)));
        if (sub === '/approve' && req.method === 'POST') return sendJson(res, 200, await api.approve(user, id, requestId));
        m = sub.match(/^\/versions\/(\d+)\/content$/);
        if (m && req.method === 'GET') {
          const r = await api.content(user, id, Number(m[1]), requestId);
          const buf = Buffer.from(await r.arrayBuffer());
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': buf.length,
            'Content-Disposition': r.headers.get('content-disposition'),
          });
          return res.end(buf);
        }
      }
      sendJson(res, 404, { code: 'NOT_FOUND', message: 'Адрес не найден' });
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500 && status !== 503) console.error(`[docflow] ${requestId}`, err);
      sendJson(res, status, { code: err.code || 'INTERNAL', message: status === 500 ? 'Внутренняя ошибка сервера' : err.message });
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.DOCFLOW_PORT || 4001);
  const server = createDocflowServer({
    dataDir: process.env.DOCFLOW_DATA_DIR || './data/docflow',
    storageUrl: process.env.STORAGE_URL || 'http://localhost:4002',
    serviceToken: process.env.SERVICE_TOKEN || 'dev-service-token',
    webDir: path.resolve(process.env.WEB_DIR || './web/dist'),
  });
  server.listen(port, () => console.log(`Модуль документооборота запущен на порту ${port}`));
}

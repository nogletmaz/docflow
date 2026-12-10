// Тестовый стенд: запуск обоих модулей во временных каталогах и вспомогательные функции
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createStorageServer } from '../storage-service/src/server.js';
import { createDocflowServer } from '../docflow-service/src/server.js';

export const TOKEN = 'test-service-token';
export const PASSWORD = 'practice2026';

function listen(server, port = 0) {
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server.address().port)));
}
const close = (server) => new Promise((resolve) => server.close(resolve));

export async function startStand() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docflow-test-'));
  const stand = { dir };
  stand.storage = createStorageServer({ dataDir: path.join(dir, 'storage'), serviceToken: TOKEN });
  stand.storagePort = await listen(stand.storage);
  stand.storageUrl = `http://127.0.0.1:${stand.storagePort}`;
  stand.docflow = createDocflowServer({
    dataDir: path.join(dir, 'docflow'),
    storageUrl: stand.storageUrl,
    serviceToken: TOKEN,
    webDir: path.resolve('web/dist'),
    storageOptions: { retries: 1, retryDelayMs: 50, timeoutMs: 3000 },
  });
  stand.url = `http://127.0.0.1:${await listen(stand.docflow)}`;

  // Остановка и повторный запуск модуля хранения на том же порту, ТК-05
  stand.stopStorage = async () => { stand.storage.closeAllConnections(); await close(stand.storage); };
  stand.startStorage = async () => {
    stand.storage = createStorageServer({ dataDir: path.join(dir, 'storage'), serviceToken: TOKEN });
    await listen(stand.storage, stand.storagePort);
  };
  stand.stop = async () => {
    stand.docflow.closeAllConnections();
    stand.storage.closeAllConnections();
    await Promise.all([close(stand.docflow), stand.storage.listening ? close(stand.storage) : null]);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return stand;
}

// Тестовый файл DOCX нужного размера с сигнатурой ZIP-архива
export function docxFile(size, seed = 1) {
  const buf = Buffer.alloc(size);
  let x = seed;
  for (let i = 0; i < size; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; buf[i] = x & 0xff; }
  buf[0] = 0x50; buf[1] = 0x4b; buf[2] = 0x03; buf[3] = 0x04;
  return buf;
}

export const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export class Client {
  constructor(stand) { this.stand = stand; this.token = null; }

  async req(method, url, { json, form, headers = {} } = {}) {
    const h = { ...headers };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    let body;
    if (json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    if (form) body = form;
    const res = await fetch(this.stand.url + url, { method, headers: h, body });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }

  async login(login) {
    const r = await this.req('POST', '/api/v1/login', { json: { login, password: PASSWORD } });
    this.token = r.data.token;
    this.user = r.data.user;
    return this;
  }

  upload(docId, buf, fileName, key, comment = '') {
    const form = new FormData();
    form.append('file', new Blob([buf]), fileName);
    form.append('comment', comment);
    return this.req('POST', `/api/v1/documents/${docId}/versions`, { form, headers: { 'Idempotency-Key': key } });
  }
}

export async function users(stand) {
  const c = await new Client(stand).login('author01');
  const list = (await c.req('GET', '/api/v1/users')).data;
  return Object.fromEntries(list.map((u) => [u.login, u]));
}

// Прямой запрос к модулю хранения версий в обход модуля документооборота
export function storageUpload(stand, docId, buf, fileName, { userId, key, base, sum, token = TOKEN }) {
  const form = new FormData();
  form.append('base_version', String(base));
  form.append('sha256', sum);
  form.append('file', new Blob([buf]), fileName);
  return fetch(`${stand.storageUrl}/storage/v1/documents/${docId}/versions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-User-Id': String(userId), 'Idempotency-Key': key },
    body: form,
  });
}

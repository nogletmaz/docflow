// Модуль документооборота: клиент программного интерфейса модуля хранения версий
import crypto from 'node:crypto';

export class StorageUnavailable extends Error {
  constructor() {
    super('Хранилище временно недоступно, повторите операцию позже');
    this.status = 503;
    this.code = 'STORAGE_UNAVAILABLE';
  }
}

export class StorageError extends Error {
  constructor(status, body) {
    super(body?.message || `Ошибка модуля хранения ${status}`);
    this.status = status;
    this.code = body?.code || 'STORAGE_ERROR';
  }
}

export class StorageClient {
  constructor({ baseUrl, token, timeoutMs = 10000, retries = 2, retryDelayMs = 300 }) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.token = token;
    this.timeoutMs = timeoutMs;
    this.retries = retries;
    this.retryDelayMs = retryDelayMs;
  }

  headers(user, requestId, extra = {}) {
    return {
      Authorization: `Bearer ${this.token}`,
      'X-User-Id': String(user.id),
      'X-User-Login': encodeURIComponent(user.login),
      'X-Request-Id': requestId || crypto.randomUUID(),
      ...extra,
    };
  }

  // Запрос с повтором при сетевой ошибке и ответе 503
  async call(method, path, { user, requestId, headers = {}, body, raw = false }) {
    let attempt = 0;
    for (;;) {
      let res;
      try {
        res = await fetch(`${this.baseUrl}/storage/v1${path}`, {
          method,
          headers: this.headers(user, requestId, headers),
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch {
        res = null;
      }
      if (res && res.status !== 503) {
        if (raw && res.ok) return res;
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new StorageError(res.status, data);
        return { status: res.status, data };
      }
      if (attempt >= this.retries) throw new StorageUnavailable();
      attempt += 1;
      await new Promise((r) => setTimeout(r, this.retryDelayMs * attempt));
    }
  }

  lock(docId, ctx) { return this.call('POST', `/documents/${docId}/lock`, ctx); }
  unlock(docId, ctx) { return this.call('DELETE', `/documents/${docId}/lock`, ctx); }
  lockState(docId, ctx) { return this.call('GET', `/documents/${docId}/lock`, ctx); }
  history(docId, ctx) { return this.call('GET', `/documents/${docId}/versions`, ctx); }
  freeze(docId, number, ctx) { return this.call('POST', `/documents/${docId}/versions/${number}/freeze`, ctx); }
  content(docId, number, ctx) {
    return this.call('GET', `/documents/${docId}/versions/${number}/content`, { ...ctx, raw: true });
  }

  // Загрузка версии в формате multipart/form-data с ключом идемпотентности
  upload(docId, { file, fileName, baseVersion, sha256, comment, idempotencyKey }, ctx) {
    const form = new FormData();
    form.append('base_version', String(baseVersion));
    form.append('sha256', sha256);
    if (comment) form.append('comment', comment);
    form.append('file', new Blob([file]), fileName);
    return this.call('POST', `/documents/${docId}/versions`, {
      ...ctx,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: form,
    });
  }
}

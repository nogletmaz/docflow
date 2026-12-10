// Модуль хранения версий: обработчики конечных точек /storage/v1
import { toVersion } from './db.js';
import { sha256, checkFormat, MAX_SIZE } from './files.js';
import { sendJson, sendError, readForm } from './http.js';

// Имя файла в заголовке по RFC 6266 и RFC 5987, кириллица передаётся в кодировке UTF-8
export function contentDisposition(name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

const LOCK_TTL_MS = 2 * 60 * 60 * 1000; // ФТ-03, блокировка на 2 ч

export function createRoutes({ db, files, now = () => new Date() }) {
  const q = {
    lastVersion: db.prepare('SELECT * FROM versions WHERE doc_id = ? ORDER BY number DESC LIMIT 1'),
    version: db.prepare('SELECT * FROM versions WHERE doc_id = ? AND number = ?'),
    versions: db.prepare('SELECT * FROM versions WHERE doc_id = ? ORDER BY number'),
    insertVersion: db.prepare(`INSERT INTO versions
      (doc_id, number, author_id, created_at, size, sha256, comment, file_name, frozen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`),
    freeze: db.prepare('UPDATE versions SET frozen = 1 WHERE doc_id = ? AND number = ?'),
    anyFrozen: db.prepare('SELECT 1 FROM versions WHERE doc_id = ? AND frozen = 1'),
    lock: db.prepare('SELECT * FROM locks WHERE doc_id = ?'),
    setLock: db.prepare(`INSERT INTO locks (doc_id, user_id, user_login, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(doc_id) DO UPDATE SET user_id = excluded.user_id,
      user_login = excluded.user_login, expires_at = excluded.expires_at`),
    dropLock: db.prepare('DELETE FROM locks WHERE doc_id = ?'),
    idem: db.prepare('SELECT * FROM idempotency WHERE key = ?'),
    setIdem: db.prepare('INSERT INTO idempotency (key, doc_id, number) VALUES (?, ?, ?)'),
    audit: db.prepare(`INSERT INTO audit (at, request_id, user_id, action, doc_id, number, result)
      VALUES (?, ?, ?, ?, ?, ?, ?)`),
  };

  function log(ctx, action, docId, number, result) {
    q.audit.run(now().toISOString(), ctx.requestId, ctx.userId, action, docId, number ?? null, result);
  }

  // Действующая блокировка; просроченная удаляется
  function activeLock(docId) {
    const lock = q.lock.get(docId);
    if (!lock) return null;
    if (new Date(lock.expires_at) <= now()) {
      q.dropLock.run(docId);
      return null;
    }
    return lock;
  }

  return {
    // POST /storage/v1/documents/ID/lock
    lock(req, res, ctx, docId) {
      if (q.anyFrozen.get(docId)) {
        log(ctx, 'lock', docId, null, '409');
        return sendError(res, 409, 'VERSION_FROZEN', 'Документ утверждён, его версии изменять нельзя');
      }
      const lock = activeLock(docId);
      if (lock && lock.user_id !== ctx.userId) {
        log(ctx, 'lock', docId, null, '423');
        return sendError(res, 423, 'LOCKED', `Документ редактирует ${lock.user_login}`);
      }
      const expires = new Date(now().getTime() + LOCK_TTL_MS).toISOString();
      q.setLock.run(docId, ctx.userId, ctx.userLogin, expires);
      log(ctx, 'lock', docId, null, '200');
      sendJson(res, 200, { doc_id: docId, user_id: ctx.userId, user_login: ctx.userLogin, expires_at: expires });
    },

    // DELETE /storage/v1/documents/ID/lock
    unlock(req, res, ctx, docId) {
      const lock = activeLock(docId);
      if (lock && lock.user_id !== ctx.userId) {
        return sendError(res, 423, 'LOCKED', `Документ редактирует ${lock.user_login}`);
      }
      q.dropLock.run(docId);
      log(ctx, 'unlock', docId, null, '200');
      sendJson(res, 200, { doc_id: docId, locked: false });
    },

    // GET /storage/v1/documents/ID/lock
    lockState(req, res, ctx, docId) {
      const lock = activeLock(docId);
      sendJson(res, 200, lock
        ? { doc_id: docId, locked: true, user_id: lock.user_id, user_login: lock.user_login, expires_at: lock.expires_at }
        : { doc_id: docId, locked: false });
    },

    // POST /storage/v1/documents/ID/versions
    async upload(req, res, ctx, docId) {
      const key = req.headers['idempotency-key'];
      if (!key) return sendError(res, 400, 'NO_IDEMPOTENCY_KEY', 'Не передан заголовок Idempotency-Key');

      // Повторный запрос с тем же ключом возвращает уже созданную версию, ФТ-10
      const known = q.idem.get(key);
      if (known) {
        log(ctx, 'upload', docId, known.number, '200 repeat');
        return sendJson(res, 200, toVersion(q.version.get(known.doc_id, known.number)));
      }

      const form = await readForm(req, MAX_SIZE + 1024 * 1024);
      const file = form.get('file');
      const baseVersion = Number(form.get('base_version') ?? 0);
      const clientSha = String(form.get('sha256') || '');
      const comment = form.get('comment') ? String(form.get('comment')) : null;
      if (!file || typeof file === 'string') return sendError(res, 400, 'NO_FILE', 'Не передан файл');
      const buf = Buffer.from(await file.arrayBuffer());
      if (buf.length > MAX_SIZE) return sendError(res, 400, 'TOO_LARGE', 'Размер файла больше 50 МБ');
      if (!checkFormat(file.name, buf)) return sendError(res, 400, 'BAD_FORMAT', 'Допустимы только файлы DOCX, XLSX и PDF');

      if (q.anyFrozen.get(docId)) {
        log(ctx, 'upload', docId, null, '409 frozen');
        return sendError(res, 409, 'VERSION_FROZEN', 'Документ утверждён, его версии изменять нельзя');
      }
      const lock = activeLock(docId);
      if (!lock || lock.user_id !== ctx.userId) {
        log(ctx, 'upload', docId, null, '423');
        return sendError(res, 423, 'LOCKED', lock ? `Документ редактирует ${lock.user_login}` : 'Документ не взят на редактирование');
      }
      const last = q.lastVersion.get(docId);
      const lastNumber = last ? last.number : 0;
      if (baseVersion !== lastNumber) {
        log(ctx, 'upload', docId, null, '409 base');
        return sendError(res, 409, 'BASE_OUTDATED', `Базовая версия устарела, текущая версия ${lastNumber}`);
      }
      const sum = sha256(buf);
      if (clientSha && clientSha !== sum) {
        log(ctx, 'upload', docId, null, '409 sha');
        return sendError(res, 409, 'CHECKSUM_MISMATCH', 'Контрольная сумма не совпала, повторите загрузку');
      }

      const number = lastNumber + 1;
      files.save(docId, number, buf);
      q.insertVersion.run(docId, number, ctx.userId, now().toISOString(), buf.length, sum, comment, file.name);
      q.setIdem.run(key, docId, number);
      q.dropLock.run(docId);
      log(ctx, 'upload', docId, number, '201');
      sendJson(res, 201, toVersion(q.version.get(docId, number)));
    },

    // GET /storage/v1/documents/ID/versions
    history(req, res, ctx, docId) {
      sendJson(res, 200, q.versions.all(docId).map(toVersion));
    },

    // GET /storage/v1/documents/ID/versions/N/content
    content(req, res, ctx, docId, number) {
      const row = q.version.get(docId, number);
      if (!row) return sendError(res, 404, 'NOT_FOUND', 'Версия не найдена');
      const buf = files.read(docId, number);
      log(ctx, 'download', docId, number, '200');
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': buf.length,
        'Content-Disposition': contentDisposition(row.file_name),
        'X-Content-SHA256': row.sha256,
      });
      res.end(buf);
    },

    // POST /storage/v1/documents/ID/versions/N/freeze
    freeze(req, res, ctx, docId, number) {
      const row = q.version.get(docId, number);
      if (!row) return sendError(res, 404, 'NOT_FOUND', 'Версия не найдена');
      if (row.frozen) return sendError(res, 409, 'VERSION_FROZEN', 'Версия уже зафиксирована');
      q.freeze.run(docId, number);
      q.dropLock.run(docId);
      log(ctx, 'freeze', docId, number, '200');
      sendJson(res, 200, toVersion(q.version.get(docId, number)));
    },
  };
}

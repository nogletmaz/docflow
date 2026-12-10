// Модуль хранения версий: база метаданных версий, блокировок и журнала
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'storage.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS versions (
      doc_id      INTEGER NOT NULL,
      number      INTEGER NOT NULL,
      author_id   INTEGER NOT NULL,
      created_at  TEXT    NOT NULL,
      size        INTEGER NOT NULL,
      sha256      TEXT    NOT NULL,
      comment     TEXT,
      file_name   TEXT    NOT NULL,
      frozen      INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (doc_id, number)
    );
    CREATE TABLE IF NOT EXISTS locks (
      doc_id      INTEGER PRIMARY KEY,
      user_id     INTEGER NOT NULL,
      user_login  TEXT    NOT NULL,
      expires_at  TEXT    NOT NULL
    );
    CREATE TABLE IF NOT EXISTS idempotency (
      key         TEXT PRIMARY KEY,
      doc_id      INTEGER NOT NULL,
      number      INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      at          TEXT NOT NULL,
      request_id  TEXT,
      user_id     INTEGER,
      action      TEXT NOT NULL,
      doc_id      INTEGER,
      number      INTEGER,
      result      TEXT NOT NULL
    );
  `);
  return db;
}

export function toVersion(row) {
  return {
    doc_id: row.doc_id,
    number: row.number,
    author_id: row.author_id,
    created_at: row.created_at,
    size: row.size,
    sha256: row.sha256,
    comment: row.comment ?? null,
    file_name: row.file_name,
    frozen: row.frozen === 1,
  };
}

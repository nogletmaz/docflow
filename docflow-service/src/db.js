// Модуль документооборота: карточки документов, маршруты и журнал согласования
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const STATUS = {
  draft: 'Черновик',
  review: 'На согласовании',
  rework: 'На доработке',
  agreed: 'Согласован',
  approved: 'Утверждён',
};

export const ROLES = { author: 'Автор', approver: 'Согласующий', director: 'Утверждающий' };

export function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

const SEED_USERS = [
  ['author01', 'Петрова Ирина Викторовна', 'author', 'Ведущий специалист отдела кадров'],
  ['author02', 'Сидоров Алексей Николаевич', 'author', 'Инженер-программист'],
  ['soglas01', 'Хасанова Гульнара Маратовна', 'approver', 'Заместитель директора'],
  ['soglas02', 'Ильин Денис Олегович', 'approver', 'Юрисконсульт'],
  ['director', 'Николаев Виктор Петрович', 'director', 'Директор'],
];

export function openDb(dataDir, { seedPassword = 'practice2026' } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'docflow.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      login      TEXT UNIQUE NOT NULL,
      full_name  TEXT NOT NULL,
      role       TEXT NOT NULL,
      position   TEXT NOT NULL,
      salt       TEXT NOT NULL,
      pass_hash  TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS documents (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      kind            TEXT NOT NULL,
      title           TEXT NOT NULL,
      author_id       INTEGER NOT NULL REFERENCES users(id),
      approver_id     INTEGER NOT NULL REFERENCES users(id),
      status          TEXT NOT NULL DEFAULT 'draft',
      current_version INTEGER NOT NULL DEFAULT 0,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_editors (
      doc_id   INTEGER NOT NULL REFERENCES documents(id),
      user_id  INTEGER NOT NULL REFERENCES users(id),
      PRIMARY KEY (doc_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS route_steps (
      doc_id      INTEGER NOT NULL REFERENCES documents(id),
      step        INTEGER NOT NULL,
      user_id     INTEGER NOT NULL REFERENCES users(id),
      state       TEXT NOT NULL DEFAULT 'waiting',
      comment     TEXT,
      decided_at  TEXT,
      PRIMARY KEY (doc_id, step)
    );
    CREATE TABLE IF NOT EXISTS journal (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_id   INTEGER NOT NULL REFERENCES documents(id),
      at       TEXT NOT NULL,
      user_id  INTEGER NOT NULL REFERENCES users(id),
      event    TEXT NOT NULL
    );
  `);
  const count = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (count === 0) {
    const ins = db.prepare('INSERT INTO users (login, full_name, role, position, salt, pass_hash) VALUES (?, ?, ?, ?, ?, ?)');
    for (const [login, name, role, position] of SEED_USERS) {
      const salt = crypto.randomBytes(8).toString('hex');
      ins.run(login, name, role, position, salt, hashPassword(seedPassword, salt));
    }
  }
  return db;
}

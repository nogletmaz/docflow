// Модуль документооборота: вход сотрудника и сессии
// На учебном стенде заменяет единую авторизацию организации
import crypto from 'node:crypto';
import { hashPassword } from './db.js';

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export function createAuth(db) {
  const sessions = new Map();
  const byLogin = db.prepare('SELECT * FROM users WHERE login = ?');
  const byId = db.prepare('SELECT id, login, full_name, role, position FROM users WHERE id = ?');

  return {
    login(login, password) {
      const user = byLogin.get(String(login || '').trim());
      if (!user || hashPassword(String(password || ''), user.salt) !== user.pass_hash) return null;
      const token = crypto.randomBytes(24).toString('hex');
      sessions.set(token, { userId: user.id, expires: Date.now() + SESSION_TTL_MS });
      return { token, user: byId.get(user.id) };
    },
    userByToken(header) {
      const token = (header || '').replace(/^Bearer\s+/i, '');
      const s = sessions.get(token);
      if (!s || s.expires < Date.now()) return null;
      return byId.get(s.userId);
    },
    logout(header) {
      sessions.delete((header || '').replace(/^Bearer\s+/i, ''));
    },
  };
}

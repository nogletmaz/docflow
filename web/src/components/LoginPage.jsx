// Веб-интерфейс: экран входа сотрудника
import React, { useState } from 'react';
import { api } from '../api.js';

export default function LoginPage({ onLogin }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onLogin(await api.login(login, password));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <h1>EVISE. Согласование документов</h1>
        <p className="muted">Учебный стенд модулей документооборота и хранения версий, ООО «СиДиАй»</p>
        <label>Логин
          <input value={login} onChange={(e) => setLogin(e.target.value)} autoFocus />
        </label>
        <label>Пароль
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="alert error">{error}</div>}
        <button className="btn primary" disabled={busy || !login || !password}>Войти</button>
      </form>
    </div>
  );
}

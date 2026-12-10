// Веб-интерфейс: корневой компонент, вход и переключение экранов
import React, { useEffect, useState } from 'react';
import { api, setToken, hasToken } from './api.js';
import LoginPage from './components/LoginPage.jsx';
import DocumentList from './components/DocumentList.jsx';
import CreateDocument from './components/CreateDocument.jsx';
import DocumentCard from './components/DocumentCard.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [users, setUsers] = useState([]);
  const [view, setView] = useState({ name: 'list' });
  const [checking, setChecking] = useState(hasToken());

  useEffect(() => {
    if (!hasToken()) return;
    api.me().then(setUser).catch(() => setToken(null)).finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    if (user) api.users().then(setUsers).catch(() => setUsers([]));
  }, [user]);

  function onLogin({ token, user: u }) {
    setToken(token);
    setUser(u);
    setView({ name: 'list' });
  }

  async function onLogout() {
    await api.logout().catch(() => {});
    setToken(null);
    setUser(null);
  }

  if (checking) return <div className="loading">Загрузка…</div>;
  if (!user) return <LoginPage onLogin={onLogin} />;

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => setView({ name: 'list' })}>EVISE</button>
        <span className="subtitle">Согласование документов, модули документооборота и хранения версий</span>
        <div className="userbox">
          <div>
            <div className="user-name">{user.full_name}</div>
            <div className="user-pos">{user.position}</div>
          </div>
          <button className="btn ghost" onClick={onLogout}>Выйти</button>
        </div>
      </header>
      <main className="content">
        {view.name === 'list' && (
          <DocumentList
            user={user}
            onOpen={(id) => setView({ name: 'card', id })}
            onCreate={() => setView({ name: 'create' })}
          />
        )}
        {view.name === 'create' && (
          <CreateDocument
            users={users}
            me={user}
            onCancel={() => setView({ name: 'list' })}
            onCreated={(doc) => setView({ name: 'card', id: doc.id })}
          />
        )}
        {view.name === 'card' && (
          <DocumentCard id={view.id} user={user} users={users} onBack={() => setView({ name: 'list' })} />
        )}
      </main>
    </div>
  );
}

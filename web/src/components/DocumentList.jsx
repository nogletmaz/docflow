// Веб-интерфейс: список документов пользователя
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import StatusBadge from './StatusBadge.jsx';

const fmt = (iso) => new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });

export default function DocumentList({ user, onOpen, onCreate }) {
  const [docs, setDocs] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.documents().then(setDocs).catch((e) => setError(e.message));
  }, []);

  return (
    <section>
      <div className="page-head">
        <h2>Мои документы</h2>
        {user.role === 'author' && <button className="btn primary" onClick={onCreate}>Создать документ</button>}
      </div>
      {error && <div className="alert error">{error}</div>}
      {docs && docs.length === 0 && <p className="muted">Документов пока нет.</p>}
      {docs && docs.length > 0 && (
        <table className="grid">
          <thead>
            <tr><th>№</th><th>Вид</th><th>Заголовок</th><th>Автор</th><th>Версия</th><th>Статус</th><th>Изменён</th></tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id} className="clickable" onClick={() => onOpen(d.id)}>
                <td>{d.id}</td>
                <td>{d.kind}</td>
                <td className="title-cell">{d.title}</td>
                <td>{d.author_name}</td>
                <td>{d.current_version || '—'}</td>
                <td><StatusBadge status={d.status} name={d.status_name} /></td>
                <td>{fmt(d.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

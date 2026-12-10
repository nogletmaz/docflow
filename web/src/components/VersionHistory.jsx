// Веб-интерфейс: история версий документа, ФТ-08
import React, { useState } from 'react';
import { api } from '../api.js';

const fmt = (iso) => new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
const size = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} МБ` : `${Math.ceil(b / 1024)} КБ`);

export default function VersionHistory({ docId, versions, users, current }) {
  const [error, setError] = useState('');
  const nameOf = (id) => users.find((u) => u.id === id)?.full_name || id;

  async function download(v) {
    setError('');
    const res = await fetch(api.contentUrl(docId, v.number), { headers: api.authHeader() });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      return setError(body?.message || 'Не удалось скачать файл');
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = v.file_name;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!versions) return <p className="muted">История версий недоступна.</p>;
  if (versions.length === 0) return <p className="muted">Файл документа ещё не загружен.</p>;
  return (
    <>
      {error && <div className="alert error">{error}</div>}
      <table className="grid compact">
        <thead>
          <tr><th>№</th><th>Файл</th><th>Автор</th><th>Дата</th><th>Размер</th><th>SHA-256</th><th>Комментарий</th><th></th></tr>
        </thead>
        <tbody>
          {[...versions].reverse().map((v) => (
            <tr key={v.number} className={v.number === current ? 'current' : ''}>
              <td>{v.number}{v.frozen && <span className="lock-mark" title="Версия зафиксирована">🔒</span>}</td>
              <td>{v.file_name}</td>
              <td>{nameOf(v.author_id)}</td>
              <td>{fmt(v.created_at)}</td>
              <td>{size(v.size)}</td>
              <td className="mono">{v.sha256.slice(0, 12)}…</td>
              <td>{v.comment || ''}</td>
              <td><button className="btn link" onClick={() => download(v)}>Скачать</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

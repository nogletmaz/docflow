// Веб-интерфейс: решение согласующего и утверждение документа
import React, { useState } from 'react';
import { api } from '../api.js';

export default function ApprovalPanel({ docId, actions, version, onDone }) {
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(fn) {
    setBusy(true);
    setError('');
    try {
      await fn();
      setComment('');
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!actions.decide && !actions.approve) return null;
  return (
    <div className="panel decision">
      {actions.decide && (
        <>
          <h3>Ваше решение по версии {version}</h3>
          <textarea placeholder="Комментарий, обязателен при возврате на доработку" value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="row">
            <button className="btn primary" disabled={busy} onClick={() => run(() => api.decide(docId, 'agree', comment))}>Согласовать</button>
            <button className="btn danger" disabled={busy} onClick={() => run(() => api.decide(docId, 'return', comment))}>Вернуть на доработку</button>
          </div>
        </>
      )}
      {actions.approve && (
        <>
          <h3>Утверждение документа</h3>
          <p className="muted">После утверждения версия {version} будет зафиксирована, изменить её станет нельзя.</p>
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.approve(docId))}>Утвердить</button>
        </>
      )}
      {error && <div className="alert error">{error}</div>}
    </div>
  );
}

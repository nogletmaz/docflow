// Веб-интерфейс: загрузка новой версии документа
import React, { useRef, useState } from 'react';
import { api } from '../api.js';

export default function UploadForm({ docId, onUploaded }) {
  const [file, setFile] = useState(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Один ключ на попытку загрузки выбранного файла, повтор после сбоя идёт с тем же ключом
  const keyRef = useRef(null);

  function choose(e) {
    setFile(e.target.files[0] || null);
    keyRef.current = crypto.randomUUID();
    setError('');
  }

  async function send(e) {
    e.preventDefault();
    if (!file) return;
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('comment', comment);
    setBusy(true);
    setError('');
    try {
      const version = await api.upload(docId, form, keyRef.current);
      keyRef.current = null;
      setFile(null);
      setComment('');
      onUploaded(version);
    } catch (err) {
      setError(err.status === 503 ? `${err.message}. Файл сохранён в форме, нажмите «Загрузить» ещё раз.` : err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="upload" onSubmit={send}>
      <h3>Загрузка новой версии</h3>
      <input type="file" accept=".docx,.xlsx,.pdf" onChange={choose} />
      <input placeholder="Комментарий к версии" value={comment} onChange={(e) => setComment(e.target.value)} />
      {error && <div className="alert error">{error}</div>}
      <button className="btn primary" disabled={!file || busy}>{busy ? 'Загрузка…' : 'Загрузить'}</button>
    </form>
  );
}

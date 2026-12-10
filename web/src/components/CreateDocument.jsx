// Веб-интерфейс: создание карточки документа с маршрутом согласования
import React, { useState } from 'react';
import { api } from '../api.js';

const KINDS = ['Приказ', 'Положение', 'Служебная записка', 'Договор'];

export default function CreateDocument({ users, me, onCancel, onCreated }) {
  const authors = users.filter((u) => u.role === 'author' && u.id !== me.id);
  const approvers = users.filter((u) => u.role === 'approver');
  const directors = users.filter((u) => u.role === 'director');
  const [kind, setKind] = useState(KINDS[0]);
  const [title, setTitle] = useState('');
  const [route, setRoute] = useState([]);
  const [approverId, setApproverId] = useState('');
  const [coauthors, setCoauthors] = useState([]);
  const [error, setError] = useState('');

  function toggle(id) {
    setRoute((r) => (r.includes(id) ? r.filter((x) => x !== id) : [...r, id]));
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      onCreated(await api.createDocument({ kind, title, route, coauthors, approver_id: Number(approverId || directors[0]?.id) }));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <form className="panel form" onSubmit={submit}>
      <h2>Новый документ</h2>
      <label>Вид документа
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          {KINDS.map((k) => <option key={k}>{k}</option>)}
        </select>
      </label>
      <label>Заголовок
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Например, Об утверждении графика отпусков" />
      </label>
      {authors.length > 0 && (
        <fieldset>
          <legend>Соавторы, которые тоже могут вносить правки</legend>
          {authors.map((u) => (
            <label key={u.id} className="check">
              <input type="checkbox" checked={coauthors.includes(u.id)}
                onChange={() => setCoauthors((c) => (c.includes(u.id) ? c.filter((x) => x !== u.id) : [...c, u.id]))} />
              {u.full_name}, {u.position}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>Маршрут согласования, порядок по очередности выбора</legend>
        {approvers.map((u) => (
          <label key={u.id} className="check">
            <input type="checkbox" checked={route.includes(u.id)} onChange={() => toggle(u.id)} />
            {route.includes(u.id) && <span className="order">{route.indexOf(u.id) + 1}</span>}
            {u.full_name}, {u.position}
          </label>
        ))}
      </fieldset>
      <label>Утверждающий
        <select value={approverId} onChange={(e) => setApproverId(e.target.value)}>
          {directors.map((u) => <option key={u.id} value={u.id}>{u.full_name}, {u.position}</option>)}
        </select>
      </label>
      {error && <div className="alert error">{error}</div>}
      <div className="row">
        <button className="btn primary">Создать карточку</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Отмена</button>
      </div>
    </form>
  );
}

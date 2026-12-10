// Веб-интерфейс: карточка документа
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import StatusBadge from './StatusBadge.jsx';
import UploadForm from './UploadForm.jsx';
import VersionHistory from './VersionHistory.jsx';
import ApprovalPanel from './ApprovalPanel.jsx';

const fmt = (iso) => new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
const STEP = { waiting: 'Ожидает', pending: 'На рассмотрении', agreed: 'Согласовано', returned: 'Возвращено' };

export default function DocumentCard({ id, user, users, onBack }) {
  const [card, setCard] = useState(null);
  const [versions, setVersions] = useState(null);
  const [message, setMessage] = useState(null);
  const [tab, setTab] = useState('versions');

  const load = useCallback(async () => {
    try {
      const c = await api.card(id);
      setCard(c);
      setVersions(c.storage_available ? await api.versions(id).catch(() => null) : null);
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  async function act(fn, okText) {
    setMessage(null);
    try {
      await fn();
      if (okText) setMessage({ type: 'ok', text: okText });
    } catch (err) {
      setMessage({ type: 'error', text: err.message });
    }
    load();
  }

  if (!card) return message ? <div className="alert error">{message.text}</div> : <div className="loading">Загрузка…</div>;
  const { document: doc, actions, lock } = card;

  return (
    <section>
      <button className="btn link back" onClick={onBack}>← К списку документов</button>
      <div className="panel">
        <div className="card-head">
          <div>
            <div className="muted">{doc.kind} № {doc.id}</div>
            <h2>{doc.title}</h2>
          </div>
          <StatusBadge status={doc.status} name={doc.status_name} />
        </div>
        <dl className="props">
          <dt>Автор</dt><dd>{card.author.full_name}</dd>
          {card.editors.length > 1 && <><dt>Соавторы</dt><dd>{card.editors.filter((e) => e.id !== card.author.id).map((e) => e.full_name).join(', ')}</dd></>}
          <dt>Утверждающий</dt><dd>{card.approver.full_name}</dd>
          <dt>Текущая версия</dt><dd>{doc.current_version || 'нет'}</dd>
          <dt>Редактирование</dt>
          <dd>{!card.storage_available ? 'нет данных, хранилище недоступно'
            : lock?.locked ? `заблокирован за ${lock.user_name} до ${fmt(lock.expires_at)}` : 'документ свободен'}</dd>
        </dl>
        {!card.storage_available && <div className="alert warn">Хранилище временно недоступно. Карточка и маршрут открыты для просмотра, операции с файлами выполните позже.</div>}
        {message && <div className={`alert ${message.type === 'ok' ? 'ok' : 'error'}`}>{message.text}</div>}
        <div className="row">
          {card.editors.some((e) => e.id === user.id) && ['draft', 'rework'].includes(doc.status) && (
            <button className="btn primary" disabled={!actions.edit} onClick={() => act(() => api.edit(id), 'Документ взят на редактирование')}>Редактировать</button>
          )}
          {actions.cancelEdit && <button className="btn ghost" onClick={() => act(() => api.cancelEdit(id), 'Блокировка снята')}>Отменить редактирование</button>}
          {actions.submit && <button className="btn primary" onClick={() => act(() => api.submit(id), 'Документ направлен на согласование')}>Отправить на согласование</button>}
        </div>
        {actions.upload && <UploadForm docId={id} onUploaded={(v) => { setMessage({ type: 'ok', text: `Сохранена версия ${v.number}` }); load(); }} />}
      </div>

      <ApprovalPanel docId={id} actions={actions} version={doc.current_version} onDone={load} />

      <div className="tabs">
        {[['versions', 'История версий'], ['route', 'Маршрут согласования'], ['journal', 'Журнал']].map(([k, t]) => (
          <button key={k} className={tab === k ? 'tab active' : 'tab'} onClick={() => setTab(k)}>{t}</button>
        ))}
      </div>
      <div className="panel">
        {tab === 'versions' && <VersionHistory docId={id} versions={versions} users={users} current={doc.current_version} />}
        {tab === 'route' && (
          <table className="grid compact">
            <thead><tr><th>Этап</th><th>Согласующий</th><th>Состояние</th><th>Комментарий</th><th>Дата</th></tr></thead>
            <tbody>
              {card.route.map((s) => (
                <tr key={s.step}><td>{s.step}</td><td>{s.full_name}, {s.position}</td><td>{STEP[s.state]}</td><td>{s.comment || ''}</td><td>{s.decided_at ? fmt(s.decided_at) : ''}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'journal' && (
          <ul className="journal">
            {card.journal.map((j, i) => <li key={i}><span className="muted">{fmt(j.at)}</span> {j.full_name}. {j.event}</li>)}
          </ul>
        )}
      </div>
    </section>
  );
}

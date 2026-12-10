// Модуль документооборота: обработчики программного интерфейса /api/v1 для веб-интерфейса
import crypto from 'node:crypto';
import { STATUS } from './db.js';
import { ensureAllowed, canView, actionsFor, currentStep, WorkflowError } from './workflow.js';

const nowIso = () => new Date().toISOString();

export function createRoutes({ db, storage }) {
  const q = {
    users: db.prepare('SELECT id, login, full_name, role, position FROM users ORDER BY id'),
    user: db.prepare('SELECT id, login, full_name, role, position FROM users WHERE id = ?'),
    doc: db.prepare('SELECT * FROM documents WHERE id = ?'),
    docs: db.prepare(`SELECT d.*, u.full_name AS author_name FROM documents d
      JOIN users u ON u.id = d.author_id
      WHERE d.author_id = ? OR d.approver_id = ?
         OR d.id IN (SELECT doc_id FROM route_steps WHERE user_id = ?)
         OR d.id IN (SELECT doc_id FROM doc_editors WHERE user_id = ?)
      ORDER BY d.updated_at DESC`),
    insertDoc: db.prepare(`INSERT INTO documents (kind, title, author_id, approver_id, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'draft', ?, ?)`),
    setStatus: db.prepare('UPDATE documents SET status = ?, updated_at = ? WHERE id = ?'),
    setVersion: db.prepare('UPDATE documents SET current_version = ?, updated_at = ? WHERE id = ?'),
    steps: db.prepare(`SELECT s.*, u.full_name, u.position FROM route_steps s
      JOIN users u ON u.id = s.user_id WHERE s.doc_id = ? ORDER BY s.step`),
    editors: db.prepare('SELECT user_id FROM doc_editors WHERE doc_id = ?'),
    insertEditor: db.prepare('INSERT OR IGNORE INTO doc_editors (doc_id, user_id) VALUES (?, ?)'),
    insertStep: db.prepare('INSERT INTO route_steps (doc_id, step, user_id) VALUES (?, ?, ?)'),
    setStep: db.prepare('UPDATE route_steps SET state = ?, comment = ?, decided_at = ? WHERE doc_id = ? AND step = ?'),
    resetSteps: db.prepare("UPDATE route_steps SET state = 'waiting', comment = NULL, decided_at = NULL WHERE doc_id = ?"),
    journal: db.prepare(`SELECT j.at, j.event, u.full_name FROM journal j
      JOIN users u ON u.id = j.user_id WHERE j.doc_id = ? ORDER BY j.id`),
    addJournal: db.prepare('INSERT INTO journal (doc_id, at, user_id, event) VALUES (?, ?, ?, ?)'),
  };

  function loadDoc(id, user) {
    const doc = q.doc.get(id);
    if (!doc) throw new WorkflowError(404, 'NOT_FOUND', 'Документ не найден');
    const steps = q.steps.all(id);
    const editors = q.editors.all(id).map((r) => r.user_id);
    if (!canView(doc, user, steps, editors)) throw new WorkflowError(403, 'FORBIDDEN', 'Нет доступа к документу');
    return { doc, steps, editors };
  }

  function journal(docId, user, event) {
    q.addJournal.run(docId, nowIso(), user.id, event);
  }

  function present(doc) {
    return { ...doc, status_name: STATUS[doc.status] };
  }

  return {
    users() {
      return q.users.all();
    },

    list(user) {
      return q.docs.all(user.id, user.id, user.id, user.id).map(present);
    },

    // ФТ-01, создание карточки документа с маршрутом согласования
    create(user, body) {
      if (user.role !== 'author') throw new WorkflowError(403, 'FORBIDDEN', 'Создавать документы может только автор');
      const kind = String(body.kind || '').trim();
      const title = String(body.title || '').trim();
      const route = Array.isArray(body.route) ? body.route.map(Number) : [];
      const approverId = Number(body.approver_id);
      if (!kind || !title) throw new WorkflowError(400, 'VALIDATION', 'Укажите вид и заголовок документа');
      if (route.length === 0) throw new WorkflowError(400, 'VALIDATION', 'Добавьте хотя бы одного согласующего');
      const approver = q.user.get(approverId);
      if (!approver || approver.role !== 'director') throw new WorkflowError(400, 'VALIDATION', 'Выберите утверждающего');
      const t = nowIso();
      const { lastInsertRowid } = q.insertDoc.run(kind, title, user.id, approverId, t, t);
      const id = Number(lastInsertRowid);
      route.forEach((uid, i) => q.insertStep.run(id, i + 1, uid));
      // Автор и соавторы имеют право редактировать документ
      q.insertEditor.run(id, user.id);
      for (const uid of (Array.isArray(body.coauthors) ? body.coauthors : []).map(Number)) {
        if (q.user.get(uid)?.role === 'author') q.insertEditor.run(id, uid);
      }
      journal(id, user, 'Создана карточка документа');
      return present(q.doc.get(id));
    },

    // Карточка документа вместе с состоянием блокировки в хранилище
    async card(user, id, requestId) {
      const { doc, steps, editors } = loadDoc(id, user);
      let lock = null;
      let storageAvailable = true;
      try {
        lock = (await storage.lockState(id, { user, requestId })).data;
        // Дефект Д-03, в карточке показывается ФИО, а не логин
        if (lock.locked) lock.user_name = q.user.get(lock.user_id)?.full_name || lock.user_login;
      } catch (err) {
        if (err.status !== 503) throw err;
        storageAvailable = false; // НФТ-07, карточка открывается и без хранилища
      }
      return {
        document: present(doc),
        author: q.user.get(doc.author_id),
        editors: editors.map((uid) => q.user.get(uid)),
        approver: q.user.get(doc.approver_id),
        route: steps,
        journal: q.journal.all(id),
        lock,
        storage_available: storageAvailable,
        actions: actionsFor(doc, user, steps, editors, lock),
      };
    },

    // ФТ-03, взять документ на редактирование
    async edit(user, id, requestId) {
      const { doc, editors } = loadDoc(id, user);
      if (!editors.includes(user.id)) throw new WorkflowError(403, 'FORBIDDEN', 'Редактировать могут только автор и соавторы');
      ensureAllowed(doc, 'lock');
      const { data } = await storage.lock(id, { user, requestId });
      journal(id, user, 'Документ взят на редактирование');
      return data;
    },

    async cancelEdit(user, id, requestId) {
      loadDoc(id, user);
      const { data } = await storage.unlock(id, { user, requestId });
      journal(id, user, 'Редактирование отменено');
      return data;
    },

    // ФТ-02, ФТ-04, ФТ-05, загрузка новой версии
    async upload(user, id, form, idempotencyKey, requestId) {
      const { doc, editors } = loadDoc(id, user);
      if (!editors.includes(user.id)) throw new WorkflowError(403, 'FORBIDDEN', 'Загружать версии могут только автор и соавторы');
      ensureAllowed(doc, 'upload');
      if (!idempotencyKey) throw new WorkflowError(400, 'VALIDATION', 'Не передан ключ идемпотентности');
      const file = form.get('file');
      if (!file || typeof file === 'string') throw new WorkflowError(400, 'VALIDATION', 'Выберите файл');
      const buf = Buffer.from(await file.arrayBuffer());
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      const { status, data } = await storage.upload(id, {
        file: buf,
        fileName: file.name,
        baseVersion: doc.current_version,
        sha256,
        comment: form.get('comment') ? String(form.get('comment')) : '',
        idempotencyKey,
      }, { user, requestId });
      if (data.sha256 !== sha256) {
        throw new WorkflowError(502, 'CHECKSUM_MISMATCH', 'Контрольная сумма сохранённой версии не совпала');
      }
      // Карточка обновляется только после успешного ответа хранилища
      q.setVersion.run(data.number, nowIso(), id);
      if (status === 201) journal(id, user, `Загружена версия ${data.number}`);
      return { status, version: data };
    },

    async history(user, id, requestId) {
      loadDoc(id, user);
      return (await storage.history(id, { user, requestId })).data;
    },

    async content(user, id, number, requestId) {
      loadDoc(id, user);
      return storage.content(id, number, { user, requestId });
    },

    // Направление документа согласующим
    async submit(user, id, requestId) {
      const { doc, steps, editors } = loadDoc(id, user);
      if (!editors.includes(user.id)) throw new WorkflowError(403, 'FORBIDDEN', 'Отправить могут только автор и соавторы');
      ensureAllowed(doc, 'submit');
      if (doc.current_version === 0) throw new WorkflowError(409, 'NO_VERSION', 'Загрузите файл документа');
      // Дефект Д-02, нельзя отправить документ, пока его редактируют
      const lock = (await storage.lockState(id, { user, requestId })).data;
      if (lock.locked) {
        throw new WorkflowError(409, 'EDITING', `Завершите редактирование, документ заблокирован за ${lock.user_login}`);
      }
      q.resetSteps.run(id);
      q.setStep.run('pending', null, null, id, steps[0].step);
      q.setStatus.run('review', nowIso(), id);
      journal(id, user, `Документ направлен на согласование, версия ${doc.current_version}`);
      return present(q.doc.get(id));
    },

    // ФТ-06, согласование или возврат на доработку
    decide(user, id, body) {
      const { doc, steps } = loadDoc(id, user);
      const step = currentStep(steps);
      if (doc.status !== 'review' || !step || step.user_id !== user.id) {
        throw new WorkflowError(409, 'WRONG_STATUS', 'Документ не ожидает вашего решения');
      }
      const comment = String(body.comment || '').trim();
      const t = nowIso();
      if (body.decision === 'return') {
        if (!comment) throw new WorkflowError(400, 'VALIDATION', 'Укажите комментарий для автора');
        q.setStep.run('returned', comment, t, id, step.step);
        q.setStatus.run('rework', t, id);
        journal(id, user, `Возвращено на доработку с комментарием ${comment}`);
      } else if (body.decision === 'agree') {
        q.setStep.run('agreed', comment || null, t, id, step.step);
        const next = steps.find((s) => s.step > step.step);
        if (next) {
          q.setStep.run('pending', null, null, id, next.step);
          q.setStatus.run('review', t, id);
        } else {
          q.setStatus.run('agreed', t, id);
        }
        journal(id, user, `Согласовано, версия ${doc.current_version}`);
      } else {
        throw new WorkflowError(400, 'VALIDATION', 'Неизвестное решение');
      }
      return present(q.doc.get(id));
    },

    // ФТ-07, утверждение и фиксация текущей версии
    async approve(user, id, requestId) {
      const { doc } = loadDoc(id, user);
      if (doc.approver_id !== user.id) throw new WorkflowError(403, 'FORBIDDEN', 'Утверждать может только утверждающий');
      ensureAllowed(doc, 'freeze');
      await storage.freeze(id, doc.current_version, { user, requestId });
      q.setStatus.run('approved', nowIso(), id);
      journal(id, user, `Документ утверждён, версия ${doc.current_version} зафиксирована`);
      return present(q.doc.get(id));
    },
  };
}

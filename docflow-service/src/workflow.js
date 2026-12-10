// Модуль документооборота: статусы документа и допустимые операции, таблица 9 проекта
export const ALLOWED = {
  draft:    { lock: true,  upload: true,  download: true, freeze: false, submit: true },
  review:   { lock: false, upload: false, download: true, freeze: false, submit: false },
  rework:   { lock: true,  upload: true,  download: true, freeze: false, submit: true },
  agreed:   { lock: false, upload: false, download: true, freeze: true,  submit: false },
  approved: { lock: false, upload: false, download: true, freeze: false, submit: false },
};

export class WorkflowError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function ensureAllowed(doc, operation) {
  if (!ALLOWED[doc.status][operation]) {
    throw new WorkflowError(409, 'WRONG_STATUS', 'Операция недоступна в текущем статусе документа');
  }
}

export function canView(doc, user, steps, editors) {
  return doc.approver_id === user.id
    || editors.includes(user.id)
    || steps.some((s) => s.user_id === user.id);
}

// Шаг маршрута, который сейчас ожидает решения
export function currentStep(steps) {
  return steps.find((s) => s.state === 'pending') || null;
}

// Набор действий, доступных пользователю в карточке документа
export function actionsFor(doc, user, steps, editors, lock) {
  const isAuthor = editors.includes(user.id);
  const step = currentStep(steps);
  const lockedByMe = lock?.locked && lock.user_id === user.id;
  const lockedByOther = lock?.locked && lock.user_id !== user.id;
  return {
    edit: isAuthor && ALLOWED[doc.status].lock && !lockedByMe && !lockedByOther,
    upload: isAuthor && ALLOWED[doc.status].upload && lockedByMe,
    cancelEdit: isAuthor && lockedByMe,
    submit: isAuthor && ALLOWED[doc.status].submit && doc.current_version > 0 && !lock?.locked,
    decide: doc.status === 'review' && step?.user_id === user.id,
    approve: doc.status === 'agreed' && doc.approver_id === user.id,
  };
}

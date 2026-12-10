// Веб-интерфейс: обращения к модулю документооборота
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || `Ошибка ${status}`);
    this.status = status;
    this.code = body?.code;
  }
}

let token = null;
try { token = sessionStorage.getItem('docflow-token'); } catch { token = null; }

export function setToken(value) {
  token = value;
  try {
    if (value) sessionStorage.setItem('docflow-token', value);
    else sessionStorage.removeItem('docflow-token');
  } catch { /* хранилище браузера недоступно */ }
}

export function hasToken() {
  return Boolean(token);
}

async function request(method, url, { json, form, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) {
    init.headers['Content-Type'] = 'application/json; charset=utf-8';
    init.body = JSON.stringify(json);
  }
  if (form) init.body = form;
  let res;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(0, { message: 'Сервер недоступен, проверьте подключение' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && url !== '/api/v1/login') setToken(null);
    throw new ApiError(res.status, data);
  }
  return data;
}

export const api = {
  login: (login, password) => request('POST', '/api/v1/login', { json: { login, password } }),
  logout: () => request('POST', '/api/v1/logout'),
  me: () => request('GET', '/api/v1/me'),
  users: () => request('GET', '/api/v1/users'),
  documents: () => request('GET', '/api/v1/documents'),
  createDocument: (data) => request('POST', '/api/v1/documents', { json: data }),
  card: (id) => request('GET', `/api/v1/documents/${id}`),
  edit: (id) => request('POST', `/api/v1/documents/${id}/edit`),
  cancelEdit: (id) => request('DELETE', `/api/v1/documents/${id}/edit`),
  versions: (id) => request('GET', `/api/v1/documents/${id}/versions`),
  upload: (id, form, idempotencyKey) =>
    request('POST', `/api/v1/documents/${id}/versions`, { form, headers: { 'Idempotency-Key': idempotencyKey } }),
  submit: (id) => request('POST', `/api/v1/documents/${id}/submit`),
  decide: (id, decision, comment) => request('POST', `/api/v1/documents/${id}/decision`, { json: { decision, comment } }),
  approve: (id) => request('POST', `/api/v1/documents/${id}/approve`),
  contentUrl: (id, n) => `/api/v1/documents/${id}/versions/${n}/content`,
  authHeader: () => ({ Authorization: `Bearer ${token}` }),
};

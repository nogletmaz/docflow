// Вспомогательные функции HTTP для модуля хранения версий
export function sendJson(res, status, body) {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
  });
  res.end(data);
}

export function sendError(res, status, code, message) {
  sendJson(res, status, { code, message });
}

export async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('too large'), { status: 400 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Разбор multipart/form-data средствами встроенного Fetch API
export async function readForm(req, limit) {
  const body = await readBody(req, limit);
  const request = new Request('http://local/', {
    method: 'POST',
    headers: { 'content-type': req.headers['content-type'] || '' },
    body,
  });
  return request.formData();
}

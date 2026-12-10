// Интеграционные тесты методом «чёрного ящика» по тестовым сценариям ТС-01 … ТС-11
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startStand, Client, docxFile, sha, users, storageUpload, TOKEN } from './helpers.js';

let stand, U, author1, author2, sogl1, sogl2, director;
const facts = {};
const note = (id, data) => { facts[id] = { ...(facts[id] || {}), ...data }; };

before(async () => {
  stand = await startStand();
  U = await users(stand);
  author1 = await new Client(stand).login('author01');
  author2 = await new Client(stand).login('author02');
  sogl1 = await new Client(stand).login('soglas01');
  sogl2 = await new Client(stand).login('soglas02');
  director = await new Client(stand).login('director');
});

after(async () => {
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/facts.json', JSON.stringify(facts, null, 2));
  await stand.stop();
});

async function newDoc(title, extra = {}) {
  const r = await author1.req('POST', '/api/v1/documents', {
    json: {
      kind: 'Приказ', title,
      route: [U.soglas01.id, U.soglas02.id],
      approver_id: U.director.id,
      coauthors: [U.author02.id],
      ...extra,
    },
  });
  assert.equal(r.status, 201);
  return r.data.id;
}

async function addVersion(client, id, buf, name, comment = '') {
  assert.equal((await client.req('POST', `/api/v1/documents/${id}/edit`)).status, 200);
  const r = await client.upload(id, buf, name, crypto.randomUUID(), comment);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

async function approveFully(id) {
  assert.equal((await author1.req('POST', `/api/v1/documents/${id}/submit`)).status, 200);
  assert.equal((await sogl1.req('POST', `/api/v1/documents/${id}/decision`, { json: { decision: 'agree' } })).status, 200);
  assert.equal((await sogl2.req('POST', `/api/v1/documents/${id}/decision`, { json: { decision: 'agree' } })).status, 200);
  return director.req('POST', `/api/v1/documents/${id}/approve`);
}

test('ТС-01 Загрузка новой версии документа', async () => {
  const id = await newDoc('Об утверждении графика отпусков на 2027 год');
  const v1buf = docxFile(400 * 1024, 11);
  await addVersion(author1, id, v1buf, 'Приказ_о_графике_отпусков.docx', 'Первая редакция');

  const lock = await author1.req('POST', `/api/v1/documents/${id}/edit`);
  assert.equal(lock.status, 200);
  const file = docxFile(Math.round(1.2 * 1024 * 1024), 12);
  const up = await author1.upload(id, file, 'Приказ_о_графике_отпусков.docx', crypto.randomUUID(), 'Исправлены даты отпусков');
  assert.equal(up.status, 201);
  assert.equal(up.data.number, 2);
  assert.equal(up.data.sha256, sha(file));

  const card = (await author1.req('GET', `/api/v1/documents/${id}`)).data;
  assert.equal(card.document.current_version, 2);
  assert.equal(card.lock.locked, false);

  const v1 = await author1.req('GET', `/api/v1/documents/${id}/versions/1/content`);
  assert.equal(v1.status, 200);
  assert.equal(sha(v1.data), sha(v1buf));
  note('TC01', { code: up.status, number: up.data.number, current: card.document.current_version, locked: card.lock.locked, v1ok: sha(v1.data) === sha(v1buf), sha: up.data.sha256 });
});

test('ТС-02 Попытка редактирования заблокированного документа', async () => {
  const id = await newDoc('О режиме работы в праздничные дни');
  await addVersion(author1, id, docxFile(200 * 1024, 21), 'Режим_работы.docx');

  assert.equal((await author1.req('POST', `/api/v1/documents/${id}/edit`)).status, 200);
  const busy = await author2.req('POST', `/api/v1/documents/${id}/edit`);
  assert.equal(busy.status, 423);
  assert.equal(busy.data.message, 'Документ редактирует author01');

  const up = await author1.upload(id, docxFile(210 * 1024, 22), 'Режим_работы.docx', crypto.randomUUID());
  assert.equal(up.status, 201);
  const again = await author2.req('POST', `/api/v1/documents/${id}/edit`);
  assert.equal(again.status, 200);
  assert.equal(again.data.user_login, 'author02');
  note('TC02', { busy: busy.status, msg: busy.data.message, again: again.status, owner: again.data.user_login });
  await author2.req('DELETE', `/api/v1/documents/${id}/edit`);
});

test('ТС-03 Повторная отправка той же версии', async () => {
  const id = await newDoc('О создании инвентаризационной комиссии');
  await addVersion(author1, id, docxFile(100 * 1024, 31), 'Инвентаризация.docx');
  await addVersion(author1, id, docxFile(110 * 1024, 32), 'Инвентаризация.docx');

  await author1.req('POST', `/api/v1/documents/${id}/edit`);
  const file = docxFile(800 * 1024, 33);
  const first = await author1.upload(id, file, 'Инвентаризация.docx', 'K1-' + id);
  const second = await author1.upload(id, file, 'Инвентаризация.docx', 'K1-' + id);
  assert.equal(first.status, 201);
  assert.equal(first.data.number, 3);
  assert.equal(second.status, 200);
  assert.equal(second.data.number, 3);
  const history = (await author1.req('GET', `/api/v1/documents/${id}/versions`)).data;
  assert.equal(history.length, 3);
  note('TC03', { first: first.status, n1: first.data.number, second: second.status, n2: second.data.number, count: history.length });
});

test('ТС-04 Попытка изменить утверждённый документ', async () => {
  const id = await newDoc('Положение о порядке согласования договоров', { kind: 'Положение' });
  await addVersion(author1, id, docxFile(150 * 1024, 41), 'Положение_о_договорах.docx');
  await addVersion(author1, id, docxFile(160 * 1024, 42), 'Положение_о_договорах.docx');
  const v3 = await addVersion(author1, id, docxFile(170 * 1024, 43), 'Положение_о_договорах.docx');
  const appr = await approveFully(id);
  assert.equal(appr.status, 200);
  assert.equal(appr.data.status, 'approved');

  const card = (await author1.req('GET', `/api/v1/documents/${id}`)).data;
  assert.equal(card.actions.edit, false);
  const viaApi = await author1.req('POST', `/api/v1/documents/${id}/edit`);
  assert.equal(viaApi.status, 409);

  const direct = await storageUpload(stand, id, docxFile(100 * 1024, 44), 'Положение_о_договорах.docx',
    { userId: U.author01.id, key: crypto.randomUUID(), base: 3, sum: sha(docxFile(100 * 1024, 44)) });
  assert.equal(direct.status, 409);
  const hist = (await author1.req('GET', `/api/v1/documents/${id}/versions`)).data;
  assert.equal(hist.length, 3);
  assert.equal(hist[2].frozen, true);
  assert.equal(hist[2].sha256, v3.sha256);
  note('TC04', { approved: appr.data.status, editAction: card.actions.edit, viaApi: viaApi.status, direct: direct.status, count: hist.length, frozen: hist[2].frozen });
});

test('ТС-05 Загрузка при недоступном модуле хранения', async () => {
  const id = await newDoc('О проведении обучения по охране труда');
  await addVersion(author1, id, docxFile(300 * 1024, 51), 'Охрана_труда.docx');
  await author1.req('POST', `/api/v1/documents/${id}/edit`);

  await stand.stopStorage();
  const file = docxFile(1024 * 1024, 52);
  const key = 'K5-' + id;
  const fail = await author1.upload(id, file, 'Охрана_труда.docx', key);
  assert.equal(fail.status, 503);
  assert.match(fail.data.message, /Хранилище временно недоступно/);
  const cardDown = await author1.req('GET', `/api/v1/documents/${id}`);
  assert.equal(cardDown.status, 200);
  assert.equal(cardDown.data.storage_available, false);
  assert.equal(cardDown.data.document.current_version, 1);
  assert.equal(cardDown.data.document.status, 'draft');

  await stand.startStorage();
  const ok = await author1.upload(id, file, 'Охрана_труда.docx', key);
  assert.equal(ok.status, 201);
  const repeat = await author1.upload(id, file, 'Охрана_труда.docx', key);
  assert.equal(repeat.status, 200);
  const hist = (await author1.req('GET', `/api/v1/documents/${id}/versions`)).data;
  assert.equal(hist.length, 2);
  note('TC05', { fail: fail.status, msg: fail.data.message, cardStatus: cardDown.status, current: cardDown.data.document.current_version, ok: ok.status, n: ok.data.number, count: hist.length });
});

test('ТС-06 Расхождение контрольной суммы', async () => {
  const id = await newDoc('О приёме студентов на практику');
  await addVersion(author1, id, docxFile(120 * 1024, 61), 'Практика.docx');
  await author1.req('POST', `/api/v1/documents/${id}/edit`);
  const file = docxFile(130 * 1024, 62);
  const r = await storageUpload(stand, id, file, 'Практика.docx',
    { userId: U.author01.id, key: crypto.randomUUID(), base: 1, sum: sha(Buffer.from('другой файл')) });
  const body = await r.json();
  assert.equal(r.status, 409);
  assert.equal(body.code, 'CHECKSUM_MISMATCH');
  const hist = (await author1.req('GET', `/api/v1/documents/${id}/versions`)).data;
  assert.equal(hist.length, 1);
  note('TC06', { code: r.status, err: body.code, count: hist.length });
  await author1.req('DELETE', `/api/v1/documents/${id}/edit`);
});

test('ТС-07 Ограничения на формат и размер файла', async () => {
  const id = await newDoc('Договор поставки серверного оборудования', { kind: 'Договор' });
  await author1.req('POST', `/api/v1/documents/${id}/edit`);
  const exe = await author1.upload(id, Buffer.from('MZ.....'), 'setup.exe', crypto.randomUUID());
  assert.equal(exe.status, 400);
  const big = await author1.upload(id, docxFile(50 * 1024 * 1024 + 1, 71), 'Спецификация.xlsx', crypto.randomUUID());
  assert.equal(big.status, 400);
  const edge = await author1.upload(id, docxFile(50 * 1024 * 1024, 72), 'Спецификация.xlsx', crypto.randomUUID());
  assert.equal(edge.status, 201);
  note('TC07', { exe: exe.status, exeMsg: exe.data.message, big: big.status, bigMsg: big.data.message, edge: edge.status });
});

test('ТС-08 Обращение к хранилищу без сервисного токена', async () => {
  const noToken = await fetch(`${stand.storageUrl}/storage/v1/documents/1/versions`, { headers: { 'X-User-Id': '1' } });
  const wrong = await fetch(`${stand.storageUrl}/storage/v1/documents/1/versions`, { headers: { 'X-User-Id': '1', Authorization: 'Bearer wrong' } });
  const good = await fetch(`${stand.storageUrl}/storage/v1/documents/1/versions`, { headers: { 'X-User-Id': '1', Authorization: `Bearer ${TOKEN}` } });
  assert.equal(noToken.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(good.status, 200);
  note('TC08', { noToken: noToken.status, wrong: wrong.status, good: good.status });
});

test('ТС-09 Возврат на доработку и повторное согласование', async () => {
  const id = await newDoc('О дежурстве системных администраторов');
  await addVersion(author1, id, docxFile(90 * 1024, 91), 'Дежурство.docx');
  await author1.req('POST', `/api/v1/documents/${id}/submit`);
  const noComment = await sogl1.req('POST', `/api/v1/documents/${id}/decision`, { json: { decision: 'return' } });
  assert.equal(noComment.status, 400);
  const ret = await sogl1.req('POST', `/api/v1/documents/${id}/decision`, { json: { decision: 'return', comment: 'Уточните график дежурств' } });
  assert.equal(ret.data.status, 'rework');
  await addVersion(author1, id, docxFile(95 * 1024, 92), 'Дежурство.docx', 'Исправлено по замечаниям');
  const appr = await approveFully(id);
  assert.equal(appr.data.status, 'approved');
  const hist = (await author1.req('GET', `/api/v1/documents/${id}/versions`)).data;
  assert.deepEqual(hist.map((v) => v.frozen), [false, true]);
  note('TC09', { noComment: noComment.status, ret: ret.data.status, final: appr.data.status, frozen: hist.map((v) => v.frozen) });
});

test('ТС-10 Загрузка от устаревшей базовой версии', async () => {
  const id = await newDoc('О порядке доступа к серверной');
  await addVersion(author1, id, docxFile(70 * 1024, 101), 'Доступ_в_серверную.docx');
  await addVersion(author1, id, docxFile(75 * 1024, 102), 'Доступ_в_серверную.docx');
  await author2.req('POST', `/api/v1/documents/${id}/edit`);
  const file = docxFile(80 * 1024, 103);
  const r = await storageUpload(stand, id, file, 'Доступ_в_серверную.docx',
    { userId: U.author02.id, key: crypto.randomUUID(), base: 1, sum: sha(file) });
  const body = await r.json();
  assert.equal(r.status, 409);
  assert.equal(body.code, 'BASE_OUTDATED');
  note('TC10', { code: r.status, err: body.code, msg: body.message });
  await author2.req('DELETE', `/api/v1/documents/${id}/edit`);
});

test('ТС-11 История версий и скачивание версии', async () => {
  const id = await newDoc('О составе комиссии по приёмке работ');
  const files = [docxFile(60 * 1024, 111), docxFile(65 * 1024, 112)];
  await addVersion(author1, id, files[0], 'Приказ_о_комиссии.docx', 'Проект');
  await addVersion(author2, id, files[1], 'Приказ_о_комиссии.docx', 'Добавлен председатель');
  const hist = (await sogl1.req('GET', `/api/v1/documents/${id}/versions`));
  assert.equal(hist.status, 200);
  assert.deepEqual(hist.data.map((v) => [v.number, v.author_id, v.comment]),
    [[1, U.author01.id, 'Проект'], [2, U.author02.id, 'Добавлен председатель']]);
  const dl = await author1.req('GET', `/api/v1/documents/${id}/versions/2/content`);
  assert.equal(dl.status, 200);
  assert.equal(sha(dl.data), sha(files[1]));
  assert.match(dl.headers.get('content-disposition'), /filename\*=UTF-8''/);
  note('TC11', { hist: hist.status, rows: hist.data.length, dl: dl.status, disp: dl.headers.get('content-disposition') });
});

test('ТС-12 Отправка на согласование при незавершённом редактировании', async () => {
  const id = await newDoc('Об утверждении регламента резервного копирования');
  await addVersion(author1, id, docxFile(80 * 1024, 131), 'Регламент.docx');
  assert.equal((await author1.req('POST', `/api/v1/documents/${id}/edit`)).status, 200);
  const r = await author1.req('POST', `/api/v1/documents/${id}/submit`);
  const card = (await author1.req('GET', `/api/v1/documents/${id}`)).data;
  note('TC12', { submit: r.status, msg: r.data.message, status: card.document.status, locked: card.lock.locked });
  assert.equal(r.status, 409);
  assert.equal(card.document.status, 'draft');
  await author1.req('DELETE', `/api/v1/documents/${id}/edit`);
  const ok = await author1.req('POST', `/api/v1/documents/${id}/submit`);
  assert.equal(ok.status, 200);
  note('TC12', { after: ok.status });
});

test('НФТ-01 Время загрузки и получения истории', async () => {
  const id = await newDoc('Проверка производительности');
  await author1.req('POST', `/api/v1/documents/${id}/edit`);
  const file = docxFile(20 * 1024 * 1024, 121);
  const t0 = performance.now();
  const up = await author1.upload(id, file, 'Большой_файл.docx', crypto.randomUUID());
  const uploadMs = performance.now() - t0;
  assert.equal(up.status, 201);
  assert.ok(uploadMs < 5000);
  const times = await Promise.all(Array.from({ length: 50 }, async () => {
    const s = performance.now();
    const r = await author1.req('GET', `/api/v1/documents/${id}/versions`);
    assert.equal(r.status, 200);
    return performance.now() - s;
  }));
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95) - 1];
  assert.ok(p95 < 300);
  note('NFR01', { uploadMs: Math.round(uploadMs), p95: Math.round(p95), max: Math.round(times.at(-1)) });
});

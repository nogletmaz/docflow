// Модуль хранения версий: файлы версий на диске и контрольные суммы
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ALLOWED_EXT = ['docx', 'xlsx', 'pdf'];
export const MAX_SIZE = 50 * 1024 * 1024; // НФТ-04

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function extensionOf(name) {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}

// Проверка формата по расширению и сигнатуре файла
export function checkFormat(name, buf) {
  const ext = extensionOf(name);
  if (!ALLOWED_EXT.includes(ext)) return false;
  if (ext === 'pdf') return buf.subarray(0, 4).toString('latin1') === '%PDF';
  return buf[0] === 0x50 && buf[1] === 0x4b; // DOCX и XLSX являются ZIP-архивами
}

export class FileStore {
  constructor(dataDir) {
    this.root = path.join(dataDir, 'files');
    fs.mkdirSync(this.root, { recursive: true });
  }
  pathOf(docId, number) {
    return path.join(this.root, String(docId), `v${number}.bin`);
  }
  save(docId, number, buf) {
    const p = this.pathOf(docId, number);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    // флаг wx не позволяет перезаписать уже существующую версию
    fs.writeFileSync(p, buf, { flag: 'wx' });
  }
  read(docId, number) {
    return fs.readFileSync(this.pathOf(docId, number));
  }
}

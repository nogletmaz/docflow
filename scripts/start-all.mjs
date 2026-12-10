// Запуск обоих модулей одной командой на учебном стенде
import { spawn } from 'node:child_process';

const run = (file) => spawn(process.execPath, ['--env-file-if-exists=.env', file], { stdio: 'inherit' });
const children = [run('storage-service/src/server.js'), run('docflow-service/src/server.js')];
const stop = () => { children.forEach((c) => c.kill()); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

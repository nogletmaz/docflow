// Сборка веб-интерфейса из исходников JSX в каталог web/dist
import { build } from 'esbuild';
import fs from 'node:fs';

fs.mkdirSync('web/dist', { recursive: true });
await build({
  entryPoints: ['web/src/main.jsx'],
  bundle: true,
  minify: process.env.NODE_ENV === 'production',
  outfile: 'web/dist/app.js',
  jsx: 'automatic',
  loader: { '.js': 'jsx' },
  define: { 'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'development') },
  target: ['es2020'],
});
fs.copyFileSync('web/index.html', 'web/dist/index.html');
fs.copyFileSync('web/styles.css', 'web/dist/styles.css');
console.log('Веб-интерфейс собран в web/dist');

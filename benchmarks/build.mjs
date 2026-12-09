import { build } from 'esbuild';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
await mkdir(path.join(root, 'dist'), { recursive: true });
await build({ absWorkingDir: root, entryPoints: ['browser-entry.mjs'], bundle: true,
  platform: 'browser', format: 'iife', target: 'es2022', minify: false,
  outfile: path.join(root, 'dist/browser.bundle.js'), legalComments: 'inline' });
await copyFile(path.join(root, 'browser.html'), path.join(root, 'dist/browser.html'));
const licenses = [];
for (const name of ['@msgpack/msgpack', 'msgpackr', 'cbor-x']) {
  for (const filename of ['LICENSE', 'LICENSE.md', 'LICENSE.txt']) {
    try { licenses.push(name + '\n' + await readFile(path.join(root, 'node_modules', name, filename), 'utf8')); break; } catch {}
  }
}
await writeFile(path.join(root, 'dist/THIRD_PARTY_LICENSES.txt'), licenses.join('\n\n'), 'utf8');

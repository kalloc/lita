import { build } from 'esbuild';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
export async function buildQueryBrowser() {
  const output = path.join(root, 'query-dist');
  await mkdir(output, { recursive: true });
  await build({ absWorkingDir: root, entryPoints: ['query-browser.mjs'], bundle: true,
    platform: 'browser', format: 'iife', target: 'es2022', minify: false,
    outfile: path.join(output, 'query-browser.bundle.js'), legalComments: 'inline' });
  await copyFile(path.join(root, 'query-browser.html'), path.join(output, 'query-browser.html'));
  await writeFile(path.join(output, 'THIRD_PARTY_LICENSES.txt'), 'msgpackr\n' + await readFile(path.join(root, 'node_modules/msgpackr/LICENSE'), 'utf8'), 'utf8');
  return output;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildQueryBrowser();

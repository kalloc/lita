import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), out = path.join(root, 'test-results');
await mkdir(out, { recursive: true });
const compiled = await build({ absWorkingDir: root, entryPoints: ['test/browser-entry.mjs'], bundle: true, platform: 'browser', format: 'iife', target: 'es2022', write: false, legalComments: 'inline' });
const source = compiled.outputFiles[0].contents;
await writeFile(path.join(out, 'browser-smoke.bundle.js'), source);
await writeFile(path.join(out, 'THIRD_PARTY_LICENSES.txt'), 'msgpackr\n' + await readFile(path.join(root, 'node_modules/msgpackr/LICENSE'), 'utf8'));
const server = createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (request.url === '/smoke.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(source); }
  else { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><meta charset="utf-8"><title>Lita SDK tests</title><script src="/smoke.js"></script>'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  const explicit = process.env.LITA_CHROMIUM_EXECUTABLE;
  let launch = { headless: true }, binarySource;
  if (explicit) {
    launch.executablePath = explicit;
    binarySource = 'explicit-executable';
  } else if (process.platform === 'linux') {
    const { default: bundled } = await import('@sparticuz/chromium');
    launch = { ...launch, executablePath: await bundled.executablePath(), args: bundled.args };
    binarySource = 'npm:@sparticuz/chromium';
  } else {
    // macOS (including Apple Silicon) and Windows use Playwright's matching
    // platform build, installed by `npx playwright install chromium`.
    binarySource = 'playwright-managed';
  }
  browser = await chromium.launch(launch);
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => typeof globalThis.LitaSDKSmoke === 'function');
  const result = { ...await page.evaluate(() => globalThis.LitaSDKSmoke()), runtime: 'browser', browserVersion: browser.version(), binarySource, platform: process.platform, arch: process.arch, recordedAt: new Date().toISOString() };
  await writeFile(path.join(out, 'browser.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }

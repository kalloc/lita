import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { gzipSync, brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import { makeFixtures, makeCodecs } from './numeric-core.mjs';
import { runNumericBenchmarks, exportCrossVectors, checkCrossVectors } from './numeric-browser.mjs';
import { buildNumericBrowser } from './numeric-build.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1) ?? fallback;
const onlyNode = args.includes('--node-only');
const onlyBrowser = args.includes('--browser-only');
if (onlyNode && onlyBrowser) throw new Error('Choose either --node-only or --browser-only');
const output = path.resolve(root, option('--output', 'numeric-results'));
const settings = { rounds: Number(option('--rounds', 7)), targetMs: Number(option('--target-ms', 60)), warmupMs: Number(option('--warmup-ms', 80)) };
await fs.mkdir(output, { recursive: true });
if (!args.includes('--overwrite')) for (const name of ['node.json', 'browser.json']) {
  try { await fs.access(path.join(output, name)); throw new Error('Output already contains measurements; use a new --output directory or explicit --overwrite: ' + output); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const save = (name, value) => fs.writeFile(path.join(output, name), JSON.stringify(value, null, 2) + '\n');
const readMaybe = async name => { try { return (await fs.readFile(name, 'utf8')).trim(); } catch { return null; } };
const packages = {};
for (const name of ['msgpackr', 'playwright', 'esbuild', '@sparticuz/chromium']) {
  try { packages[name] = JSON.parse(await fs.readFile(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version; } catch {}
}
const runId = randomUUID();
const environment = { runId, recordedAt: new Date().toISOString(), platform: process.platform, arch: process.arch,
  node: process.version, v8: process.versions.v8, cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length,
  availableParallelism: os.availableParallelism(), cpuLimit: await readMaybe('/sys/fs/cgroup/cpu.max'),
  memoryLimit: await readMaybe('/sys/fs/cgroup/memory.max'), packages };
const sourceNames = ['numeric-core.mjs', 'numeric-browser.mjs', 'numeric-browser.html', 'numeric-build.mjs', 'numeric-run.mjs', 'package.json', 'package-lock.json'];
async function sourceHashes() {
  return Object.fromEntries(await Promise.all(sourceNames.map(async name => [name, createHash('sha256').update(await fs.readFile(path.join(root, name))).digest('hex')])));
}
const manifestBefore = await sourceHashes();
await save('environment.json', environment);
await save('settings.json', settings);
console.log('NUMERIC_ENVIRONMENT ' + JSON.stringify(environment));

if (!onlyBrowser) {
  const result = await runNumericBenchmarks({ ...settings, progress: message => console.log('NUMERIC_NODE_PROGRESS ' + JSON.stringify(message)) });
  await save('node.json', { ...result, runId, environment });
  console.log('NUMERIC_NODE_COMPLETE');
}

// Size/compression use complete independently compressed message payloads; CPU timings above exclude this work.
const sizes = [];
for (const fixture of makeFixtures()) for (const codec of makeCodecs()) {
  const records = fixture.entries.map(entry => Uint8Array.from(codec.encode(entry)));
  const summarize = numbers => ({ mean: numbers.reduce((a, b) => a + b, 0) / numbers.length, min: Math.min(...numbers), max: Math.max(...numbers) });
  sizes.push({ fixture: fixture.id, codec: codec.id, variants: records.length,
    rawBytes: summarize(records.map(bytes => bytes.byteLength)),
    gzipBytes: summarize(records.map(bytes => gzipSync(bytes, { level: 6 }).length)),
    brotliBytes: summarize(records.map(bytes => brotliCompressSync(bytes, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }).length)),
    scope: 'Whole message payload compressed independently; no framing, cross-message dictionary or compression CPU timing' });
}
await save('sizes.json', { runId, gzipLevel: 6, brotliQuality: 5, results: sizes });

if (!onlyNode) {
  const dist = await buildNumericBrowser();
  const files = {
    '/': ['numeric-browser.html', 'text/html; charset=utf-8'],
    '/numeric-browser.html': ['numeric-browser.html', 'text/html; charset=utf-8'],
    '/numeric-browser.bundle.js': ['numeric-browser.bundle.js', 'text/javascript; charset=utf-8'],
  };
  const server = createServer(async (req, res) => {
    try {
      const file = files[new URL(req.url, 'http://127.0.0.1').pathname];
      if (!file) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-store',
        'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
      res.end(await fs.readFile(path.join(dist, file[0])));
    } catch (error) { if (!res.headersSent) res.writeHead(500); res.end(String(error)); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    const { chromium } = await import('playwright');
    let launch = { headless: true };
    let binarySource = 'playwright-managed';
    if (process.env.LITA_CHROMIUM_EXECUTABLE) {
      launch.executablePath = process.env.LITA_CHROMIUM_EXECUTABLE; binarySource = 'explicit-executable';
    } else {
      const { default: bundled } = await import('@sparticuz/chromium');
      launch = { ...launch, executablePath: await bundled.executablePath(), args: bundled.args };
      binarySource = 'npm:@sparticuz/chromium';
    }
    browser = await chromium.launch(launch);
    const page = await browser.newPage();
    page.on('console', message => { if (message.text().startsWith('NUMERIC_BENCH_PROGRESS')) console.log(message.text()); });
    page.on('pageerror', error => console.error('NUMERIC_PAGE_ERROR ' + error.message));
    await page.goto('http://127.0.0.1:' + server.address().port + '/');
    await page.waitForFunction(() => !!globalThis.LitaNumericBench);
    const browserResult = await page.evaluate(options => globalThis.LitaNumericBench.run(options), settings);
    browserResult.environment = { ...browserResult.environment, browserVersion: browser.version(), binarySource, launchArgs: launch.args ?? [], host: environment };
    await save('browser.json', { ...browserResult, runId });
    const nodeToBrowser = await page.evaluate(vectors => globalThis.LitaNumericBench.checkCrossVectors(vectors), exportCrossVectors());
    const browserVectors = await page.evaluate(() => globalThis.LitaNumericBench.exportCrossVectors());
    const browserToNode = checkCrossVectors(browserVectors);
    await save('cross-runtime.json', { runId, scope: 'First variant of every fixture and codec in both directions; all variants separately round-tripped within both runtimes',
      passed: true, checks: nodeToBrowser.length + browserToNode.length, nodeToBrowser, browserToNode });
    console.log('NUMERIC_BROWSER_COMPLETE ' + browser.version());
  } catch (error) {
    await save('browser-error.json', { runId, error: String(error.stack ?? error) });
    process.exitCode = 1; console.error('NUMERIC_BROWSER_FAILED ' + String(error));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
const manifestAfter = await sourceHashes();
if (JSON.stringify(manifestBefore) !== JSON.stringify(manifestAfter)) throw new Error('Sources changed while benchmark was running');
await save('source-sha256.json', { runId, sha256: manifestBefore });
console.log('NUMERIC_RESULTS ' + output);

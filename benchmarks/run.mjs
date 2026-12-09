import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { gzipSync, brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import { randomUUID, createHash } from 'node:crypto';
import { makeCodecs, makeFixtures, runBenchmarks } from './core.mjs';
import { fidelityCaseIds, exportFidelity, checkFidelity, fidelitySelfTest } from './fidelity.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(root, 'results');
await fs.mkdir(output, { recursive: true });
const onlyNode = process.argv.includes('--node-only');
const onlyBrowser = process.argv.includes('--browser-only');
const settings = { rounds: 7, targetMs: 60, warmupMs: 80 };
const readMaybe = async name => { try { return (await fs.readFile(name, 'utf8')).trim(); } catch { return null; } };
const packages = {};
for (const name of ['@msgpack/msgpack', 'msgpackr', 'cbor-x', 'playwright', 'esbuild', '@sparticuz/chromium']) {
  try { packages[name] = JSON.parse(await fs.readFile(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version; } catch {}
}
const environment = { platform: process.platform, arch: process.arch, node: process.version,
  v8: process.versions.v8, cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length,
  availableParallelism: os.availableParallelism(),
  cpuLimit: await readMaybe('/sys/fs/cgroup/cpu.max'), memoryLimit: await readMaybe('/sys/fs/cgroup/memory.max'), packages };
const save = (name, value) => fs.writeFile(path.join(output, name), JSON.stringify(value, null, 2) + '\n');
await save('environment.json', { recordedAt: new Date().toISOString(), ...environment });

if (!onlyBrowser) {
  console.log('NODE_START ' + JSON.stringify(environment));
  const nodeResult = await runBenchmarks({ ...settings, progress: message => console.log('NODE_PROGRESS ' + JSON.stringify(message)) });
  await save('node.json', { recordedAt: new Date().toISOString(), environment, ...nodeResult });
  await save('node-fidelity.json', fidelitySelfTest());
  const sizes = [];
  for (const fixture of makeFixtures()) for (const codec of makeCodecs()) {
    const records = fixture.values.map(v => Uint8Array.from(codec.encode(v)));
    const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
    sizes.push({ fixture: fixture.id, codec: codec.id, corpusSize: records.length,
      rawBytesMean: mean(records.map(b => b.length)),
      gzipBytesMean: mean(records.map(b => gzipSync(b, { level: 6 }).length)),
      brotliBytesMean: mean(records.map(b => brotliCompressSync(b, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }).length)),
      note: 'Each complete message compressed independently; not a streaming compression benchmark.' });
  }
  await save('sizes.json', sizes);
  console.log('NODE_COMPLETE');
}

if (!onlyNode) {
  await import('./build.mjs');
  const codecMap = new Map(makeCodecs().map(c => [c.id, c]));
  const gates = new Map();
  const gateServerResults = [];
  function frame(codec, value) {
    const payload = codec.encode(value);
    const out = Buffer.allocUnsafe(payload.byteLength + 4);
    out.writeUInt32BE(payload.byteLength, 0); out.set(payload, 4); return out;
  }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/gate') {
        const codec = codecMap.get(url.searchParams.get('codec'));
        const token = url.searchParams.get('token');
        if (!codec || !token || gates.has(token)) { res.writeHead(400); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.flushHeaders();
        const gate = { res, codec, fastSent: 9, released: false };
        gates.set(token, gate);
        for (let i = 0; i < 9; i++) {
          const chunk = frame(codec, { kind: 'data', entity: i, value: { id: i, name: 'ready-' + i } });
          res.write(chunk.subarray(0, 3)); res.write(chunk.subarray(3));
        }
        res.on('close', () => gates.delete(token));
        return;
      }
      if (url.pathname === '/release' && req.method === 'POST') {
        const gate = gates.get(url.searchParams.get('token'));
        if (!gate || gate.released) { res.writeHead(409); res.end(); return; }
        gate.released = true;
        gateServerResults.push({ codec: gate.codec.id, fastSentBeforeRelease: gate.fastSent, released: true });
        res.writeHead(204); res.end();
        gate.res.write(frame(gate.codec, { kind: 'data', entity: 9, value: { id: 9, name: 'held-until-client-release' } }));
        gate.res.end(frame(gate.codec, { kind: 'complete' }));
        return;
      }
      const files = { '/': ['browser.html', 'text/html; charset=utf-8'], '/browser.html': ['browser.html', 'text/html; charset=utf-8'], '/browser.bundle.js': ['browser.bundle.js', 'text/javascript; charset=utf-8'] };
      const selected = files[url.pathname];
      if (!selected) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': selected[1], 'Cache-Control': 'no-store',
        'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
      res.end(await fs.readFile(path.join(root, 'dist', selected[0])));
    } catch (error) { if (!res.headersSent) res.writeHead(500); res.end(String(error)); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    const { chromium } = await import('playwright');
    let launch = { headless: true };
    let source = 'playwright-managed';
    if (process.env.LITA_CHROMIUM_EXECUTABLE) {
      launch.executablePath = process.env.LITA_CHROMIUM_EXECUTABLE; source = 'explicit-executable';
    } else {
      try {
        const { default: bundled } = await import('@sparticuz/chromium');
        launch = { ...launch, executablePath: await bundled.executablePath(), args: bundled.args };
        source = 'npm:@sparticuz/chromium';
      } catch {}
    }
    browser = await chromium.launch(launch);
    const page = await browser.newPage();
    page.on('console', message => { if (message.text().startsWith('BENCH_PROGRESS')) console.log(message.text()); });
    page.on('pageerror', error => console.error('PAGE_ERROR ' + error.message));
    await page.goto('http://127.0.0.1:' + server.address().port + '/');
    await page.waitForFunction(() => !!globalThis.LitaBench);
    const browserResult = await page.evaluate(options => globalThis.LitaBench.run(options), settings);
    browserResult.environment.browserVersion = browser.version();
    browserResult.environment.binarySource = source;
    browserResult.environment.launchArgs = launch.args ?? [];
    browserResult.environment.host = environment;
    await save('browser.json', browserResult);
    const cross = [];
    for (const codecId of codecMap.keys()) for (const caseId of fidelityCaseIds) {
      const sent = exportFidelity(codecId, caseId);
      const received = await page.evaluate(({ codecId, caseId, sent }) => globalThis.LitaBench.checkFidelity(codecId, caseId, sent), { codecId, caseId, sent });
      cross.push({ codec: codecId, case: caseId, direction: 'node-to-browser', ...received });
      const reverse = await page.evaluate(({ codecId, caseId }) => globalThis.LitaBench.exportFidelity(codecId, caseId), { codecId, caseId });
      cross.push({ codec: codecId, case: caseId, direction: 'browser-to-node', ...checkFidelity(codecId, caseId, reverse) });
    }
    for (const [encoder, decoder] of [['msgpack', 'msgpackr'], ['msgpackr', 'msgpack']]) for (const caseId of fidelityCaseIds) {
      const sent = exportFidelity(encoder, caseId);
      const checked = await page.evaluate(({ decoder, caseId, sent }) => globalThis.LitaBench.checkFidelity(decoder, caseId, sent), { decoder, caseId, sent });
      cross.push({ codec: encoder + '->' + decoder, case: caseId, direction: 'node-to-browser-cross-library', ...checked });
    }
    await save('cross-runtime-fidelity.json', cross);
    const gateResults = [];
    for (const codecId of codecMap.keys()) gateResults.push(await page.evaluate(({ codecId, token }) => globalThis.LitaBench.gate(codecId, token), { codecId, token: randomUUID() }));
    await save('http-gates.json', { browser: gateResults, server: gateServerResults,
      scope: 'Framed-message delivery integration check, not a complete Lita executor or throughput benchmark.' });
    console.log('BROWSER_COMPLETE ' + browser.version());
  } catch (error) {
    await save('browser-error.json', { error: String(error.stack ?? error) });
    process.exitCode = 1; console.error('BROWSER_FAILED ' + String(error));
  } finally {
    if (browser) await browser.close();
    for (const gate of gates.values()) gate.res.destroy();
    await new Promise(resolve => server.close(resolve));
  }
}
const manifest = {};
for (const name of ['core.mjs', 'run.mjs', 'browser-entry.mjs', 'fidelity.mjs', 'package-lock.json']) {
  manifest[name] = createHash('sha256').update(await fs.readFile(path.join(root, name))).digest('hex');
}
await save('source-sha256.json', manifest);
console.log('RESULTS ' + output);

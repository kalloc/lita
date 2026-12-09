import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { gzipSync, brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import { makeFixtures, makeCodecs, selfTest, CONTRACT_DESCRIPTOR, CONTRACT_BYTES, CONTRACT_BASE64 } from './query-core.mjs';
import { runQueryBenchmarks, exportCrossVectors, checkCrossVectors } from './query-browser.mjs';
import { buildQueryBrowser } from './query-build.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1) ?? fallback;
const onlyNode = args.includes('--node-only');
const onlyBrowser = args.includes('--browser-only');
if (onlyNode && onlyBrowser) throw new Error('Choose either --node-only or --browser-only');
const output = path.resolve(root, option('--output', 'query-results'));
const settings = { rounds: Number(option('--rounds', 7)), targetMs: Number(option('--target-ms', 60)), warmupMs: Number(option('--warmup-ms', 80)), includeIR: !args.includes('--no-ir') };

async function verifyContract() {
  const bytes = await fs.readFile(path.join(root, 'query-contract.json'));
  const digest = createHash('sha256').update(bytes).digest();
  if (!digest.equals(Buffer.from(CONTRACT_BYTES)) || digest.toString('base64') !== CONTRACT_BASE64) throw new Error('Contract fingerprint does not match the actual query-contract.json file bytes');
  if (JSON.stringify(JSON.parse(bytes.toString('utf8'))) !== JSON.stringify(CONTRACT_DESCRIPTOR)) throw new Error('Contract descriptor file and runtime object differ');
  return { algorithm: 'SHA-256', descriptor: 'query-contract.json', descriptorBytes: bytes.byteLength, digestBytes: digest.byteLength, hex: digest.toString('hex'), base64: digest.toString('base64'), verified: true };
}

const contract = await verifyContract();
if (args.includes('--self-check')) {
  const result = await selfTest();
  const cross = checkCrossVectors(exportCrossVectors());
  const dist = await buildQueryBrowser();
  console.log(JSON.stringify({ passed: true, contract, selfTest: result, localCrossVectorChecks: cross, browserBuild: dist, measured: false }, null, 2));
} else {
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
  const sourceNames = ['query-core.mjs', 'query-contract.json', 'query-browser.mjs', 'query-browser.html', 'query-build.mjs', 'query-run.mjs', 'package.json', 'package-lock.json'];
  async function sourceHashes() {
    return Object.fromEntries(await Promise.all(sourceNames.map(async name => [name, createHash('sha256').update(await fs.readFile(path.join(root, name))).digest('hex')])));
  }
  const manifestBefore = await sourceHashes();
  await save('environment.json', environment);
  await save('settings.json', { ...settings, contract });
  console.log('QUERY_ENVIRONMENT ' + JSON.stringify(environment));

  if (!onlyBrowser) {
    const result = await runQueryBenchmarks({ ...settings, progress: message => console.log('QUERY_NODE_PROGRESS ' + JSON.stringify(message)) });
    await save('node.json', { ...result, runId, contract, environment });
    console.log('QUERY_NODE_COMPLETE');
  }

  // Payload byte counting and compression are deliberately outside all CPU measurements.
  const sizes = [];
  const fixtures = makeFixtures();
  const codecs = makeCodecs();
  const summarize = numbers => ({ first: numbers[0], mean: numbers.reduce((a, b) => a + b, 0) / numbers.length, min: Math.min(...numbers), max: Math.max(...numbers) });
  function sizeRecord(fixture, codec, records, scope) {
    return { fixture: fixture.id, codec, variants: records.length,
      rawBytes: summarize(records.map(bytes => bytes.byteLength)),
      gzipBytes: summarize(records.map(bytes => gzipSync(bytes, { level: 6 }).length)),
      brotliBytes: summarize(records.map(bytes => brotliCompressSync(bytes, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }).length)),
      scope };
  }
  const exampleDir = path.join(output, 'examples');
  await fs.mkdir(exampleDir, { recursive: true });
  const examples = [];
  function xxd(bytes) {
    const rows = [];
    for (let i = 0; i < bytes.length; i += 16) {
      const block = bytes.subarray(i, i + 16);
      const hex = Array.from(block, value => value.toString(16).padStart(2, '0')).join(' ').padEnd(47);
      const text = Array.from(block, value => value >= 32 && value < 127 ? String.fromCharCode(value) : '.').join('');
      rows.push(i.toString(16).padStart(8, '0') + ': ' + hex + '  ' + text);
    }
    return rows.join('\n') + '\n';
  }
  for (const fixture of fixtures) {
    const first = fixture.entries[0];
    if (fixture.entries.some(entry => !entry.sourceValue)) throw new Error('Every fixture variant must provide its historical sourceValue');
    const legacy = fixture.entries.map(entry => Buffer.from(JSON.stringify(entry.sourceValue), 'utf8'));
    sizes.push(sizeRecord(fixture, 'json-source-reference', legacy, 'Size-only reference: historical JSON envelope containing textual DSL; no AST, no shared-contract digest, no DSL parser CPU measurement'));
    for (const codec of codecs) {
      const records = fixture.entries.map(entry => {
        const value = codec.encode(entry);
        return typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
      });
      sizes.push(sizeRecord(fixture, codec.id, records, 'Whole query payload including the same 32-byte contract digest (JSON base64, binary bin); independently compressed, without framing or cross-message dictionary'));
    }
    const namedText = codecs.find(codec => codec.id === 'json').encode(first);
    const binary = Buffer.from(codecs.find(codec => codec.id === 'msgpack').encode(first));
    const names = { named: fixture.id + '-named.json', source: fixture.id + '-source.json', binary: fixture.id + '.bin', xxd: fixture.id + '.xxd.txt' };
    await fs.writeFile(path.join(exampleDir, names.named), namedText);
    await fs.writeFile(path.join(exampleDir, names.source), legacy[0]);
    await fs.writeFile(path.join(exampleDir, names.binary), binary);
    await fs.writeFile(path.join(exampleDir, names.xxd), xxd(binary));
    examples.push({ fixture: fixture.id, variant: 0, files: Object.fromEntries(Object.entries(names).map(([key, name]) => [key, 'examples/' + name])),
      bytes: { namedJSON: Buffer.byteLength(namedText, 'utf8'), sourceJSON: legacy[0].byteLength, binary: binary.byteLength } });
  }
  await save('sizes.json', { runId, gzipLevel: 6, brotliQuality: 5, compressionScope: 'Each message independently; compression CPU is not timed', contract, results: sizes, examples });

  if (!onlyNode) {
    const dist = await buildQueryBrowser();
    const files = {
      '/': ['query-browser.html', 'text/html; charset=utf-8'],
      '/query-browser.html': ['query-browser.html', 'text/html; charset=utf-8'],
      '/query-browser.bundle.js': ['query-browser.bundle.js', 'text/javascript; charset=utf-8'],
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
      page.on('console', message => { if (message.text().startsWith('QUERY_BENCH_PROGRESS')) console.log(message.text()); });
      page.on('pageerror', error => console.error('QUERY_PAGE_ERROR ' + error.message));
      await page.goto('http://127.0.0.1:' + server.address().port + '/');
      await page.waitForFunction(() => !!globalThis.LitaQueryBench);
      const browserResult = await page.evaluate(options => globalThis.LitaQueryBench.run(options), settings);
      browserResult.environment = { ...browserResult.environment, browserVersion: browser.version(), binarySource, launchArgs: launch.args ?? [], host: environment };
      await save('browser.json', { ...browserResult, runId, contract });
      const nodeToBrowser = await page.evaluate(vectors => globalThis.LitaQueryBench.checkCrossVectors(vectors), exportCrossVectors());
      const browserVectors = await page.evaluate(() => globalThis.LitaQueryBench.exportCrossVectors());
      const browserToNode = checkCrossVectors(browserVectors);
      await save('cross-runtime.json', { runId, scope: 'First variant of every fixture and codec in both directions, named AST and numeric execution IR checked; all variants separately round-tripped within both runtimes',
        passed: true, checks: nodeToBrowser.length + browserToNode.length, nodeToBrowser, browserToNode });
      console.log('QUERY_BROWSER_COMPLETE ' + browser.version());
    } catch (error) {
      await save('browser-error.json', { runId, error: String(error.stack ?? error) });
      process.exitCode = 1; console.error('QUERY_BROWSER_FAILED ' + String(error));
    } finally {
      if (browser) await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
  const manifestAfter = await sourceHashes();
  if (JSON.stringify(manifestBefore) !== JSON.stringify(manifestAfter)) throw new Error('Sources changed while benchmark was running');
  await save('source-sha256.json', { runId, unchanged: true, sha256: manifestBefore, sha256After: manifestAfter });
  console.log('QUERY_RESULTS ' + output);
}

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { gzipSync, brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import { CONTRACT_DESCRIPTOR, CONTRACT_BYTES, CONTRACT_BASE64 } from './query-core.mjs';
import { selfCheck, exportCrossVectors, checkCrossVectors } from './wasm-query-core.mjs';
import { runWasmQueryBenchmarks } from './wasm-query-browser.mjs';
import { buildWasmQueryBrowser } from './wasm-query-build.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1) ?? fallback;
const onlyNode = args.includes('--node-only');
const onlyBrowser = args.includes('--browser-only');
const selfCheckOnly = args.includes('--self-check');
if (onlyNode && onlyBrowser) throw new Error('Choose either --node-only or --browser-only');
const output = path.resolve(root, option('--output', selfCheckOnly ? 'wasm-query-checks' : 'wasm-query-results'));
const settings = {
  rounds: Number(option('--rounds', 7)),
  targetMs: Number(option('--target-ms', 60)),
  warmupMs: Number(option('--warmup-ms', 80)),
  diagnostics: !args.includes('--no-diagnostics'),
};
const save = (name, value) => fs.writeFile(path.join(output, name), JSON.stringify(value, null, 2) + '\n');
const readMaybe = async name => { try { return (await fs.readFile(name, 'utf8')).trim(); } catch { return null; } };
const sha256 = value => createHash('sha256').update(value).digest('hex');
const wasmBytes = await fs.readFile(path.join(root, '../wasm/dist/lita-codec.wasm'));
const wasmHash = sha256(wasmBytes);

async function verifyContract() {
  const bytes = await fs.readFile(path.join(root, 'query-contract.json'));
  const digest = createHash('sha256').update(bytes).digest();
  if (!digest.equals(Buffer.from(CONTRACT_BYTES)) || digest.toString('base64') !== CONTRACT_BASE64) throw new Error('Contract fingerprint mismatch');
  if (JSON.stringify(JSON.parse(bytes.toString('utf8'))) !== JSON.stringify(CONTRACT_DESCRIPTOR)) throw new Error('Runtime and file contract differ');
  return { algorithm: 'SHA-256', descriptor: 'query-contract.json', descriptorBytes: bytes.byteLength, hex: digest.toString('hex'), base64: digest.toString('base64'), verified: true };
}
const contract = await verifyContract();
await fs.mkdir(output, { recursive: true });
if (!args.includes('--overwrite')) for (const name of ['node.json', 'browser.json', 'self-check.json']) {
  try { await fs.access(path.join(output, name)); throw new Error('Output already contains a run; use a new --output directory: ' + output); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

const sourceNames = [
  'query-core.mjs', 'query-contract.json',
  'wasm-query-core.mjs', 'wasm-query-browser.mjs', 'wasm-query-browser.html',
  'wasm-query-build.mjs', 'wasm-query-run.mjs', 'package.json', 'package-lock.json',
  '../wasm/codec.mjs', '../wasm/core.ts', '../wasm/build.mjs',
  '../wasm/package.json', '../wasm/package-lock.json',
  '../wasm/dist/lita-codec.wasm', '../wasm/dist/build-info.json',
];
async function sourceHashes() {
  return Object.fromEntries(await Promise.all(sourceNames.map(async name => [name, sha256(await fs.readFile(path.join(root, name)))])));
}
const manifestBefore = await sourceHashes();
const runId = randomUUID();
const packages = {};
for (const name of ['msgpackr', 'playwright', 'esbuild', '@sparticuz/chromium']) {
  try { packages[name] = JSON.parse(await fs.readFile(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version; } catch {}
}
const environment = {
  runId, recordedAt: new Date().toISOString(),
  platform: process.platform, arch: process.arch, node: process.version, v8: process.versions.v8,
  cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, availableParallelism: os.availableParallelism(),
  cpuLimit: await readMaybe('/sys/fs/cgroup/cpu.max'), memoryLimit: await readMaybe('/sys/fs/cgroup/memory.max'), packages,
};
await save('environment.json', environment);
await save('settings.json', { ...settings, runId, contract, selfCheckOnly });
console.log('WASM_QUERY_ENVIRONMENT ' + JSON.stringify(environment));

const artifactFiles = [
  ['wasm-module', '../wasm/dist/lita-codec.wasm'],
  ['js-wrapper-source', '../wasm/codec.mjs'],
  ['wasm-core-source', '../wasm/core.ts'],
];
const artifactSizes = [];
for (const [kind, relative] of artifactFiles) {
  const bytes = await fs.readFile(path.join(root, relative));
  artifactSizes.push({
    kind, file: relative, rawBytes: bytes.byteLength,
    gzipBytes: gzipSync(bytes, { level: 6 }).length,
    brotliBytes: brotliCompressSync(bytes, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }).length,
    sha256: sha256(bytes),
  });
}
const wasmPackage = JSON.parse(await fs.readFile(path.join(root, '../wasm/package.json'), 'utf8'));
const buildInfo = JSON.parse(await fs.readFile(path.join(root, '../wasm/dist/build-info.json'), 'utf8'));
if (buildInfo.moduleSha256 !== wasmHash || buildInfo.moduleBytes !== wasmBytes.byteLength) throw new Error('WASM build metadata is stale');
if (buildInfo.sourceSha256 !== manifestBefore['../wasm/core.ts']) throw new Error('WASM module was not built from the current core source');
await save('artifacts.json', {
  runId, artifacts: artifactSizes,
  compression: { gzipLevel: 6, brotliQuality: 5, scope: 'Whole file independently; compression CPU not benchmarked' },
  wrapperRuntimeDependencies: wasmPackage.dependencies ?? {},
  compilerBuildDependencies: wasmPackage.devDependencies ?? {},
  buildInfo,
  scope: 'Module, JS wrapper source and compiler input are separate; benchmark UI/msgpackr bundle is not product codec size',
});

const checks = { runId, measured: !selfCheckOnly, node: null, browser: null };
if (!onlyBrowser) {
  if (selfCheckOnly) {
    checks.node = await selfCheck(wasmBytes, { diagnostics: settings.diagnostics });
    if (checks.node.module.sha256 !== wasmHash) throw new Error('Node loaded another WASM module');
    await save('node-self-check.json', { runId, ...checks.node });
  } else {
    const result = await runWasmQueryBenchmarks({
      ...settings, wasmBytes, progress: message => console.log('WASM_QUERY_NODE_PROGRESS ' + JSON.stringify(message)),
    });
    if (result.module.sha256 !== wasmHash) throw new Error('Node measured another WASM module');
    await save('node.json', { ...result, runId, contract, environment });
    checks.node = result.correctness;
  }
  console.log('WASM_QUERY_NODE_COMPLETE');
}

if (!onlyNode) {
  const dist = await buildWasmQueryBrowser();
  const distNames = ['wasm-query-browser.html', 'wasm-query-browser.bundle.js', 'lita-codec.wasm', 'THIRD_PARTY_LICENSES.txt'];
  const distHashes = Object.fromEntries(await Promise.all(distNames.map(async name => [name, sha256(await fs.readFile(path.join(dist, name)))])));
  if (distHashes['lita-codec.wasm'] !== wasmHash) throw new Error('Browser build contains another WASM module');
  await save('browser-build-sha256.json', { runId, sha256: distHashes });
  const files = {
    '/': ['wasm-query-browser.html', 'text/html; charset=utf-8'],
    '/wasm-query-browser.html': ['wasm-query-browser.html', 'text/html; charset=utf-8'],
    '/wasm-query-browser.bundle.js': ['wasm-query-browser.bundle.js', 'text/javascript; charset=utf-8'],
    '/lita-codec.wasm': ['lita-codec.wasm', 'application/wasm'],
  };
  const server = createServer(async (req, res) => {
    try {
      const file = files[new URL(req.url, 'http://127.0.0.1').pathname];
      if (!file) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, {
        'Content-Type': file[1], 'Cache-Control': 'no-store',
        'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
      });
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
      launch.executablePath = process.env.LITA_CHROMIUM_EXECUTABLE;
      binarySource = 'explicit-executable';
    } else {
      const { default: bundled } = await import('@sparticuz/chromium');
      launch = { ...launch, executablePath: await bundled.executablePath(), args: bundled.args };
      binarySource = 'npm:@sparticuz/chromium';
    }
    browser = await chromium.launch(launch);
    const page = await browser.newPage();
    page.on('console', message => { if (message.text().startsWith('WASM_QUERY_PROGRESS')) console.log(message.text()); });
    page.on('pageerror', error => console.error('WASM_QUERY_PAGE_ERROR ' + error.message));
    await page.goto('http://127.0.0.1:' + server.address().port + '/');
    await page.waitForFunction(() => !!globalThis.LitaWasmQueryBench);
    if (selfCheckOnly) {
      checks.browser = await page.evaluate(options => globalThis.LitaWasmQueryBench.selfCheck({ diagnostics: options.diagnostics }), settings);
      if (checks.browser.module.sha256 !== wasmHash) throw new Error('Browser checked another WASM module');
      await save('browser-self-check.json', {
        runId, ...checks.browser,
        environment: { browserVersion: browser.version(), binarySource, launchArgs: launch.args ?? [] },
      });
    } else {
      const result = await page.evaluate(options => globalThis.LitaWasmQueryBench.run(options), settings);
      if (result.module.sha256 !== wasmHash) throw new Error('Browser measured another WASM module');
      result.environment = {
        ...result.environment, browserVersion: browser.version(), binarySource,
        launchArgs: launch.args ?? [], host: environment,
      };
      await save('browser.json', { ...result, runId, contract });
      checks.browser = result.correctness;
    }
    const nodeToBrowser = await page.evaluate(vectors => globalThis.LitaWasmQueryBench.checkCrossVectors(vectors), await exportCrossVectors(wasmBytes));
    const browserVectors = await page.evaluate(() => globalThis.LitaWasmQueryBench.exportCrossVectors());
    const browserToNode = await checkCrossVectors(browserVectors, wasmBytes);
    checks.crossRuntime = {
      passed: true, checks: nodeToBrowser.length + browserToNode.length,
      scope: 'First variant of both fixtures, both producers and both consumers, both directions; numeric Map and named AST verified',
      nodeToBrowser, browserToNode,
    };
    await save('cross-runtime.json', { runId, ...checks.crossRuntime });
    console.log('WASM_QUERY_BROWSER_COMPLETE ' + browser.version());
  } catch (error) {
    await save('browser-error.json', { runId, error: String(error.stack ?? error) });
    throw error;
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

const manifestAfter = await sourceHashes();
if (JSON.stringify(manifestBefore) !== JSON.stringify(manifestAfter)) throw new Error('Sources changed while running; results must not be published');
await save('source-sha256.json', { runId, unchanged: true, sha256: manifestBefore, sha256After: manifestAfter });
if (selfCheckOnly) await save('self-check.json', { ...checks, passed: true });
console.log('WASM_QUERY_RESULTS ' + output);

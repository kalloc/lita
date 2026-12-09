import {
  makeSuite, prepareFixture, prepareDiagnostics, newChecks, assertEqual,
  selfCheck, exportCrossVectors, checkCrossVectors,
} from './wasm-query-core.mjs';

const MAX_ITERATIONS = 1_048_576;
let observableSink;
const quantile = (values, fraction) => {
  const sorted = [...values].sort((a, b) => a - b);
  const p = (sorted.length - 1) * fraction;
  const lo = Math.floor(p);
  return sorted[lo] + (sorted[Math.ceil(p)] - sorted[lo]) * (p - lo);
};
const round = value => Math.round(value * 1_000_000) / 1_000_000;
const iterationsFor = (value, size) => Math.min(
  Math.floor(MAX_ITERATIONS / size) * size,
  Math.max(size, Math.ceil(value / size) * size),
);
function observe(value) {
  if (typeof value === 'number') return value;
  if (value instanceof Uint8Array) return value.byteLength + value[0] + value[value.byteLength - 1];
  if (value instanceof Map) return value.size + Number(value.get(1) ?? 0);
  if (Array.isArray(value)) return value.length + (value[0]?.byteLength ?? value[0]?.count ?? 0);
  return Number(value?.op ?? value?.count ?? 0);
}
function sample(state, iterations, offset = 0) {
  let checksum = 0;
  let value;
  const started = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    value = state.invoke((i + offset) % state.corpusSize);
    checksum = (checksum + observe(value)) >>> 0;
  }
  const elapsedMs = performance.now() - started;
  observableSink = value;
  return { elapsedMs, checksum };
}
function calibrate(state, warmupMs, targetMs) {
  let iterations = state.corpusSize;
  let elapsed = 0;
  let checksum = 0;
  const rates = [];
  do {
    const measured = sample(state, iterations);
    elapsed += measured.elapsedMs;
    checksum = (checksum + measured.checksum) >>> 0;
    if (measured.elapsedMs > 0) rates.push(measured.elapsedMs / iterations);
    iterations = iterationsFor(iterations * Math.min(4, Math.max(0.25, 10 / Math.max(measured.elapsedMs, 0.001))), state.corpusSize);
  } while (elapsed < warmupMs || rates.length < 2);
  return { iterations: iterationsFor(targetMs / quantile(rates.slice(-3), 0.5), state.corpusSize), checksum };
}
function state(codec, operation, category, invoke, corpusSize, queriesPerCall, scope) {
  return { codec, operation, category, invoke, corpusSize, queriesPerCall, scope, samplesUs: [], samplesMs: [] };
}
function primaryStates(suite, prepared) {
  return suite.codecs.flatMap((codec, index) => {
    const n = prepared.entries.length;
    const wires = prepared.payloads[index];
    return [
      state(codec.id, 'encodeMap', 'primary', i => codec.encodeMap(prepared.numeric[i]), n, 1,
        'Same prepared numeric Map -> owned wire bytes; all adapter work and output ownership copy included'),
      state(codec.id, 'decodeMap', 'primary', i => codec.decodeMap(wires[i]), n, 1,
        'Wire -> same owned numeric Map, including string/bin/array/map materialization'),
      state(codec.id, 'decodeNamed', 'primary', i => codec.decodeNamed(wires[i]), n, 1,
        'Wire -> same named AST through the identical numeric-to-named projection adapter'),
    ];
  });
}
function diagnosticStates(suite, prepared, diagnostic) {
  const n = prepared.entries.length;
  const { wires, tapes, parseCodec, buildCodec, stageCodec, parseHandle, buildHandle } = diagnostic;
  return [
    state('wasm', 'parseToTapeOwned', 'diagnostic', i => suite.wasm.parseToTape(wires[i]), n, 1,
      'Single wire -> owned source+tape bundle; includes staging, WASM parse, output copies; not Map decode'),
    state('wasm', 'encodeTapeOwned', 'diagnostic', i => suite.wasm.encodeTape(tapes[i]), n, 1,
      'Prepared owned tape+source -> owned wire; includes staging, WASM build and output copy; excludes Map traversal'),
    state('wasm', 'parseResidentBatch', 'diagnostic', () => parseCodec.runParseBatch(parseHandle), 1, n,
      'One WASM call parses the resident 64-message corpus into resident tapes; no JS Map, staging or output copy'),
    state('wasm', 'buildResidentBatch', 'diagnostic', () => buildCodec.runBuildBatch(buildHandle), 1, n,
      'One WASM call builds the resident 64-message corpus from resident tapes; no Map traversal or copies'),
    state('wasm', 'stageWireBatch', 'diagnostic', () => stageCodec.stageWireBatch(wires), 1, n,
      'Copies and stages the 64 wire messages plus wrapper handle bookkeeping; no parse'),
    state('wasm', 'stageTapeBatch', 'diagnostic', () => stageCodec.stageTapeBatch(tapes), 1, n,
      'Copies and stages the 64 source+tape bundles plus wrapper handle bookkeeping; no build'),
    state('wasm', 'copyTapeBatch', 'diagnostic', () => parseCodec.copyTapeBatch(parseHandle), 1, n,
      'Copies resident parser outputs and source bytes into 64 owned tape bundles; no parse or Map materialization'),
    state('wasm', 'copyWireBatch', 'diagnostic', () => buildCodec.copyWireBatch(buildHandle), 1, n,
      'Copies resident encoded outputs into 64 owned Uint8Arrays; no build'),
  ];
}

export async function runWasmQueryBenchmarks({
  wasmBytes, rounds = 7, targetMs = 60, warmupMs = 80,
  diagnostics = true, progress = () => {},
} = {}) {
  if (!Number.isInteger(rounds) || rounds < 2) throw new RangeError('rounds must be >= 2');
  if (!Number.isFinite(targetMs) || targetMs <= 0 || !Number.isFinite(warmupMs) || warmupMs < 0) throw new RangeError('Invalid timing settings');
  const startedAt = new Date().toISOString();
  const suite = await makeSuite(wasmBytes);
  const checks = newChecks();
  const results = [];
  const diagnosticMemory = [];
  let checksum = 0;
  for (let fixtureIndex = 0; fixtureIndex < suite.fixtures.length; fixtureIndex += 1) {
    const fixture = suite.fixtures[fixtureIndex];
    await progress({ fixture: fixture.id, stage: 'prepare-and-validate' });
    const prepared = prepareFixture(fixture, suite.codecs, checks);
    const states = primaryStates(suite, prepared);
    if (diagnostics) {
      const diagnostic = await prepareDiagnostics(suite, prepared, checks);
      states.push(...diagnosticStates(suite, prepared, diagnostic));
      diagnosticMemory.push({
        fixture: fixture.id, instances: diagnostic.instances.length,
        memoryPagesPerInstance: diagnostic.instances.map(codec => codec.memory.buffer.byteLength / 65536),
        residentQueriesPerBatch: fixture.entries.length,
        parseTokenCount: diagnostic.parseCount, encodedByteCount: diagnostic.buildCount,
      });
    }
    await progress({ fixture: fixture.id, stage: 'warmup-and-calibration', tasks: states.length });
    for (let i = 0; i < states.length; i += 1) {
      const current = states[(i + fixtureIndex) % states.length];
      const calibration = calibrate(current, warmupMs, targetMs);
      current.iterations = calibration.iterations;
      checksum = (checksum + calibration.checksum) >>> 0;
    }
    for (let pass = 0; pass < rounds; pass += 1) {
      await progress({ fixture: fixture.id, stage: 'measure', round: pass + 1, rounds });
      for (let position = 0; position < states.length; position += 1) {
        const current = states[(position + pass + fixtureIndex) % states.length];
        const measured = sample(current, current.iterations, pass % current.corpusSize);
        current.samplesUs.push(measured.elapsedMs * 1000 / (current.iterations * current.queriesPerCall));
        current.samplesMs.push(measured.elapsedMs);
        checksum = (checksum + measured.checksum) >>> 0;
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    const meanBytes = prepared.payloads[0].reduce((sum, wire) => sum + wire.byteLength, 0) / fixture.entries.length;
    for (const current of states) results.push({
      fixture: fixture.id, codec: current.codec, operation: current.operation, category: current.category,
      scope: current.scope, queriesPerCall: current.queriesPerCall, iterations: current.iterations,
      queriesPerSample: current.iterations * current.queriesPerCall,
      samplesUs: current.samplesUs.map(round), samplesMs: current.samplesMs.map(round),
      medianUs: round(quantile(current.samplesUs, 0.5)),
      iqrUs: round(quantile(current.samplesUs, 0.75) - quantile(current.samplesUs, 0.25)),
      rawBytesMean: meanBytes, variants: fixture.entries.length,
    });
    for (let c = 0; c < suite.codecs.length; c += 1) {
      const codec = suite.codecs[c];
      for (let i = 0; i < prepared.entries.length; i += 1) {
        assertEqual(codec.decodeMap(prepared.payloads[c][i]), prepared.numeric[i], fixture.id + '/retained-after/' + codec.id);
        assertEqual(codec.decodeNamed(codec.encodeMap(prepared.numeric[i])), prepared.entries[i].value, fixture.id + '/new-after/' + codec.id);
        checks.semanticChecks += 2;
      }
    }
  }
  checksum = (checksum + observe(observableSink)) >>> 0;
  return {
    startedAt, finishedAt: new Date().toISOString(),
    settings: {
      rounds, targetMs, warmupMs, diagnostics, maxIterations: MAX_ITERATIONS,
      timer: 'performance.now',
      sampleMetric: 'microseconds per query averaged inside a timed series, then median/IQR over rounds; not individual-request latency',
      quantileMethod: 'linear interpolation at (n - 1) * p',
      orderPolicy: 'codec and metric order rotated per round and fixture; Node and browser run sequentially',
      primaryScope: 'prepared numeric Map -> owned bytes; bytes -> owned numeric Map or the same named AST; no name-to-ID preparation',
      encodeOwnership: 'both primary encoders return stable owned Uint8Array; msgpackr copy is inside timing',
      decodeOwnership: 'both primary decoders return Map with independent binary leaves; checked by mutating input after decode',
      diagnosticScope: 'resident parse/build return counts and retained memory, not JS objects; input/output copies and tape paths shown separately',
      batchDiagnosticScope: 'one JS/WASM transition per whole 64-query corpus; reported time divided by 64; not a single-message API comparison',
      validationScope: 'valid common corpus only; bounded WASM parser and general-purpose msgpackr do not perform identical hostile-input validation',
      excluded: ['DSL parsing', 'name-to-ID preparation', 'model validation', 'full untrusted-query validation', 'WASM compilation/instantiation', 'contract loading', 'network', 'WebSocket framing', 'compression'],
      fixtureDescriptions: suite.fixtures.map(({ id, description, entries }) => ({ id, description, variants: entries.length })),
    },
    module: {
      ...suite.module,
      memoryAfterBytes: suite.wasm.memory.buffer.byteLength,
      memoryAfterPages: suite.wasm.memory.buffer.byteLength / 65536,
      diagnosticMemory,
      memoryScope: 'linear memory capacity, not JS heap, peak resident set, or allocation throughput',
    },
    codecs: suite.codecs.map(codec => ({ id: codec.id, ...codec.metadata })),
    correctness: checks, results, checksum,
  };
}

if (typeof document !== 'undefined') {
  const status = document.getElementById('status');
  const button = document.getElementById('run');
  const table = document.getElementById('results');
  let latest;
  let active = false;
  let bytesPromise;
  const loadBytes = () => bytesPromise ??= fetch('./lita-codec.wasm').then(async response => {
    if (!response.ok) throw new Error('Cannot load WASM: ' + response.status);
    return new Uint8Array(await response.arrayBuffer());
  });
  globalThis.LitaWasmQueryBench = {
    async run(options = {}) {
      if (active) throw new Error('A benchmark is already running');
      active = true;
      button.disabled = true;
      try {
        const result = await runWasmQueryBenchmarks({
          ...options, wasmBytes: await loadBytes(),
          progress(message) { status.textContent = JSON.stringify(message); console.log('WASM_QUERY_PROGRESS ' + JSON.stringify(message)); },
        });
        result.environment = {
          userAgent: navigator.userAgent, hardwareConcurrency: navigator.hardwareConcurrency,
          crossOriginIsolated: globalThis.crossOriginIsolated, language: navigator.language,
        };
        latest = result;
        table.replaceChildren();
        for (const row of result.results) {
          const tr = document.createElement('tr');
          for (const value of [row.fixture, row.category, row.codec, row.operation, row.queriesPerCall, row.medianUs.toFixed(3), row.iqrUs.toFixed(3)]) {
            const td = document.createElement('td'); td.textContent = String(value); tr.append(td);
          }
          table.append(tr);
        }
        status.textContent = 'Done. Shared-value and buffer-ownership checks passed.';
        return result;
      } finally { active = false; button.disabled = false; }
    },
    async selfCheck(options = {}) { return selfCheck(await loadBytes(), options); },
    async exportCrossVectors() { return exportCrossVectors(await loadBytes()); },
    async checkCrossVectors(vectors) { return checkCrossVectors(vectors, await loadBytes()); },
  };
  button.addEventListener('click', () => globalThis.LitaWasmQueryBench.run().catch(error => { status.textContent = String(error.stack ?? error); }));
  document.getElementById('download').addEventListener('click', () => {
    if (!latest) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(latest, null, 2) + '\n'], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'lita-wasm-query-browser.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

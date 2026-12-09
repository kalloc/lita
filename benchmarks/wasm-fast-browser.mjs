import {
  makeSuite, prepareFixture, newChecks, assertEqual,
  selfCheck, exportCrossVectors, checkCrossVectors,
} from './wasm-fast-core.mjs';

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
  // Borrowed outputs are consumed by observe() before the next invocation.
  // Retain only their checksum; reading a view after arena reuse is forbidden.
  observableSink = state.category === 'borrowed' ? checksum : value;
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
        'Wire -> same owned named AST, including contract validation; fast path reads resident tape directly'),
    ];
  });
}
function borrowedStates(suite, prepared) {
  const n = prepared.entries.length;
  return suite.codecs.filter(codec => codec.encodeMapView).map(codec =>
    state(codec.id, 'encodeMapView', 'borrowed', i => codec.encodeMapView(prepared.numeric[i]), n, 1,
      'Prepared numeric Map -> borrowed wire view, synchronously consumed before the next codec call; no owned-output copy'),
  );
}

export async function runWasmFastBenchmarks({
  wasmBytes, rounds = 7, targetMs = 60, warmupMs = 80,
  borrowed = true, progress = () => {},
} = {}) {
  if (!Number.isInteger(rounds) || rounds < 2) throw new RangeError('rounds must be >= 2');
  if (!Number.isFinite(targetMs) || targetMs <= 0 || !Number.isFinite(warmupMs) || warmupMs < 0) throw new RangeError('Invalid timing settings');
  const startedAt = new Date().toISOString();
  const suite = await makeSuite(wasmBytes);
  const checks = newChecks();
  const results = [];
  let checksum = 0;
  for (let fixtureIndex = 0; fixtureIndex < suite.fixtures.length; fixtureIndex += 1) {
    const fixture = suite.fixtures[fixtureIndex];
    await progress({ fixture: fixture.id, stage: 'prepare-and-validate' });
    const prepared = prepareFixture(fixture, suite.codecs, checks);
    const states = primaryStates(suite, prepared);
    if (borrowed) states.push(...borrowedStates(suite, prepared));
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
      minUs: round(Math.min(...current.samplesUs)), maxUs: round(Math.max(...current.samplesUs)),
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
      rounds, targetMs, warmupMs, borrowed, maxIterations: MAX_ITERATIONS,
      timer: 'performance.now',
      sampleMetric: 'microseconds per query averaged inside a timed series, then median/IQR over rounds; not individual-request latency',
      quantileMethod: 'linear interpolation at (n - 1) * p',
      orderPolicy: 'codec and metric order rotated per round and fixture; Node and browser run sequentially',
      primaryScope: 'prepared numeric Map -> owned bytes; bytes -> owned numeric Map or the same named AST; no name-to-ID preparation',
      encodeOwnership: 'all primary encoders return stable owned Uint8Array; every required ownership copy is inside timing',
      decodeOwnership: 'all primary decoders return Map with independent binary leaves or owned named AST; input mutation and arena reuse verified',
      borrowedScope: 'separate msgpackr and wasm-fast encode APIs return short-lived views; checksum consumes bytes synchronously before reuse; no promise of stable bytes',
      validationScope: 'same valid query corpus and named AST; decodeNamed includes descriptor/fingerprint validation; bounded WASM parser and general-purpose msgpackr differ on malformed inputs',
      initializationScope: 'one compiled WebAssembly.Module, two instances, and precomputed descriptor adapter before warmup; factories never occur inside sample()',
      included: ['per-message traversal', 'UTF-8 conversion', 'per-message validation', 'WASM call', 'input staging', 'required output copies', 'JS result materialization'],
      excluded: ['DSL parsing', 'name-to-ID preparation', 'complete protocol validation', 'WASM compilation/instantiation', 'contract loading and adapter table setup', 'network', 'WebSocket framing', 'compression'],
      fixtureDescriptions: suite.fixtures.map(({ id, description, entries }) => ({ id, description, variants: entries.length })),
    },
    module: {
      ...suite.module,
      memoryAfterBytes: { old: suite.old.memory.buffer.byteLength, fast: suite.fast.memoryBytes },
      memoryScope: 'linear memory capacity, not JS heap, peak resident set, or allocation throughput',
    },
    initialization: suite.initialization,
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
  globalThis.LitaWasmFastBench = {
    async run(options = {}) {
      if (active) throw new Error('A benchmark is already running');
      active = true;
      button.disabled = true;
      try {
        const result = await runWasmFastBenchmarks({
          ...options, wasmBytes: await loadBytes(),
          progress(message) { status.textContent = JSON.stringify(message); console.log('WASM_FAST_PROGRESS ' + JSON.stringify(message)); },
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
  button.addEventListener('click', () => globalThis.LitaWasmFastBench.run().catch(error => { status.textContent = String(error.stack ?? error); }));
  document.getElementById('download').addEventListener('click', () => {
    if (!latest) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(latest, null, 2) + '\n'], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'lita-wasm-fast-browser.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

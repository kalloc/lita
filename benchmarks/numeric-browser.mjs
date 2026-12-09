import { makeFixtures, makeCodecs, equalValue, assertNumericKeys, selfTest } from './numeric-core.mjs';

const MAX_ITERATIONS = 1_048_576;
let observableSink;

const quantile = (values, fraction) => {
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const low = Math.floor(position);
  return sorted[low] + (sorted[Math.ceil(position)] - sorted[low]) * (position - low);
};
const round = value => Math.round(value * 1_000_000) / 1_000_000;
const iterationsFor = (value, size) => Math.min(
  Math.floor(MAX_ITERATIONS / size) * size,
  Math.max(size, Math.ceil(value / size) * size),
);

function observe(value) {
  if (value instanceof Uint8Array) return value.byteLength + value[0] + value[value.byteLength - 1];
  if (typeof value === 'string') return value.length + value.charCodeAt(0) + value.charCodeAt(value.length - 1);
  if (value instanceof Map) return value.size + Number(value.get(1) ?? 0);
  return Number(value?.op ?? 0);
}

function sample(state, iterations, offset = 0) {
  const invoke = state.invoke;
  const length = state.corpusSize;
  let checksum = 0;
  let value;
  const started = performance.now();
  for (let i = 0; i < iterations; i += 1) {
    value = invoke((i + offset) % length);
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

function assertEqual(actual, expected, label) {
  if (!equalValue(actual, expected)) throw new Error('Semantic mismatch: ' + label);
}

function prepareFixture(fixture, codecs, correctness) {
  if (!fixture.entries?.length) throw new Error('Empty fixture: ' + fixture.id);
  return codecs.map(codec => {
    const entries = fixture.entries;
    const prepared = entries.map(entry => codec.prepare(entry));
    const rawBuffers = prepared.map(value => Uint8Array.from(codec.encodeWire(value)));
    const buffers = entries.map(entry => Uint8Array.from(codec.encode(entry)));
    const text = codec.id === 'json' ? entries.map(entry => codec.encodeText(entry)) : null;
    for (let i = 0; i < entries.length; i += 1) {
      const raw = codec.decodeWire(rawBuffers[i]);
      if (codec.id === 'msgpack') {
        assertNumericKeys(prepared[i]);
        assertNumericKeys(raw);
        correctness.numericTreesChecked += 2;
      }
      assertEqual(codec.materialize(raw, entries[i]), entries[i].value, `${fixture.id}/${codec.id}/raw/${i}`);
      assertEqual(codec.decode(buffers[i], entries[i]), entries[i].value, `${fixture.id}/${codec.id}/e2e/${i}`);
      correctness.semanticChecks += 2;
      if (text) {
        assertEqual(codec.decodeText(text[i], entries[i]), entries[i].value, `${fixture.id}/json/text/${i}`);
        assertEqual(codec.materialize(codec.decodeWireText(codec.encodeWireText(prepared[i])), entries[i]), entries[i].value, `${fixture.id}/json/text-raw/${i}`);
        correctness.semanticChecks += 2;
      }
    }
    correctness.details.push({ fixture: fixture.id, codec: codec.id, values: entries.length, passed: true });
    return { codec, entries, prepared, rawBuffers, buffers, text };
  });
}

function statesFor(item) {
  const { codec, entries, prepared, rawBuffers, buffers, text } = item;
  const tasks = [
    ['encodeWire', i => codec.encodeWire(prepared[i])],
    ['encodeEndToEnd', i => codec.encode(entries[i])],
    ['decodeWire', i => codec.decodeWire(rawBuffers[i])],
    ['decodeEndToEnd', i => codec.decode(buffers[i], entries[i])],
  ];
  if (codec.id === 'json') {
    const wireText = prepared.map(value => codec.encodeWireText(value));
    tasks.push(
      ['jsonTextEncodeWire', i => codec.encodeWireText(prepared[i])],
      ['jsonTextEncodeEndToEnd', i => codec.encodeText(entries[i])],
      ['jsonTextDecodeWire', i => codec.decodeWireText(wireText[i])],
      ['jsonTextDecodeEndToEnd', i => codec.decodeText(text[i], entries[i])],
    );
  }
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
  return tasks.map(([operation, invoke]) => ({
    codec: codec.id,
    operation,
    invoke,
    corpusSize: entries.length,
    rawBytesMean: mean((operation.endsWith('Wire') ? rawBuffers : buffers).map(b => b.byteLength)),
    samplesUs: [],
    samplesMs: [],
  }));
}

/** Timed stages exclude fixture/layout creation, validation, compression and transport. */
export async function runNumericBenchmarks({ rounds = 7, targetMs = 60, warmupMs = 80, progress = () => {} } = {}) {
  if (!Number.isInteger(rounds) || rounds < 2) throw new RangeError('rounds must be >= 2');
  if (!(targetMs > 0) || !(warmupMs >= 0)) throw new RangeError('Invalid timing settings');
  const startedAt = new Date().toISOString();
  const initialSelfTest = await selfTest();
  const fixtures = makeFixtures();
  const codecs = makeCodecs();
  const correctness = { passed: true, semanticChecks: 0, numericTreesChecked: 0, details: [], selfTest: initialSelfTest };
  const results = [];
  let checksum = 0;

  for (let fixtureIndex = 0; fixtureIndex < fixtures.length; fixtureIndex += 1) {
    const fixture = fixtures[fixtureIndex];
    await progress({ fixture: fixture.id, stage: 'prepare-and-validate' });
    const prepared = prepareFixture(fixture, codecs, correctness);
    const states = prepared.flatMap(statesFor);
    await progress({ fixture: fixture.id, stage: 'warmup-and-calibration', tasks: states.length });
    for (let index = 0; index < states.length; index += 1) {
      const state = states[(index + fixtureIndex) % states.length];
      const calibration = calibrate(state, warmupMs, targetMs);
      state.iterations = calibration.iterations;
      checksum = (checksum + calibration.checksum) >>> 0;
    }
    for (let pass = 0; pass < rounds; pass += 1) {
      await progress({ fixture: fixture.id, stage: 'measure', round: pass + 1, rounds });
      // Both metric and codec positions rotate; no timed CPU workloads run in parallel.
      for (let position = 0; position < states.length; position += 1) {
        const state = states[(position + pass + fixtureIndex) % states.length];
        const measured = sample(state, state.iterations, pass % fixture.entries.length);
        state.samplesUs.push(measured.elapsedMs * 1000 / state.iterations);
        state.samplesMs.push(measured.elapsedMs);
        checksum = (checksum + measured.checksum) >>> 0;
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    for (const state of states) results.push({
      fixture: fixture.id,
      codec: state.codec,
      operation: state.operation,
      iterations: state.iterations,
      samplesUs: state.samplesUs.map(round),
      samplesMs: state.samplesMs.map(round),
      medianUs: round(quantile(state.samplesUs, 0.5)),
      iqrUs: round(quantile(state.samplesUs, 0.75) - quantile(state.samplesUs, 0.25)),
      rawBytesMean: round(state.rawBytesMean),
      corpusSize: state.corpusSize,
    });
    for (const item of prepared) for (let i = 0; i < item.entries.length; i += 1) {
      assertEqual(item.codec.decode(item.buffers[i], item.entries[i]), item.entries[i].value, `${fixture.id}/${item.codec.id}/retained-after/${i}`);
      const newBytes = Uint8Array.from(item.codec.encode(item.entries[i]));
      assertEqual(item.codec.decode(newBytes, item.entries[i]), item.entries[i].value, `${fixture.id}/${item.codec.id}/new-after/${i}`);
      correctness.semanticChecks += 2;
    }
  }
  checksum = (checksum + observe(observableSink)) >>> 0;
  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    settings: {
      rounds, targetMs, warmupMs,
      maxIterations: MAX_ITERATIONS,
      timer: 'performance.now',
      sampleMetric: 'microseconds per full event averaged over each timed batch; not individual-message latency percentiles',
      quantileMethod: 'linear interpolation at (n - 1) * p',
      iterationPolicy: 'calibrated per fixture/codec/metric; whole corpus multiples; fixed across measured rounds',
      orderPolicy: 'metric and codec order rotated per round and fixture; Node and browser measured sequentially',
      observableSink: 'O(1) output header/size read and final output retained; no recursive walk during raw decode',
      utf8Baseline: 'JSON UTF-8 includes reused TextEncoder/TextDecoder; jsonText metrics omit explicit UTF-8 work',
      textMetricScope: 'JS string processing suitable for WebSocket text API; browser-managed UTF-8 and network work is not measured',
      includedEndToEnd: 'named semantic event to encoded representation, or encoded representation to same named typed event, using prebuilt selection plan',
      excluded: ['query parsing', 'plan compilation', 'model validation', 'full untrusted-wire validation', 'resolver execution', 'network', 'WebSocket framing', 'compression'],
      fixtureDescriptions: fixtures.map(({ id, description, entries }) => ({ id, description, corpusSize: entries.length })),
    },
    codecProfiles: codecs.map(codec => ({ id: codec.id, label: codec.label, format: codec.format, options: codec.options, nativeAcceleration: codec.nativeAcceleration })),
    correctness,
    results,
    checksum,
  };
}

export function exportCrossVectors() {
  const codecs = makeCodecs();
  return makeFixtures().flatMap(fixture => codecs.map(codec => ({
    fixture: fixture.id,
    codec: codec.id,
    variant: 0,
    bytes: Array.from(codec.encode(fixture.entries[0])),
  })));
}

export function checkCrossVectors(vectors) {
  const fixtures = new Map(makeFixtures().map(fixture => [fixture.id, fixture]));
  const codecs = new Map(makeCodecs().map(codec => [codec.id, codec]));
  return vectors.map(vector => {
    const entry = fixtures.get(vector.fixture)?.entries[vector.variant];
    const codec = codecs.get(vector.codec);
    if (!entry || !codec) throw new Error('Unknown cross-runtime fixture/codec');
    const bytes = Uint8Array.from(vector.bytes);
    assertEqual(codec.decode(bytes, entry), entry.value, `cross/${vector.fixture}/${vector.codec}`);
    if (codec.id === 'msgpack') assertNumericKeys(codec.decodeWire(bytes));
    return { fixture: vector.fixture, codec: vector.codec, variant: vector.variant, bytes: bytes.byteLength, passed: true };
  });
}

if (typeof document !== 'undefined') {
  const status = document.getElementById('status');
  const button = document.getElementById('run');
  const table = document.getElementById('results');
  let latest;
  let active = false;
  function show(result) {
    table.replaceChildren();
    for (const row of result.results) {
      const tr = document.createElement('tr');
      for (const value of [row.fixture, row.codec, row.operation, row.medianUs.toFixed(3), row.iqrUs.toFixed(3), row.rawBytesMean.toFixed(1)]) {
        const td = document.createElement('td'); td.textContent = String(value); tr.append(td);
      }
      table.append(tr);
    }
  }
  globalThis.LitaNumericBench = {
    async run(options = {}) {
      if (active) throw new Error('A benchmark is already running');
      active = true; button.disabled = true;
      try {
        const result = await runNumericBenchmarks({ ...options, progress(message) {
          status.textContent = JSON.stringify(message);
          console.log('NUMERIC_BENCH_PROGRESS ' + JSON.stringify(message));
        } });
        result.environment = {
          userAgent: navigator.userAgent,
          hardwareConcurrency: navigator.hardwareConcurrency,
          crossOriginIsolated: globalThis.crossOriginIsolated,
          language: navigator.language,
        };
        latest = result; show(result); status.textContent = 'Done. Value checks passed.';
        return result;
      } finally { active = false; button.disabled = false; }
    },
    exportCrossVectors,
    checkCrossVectors,
  };
  button.addEventListener('click', () => globalThis.LitaNumericBench.run().catch(error => { status.textContent = String(error.stack ?? error); }));
  document.getElementById('download').addEventListener('click', () => {
    if (!latest) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(latest, null, 2) + '\n'], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'lita-numeric-browser.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

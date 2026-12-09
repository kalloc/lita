import { makeFixtures, makeCodecs, equalValue, assertNumericKeys, selfTest } from './query-core.mjs';

const MAX_ITERATIONS = 1_048_576;
const byteEncoder = new TextEncoder();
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
const payloadBytes = value => typeof value === 'string' ? byteEncoder.encode(value).byteLength : value.byteLength;

function retainWire(value, codec) {
  if (codec.id === 'json') {
    if (typeof value !== 'string') throw new TypeError('JSON text benchmark requires a native JavaScript string');
    return value;
  }
  if (!(value instanceof Uint8Array)) throw new TypeError('Binary benchmark requires Uint8Array');
  return Uint8Array.from(value);
}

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
  const numericCodec = codecs.find(codec => codec.id === 'msgpack');
  if (!numericCodec) throw new Error('The comparison requires the numeric MessagePack adapter');
  const executionIR = fixture.entries.map(entry => numericCodec.prepare(entry));
  return codecs.map(codec => {
    const entries = fixture.entries;
    const prepared = entries.map(entry => codec.prepare(entry));
    const rawPayloads = prepared.map(value => retainWire(codec.encodeWire(value), codec));
    const payloads = entries.map(entry => retainWire(codec.encode(entry), codec));
    for (let i = 0; i < entries.length; i += 1) {
      const raw = codec.decodeWire(rawPayloads[i]);
      if (codec.id === 'msgpack') {
        assertNumericKeys(prepared[i]);
        assertNumericKeys(raw);
        correctness.numericTreesChecked += 2;
      }
      assertEqual(codec.materialize(raw, entries[i]), entries[i].value, `${fixture.id}/${codec.id}/raw/${i}`);
      assertEqual(codec.decode(payloads[i], entries[i]), entries[i].value, `${fixture.id}/${codec.id}/e2e/${i}`);
      correctness.semanticChecks += 2;
      if (codec.decodeToIR) {
        assertEqual(codec.decodeToIR(payloads[i], entries[i]), executionIR[i], `${fixture.id}/${codec.id}/execution-ir/${i}`);
        correctness.executionIRChecks += 1;
      }
    }
    correctness.details.push({ fixture: fixture.id, codec: codec.id, values: entries.length, passed: true });
    return { codec, entries, prepared, rawPayloads, payloads, executionIR };
  });
}

function statesFor(item, includeIR) {
  const { codec, entries, prepared, rawPayloads, payloads } = item;
  const tasks = [
    ['encodeWire', 'primary', i => codec.encodeWire(prepared[i])],
    ['encodeEndToEnd', 'primary', i => codec.encode(entries[i])],
    ['decodeWire', 'primary', i => codec.decodeWire(rawPayloads[i])],
    ['decodeEndToEnd', 'primary', i => codec.decode(payloads[i], entries[i])],
  ];
  if (includeIR && codec.decodeToIR) tasks.push(['decodeExecutionIR', 'auxiliary', i => codec.decodeToIR(payloads[i], entries[i])]);
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
  return tasks.map(([operation, category, invoke]) => ({
    codec: codec.id,
    operation,
    category,
    invoke,
    corpusSize: entries.length,
    rawBytesMean: mean((operation.endsWith('Wire') ? rawPayloads : payloads).map(payloadBytes)),
    samplesUs: [],
    samplesMs: [],
  }));
}

/** JSON text uses native strings. UTF-8 byte counting happens only outside the timed loops. */
export async function runQueryBenchmarks({ rounds = 7, targetMs = 60, warmupMs = 80, includeIR = true, progress = () => {} } = {}) {
  if (!Number.isInteger(rounds) || rounds < 2) throw new RangeError('rounds must be >= 2');
  if (!(targetMs > 0) || !(warmupMs >= 0)) throw new RangeError('Invalid timing settings');
  const startedAt = new Date().toISOString();
  const initialSelfTest = await selfTest();
  const fixtures = makeFixtures();
  const codecs = makeCodecs();
  const correctness = { passed: true, semanticChecks: 0, executionIRChecks: 0, numericTreesChecked: 0, details: [], selfTest: initialSelfTest };
  const results = [];
  let checksum = 0;

  for (let fixtureIndex = 0; fixtureIndex < fixtures.length; fixtureIndex += 1) {
    const fixture = fixtures[fixtureIndex];
    await progress({ fixture: fixture.id, stage: 'prepare-and-validate' });
    const prepared = prepareFixture(fixture, codecs, correctness);
    const states = prepared.flatMap(item => statesFor(item, includeIR));
    await progress({ fixture: fixture.id, stage: 'warmup-and-calibration', tasks: states.length });
    for (let index = 0; index < states.length; index += 1) {
      const state = states[(index + fixtureIndex) % states.length];
      const calibration = calibrate(state, warmupMs, targetMs);
      state.iterations = calibration.iterations;
      checksum = (checksum + calibration.checksum) >>> 0;
    }
    for (let pass = 0; pass < rounds; pass += 1) {
      await progress({ fixture: fixture.id, stage: 'measure', round: pass + 1, rounds });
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
      category: state.category,
      iterations: state.iterations,
      samplesUs: state.samplesUs.map(round),
      samplesMs: state.samplesMs.map(round),
      medianUs: round(quantile(state.samplesUs, 0.5)),
      iqrUs: round(quantile(state.samplesUs, 0.75) - quantile(state.samplesUs, 0.25)),
      rawBytesMean: round(state.rawBytesMean),
      corpusSize: state.corpusSize,
    });
    for (const item of prepared) for (let i = 0; i < item.entries.length; i += 1) {
      assertEqual(item.codec.decode(item.payloads[i], item.entries[i]), item.entries[i].value, `${fixture.id}/${item.codec.id}/retained-after/${i}`);
      const newPayload = retainWire(item.codec.encode(item.entries[i]), item.codec);
      assertEqual(item.codec.decode(newPayload, item.entries[i]), item.entries[i].value, `${fixture.id}/${item.codec.id}/new-after/${i}`);
      correctness.semanticChecks += 2;
      if (item.codec.decodeToIR) {
        assertEqual(item.codec.decodeToIR(item.payloads[i], item.entries[i]), item.executionIR[i], `${fixture.id}/${item.codec.id}/retained-ir-after/${i}`);
        correctness.executionIRChecks += 1;
      }
    }
  }
  checksum = (checksum + observe(observableSink)) >>> 0;
  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    settings: {
      rounds, targetMs, warmupMs, includeIR,
      maxIterations: MAX_ITERATIONS,
      timer: 'performance.now',
      sampleMetric: 'microseconds per whole query averaged over each timed batch; not individual-message latency percentiles',
      quantileMethod: 'linear interpolation at (n - 1) * p',
      iterationPolicy: 'calibrated per fixture/codec/metric; whole corpus multiples; fixed across measured rounds',
      orderPolicy: 'metric and codec order rotated per round and fixture; Node and browser measured sequentially',
      observableSink: 'O(1) output header/size read and final output retained; no recursive walk during raw decode',
      jsonBaseline: 'native JSON.stringify/JSON.parse strings; no TextEncoder/TextDecoder inside CPU measurements',
      rawMetricScope: 'codec only: named object for JSON, prepared numeric Map for MessagePack; decoded raw representations differ',
      includedEndToEnd: 'same named query AST input and output; MessagePack includes recursive names-to-IDs or IDs-to-names conversion against a preloaded contract',
      executionIRScope: 'auxiliary decode: identical numeric Map output; JSON includes name-to-ID resolution, MessagePack unpacks directly; both check contract fingerprint',
      byteSizeScope: 'JSON UTF-8 bytes versus binary bytes; byte counting is outside CPU measurements',
      excluded: ['DSL parsing', 'contract loading', 'contract SHA256 calculation', 'model validation', 'full untrusted-wire validation', 'resolver execution', 'network', 'WebSocket framing', 'browser-managed UTF-8 transport conversion', 'compression'],
      legacySourceScope: 'historical JSON envelope with textual DSL is a size-only reference; its parsing is not benchmarked',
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
  return makeFixtures().flatMap(fixture => codecs.map(codec => {
    const payload = retainWire(codec.encode(fixture.entries[0]), codec);
    return {
      fixture: fixture.id,
      codec: codec.id,
      variant: 0,
      ...(typeof payload === 'string' ? { representation: 'text', text: payload } : { representation: 'binary', bytes: Array.from(payload) }),
    };
  }));
}

export function checkCrossVectors(vectors) {
  const fixtures = new Map(makeFixtures().map(fixture => [fixture.id, fixture]));
  const codecs = new Map(makeCodecs().map(codec => [codec.id, codec]));
  return vectors.map(vector => {
    const entry = fixtures.get(vector.fixture)?.entries[vector.variant];
    const codec = codecs.get(vector.codec);
    if (!entry || !codec) throw new Error('Unknown cross-runtime fixture/codec');
    const payload = retainWire(vector.representation === 'text' ? vector.text : Uint8Array.from(vector.bytes), codec);
    assertEqual(codec.decode(payload, entry), entry.value, `cross/${vector.fixture}/${vector.codec}`);
    if (codec.id === 'msgpack') assertNumericKeys(codec.decodeWire(payload));
    if (codec.decodeToIR) assertEqual(codec.decodeToIR(payload, entry), codecs.get('msgpack').prepare(entry), `cross-ir/${vector.fixture}/${vector.codec}`);
    return { fixture: vector.fixture, codec: vector.codec, variant: vector.variant, bytes: payloadBytes(payload), passed: true };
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
  globalThis.LitaQueryBench = {
    async run(options = {}) {
      if (active) throw new Error('A benchmark is already running');
      active = true; button.disabled = true;
      try {
        const result = await runQueryBenchmarks({ ...options, progress(message) {
          status.textContent = JSON.stringify(message);
          console.log('QUERY_BENCH_PROGRESS ' + JSON.stringify(message));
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
  button.addEventListener('click', () => globalThis.LitaQueryBench.run().catch(error => { status.textContent = String(error.stack ?? error); }));
  document.getElementById('download').addEventListener('click', () => {
    if (!latest) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(latest, null, 2) + '\n'], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'lita-query-browser.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

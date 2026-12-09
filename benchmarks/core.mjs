import { Encoder as MessagePackEncoder, Decoder as MessagePackDecoder } from '@msgpack/msgpack';
import * as msgpackr from 'msgpackr';
import * as cbor from 'cbor-x';

// The module is shared by Node and the browser bundle. Importing it runs no work.
const FIXTURE_SEED = 0x4c495441;
const MAX_ITERATIONS = 1_048_576;
let observableSink;

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function makeEntity(index) {
  const random = makeRandom((FIXTURE_SEED + Math.imul(index + 1, 2654435761)) >>> 0);
  const chains = ['solana', 'ton', 'ethereum'];
  return {
    id: `asset-${String(index).padStart(6, '0')}`,
    username: `example_${index}`,
    name: `Synthetic asset ${index}`,
    chain: chains[index % chains.length],
    owner: `owner_${Math.floor(random() * 1_000_000).toString(16).padStart(10, '0')}`,
    price: Math.floor(random() * 1_000_000) / 100,
    amountDecimal: `${100_000 + index}.${String(index % 10_000).padStart(4, '0')}`,
    supply: 1_000_000 + index,
    rank: index % 1000,
    verified: index % 3 === 0,
    active: index % 7 !== 0,
    description: `Synthetic benchmark record ${index}; no production user data.`,
    tags: ['collectible', chains[index % 3], index % 2 ? 'name' : 'token'],
    category: index % 4 === 0 ? null : 'digital_asset',
    updatedAtMs: 1_791_158_400_000 + index * 1000,
    stats: {
      volume24h: Math.floor(random() * 10_000_000) / 100,
      changePercent: ((index % 101) - 50) / 16,
      sales: index % 401,
      watchers: Math.floor(random() * 50_000),
    },
    market: { venue: `venue-${index % 5}`, currency: chains[index % 3].toUpperCase() },
    links: { profile: `https://example.invalid/asset/${index}`, image: null },
  };
}

function makeQuery(index) {
  return {
    id: `query-${index}`,
    version: 1,
    operation: 'query',
    selections: [
      {
        alias: 'assets',
        entity: 'asset',
        fields: ['id', 'username', 'price', 'verified', { stats: ['sales', 'volume24h'] }],
        filter: {
          language: 'lita-expr',
          expression: 'price >= minPrice && verified == true',
          params: { minPrice: 50 + index, chain: ['solana', 'ton', 'ethereum'][index % 3] },
        },
        orderBy: [{ field: 'price', direction: index % 2 ? 'asc' : 'desc' }],
        limit: 25,
      },
      {
        alias: 'owner',
        entity: 'user',
        fields: ['id', 'name', 'reputation'],
        arguments: { id: `owner-${index}` },
      },
    ],
    deadlineMs: 5000,
    metadata: { trace: `trace-${index}`, client: 'synthetic-benchmark' },
  };
}

function makeProjection(index) {
  const entity = makeEntity(index + 10_000);
  const mask = Math.imul(index + 1, 0x9e3779b1) >>> 0;
  const projection = { id: entity.id };
  const keys = Object.keys(entity).filter((key) => key !== 'id');
  for (let bit = 0; bit < keys.length; bit += 1) {
    if ((mask >>> bit) & 1) projection[keys[bit]] = entity[keys[bit]];
  }
  return projection;
}

function makeNested(index) {
  return {
    id: `nested-${index}`,
    type: 'data',
    branch: 'assets',
    items: Array.from({ length: 10 }, (_, itemIndex) => {
      const number = index * 10 + itemIndex;
      return {
        ...makeEntity(number),
        seller: {
          id: `seller-${number % 11}`,
          profile: { displayName: `Seller ${number}`, rating: 4 + (number % 10) / 10 },
          recentSales: Array.from({ length: 3 }, (_, sale) => ({
            id: `sale-${number}-${sale}`,
            price: 250 + number / 8 + sale,
            buyer: { id: `buyer-${number}-${sale}`, verified: sale % 2 === 0 },
          })),
        },
      };
    }),
    pageInfo: { hasNext: true, endCursor: `cursor-${index}-10` },
  };
}

function makeBatch(index) {
  return {
    id: `batch-${index}`,
    type: 'data',
    branch: 'assets',
    items: Array.from({ length: 100 }, (_, itemIndex) => makeEntity(index * 100 + itemIndex)),
    pageInfo: { hasNext: index % 2 === 0, endCursor: `cursor-${index}-100` },
  };
}

function makeUnicode(index) {
  const snippets = [
    '\u0421\u0438\u043d\u0442\u0435\u0442\u0438\u0447\u0435\u0441\u043a\u0438\u0435 \u0434\u0430\u043d\u043d\u044b\u0435: \u0444\u0438\u043b\u044c\u0442\u0440\u0430\u0446\u0438\u044f \u0438 \u043f\u043e\u0441\u0442\u0435\u043f\u0435\u043d\u043d\u0430\u044f \u043f\u0435\u0440\u0435\u0434\u0430\u0447\u0430 \u0440\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442\u0430.',
    '\u52a8\u6001\u67e5\u8be2\u4e0e\u6d41\u5f0f\u54cd\u5e94：\u6bcf\u4e2a\u5df2\u7ecf\u51c6\u5907\u597d\u7684\u7ed3\u679c\u90fd\u53ef\u4ee5\u5355\u72ec\u53d1\u9001。',
    'Unicode payload: café, naïve, résumé, \u0395\u03bb\u03bb\u03b7\u03bd\u03b9\u03ba\u03ac, \u0627\u0644\u0639\u0631\u0628\u064a\u0629.',
    'Escaping: "quoted", \\backslash,\ttab; emoji: 🐈 🚀 🧪 🌍.',
  ];
  return {
    id: `unicode-${index}`,
    title: `\u0414\u0430\u043d\u043d\u044b\u0435 / \u6570\u636e / data ${index} 🐈`,
    body: Array.from({ length: 320 }, (_, line) =>
      `${index}:${line} ${snippets[(line + index) % snippets.length]}`).join('\n'),
    labels: snippets,
    metadata: { languages: ['ru', 'zh', 'en', 'el', 'ar'], normalized: false, note: null },
  };
}

/** Deterministic common-JSON-profile data. No production data is used. */
export function makeFixtures() {
  return [
    { id: 'query', description: 'Small query envelope with projections and a parameterized filter', values: Array.from({ length: 64 }, (_, i) => makeQuery(i)) },
    { id: 'entity', description: 'Entity with mixed scalar fields and small nested objects', values: Array.from({ length: 64 }, (_, i) => makeEntity(i)) },
    { id: 'projections', description: '64 varying selections of entity fields, with varying values', values: Array.from({ length: 64 }, (_, i) => makeProjection(i)) },
    { id: 'nested10', description: 'Ten entities with sellers, profiles and nested recent sales', values: Array.from({ length: 8 }, (_, i) => makeNested(i)) },
    { id: 'batch100', description: 'One complete result message containing 100 entities', values: Array.from({ length: 8 }, (_, i) => makeBatch(i)) },
    { id: 'unicode', description: 'Long multilingual UTF-8 text including emoji and JSON escapes', values: Array.from({ length: 8 }, (_, i) => makeUnicode(i)) },
  ];
}

function buildCodecs(typed) {
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder('utf-8');
  const messagePackEncoderOptions = {
    useBigInt64: typed,
    forceFloat32: false,
    forceIntegerToFloat: false,
    sortKeys: false,
    ignoreUndefined: false,
  };
  const messagePackDecoderOptions = { useBigInt64: typed, rawStrings: false };
  const messagePackEncoder = new MessagePackEncoder(messagePackEncoderOptions);
  const messagePackDecoder = new MessagePackDecoder(messagePackDecoderOptions);

  const commonOptions = {
    useRecords: false,
    structuredClone: false,
    bundleStrings: false,
    mapsAsObjects: true,
    useFloat32: 0,
    variableMapSize: false,
    sequential: false,
    copyBuffers: false,
  };
  const msgpackrOptions = {
    ...commonOptions,
    moreTypes: false,
    useBigIntExtension: false,
    largeBigIntToFloat: false,
    largeBigIntToString: false,
    int64AsType: typed ? 'bigint' : 'number',
  };
  const cborOptions = {
    ...commonOptions,
    pack: false,
    alwaysUseFloat: false,
    tagUint8Array: false,
    useTag259ForMaps: false,
    largeBigIntToFloat: false,
    int64AsNumber: !typed,
  };
  const packr = new msgpackr.Packr({ ...msgpackrOptions });
  const unpackr = new msgpackr.Unpackr({ ...msgpackrOptions });
  const cborEncoder = new cbor.Encoder({ ...cborOptions });
  const cborDecoder = new cbor.Decoder({ ...cborOptions });

  return [
    {
      id: 'json', format: 'JSON UTF-8',
      encode: (value) => textEncoder.encode(JSON.stringify(value)),
      decode: (bytes) => JSON.parse(textDecoder.decode(bytes)),
      options: { encoding: 'UTF-8', textEncoderReused: true, textDecoderReused: true, customReplacer: false, customReviver: false },
      nativeAcceleration: false,
    },
    {
      id: 'msgpack', format: 'MessagePack',
      encode: (value) => messagePackEncoder.encode(value),
      decode: (bytes) => messagePackDecoder.decode(bytes),
      options: { encoder: messagePackEncoderOptions, decoder: messagePackDecoderOptions, reusedInstances: true },
      nativeAcceleration: false,
    },
    {
      id: 'msgpackr', format: 'MessagePack',
      encode: (value) => packr.pack(value),
      decode: (bytes) => unpackr.unpack(bytes),
      options: { ...msgpackrOptions, reusedInstances: true },
      nativeAcceleration: Boolean(msgpackr.isNativeAccelerationEnabled),
    },
    {
      id: 'cbor-x', format: 'CBOR',
      encode: (value) => cborEncoder.encode(value),
      decode: (bytes) => cborDecoder.decode(bytes),
      options: { ...cborOptions, reusedInstances: true },
      nativeAcceleration: Boolean(cbor.isNativeAccelerationEnabled),
    },
  ];
}

/** Plain objects and JS Number values; no shared schemas or custom extensions. */
export function makeCodecs() {
  return buildCodecs(false);
}

/** Native integer/binary capabilities only. Deliberately does not mask overflow. */
export function makeTypedCodecs() {
  return buildCodecs(true);
}

/** Strict value/type equality for primitives, arrays, plain objects and bytes. */
export function equalValue(a, b) {
  const seen = new WeakMap();
  const compare = (left, right) => {
    if (Object.is(left, right)) return true;
    if (typeof left !== typeof right || left === null || right === null) return false;
    if (typeof left !== 'object') return false;

    // Node Buffer and browser Uint8Array both represent the protocol's Bytes.
    const leftBytes = left instanceof Uint8Array;
    const rightBytes = right instanceof Uint8Array;
    if (leftBytes || rightBytes) {
      if (!leftBytes || !rightBytes || left.byteLength !== right.byteLength) return false;
      for (let i = 0; i < left.byteLength; i += 1) if (left[i] !== right[i]) return false;
      return true;
    }

    const leftArray = Array.isArray(left);
    if (leftArray !== Array.isArray(right)) return false;
    if (leftArray) {
      if (left.length !== right.length) return false;
    } else {
      const leftPrototype = Object.getPrototypeOf(left);
      const rightPrototype = Object.getPrototypeOf(right);
      if (leftPrototype !== rightPrototype) return false;
      if (leftPrototype !== null && leftPrototype !== Object.prototype) return false;
    }

    let rights = seen.get(left);
    if (rights?.has(right)) return true;
    if (!rights) seen.set(left, rights = new WeakSet());
    rights.add(right);

    const leftKeys = Reflect.ownKeys(left);
    const rightKeys = Reflect.ownKeys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    for (const key of leftKeys) {
      if (!Object.prototype.hasOwnProperty.call(right, key) || !compare(left[key], right[key])) return false;
    }
    return true;
  };
  return compare(a, b);
}

function quantile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function rounded(value, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function roundIterations(value, corpusSize) {
  const cap = Math.floor(MAX_ITERATIONS / corpusSize) * corpusSize;
  return Math.min(cap, Math.max(corpusSize, Math.ceil(value / corpusSize) * corpusSize));
}

function runSample(codec, operation, values, buffers, iterations, offset = 0) {
  const corpusSize = values.length;
  let checksum = 0;
  let output;
  const started = performance.now();
  if (operation === 'encode') {
    for (let i = 0; i < iterations; i += 1) {
      output = codec.encode(values[(i + offset) % corpusSize]);
      checksum = (checksum + output.byteLength + output[0] + output[output.byteLength - 1]) >>> 0;
    }
  } else {
    for (let i = 0; i < iterations; i += 1) {
      output = codec.decode(buffers[(i + offset) % corpusSize]);
      checksum = (checksum + output.id.length + output.id.charCodeAt(0)) >>> 0;
    }
  }
  const elapsedMs = performance.now() - started;
  observableSink = output;
  return { elapsedMs, checksum };
}

function warmAndCalibrate(codec, operation, values, buffers, warmupMs, targetMs) {
  const corpusSize = values.length;
  let iterations = corpusSize;
  let elapsed = 0;
  let checksum = 0;
  const rates = [];
  // Even with warmupMs=0, obtain two real samples for calibration.
  do {
    const sample = runSample(codec, operation, values, buffers, iterations);
    checksum = (checksum + sample.checksum) >>> 0;
    elapsed += sample.elapsedMs;
    if (sample.elapsedMs > 0) rates.push(sample.elapsedMs / iterations);
    const multiplier = Math.min(4, Math.max(0.25, 10 / Math.max(sample.elapsedMs, 0.001)));
    iterations = roundIterations(iterations * multiplier, corpusSize);
  } while (elapsed < warmupMs || rates.length < 2);

  const msPerOperation = quantile(rates.slice(-3), 0.5);
  return {
    iterations: roundIterations(targetMs / msPerOperation, corpusSize),
    checksum,
  };
}

function assertEqual(actual, expected, description) {
  if (!equalValue(actual, expected)) throw new Error(`Correctness failure: ${description}`);
}

function codecProfile(codec) {
  return { id: codec.id, format: codec.format, options: codec.options, nativeAcceleration: codec.nativeAcceleration };
}

/** CPU benchmark only. No transport, compression, fixture generation or validation is timed. */
export async function runBenchmarks({ rounds = 7, targetMs = 60, warmupMs = 80, progress = () => {} } = {}) {
  if (!Number.isInteger(rounds) || rounds < 2) throw new RangeError('rounds must be an integer >= 2');
  if (!Number.isFinite(targetMs) || targetMs <= 0) throw new RangeError('targetMs must be positive');
  if (!Number.isFinite(warmupMs) || warmupMs < 0) throw new RangeError('warmupMs must be non-negative');
  if (typeof progress !== 'function') throw new TypeError('progress must be a function');

  const fixtures = makeFixtures();
  const codecs = makeCodecs();
  const results = [];
  const correctness = { passed: true, checks: 0, details: [] };
  let checksum = 0;

  for (let fixtureIndex = 0; fixtureIndex < fixtures.length; fixtureIndex += 1) {
    const fixture = fixtures[fixtureIndex];
    await progress(`${fixture.id}: preparing corpus and checking round trips`);
    const prepared = codecs.map((codec) => {
      // Copy retained values outside timed paths, including their exact byte range.
      const buffers = fixture.values.map((value, index) => {
        const bytes = Uint8Array.from(codec.encode(value));
        assertEqual(codec.decode(bytes), value, `${fixture.id}/${codec.id}/before/${index}`);
        correctness.checks += 1;
        return bytes;
      });
      return {
        codec,
        buffers,
        rawBytesMean: buffers.reduce((sum, bytes) => sum + bytes.byteLength, 0) / buffers.length,
      };
    });

    for (const operation of ['encode', 'decode']) {
      await progress(`${fixture.id}: ${operation}, warming and measuring ${rounds} rounds`);
      const states = prepared.map((entry) => {
        const calibration = warmAndCalibrate(entry.codec, operation, fixture.values, entry.buffers, warmupMs, targetMs);
        checksum = (checksum + calibration.checksum) >>> 0;
        return { ...entry, iterations: calibration.iterations, samplesUs: [] };
      });

      for (let round = 0; round < rounds; round += 1) {
        // Every codec moves through the execution order; no parallel CPU workloads.
        for (let position = 0; position < states.length; position += 1) {
          const state = states[(position + round + fixtureIndex) % states.length];
          const sample = runSample(state.codec, operation, fixture.values, state.buffers, state.iterations, round % fixture.values.length);
          state.samplesUs.push(sample.elapsedMs * 1000 / state.iterations);
          checksum = (checksum + sample.checksum) >>> 0;
        }
      }

      for (const state of states) {
        results.push({
          fixture: fixture.id,
          codec: state.codec.id,
          operation,
          iterations: state.iterations,
          samplesUs: state.samplesUs.map((sample) => rounded(sample, 6)),
          medianUs: rounded(quantile(state.samplesUs, 0.5)),
          iqrUs: rounded(quantile(state.samplesUs, 0.75) - quantile(state.samplesUs, 0.25)),
          rawBytesMean: rounded(state.rawBytesMean),
          corpusSize: fixture.values.length,
        });
      }
      // Yield outside measured intervals so browser progress can be delivered.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    for (const entry of prepared) {
      fixture.values.forEach((value, index) => {
        assertEqual(entry.codec.decode(entry.buffers[index]), value, `${fixture.id}/${entry.codec.id}/retained-after/${index}`);
        const encoded = Uint8Array.from(entry.codec.encode(value));
        assertEqual(entry.codec.decode(encoded), value, `${fixture.id}/${entry.codec.id}/roundtrip-after/${index}`);
        correctness.checks += 2;
      });
      correctness.details.push({
        fixture: fixture.id,
        codec: entry.codec.id,
        valuesCheckedBefore: fixture.values.length,
        valuesCheckedAfter: fixture.values.length * 2,
        passed: true,
      });
    }
  }

  // Access the final observable output outside the timed interval as well.
  if (observableSink instanceof Uint8Array) checksum = (checksum + observableSink.byteLength) >>> 0;
  else if (observableSink?.id) checksum = (checksum + observableSink.id.length) >>> 0;

  return {
    settings: {
      rounds,
      targetMs,
      warmupMs,
      timer: 'performance.now',
      fixtureSeed: FIXTURE_SEED,
      profile: 'common-json-values',
      utf8Baseline: 'reused TextEncoder and TextDecoder in both environments',
      iterationPolicy: 'calibrated per codec/fixture/operation; whole corpus multiples; fixed across rounds',
      maxIterations: MAX_ITERATIONS,
      orderPolicy: 'rotated per round and fixture',
      quantileMethod: 'linear interpolation at (n - 1) * p',
      sampleMetric: 'microseconds per operation averaged over one timed batch',
      includesCompression: false,
      includesTransport: false,
      fixtureDescriptions: fixtures.map(({ id, description, values }) => ({ id, description, corpusSize: values.length })),
    },
    codecProfiles: codecs.map(codecProfile),
    correctness,
    results,
    checksum,
  };
}

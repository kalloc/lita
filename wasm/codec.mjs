// Browser/Node wrapper. No filesystem, package dependency or platform imports.
// Every public encode/parseToTape/copy method returns an owned buffer. Resident
// staging handles are invalidated by the next stage/encode/decode operation on
// the same codec instance; repeat run/copy calls on one handle are allowed.

export const TOKEN = Object.freeze({ NIL: 0, UINT: 1, STR: 2, BIN: 3, BOOL: 4, ARRAY: 5, MAP: 6 });
export const ERRORS = Object.freeze({
  1: 'bounds', 2: 'truncated', 3: 'unsupported-type', 4: 'depth-limit',
  5: 'tape-capacity', 6: 'output-capacity', 7: 'numeric-map-key',
  8: 'tape-format', 9: 'trailing-bytes', 10: 'overlap',
});

export class CodecError extends Error {
  constructor(code, offset = 0) {
    super(`Lita WASM: ${ERRORS[-code] ?? `error-${code}`} at ${offset}`);
    this.name = 'CodecError'; this.code = code; this.offset = offset;
  }
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function wellFormed(value) {
  if (typeof value.isWellFormed === 'function') return value.isWellFormed();
  for (let i = 0; i < value.length; i++) {
    const first = value.charCodeAt(i);
    if (first >= 0xd800 && first <= 0xdbff) {
      const second = value.charCodeAt(++i);
      if (!(second >= 0xdc00 && second <= 0xdfff)) return false;
    } else if (first >= 0xdc00 && first <= 0xdfff) return false;
  }
  return true;
}
function asBytes(value) {
  if (!(value instanceof Uint8Array)) throw new TypeError('expected Uint8Array');
  return value;
}
function validBundle(bundle) {
  if (!bundle || !(bundle.source instanceof Uint8Array) || !(bundle.tape instanceof Uint32Array) || !Number.isInteger(bundle.count) || bundle.count < 1 || bundle.tape.length !== bundle.count * 4) throw new TypeError('invalid tape bundle');
  return bundle;
}

// This general JS adapter deliberately exposes the mapping cost. A generated
// client/server adapter could write these words and payloads directly to arena.
export function prepareMap(value) {
  const words = [], chunks = [];
  let payloadLength = 0;
  const ancestors = new Set();
  function visit(item, isKey, depth) {
    if (depth > 64) throw new CodecError(-4);
    if (isKey && (!Number.isInteger(item) || item < 1 || item > 0xffffffff)) throw new CodecError(-7);
    const index = words.length / 4;
    words.push(0, 0, 0, 0);
    if (item === null) words[index * 4] = TOKEN.NIL;
    else if (typeof item === 'boolean') { words[index * 4] = TOKEN.BOOL; words[index * 4 + 1] = Number(item); }
    else if (typeof item === 'number') {
      if (!Number.isInteger(item) || Object.is(item, -0) || item < 0 || item > 0xffffffff) throw new CodecError(-3);
      words[index * 4] = TOKEN.UINT; words[index * 4 + 1] = item;
    } else if (typeof item === 'string' || item instanceof Uint8Array) {
      if (typeof item === 'string' && !wellFormed(item)) throw new TypeError('string contains an unpaired UTF-16 surrogate');
      const bytes = typeof item === 'string' ? textEncoder.encode(item) : item;
      if (payloadLength + bytes.length > 0xffffffff) throw new CodecError(-1);
      words[index * 4] = typeof item === 'string' ? TOKEN.STR : TOKEN.BIN;
      words[index * 4 + 1] = bytes.length; words[index * 4 + 2] = payloadLength;
      chunks.push(bytes); payloadLength += bytes.length;
    } else if (Array.isArray(item) || item instanceof Map) {
      if (ancestors.has(item)) throw new TypeError('cyclic input');
      ancestors.add(item);
      words[index * 4] = item instanceof Map ? TOKEN.MAP : TOKEN.ARRAY;
      words[index * 4 + 1] = item instanceof Map ? item.size : item.length;
      if (item instanceof Map) for (const [key, child] of item) { visit(key, true, depth + 1); visit(child, false, depth + 1); }
      else for (const child of item) visit(child, false, depth + 1);
      ancestors.delete(item);
    } else throw new CodecError(-3);
    words[index * 4 + 3] = words.length / 4;
  }
  visit(value, false, 0);
  const source = new Uint8Array(payloadLength);
  let position = 0;
  for (const chunk of chunks) { source.set(chunk, position); position += chunk.length; }
  return { source, tape: Uint32Array.from(words), count: words.length / 4 };
}

function outputCapacity(bundle) {
  let size = 0;
  for (let i = 0; i < bundle.count; i++) {
    const kind = bundle.tape[i * 4], value = bundle.tape[i * 4 + 1];
    size += 5 + (kind === TOKEN.STR || kind === TOKEN.BIN ? value : 0);
    if (size > 0xffffffff) throw new CodecError(-1);
  }
  return size;
}

export async function createCodec(wasmBytes) {
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error('this prototype requires a little-endian JavaScript host');
  const module = wasmBytes instanceof WebAssembly.Module ? wasmBytes : await WebAssembly.compile(wasmBytes);
  if (WebAssembly.Module.imports(module).length) throw new Error('codec module must have no imports');
  const instance = await WebAssembly.instantiate(module, {});
  const api = instance.exports, memory = api.memory;
  if (!(memory instanceof WebAssembly.Memory) || Number(api.ABI_VERSION.value) !== 1 || Number(api.TOKEN_BYTES.value) !== 16) throw new Error('unsupported codec ABI');
  const arenaBase = Number(api.ARENA_BASE.value);
  let cursor = arenaBase, generation = 0;
  const states = new WeakMap();
  const bytes = new Uint8Array(memory.buffer), words = new Uint32Array(memory.buffer);

  function reset() { cursor = arenaBase; generation++; }
  function allocate(length) {
    if (!Number.isInteger(length) || length < 0) throw new CodecError(-1);
    cursor = Math.ceil(cursor / 4) * 4;
    if (length > bytes.length - cursor) throw new CodecError(-1);
    const pointer = cursor; cursor += length; return pointer;
  }
  function makeHandle(kind, state) {
    const handle = Object.freeze({ kind, generation, count: state.items?.length ?? 1 });
    states.set(handle, state); return handle;
  }
  function stateFor(handle, kind) {
    const state = states.get(handle);
    if (!state || handle.generation !== generation || handle.kind !== kind) throw new Error('stale or foreign WASM staging handle');
    return state;
  }
  function checkResult(result) {
    if (result < 0) throw new CodecError(result, api.last_error_offset());
    return result;
  }
  function stageInput(value) {
    asBytes(value);
    const source = allocate(value.byteLength);
    bytes.set(value, source);
    // At most one token per source byte. This worst-case reservation avoids
    // a counting pass; its arena footprint is included in metadata.
    const capacity = Math.max(1, value.byteLength);
    const tape = allocate(capacity * 16);
    return { source, sourceLength: value.byteLength, tape, capacity, result: 0 };
  }
  function stageBundle(bundle) {
    validBundle(bundle);
    const source = allocate(bundle.source.byteLength);
    bytes.set(bundle.source, source);
    const tape = allocate(bundle.tape.byteLength);
    words.set(bundle.tape, tape / 4);
    const capacity = outputCapacity(bundle), output = allocate(capacity);
    return { source, sourceLength: bundle.source.byteLength, tape, tokenCount: bundle.count, output, capacity, result: 0 };
  }
  function copyBundle(item) {
    if (item.result < 1) throw new Error('parse has not completed');
    return { source: bytes.slice(item.source, item.source + item.sourceLength), tape: words.slice(item.tape / 4, item.tape / 4 + item.result * 4), count: item.result };
  }
  function copyOutput(item) {
    if (item.result < 1) throw new Error('build has not completed');
    return bytes.slice(item.output, item.output + item.result);
  }
  function materialize(item) {
    let tokenIndex = 0;
    function read() {
      const at = item.tape / 4 + tokenIndex++ * 4;
      const kind = words[at], value = words[at + 1], payload = words[at + 2];
      if (kind === TOKEN.NIL) return null;
      if (kind === TOKEN.UINT) return value;
      if (kind === TOKEN.BOOL) return Boolean(value);
      if (kind === TOKEN.STR) return textDecoder.decode(bytes.subarray(item.source + payload, item.source + payload + value));
      if (kind === TOKEN.BIN) return bytes.slice(item.source + payload, item.source + payload + value);
      if (kind === TOKEN.ARRAY) {
        const array = new Array(value);
        for (let i = 0; i < value; i++) array[i] = read();
        return array;
      }
      if (kind === TOKEN.MAP) {
        const map = new Map();
        for (let i = 0; i < value; i++) { const key = read(); map.set(key, read()); }
        return map;
      }
      throw new CodecError(-8);
    }
    const value = read();
    if (tokenIndex !== item.result) throw new CodecError(-8);
    return value;
  }

  const codec = {
    instance, module, memory, arenaBase, tokenBytes: 16, maxDepth: 64,
    prepareMap,
    stageWire(value) { reset(); return makeHandle('parse', stageInput(value)); },
    runParse(handle) {
      const item = stateFor(handle, 'parse');
      item.result = 0;
      item.result = checkResult(api.parse(item.source, item.sourceLength, item.tape, item.capacity));
      return item.result;
    },
    copyTape(handle) { return copyBundle(stateFor(handle, 'parse')); },
    stageTape(bundle) { reset(); return makeHandle('build', stageBundle(bundle)); },
    runBuild(handle) {
      const item = stateFor(handle, 'build');
      item.result = 0;
      item.result = checkResult(api.encode(item.tape, item.tokenCount, item.source, item.sourceLength, item.output, item.capacity));
      return item.result;
    },
    copyWire(handle) { return copyOutput(stateFor(handle, 'build')); },
    parseToTape(value) { const handle = codec.stageWire(value); codec.runParse(handle); return codec.copyTape(handle); },
    encodeTape(bundle) { const handle = codec.stageTape(bundle); codec.runBuild(handle); return codec.copyWire(handle); },
    encodeMap(value) { return codec.encodeTape(prepareMap(value)); },
    decodeMap(value) {
      const handle = codec.stageWire(value); codec.runParse(handle);
      return materialize(stateFor(handle, 'parse'));
    },
    stageWireBatch(values) {
      if (!Array.isArray(values)) throw new TypeError('expected input array');
      reset();
      const descriptors = allocate(values.length * 24), items = values.map(stageInput);
      for (let i = 0; i < items.length; i++) {
        const item = items[i], at = descriptors / 4 + i * 6;
        words.set([item.source, item.sourceLength, item.tape, item.capacity, 0, 0], at);
      }
      return makeHandle('parseBatch', { descriptors, items, completed: false });
    },
    runParseBatch(handle) {
      const state = stateFor(handle, 'parseBatch');
      state.completed = false;
      const result = checkResult(api.parse_batch(state.descriptors, state.items.length));
      state.completed = true;
      return result;
    },
    copyTapeBatch(handle) {
      const state = stateFor(handle, 'parseBatch');
      if (!state.completed) throw new Error('batch parse has not completed successfully');
      return state.items.map((item, i) => { item.result = words[state.descriptors / 4 + i * 6 + 4] | 0; return copyBundle(item); });
    },
    stageTapeBatch(bundles) {
      if (!Array.isArray(bundles)) throw new TypeError('expected tape array');
      reset();
      const descriptors = allocate(bundles.length * 32), items = bundles.map(stageBundle);
      for (let i = 0; i < items.length; i++) {
        const item = items[i], at = descriptors / 4 + i * 8;
        words.set([item.tape, item.tokenCount, item.source, item.sourceLength, item.output, item.capacity, 0, 0], at);
      }
      return makeHandle('buildBatch', { descriptors, items, completed: false });
    },
    runBuildBatch(handle) {
      const state = stateFor(handle, 'buildBatch');
      state.completed = false;
      const result = checkResult(api.encode_batch(state.descriptors, state.items.length));
      state.completed = true;
      return result;
    },
    copyWireBatch(handle) {
      const state = stateFor(handle, 'buildBatch');
      if (!state.completed) throw new Error('batch build has not completed successfully');
      return state.items.map((item, i) => { item.result = words[state.descriptors / 4 + i * 8 + 6] | 0; return copyOutput(item); });
    },
  };
  return Object.freeze(codec);
}

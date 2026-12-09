// Experimental one-pass JS adapter for the unchanged Lita WASM kernel.
// Node/browser compatible, no platform imports or runtime package dependency.
//
// encodeMap/decodeMap return owned results. encodeMapView returns a READ-ONLY
// borrowed view, valid only until the next arena operation on this instance,
// including a failed operation. Consume/copy it synchronously. Do not retain it
// across await, hand it to an API which retains bytes, or mutate its buffer.
// withParsedTape invokes a synchronous consumer of borrowed {tape,source,count}
// views. The consumer must not retain those views or return a Promise. Nested
// arena calls are rejected. The instance/memory are intentionally private: an
// external memory.grow(0) cannot detach the cached views.
//
// Encode layout: fixed tape reservation, then directly written UTF-8/bin
// payload, then output. The reservation removes the token-counting pass and
// tape relocation. It is configurable at initialization (default 1 MiB).
// Decode layout: input copy, then a worst-case 16 bytes of tape per input byte.
// No module initialization or contract setup belongs in per-message timings.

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

function align4(value) { return Math.ceil(value / 4) * 4; }

export async function createCodecFast(wasmBytesOrModule, { tapeCapacityTokens = 65536 } = {}) {
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error('this prototype requires a little-endian JavaScript host');
  const module = wasmBytesOrModule instanceof WebAssembly.Module ? wasmBytesOrModule : await WebAssembly.compile(wasmBytesOrModule);
  if (WebAssembly.Module.imports(module).length) throw new Error('codec module must have no imports');
  const instance = await WebAssembly.instantiate(module, {});
  const api = instance.exports, memory = api.memory;
  if (!(memory instanceof WebAssembly.Memory) || Number(api.ABI_VERSION.value) !== 1 || Number(api.TOKEN_BYTES.value) !== 16) throw new Error('unsupported codec ABI');
  const arenaBase = Number(api.ARENA_BASE.value);
  const bytes = new Uint8Array(memory.buffer), words = new Uint32Array(memory.buffer);
  if (!Number.isInteger(tapeCapacityTokens) || tapeCapacityTokens < 1 || tapeCapacityTokens * 16 >= bytes.length - arenaBase) throw new RangeError('invalid tapeCapacityTokens');
  const sourceBase = arenaBase + tapeCapacityTokens * 16;
  const tapeBaseWords = arenaBase / 4;
  const ancestors = new Set();
  let busy = false;
  let tokenCount = 0, payloadCursor = sourceBase, outputCapacity = 0;
  let outputPointer = 0, outputLength = 0;
  let parsedTapeWords = 0, parsedCount = 0, parsedSourceLength = 0, readIndex = 0;

  function begin() {
    if (busy) throw new Error('reentrant WASM arena operation');
    busy = true;
  }
  function checkResult(result) {
    if (result < 0) throw new CodecError(result, api.last_error_offset());
    return result;
  }

  // Writes all tape words and payload bytes in their final WASM locations.
  // Capacity is accumulated here; there is no second tape or input traversal.
  function visit(item, isKey, depth) {
    if (depth > 64) throw new CodecError(-4);
    if (isKey && (!Number.isInteger(item) || item < 1 || item > 0xffffffff)) throw new CodecError(-7);
    if (tokenCount >= tapeCapacityTokens) throw new CodecError(-5);
    const at = tapeBaseWords + tokenCount++ * 4;
    words[at + 2] = 0;
    if (item === null) {
      words[at] = TOKEN.NIL; words[at + 1] = 0; outputCapacity++;
    } else if (typeof item === 'boolean') {
      words[at] = TOKEN.BOOL; words[at + 1] = Number(item); outputCapacity++;
    } else if (typeof item === 'number') {
      if (!Number.isInteger(item) || Object.is(item, -0) || item < 0 || item > 0xffffffff) throw new CodecError(-3);
      words[at] = TOKEN.UINT; words[at + 1] = item;
      outputCapacity += item < 128 ? 1 : item <= 255 ? 2 : item <= 65535 ? 3 : 5;
    } else if (typeof item === 'string') {
      if (!wellFormed(item)) throw new TypeError('string contains an unpaired UTF-16 surrogate');
      const { read, written } = textEncoder.encodeInto(item, bytes.subarray(payloadCursor));
      if (read !== item.length) throw new CodecError(-1);
      words[at] = TOKEN.STR; words[at + 1] = written; words[at + 2] = payloadCursor - sourceBase;
      payloadCursor += written;
      outputCapacity += written + (written < 32 ? 1 : written <= 255 ? 2 : written <= 65535 ? 3 : 5);
    } else if (item instanceof Uint8Array) {
      // An earlier borrowed result is invalid once this encode begins. Reject
      // aliased leaves rather than accidentally overwrite them during traversal.
      if (item.buffer === bytes.buffer) throw new TypeError('copy a borrowed WASM view before using it as encode input');
      if (item.byteLength > bytes.length - payloadCursor) throw new CodecError(-1);
      words[at] = TOKEN.BIN; words[at + 1] = item.byteLength; words[at + 2] = payloadCursor - sourceBase;
      bytes.set(item, payloadCursor); payloadCursor += item.byteLength;
      outputCapacity += item.byteLength + (item.byteLength <= 255 ? 2 : item.byteLength <= 65535 ? 3 : 5);
    } else if (Array.isArray(item) || item instanceof Map) {
      if (ancestors.has(item)) throw new TypeError('cyclic input');
      ancestors.add(item);
      const isMap = item instanceof Map, length = isMap ? item.size : item.length;
      words[at] = isMap ? TOKEN.MAP : TOKEN.ARRAY; words[at + 1] = length;
      outputCapacity += length < 16 ? 1 : length <= 65535 ? 3 : 5;
      if (isMap) for (const [key, child] of item) { visit(key, true, depth + 1); visit(child, false, depth + 1); }
      else for (const child of item) visit(child, false, depth + 1);
      ancestors.delete(item);
    } else throw new CodecError(-3);
    words[at + 3] = tokenCount;
  }

  function build(value) {
    tokenCount = 0; payloadCursor = sourceBase; outputCapacity = 0; outputLength = 0;
    ancestors.clear();
    try { visit(value, false, 0); }
    finally { ancestors.clear(); }
    outputPointer = align4(payloadCursor);
    if (outputCapacity > bytes.length - outputPointer) throw new CodecError(-1);
    outputLength = checkResult(api.encode(arenaBase, tokenCount, sourceBase, payloadCursor - sourceBase, outputPointer, outputCapacity));
    if (outputLength !== outputCapacity) throw new Error('encoder capacity accounting mismatch');
  }

  function parse(value) {
    if (!(value instanceof Uint8Array)) throw new TypeError('expected Uint8Array');
    parsedCount = 0; parsedSourceLength = value.byteLength;
    const tapePointer = align4(arenaBase + value.byteLength), capacity = Math.max(1, value.byteLength);
    if (tapePointer > bytes.length || capacity * 16 > bytes.length - tapePointer) throw new CodecError(-1);
    // Uint8Array.set has overlap-safe copy semantics, so a valid encodeMapView
    // can be consumed directly here before any subsequent tape write.
    bytes.set(value, arenaBase);
    parsedTapeWords = tapePointer / 4;
    parsedCount = checkResult(api.parse(arenaBase, value.byteLength, tapePointer, capacity));
  }

  function read() {
    const at = parsedTapeWords + readIndex++ * 4;
    const kind = words[at], value = words[at + 1], payload = words[at + 2];
    if (kind === TOKEN.NIL) return null;
    if (kind === TOKEN.UINT) return value;
    if (kind === TOKEN.BOOL) return Boolean(value);
    if (kind === TOKEN.STR) return textDecoder.decode(bytes.subarray(arenaBase + payload, arenaBase + payload + value));
    if (kind === TOKEN.BIN) return bytes.slice(arenaBase + payload, arenaBase + payload + value);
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

  return Object.freeze({
    module, arenaBase, tokenBytes: 16, maxDepth: 64,
    memoryBytes: bytes.byteLength,
    encodeTapeCapacityTokens: tapeCapacityTokens,
    encodeTapeReservationBytes: tapeCapacityTokens * 16,
    encodeSourceOffset: sourceBase,
    encodeMap(value) {
      begin();
      try { build(value); return bytes.slice(outputPointer, outputPointer + outputLength); }
      finally { busy = false; }
    },
    encodeMapView(value) {
      begin();
      try { build(value); return bytes.subarray(outputPointer, outputPointer + outputLength); }
      finally { busy = false; }
    },
    decodeMap(value) {
      begin();
      try {
        parse(value); readIndex = 0;
        const result = read();
        if (readIndex !== parsedCount) throw new CodecError(-8);
        return result;
      } finally { busy = false; }
    },
    withParsedTape(value, consume) {
      if (typeof consume !== 'function') throw new TypeError('expected synchronous tape consumer');
      begin();
      try {
        parse(value);
        const result = consume({
          tape: words.subarray(parsedTapeWords, parsedTapeWords + parsedCount * 4),
          source: bytes.subarray(arenaBase, arenaBase + parsedSourceLength),
          count: parsedCount,
        });
        if (result !== null && (typeof result === 'object' || typeof result === 'function') && typeof result.then === 'function') throw new TypeError('tape consumer must be synchronous');
        return result;
      } finally { busy = false; }
    },
  });
}

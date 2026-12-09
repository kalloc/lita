import { Packr, Unpackr, addExtension } from 'msgpackr';
import { StreamRef, I64, U64, BigInteger, Decimal, Float64, LitaError, LIMITS, MAX_SAFE, MAX_U32, MIN_I64, MAX_U64, exactBigInt, magnitudeLength, wellFormed, fail } from './types.mjs';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function bigintBody(value) {
  let magnitude = value < 0n ? -value : value;
  const output = new Uint8Array(1 + magnitudeLength(value));
  output[0] = Number(value < 0n);
  for (let i = output.length - 1; i > 0; i--) { output[i] = Number(magnitude & 255n); magnitude >>= 8n; }
  return output;
}
function bigintFromBody(bytes) {
  if (bytes.length < 1 || bytes.length > 4097 || bytes[0] > 1 || (bytes.length > 1 && bytes[1] === 0) || (bytes.length === 1 && bytes[0] === 1)) fail('extension', 'invalid BigInteger body');
  let value = 0n;
  for (let i = 1; i < bytes.length; i++) value = (value << 8n) | BigInt(bytes[i]);
  return bytes[0] ? -value : value;
}
function extensionValue(type, bytes) {
  const data = view(bytes);
  switch (type) {
    case 1:
      if (bytes.length !== 6) fail('extension', 'StreamRef body must contain 6 bytes');
      return new StreamRef(data.getUint32(0), bytes[4], bytes[5]);
    case 2: return new BigInteger(bigintFromBody(bytes));
    case 3:
      if (bytes.length < 5 || bytes.length > 4101) fail('extension', 'invalid Decimal body');
      return new Decimal(data.getInt32(0), bigintFromBody(bytes.subarray(4)));
    case 4:
      if (bytes.length !== 8) fail('extension', 'I64 body must contain 8 bytes');
      return new I64(data.getBigInt64(0));
    case 5:
      if (bytes.length !== 8) fail('extension', 'U64 body must contain 8 bytes');
      return new U64(data.getBigUint64(0));
    default: fail('extension', 'unknown MessagePack extension');
  }
}

// msgpackr's extension registry belongs to its module instance. Lita reserves
// codes 1..5 there. Applications must not register conflicting extension IDs.
for (const [Class, type, pack] of [
  [StreamRef, 1, value => { const out = new Uint8Array(6); view(out).setUint32(0, value.streamId); out[4] = value.mode; out[5] = value.order; return out; }],
  [BigInteger, 2, value => bigintBody(value.value)],
  [Decimal, 3, value => { const coefficient = bigintBody(value.coefficient), out = new Uint8Array(4 + coefficient.length); view(out).setInt32(0, value.exponent); out.set(coefficient, 4); return out; }],
  [I64, 4, value => { const out = new Uint8Array(8); view(out).setBigInt64(0, value.value); return out; }],
  [U64, 5, value => { const out = new Uint8Array(8); view(out).setBigUint64(0, value.value); return out; }],
]) addExtension({ Class, type, pack, unpack: bytes => extensionValue(type, bytes) });

// Raw native scalars are required because JS Number alone cannot distinguish
// Float64(1) from integer 1, and msgpackr encodes >32-bit Number as float64.
// The registered class writes a native scalar, never an extension 99 value.
class NativeScalar { constructor(kind, value) { this.kind = kind; this.value = value; } }
addExtension({ Class: NativeScalar, type: 99, pack(value, allocate) {
  const out = allocate(9);
  if (value.kind === 'float') { out.target[out.position] = 0xcb; out.targetView.setFloat64(out.position + 1, value.value); }
  else if (value.value < 0n) { out.target[out.position] = 0xd3; out.targetView.setBigInt64(out.position + 1, value.value); }
  else { out.target[out.position] = 0xcf; out.targetView.setBigUint64(out.position + 1, value.value); }
} });

const options = Object.freeze({ useRecords: false, mapsAsObjects: false, sequential: false, structuredClone: false, bundleStrings: false, useFloat32: 0, variableMapSize: true, moreTypes: false, useBigIntExtension: false, largeBigIntToFloat: false, largeBigIntToString: false, int64AsType: 'bigint', copyBuffers: true, useToJSON: false });

function prepare(value, limits) {
  let nodes = 0, estimatedBytes = 0;
  const ancestors = new Set();
  function account(bytes) { estimatedBytes += bytes; if (estimatedBytes > limits.maxBytes) fail('limit', 'encoded value exceeds byte budget'); }
  const containerHeader = count => count < 16 ? 1 : count <= 65535 ? 3 : 5;
  const extSize = length => length + ([1, 2, 4, 8, 16].includes(length) ? 2 : length <= 255 ? 3 : length <= 65535 ? 4 : 6);
  function visit(item, depth) {
    if (depth > limits.maxDepth || ++nodes > limits.maxValues) fail('limit', 'value depth or node budget exceeded');
    if (item === null || typeof item === 'boolean') { account(1); return item; }
    if (typeof item === 'string') {
      if (item.length > limits.maxBytes || !wellFormed(item)) fail('value', 'invalid UTF-16 string or byte budget');
      const length = encoder.encode(item).length;
      account(length + (length < 32 ? 1 : length <= 255 ? 2 : length <= 65535 ? 3 : 5));
      return item;
    }
    if (item instanceof Float64) { account(9); return new NativeScalar('float', new Float64(item.value).value); }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) fail('value', 'non-finite number');
      if (Object.is(item, -0) || !Number.isInteger(item)) { account(9); return new NativeScalar('float', item); }
      if (!Number.isSafeInteger(item)) fail('value', 'unsafe Number integer; pass bigint or Float64');
      account(item >= 0 ? item < 128 ? 1 : item <= 255 ? 2 : item <= 65535 ? 3 : item <= MAX_U32 ? 5 : 9 : item >= -32 ? 1 : item >= -128 ? 2 : item >= -32768 ? 3 : item >= -2147483648 ? 5 : 9);
      return item < -2147483648 || item > MAX_U32 ? new NativeScalar('integer', BigInt(item)) : item;
    }
    if (typeof item === 'bigint') {
      if (item < MIN_I64 || item > MAX_U64) fail('value', 'generic integer exceeds native64; use BigInteger');
      account(item >= 0n ? item < 128n ? 1 : item <= 255n ? 2 : item <= 65535n ? 3 : item <= BigInt(MAX_U32) ? 5 : 9 : item >= -32n ? 1 : item >= -128n ? 2 : item >= -32768n ? 3 : item >= -2147483648n ? 5 : 9);
      return item >= -2147483648n && item <= BigInt(MAX_U32) ? Number(item) : new NativeScalar('integer', item);
    }
    if (item instanceof Uint8Array) { account(item.length + (item.length <= 255 ? 2 : item.length <= 65535 ? 3 : 5)); return item; }
    if (item instanceof StreamRef) { account(extSize(6)); return new StreamRef(item.streamId, item.mode, item.order); }
    if (item instanceof I64) { account(extSize(8)); return new I64(item.value); }
    if (item instanceof U64) { account(extSize(8)); return new U64(item.value); }
    if (item instanceof BigInteger) { const result = new BigInteger(item.value); account(extSize(1 + magnitudeLength(result.value))); return result; }
    if (item instanceof Decimal) { const result = new Decimal(item.exponent, item.coefficient); account(extSize(5 + magnitudeLength(result.coefficient))); return result; }
    if (Array.isArray(item) || item instanceof Map) {
      if (ancestors.has(item)) fail('value', 'cyclic value');
      ancestors.add(item);
      let output;
      if (item instanceof Map) {
        if (item.size * 2 > limits.maxValues - nodes) fail('limit', 'map count exceeds node budget');
        account(containerHeader(item.size));
        const keys = [...item.keys()];
        for (const key of keys) if (typeof key !== 'number' || !Number.isInteger(key) || key < 1 || key > MAX_U32) fail('map-key', 'map key must be positive u32');
        keys.sort((a, b) => a - b); output = new Map();
        for (const key of keys) { visit(key, depth + 1); output.set(key, visit(item.get(key), depth + 1)); }
      } else {
        if (item.length > limits.maxValues - nodes) fail('limit', 'array count exceeds node budget');
        account(containerHeader(item.length));
        output = item.map(child => visit(child, depth + 1));
        if (Object.keys(output).length !== item.length) fail('value', 'sparse arrays are unsupported');
      }
      ancestors.delete(item); return output;
    }
    fail('value', 'unsupported JavaScript value; use numeric Map');
  }
  return visit(value, 0);
}

// Used by builders before recursive protocol checks. Validation has the same
// budgets as encoding, but does not allocate a native MessagePack output.
export function validateValue(value, limits = LIMITS) {
  prepare(value, limits);
  return value;
}

// Structural validation happens before native unpack allocates containers or
// collapses duplicate keys. Returns only paths whose JS identity needs fixing.
export function scan(bytes, limits = LIMITS) {
  if (!(bytes instanceof Uint8Array)) fail('value', 'expected Uint8Array');
  if (!bytes.length || bytes.length > limits.maxBytes) fail('limit', 'encoded value size out of range');
  const data = view(bytes), overrides = [], path = [];
  let cursor = 0, nodes = 0;
  const need = count => { if (!Number.isSafeInteger(count) || count < 0 || count > bytes.length - cursor) fail('truncated', 'truncated MessagePack value'); };
  const length = width => { need(width); const n = width === 1 ? bytes[cursor] : width === 2 ? data.getUint16(cursor) : data.getUint32(cursor); cursor += width; return n; };
  function read(depth, isKey = false) {
    if (depth > limits.maxDepth || ++nodes > limits.maxValues) fail('limit', 'value depth or node budget exceeded');
    need(1); const tag = bytes[cursor++];
    let numeric, count, kind, extensionType;
    if (tag <= 0x7f) numeric = tag;
    else if (tag >= 0xe0) numeric = tag - 256;
    else if ((tag & 0xf0) === 0x80) { kind = 'map'; count = tag & 15; }
    else if ((tag & 0xf0) === 0x90) { kind = 'array'; count = tag & 15; }
    else if ((tag & 0xe0) === 0xa0) { kind = 'string'; count = tag & 31; }
    else switch (tag) {
      case 0xc0: case 0xc2: case 0xc3: kind = 'scalar'; break;
      case 0xcc: numeric = length(1); break;
      case 0xcd: numeric = length(2); break;
      case 0xce: numeric = length(4); break;
      case 0xcf: need(8); numeric = data.getBigUint64(cursor); cursor += 8; break;
      case 0xd0: need(1); numeric = data.getInt8(cursor++); break;
      case 0xd1: need(2); numeric = data.getInt16(cursor); cursor += 2; break;
      case 0xd2: need(4); numeric = data.getInt32(cursor); cursor += 4; break;
      case 0xd3: need(8); numeric = data.getBigInt64(cursor); cursor += 8; break;
      case 0xcb: {
        need(8); const value = data.getFloat64(cursor); cursor += 8;
        if (!Number.isFinite(value)) fail('value', 'non-finite Float64');
        overrides.push({ path: [...path], value: new Float64(value) }); kind = 'scalar'; break;
      }
      case 0xc4: case 0xc5: case 0xc6: kind = 'bytes'; count = length(1 << (tag - 0xc4)); break;
      case 0xd9: case 0xda: case 0xdb: kind = 'string'; count = length(1 << (tag - 0xd9)); break;
      case 0xdc: case 0xdd: kind = 'array'; count = length(tag === 0xdc ? 2 : 4); break;
      case 0xde: case 0xdf: kind = 'map'; count = length(tag === 0xde ? 2 : 4); break;
      case 0xc7: case 0xc8: case 0xc9: kind = 'extension'; count = length(1 << (tag - 0xc7)); break;
      case 0xd4: case 0xd5: case 0xd6: case 0xd7: case 0xd8: kind = 'extension'; count = 1 << (tag - 0xd4); break;
      default: fail('type', tag === 0xca ? 'float32 is outside the profile' : 'unsupported MessagePack tag');
    }
    if (isKey) {
      if (numeric === undefined || numeric < 1 || numeric > MAX_U32) fail('map-key', 'map key must be positive u32 integer');
      return Number(numeric);
    }
    if (numeric !== undefined || kind === 'scalar') return;
    if (kind === 'string' || kind === 'bytes') {
      need(count);
      if (kind === 'string') {
        let value; try { value = utf8.decode(bytes.subarray(cursor, cursor + count)); } catch { fail('utf8', 'invalid UTF-8 string'); }
        if (value.charCodeAt(0) === 0xfeff) overrides.push({ path: [...path], value });
      }
      cursor += count; return;
    }
    if (kind === 'extension') {
      need(count + 1); extensionType = data.getInt8(cursor++);
      extensionValue(extensionType, bytes.subarray(cursor, cursor + count)); cursor += count; return;
    }
    if (kind === 'array') {
      if (count > limits.maxValues - nodes || count > bytes.length - cursor) fail('limit', 'array count exceeds input or node budget');
      for (let i = 0; i < count; i++) { path.push(i); read(depth + 1); path.pop(); }
      return;
    }
    if (kind === 'map') {
      if (count * 2 > limits.maxValues - nodes || count * 2 > bytes.length - cursor) fail('limit', 'map count exceeds input or node budget');
      const seen = new Set();
      for (let i = 0; i < count; i++) {
        const key = read(depth + 1, true);
        if (seen.has(key)) fail('duplicate-key', 'duplicate numeric map key');
        seen.add(key); path.push(key); read(depth + 1); path.pop();
      }
      return;
    }
    fail('type', 'unsupported MessagePack value');
  }
  read(0);
  if (cursor !== bytes.length) fail('trailing', 'trailing bytes after MessagePack value');
  return { overrides, nodes };
}

function normalize(value) {
  if (typeof value === 'bigint') return value >= -BigInt(MAX_SAFE) && value <= BigInt(MAX_SAFE) ? Number(value) : value;
  if (value instanceof Map) {
    const output = new Map();
    for (const [key, child] of value) output.set(Number(key), normalize(child));
    return output;
  }
  if (Array.isArray(value)) return value.map(normalize);
  return value;
}

export function createValueCodec(options = {}) {
  const limits = Object.freeze({ ...LIMITS, ...options });
  for (const key of ['maxBytes', 'maxDepth', 'maxValues']) if (!Number.isSafeInteger(limits[key]) || limits[key] < (key === 'maxDepth' ? 0 : 1) || limits[key] > LIMITS[key]) fail('limit', `invalid ${key}`);
  const packer = new Packr(optionsForCodec()), unpacker = new Unpackr(optionsForCodec());
  return Object.freeze({
    limits,
    encode(value) {
      try {
        const prepared = prepare(value, limits), bytes = packer.pack(prepared);
        if (bytes.length > limits.maxBytes) fail('limit', 'encoded value exceeds byte budget');
        scan(bytes, limits);
        return Uint8Array.from(bytes);
      } catch (error) { if (error instanceof LitaError) throw error; throw new LitaError('encode', error.message); }
    },
    decode(bytes) {
      try {
        const { overrides } = scan(bytes, limits);
        let result = normalize(unpacker.unpack(bytes));
        for (const override of overrides) {
          if (!override.path.length) { result = override.value; continue; }
          let parent = result;
          for (let i = 0; i < override.path.length - 1; i++) parent = parent instanceof Map ? parent.get(override.path[i]) : parent[override.path[i]];
          const key = override.path.at(-1);
          if (parent instanceof Map) parent.set(key, override.value); else parent[key] = override.value;
        }
        return result;
      } catch (error) { if (error instanceof LitaError) throw error; throw new LitaError('decode', error.message); }
    },
  });
}
function optionsForCodec() { return { ...options }; }

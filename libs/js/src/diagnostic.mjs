// Tagged JSON is only for fixtures, diagnostics and the interop CLI. It is not
// the application wire format. All application maps retain numeric keys.
import { StreamRef, I64, U64, BigInteger, Decimal, Float64, MAX_SAFE, fail } from './types.mjs';

export function fromHex(value) {
  if (typeof value !== 'string' || value.length % 2 || /[^0-9a-f]/.test(value)) fail('diagnostic', 'expected lowercase even-length hex');
  const output = new Uint8Array(value.length / 2);
  for (let i = 0; i < output.length; i++) output[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return output;
}
export function toHex(value) { return Array.from(value, byte => byte.toString(16).padStart(2, '0')).join(''); }
function parseInteger(value) {
  // Unlike $, this end assertion cannot match before a final line terminator.
  if (typeof value !== 'string' || !/^(?:0|-?[1-9][0-9]*)(?![\s\S])/.test(value)) fail('diagnostic', 'noncanonical integer string');
  if (value.length > 10000) fail('limit', 'diagnostic integer too large');
  return BigInt(value);
}
export function fromTagged(value, depth = 0) {
  if (depth > 64 || !Array.isArray(value) || typeof value[0] !== 'string') fail('diagnostic', 'invalid tagged value');
  const [tag, arg, second, third] = value;
  const arity = { null: 1, bool: 2, int: 2, float64: 2, str: 2, bin: 2, array: 2, map: 2, stream: 4, bigint: 2, decimal: 3, i64: 2, u64: 2 }[tag];
  if (!arity || value.length !== arity) fail('diagnostic', 'invalid tagged arity/type');
  switch (tag) {
    case 'null': return null;
    case 'bool': if (typeof arg !== 'boolean') fail('diagnostic', 'expected bool'); return arg;
    case 'int': { const n = parseInteger(arg); return n >= -BigInt(MAX_SAFE) && n <= BigInt(MAX_SAFE) ? Number(n) : n; }
    case 'float64': { const bytes = fromHex(arg); if (bytes.length !== 8) fail('diagnostic', 'float64 must contain eight bytes'); return new Float64(new DataView(bytes.buffer).getFloat64(0)); }
    case 'str': if (typeof arg !== 'string') fail('diagnostic', 'expected string'); return arg;
    case 'bin': return fromHex(arg);
    case 'array': if (!Array.isArray(arg)) fail('diagnostic', 'expected array'); return arg.map(child => fromTagged(child, depth + 1));
    case 'map': {
      if (!Array.isArray(arg)) fail('diagnostic', 'expected map pairs'); const out = new Map();
      for (const pair of arg) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'number' || !Number.isInteger(pair[0]) || pair[0] < 1 || pair[0] > 0xffffffff || out.has(pair[0])) fail('diagnostic', 'invalid or duplicate numeric map key');
        out.set(pair[0], fromTagged(pair[1], depth + 1));
      }
      return out;
    }
    case 'stream': return new StreamRef(arg, second, third);
    case 'bigint': return new BigInteger(parseInteger(arg));
    case 'decimal': return new Decimal(arg, parseInteger(second));
    case 'i64': return new I64(parseInteger(arg));
    case 'u64': return new U64(parseInteger(arg));
  }
}
export function toTagged(value) {
  if (value === null) return ['null'];
  if (typeof value === 'boolean') return ['bool', value];
  if (typeof value === 'string') return ['str', value];
  if (typeof value === 'bigint') return ['int', value.toString()];
  if (value instanceof Float64 || (typeof value === 'number' && (!Number.isInteger(value) || Object.is(value, -0)))) {
    const bytes = new Uint8Array(8); new DataView(bytes.buffer).setFloat64(0, value instanceof Float64 ? value.value : value); return ['float64', toHex(bytes)];
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) return ['int', String(value)];
  if (value instanceof Uint8Array) return ['bin', toHex(value)];
  if (Array.isArray(value)) return ['array', value.map(toTagged)];
  if (value instanceof Map) return ['map', [...value].sort(([a], [b]) => a - b).map(([key, child]) => [key, toTagged(child)])];
  if (value instanceof StreamRef) return ['stream', value.streamId, value.mode, value.order];
  if (value instanceof I64) return ['i64', value.value.toString()];
  if (value instanceof U64) return ['u64', value.value.toString()];
  if (value instanceof BigInteger) return ['bigint', value.value.toString()];
  if (value instanceof Decimal) return ['decimal', value.exponent, value.coefficient.toString()];
  fail('diagnostic', 'cannot represent value');
}

export const MAX_SAFE = Number.MAX_SAFE_INTEGER;
export const MAX_U32 = 0xffffffff;
export const MIN_I64 = -(1n << 63n);
export const MAX_I64 = (1n << 63n) - 1n;
export const MAX_U64 = (1n << 64n) - 1n;
export const LIMITS = Object.freeze({ maxBytes: 1048576, maxDepth: 64, maxValues: 100000, maxStreams: 4096 });

export class LitaError extends Error {
  constructor(code, message) { super(message); this.name = 'LitaError'; this.code = code; }
}
export function fail(code, message) { throw new LitaError(code, message); }
export function integer(value, minimum, maximum, what = 'integer') {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum || value > maximum) fail('value', `invalid ${what}`);
  return value;
}
export function exactBigInt(value, what = 'integer') {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && !Object.is(value, -0)) return BigInt(value);
  fail('value', `${what} requires an exact bigint or safe integer`);
}
export function magnitudeLength(value) {
  const magnitude = value < 0n ? -value : value;
  return magnitude === 0n ? 0 : Math.ceil(magnitude.toString(16).length / 2);
}

export class StreamRef {
  constructor(streamId, mode = 0, order = 0) {
    this.streamId = integer(streamId, 1, MAX_U32, 'stream ID');
    this.mode = integer(mode, 0, 1, 'stream mode'); this.order = integer(order, 0, 1, 'stream order');
    Object.freeze(this);
  }
}
export class I64 {
  constructor(value) { this.value = exactBigInt(value); if (this.value < MIN_I64 || this.value > MAX_I64) fail('value', 'I64 out of range'); Object.freeze(this); }
}
export class U64 {
  constructor(value) { this.value = exactBigInt(value); if (this.value < 0n || this.value > MAX_U64) fail('value', 'U64 out of range'); Object.freeze(this); }
}
export class BigInteger {
  constructor(value) { this.value = exactBigInt(value); if (magnitudeLength(this.value) > 4096) fail('limit', 'BigInteger exceeds 4096 magnitude bytes'); Object.freeze(this); }
}
export class Decimal {
  constructor(exponent, coefficient) {
    this.exponent = integer(exponent, -2147483648, 2147483647, 'decimal exponent');
    this.coefficient = exactBigInt(coefficient);
    if (magnitudeLength(this.coefficient) > 4096) fail('limit', 'Decimal coefficient exceeds 4096 magnitude bytes');
    Object.freeze(this);
  }
}
export class Float64 {
  constructor(value) { if (typeof value !== 'number' || !Number.isFinite(value)) fail('value', 'Float64 must be finite'); this.value = value; Object.freeze(this); }
}

export function wellFormed(value) {
  if (typeof value.isWellFormed === 'function') return value.isWellFormed();
  for (let i = 0; i < value.length; i++) {
    const first = value.charCodeAt(i);
    if (first >= 0xd800 && first <= 0xdbff) { const second = value.charCodeAt(++i); if (!(second >= 0xdc00 && second <= 0xdfff)) return false; }
    else if (first >= 0xdc00 && first <= 0xdfff) return false;
  }
  return true;
}

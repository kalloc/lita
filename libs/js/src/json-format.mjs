import { fail, wellFormed } from './types.mjs';

export const MAX_JSON_BYTES = 8 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const check = (condition, message) => { if (!condition) fail('json', message); };

// Number lexemes survive parsing until the descriptor supplies their type.
// In particular, 1e0 is not a protocol integer and -0 is a valid f64 only.
export class JSONNumber {
  constructor(raw) { this.raw = raw; }
}

export function ownJSON(input) {
  if (typeof input === 'string') {
    check(wellFormed(input), 'JSON text contains an unpaired surrogate');
    const bytes = encoder.encode(input);
    check(bytes.length <= MAX_JSON_BYTES, 'JSON document exceeds 8 MiB');
    return bytes;
  }
  check(input instanceof Uint8Array, 'JSON input must be UTF-8 bytes or text');
  check(input.length <= MAX_JSON_BYTES, 'JSON document exceeds 8 MiB');
  return Uint8Array.from(input);
}

export function parseJSON(bytes) {
  check(bytes.length <= MAX_JSON_BYTES, 'JSON document exceeds 8 MiB');
  let source;
  try { source = decoder.decode(bytes); } catch { fail('json', 'invalid UTF-8 JSON'); }
  check(source.charCodeAt(0) !== 0xfeff, 'JSON BOM is not permitted');
  let cursor = 0, nodes = 0;
  const whitespace = () => { while (/[ \t\r\n]/.test(source[cursor] ?? '\0')) cursor++; };
  function string() {
    const start = cursor++;
    while (cursor < source.length) {
      const code = source.charCodeAt(cursor++);
      if (code === 34) {
        let value;
        try { value = JSON.parse(source.slice(start, cursor)); } catch { fail('json', 'invalid JSON string'); }
        check(wellFormed(value), 'JSON string contains an unpaired surrogate');
        return value;
      }
      check(code >= 32, 'unescaped JSON control character');
      if (code === 92) cursor++;
    }
    fail('json', 'unterminated JSON string');
  }
  function value(depth) {
    check(depth <= 128 && ++nodes <= 200000, 'JSON parsing budget exceeded');
    whitespace(); const first = source[cursor];
    if (first === '"') return string();
    if (first === '{') {
      cursor++; whitespace(); const object = Object.create(null);
      if (source[cursor] === '}') { cursor++; return object; }
      while (true) {
        check(source[cursor] === '"', 'JSON object key must be a string');
        check(++nodes <= 200000, 'JSON parsing budget exceeded');
        const key = string();
        check(!Object.hasOwn(object, key), 'duplicate JSON member');
        whitespace(); check(source[cursor++] === ':', 'expected JSON colon');
        object[key] = value(depth + 1); whitespace();
        const separator = source[cursor++];
        if (separator === '}') return object;
        check(separator === ',', 'expected JSON object separator'); whitespace();
      }
    }
    if (first === '[') {
      cursor++; whitespace(); const array = [];
      if (source[cursor] === ']') { cursor++; return array; }
      while (true) {
        array.push(value(depth + 1)); whitespace(); const separator = source[cursor++];
        if (separator === ']') return array;
        check(separator === ',', 'expected JSON array separator');
      }
    }
    for (const [literal, result] of [['true', true], ['false', false], ['null', null]]) {
      if (source.startsWith(literal, cursor)) { cursor += literal.length; return result; }
    }
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(source.slice(cursor));
    check(match, 'invalid JSON value'); cursor += match[0].length;
    return new JSONNumber(match[0]);
  }
  const result = value(0); whitespace(); check(cursor === source.length, 'trailing JSON data');
  check(result !== null && typeof result === 'object' && !Array.isArray(result) && !(result instanceof JSONNumber), 'JSON event must be an object');
  return result;
}

export function jsonInteger(value, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  check(value instanceof JSONNumber && /^(?:0|-?[1-9][0-9]*)$/.test(value.raw), 'expected a canonical JSON integer');
  check(value.raw.length <= 17, 'JSON integer is outside the safe range');
  const parsed = Number(value.raw);
  check(Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum, 'JSON integer is outside its declared range');
  return parsed;
}

// JSON.stringify erases negative zero; this serializer retains it at f64
// positions while producing ordinary compact JSON with no diagnostic tags.
export function stringifyJSON(document) {
  let nodes = 0;
  function write(value, depth) {
    check(depth <= 128 && ++nodes <= 200000, 'JSON serialization budget exceeded');
    if (value === null || typeof value === 'boolean') return String(value);
    if (typeof value === 'number') { check(Number.isFinite(value), 'JSON number must be finite'); return Object.is(value, -0) ? '-0' : String(value); }
    if (typeof value === 'string') { check(wellFormed(value), 'JSON string contains an unpaired surrogate'); return JSON.stringify(value); }
    if (Array.isArray(value)) return '[' + value.map(item => write(item, depth + 1)).join(',') + ']';
    check(value && (Object.getPrototypeOf(value) === null || Object.getPrototypeOf(value) === Object.prototype), 'invalid JSON object');
    return '{' + Object.keys(value).map(key => {
      check(++nodes <= 200000 && wellFormed(key), 'invalid JSON member or serialization budget');
      return JSON.stringify(key) + ':' + write(value[key], depth + 1);
    }).join(',') + '}';
  }
  const bytes = encoder.encode(write(document, 0));
  check(bytes.length <= MAX_JSON_BYTES, 'JSON document exceeds 8 MiB'); return bytes;
}

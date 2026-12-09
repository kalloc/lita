import { makeTypedCodecs, equalValue } from './core.mjs';

export const fidelityCaseIds = [
  'safe-integer', 'bigint-zero', 'int64-min', 'int64-max', 'uint64-max',
  'uint64-overflow', 'uint128-max', 'null', 'bytes-empty', 'bytes-32', 'bytes-65536',
];

export function fidelityValue(id) {
  switch (id) {
    case 'safe-integer': return Number.MAX_SAFE_INTEGER;
    case 'bigint-zero': return 0n;
    case 'int64-min': return -(1n << 63n);
    case 'int64-max': return (1n << 63n) - 1n;
    case 'uint64-max': return (1n << 64n) - 1n;
    case 'uint64-overflow': return 1n << 64n;
    case 'uint128-max': return (1n << 128n) - 1n;
    case 'null': return null;
    case 'bytes-empty': return new Uint8Array(0);
    case 'bytes-32': return Uint8Array.from({ length: 32 }, (_, i) => (i * 73 + 19) & 255);
    case 'bytes-65536': return Uint8Array.from({ length: 65536 }, (_, i) => (i * 73 + 19) & 255);
    default: throw new Error('Unknown fidelity case: ' + id);
  }
}

function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

function fromBase64(text) {
  return Uint8Array.from(atob(text), c => c.charCodeAt(0));
}

const typed = () => makeTypedCodecs();

export function exportFidelity(codecId, caseId) {
  const codec = typed().find(c => c.id === codecId);
  if (!codec) throw new Error('Unknown codec: ' + codecId);
  try {
    const bytes = Uint8Array.from(codec.encode(fidelityValue(caseId)));
    return { status: 'encoded', bytes: bytes.byteLength, base64: toBase64(bytes) };
  } catch (error) {
    return { status: 'encode-error', error: String(error.message ?? error) };
  }
}

export function checkFidelity(codecId, caseId, serialized) {
  if (serialized.status !== 'encoded') return { status: serialized.status, error: serialized.error };
  const codec = typed().find(c => c.id === codecId);
  try {
    const actual = codec.decode(fromBase64(serialized.base64));
    const expected = fidelityValue(caseId);
    const exact = equalValue(actual, expected);
    const describe = value => value instanceof Uint8Array ? `Uint8Array(${value.length})` : `${typeof value}:${String(value)}`;
    return { status: exact ? 'exact' : 'mismatch', bytes: serialized.bytes,
      ...(exact ? {} : { expected: describe(expected), actual: describe(actual) }) };
  } catch (error) {
    return { status: 'decode-error', error: String(error.message ?? error) };
  }
}

export function fidelitySelfTest() {
  return typed().flatMap(codec => fidelityCaseIds.map(caseId => ({
    codec: codec.id, case: caseId, direction: 'same-runtime',
    ...checkFidelity(codec.id, caseId, exportFidelity(codec.id, caseId)),
  })));
}

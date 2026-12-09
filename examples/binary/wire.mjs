// Byte annotations for the canonical fixtures produced by generate.mjs.
// Reuse the SDK's encoding; this is not a second MessagePack decoder.
import {
  BigInteger, Decimal, Float64, I64, StreamRef, U64, toHex,
} from '../../libs/js/src/index.mjs';

function valueText(value) {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return Object.is(value, -0) ? '-0' : String(value);
  if (typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (value instanceof Uint8Array) return `bin(${value.length}) 0x${toHex(value)}`;
  if (value instanceof StreamRef) {
    return `StreamRef(id=${value.streamId}, mode=${value.mode}:${value.mode ? 'open' : 'finite'}, order=${value.order}:${value.order ? 'ready' : 'source'}; ext=1)`;
  }
  if (value instanceof I64) return `I64(${value.value}; ext=4)`;
  if (value instanceof U64) return `U64(${value.value}; ext=5)`;
  if (value instanceof BigInteger) return `BigInt(${value.value}; ext=2)`;
  if (value instanceof Decimal) return `Decimal(coefficient=${value.coefficient}, exponent=${value.exponent}; ext=3)`;
  if (value instanceof Float64) return `Float64(${Object.is(value.value, -0) ? '-0' : value.value})`;
  throw new Error('Unsupported value in annotated wire dump');
}

function text(description, value) {
  return `${description.label} = ${value}${description.note ? ` (${description.note})` : ''}`;
}

function childDescription(parent, key) {
  return parent.children?.get(key) ?? { label: `${parent.label}[${key}]` };
}

function segmentsFor(codec, value, description) {
  const bytes = Buffer.from(codec.encode(value));
  const parts = [];
  if (value instanceof Map) {
    for (const [key, child] of [...value].sort(([a], [b]) => a - b)) {
      const described = childDescription(description, key);
      const keyBytes = Buffer.from(codec.encode(key));
      parts.push({ bytes: keyBytes, segments: [{ offset: 0, bytes: keyBytes,
        label: described.label, text: `key ${key} -> ${described.label}` }] });
      parts.push(segmentsFor(codec, child, described));
    }
  } else if (Array.isArray(value)) {
    for (const [index, child] of value.entries()) parts.push(segmentsFor(codec, child, childDescription(description, index)));
  } else {
    return { bytes, segments: [{ offset: 0, bytes, label: description.label, text: text(description, valueText(value)) }] };
  }

  const body = Buffer.concat(parts.map(part => part.bytes));
  const headerLength = bytes.length - body.length;
  if (![1, 3, 5].includes(headerLength) || !bytes.subarray(headerLength).equals(body)) {
    throw new Error(`SDK container encoding does not match annotated children: ${description.label}`);
  }
  const kind = value instanceof Map ? `map(${value.size})` : `array(${value.length})`;
  const segments = [{ offset: 0, bytes: bytes.subarray(0, headerLength),
    label: description.label, text: text(description, kind) }];
  let offset = headerLength;
  for (const part of parts) {
    for (const segment of part.segments) segments.push({ ...segment, offset: offset + segment.offset });
    offset += part.bytes.length;
  }
  return { bytes, segments };
}

export function describePayload(payload, codec, value, description) {
  const encoded = segmentsFor(codec, value, description);
  if (!Buffer.from(payload).equals(encoded.bytes)) throw new Error('Annotated payload differs from the original SDK bytes');
  return encoded.segments;
}

export function describeCapture(bytes, frames) {
  const prefixFields = [
    [0, 4, 'magic', `magic = ${JSON.stringify(bytes.subarray(0, 4).toString('ascii'))}`],
    [4, 1, 'major', `major = ${bytes[4]}`],
    [5, 1, 'minor', `minor = ${bytes[5]}`],
    [6, 1, 'codec', `codec = ${bytes[6]} (MessagePack)`],
    [7, 1, 'flags', `flags = ${bytes[7]}`],
  ];
  const segments = prefixFields.map(([offset, size, label, meaning]) =>
    ({ offset, bytes: bytes.subarray(offset, offset + size), label, text: meaning }));
  for (const [index, frame] of frames.entries()) {
    const length = bytes.readUInt32BE(frame.frameOffset);
    if (length !== frame.bytes.length || frame.payloadOffset !== frame.frameOffset + 4) {
      throw new Error('Annotated frame boundaries disagree with the capture');
    }
    segments.push({ offset: frame.frameOffset, bytes: bytes.subarray(frame.frameOffset, frame.payloadOffset),
      label: `frame[${index}].length`,
      text: `frame[${index}].length = ${length} (u32be; ${frame.direction} ${frame.name}, seq=${frame.seq}, illustrative t=${frame.atMs} ms)` });
    for (const segment of frame.segments) segments.push({ ...segment, offset: frame.payloadOffset + segment.offset });
  }
  return segments;
}

export function dumpAnnotated(bytes, segments) {
  const lines = [];
  let cursor = 0;
  for (const segment of segments) {
    if (segment.offset !== cursor || !segment.bytes.length || !bytes.subarray(cursor, cursor + segment.bytes.length).equals(segment.bytes)) {
      throw new Error('Annotated spans must cover the original bytes exactly once and in order');
    }
    for (let offset = 0; offset < segment.bytes.length; offset += 16) {
      const row = segment.bytes.subarray(offset, offset + 16);
      const hex = [...row].map(byte => byte.toString(16).padStart(2, '0')).join(' ').padEnd(47);
      const ascii = [...row].map(byte => byte >= 32 && byte < 127 ? String.fromCharCode(byte) : '.').join('').padEnd(16);
      const meaning = offset === 0 ? segment.text
        : `${segment.label}: continued encoded bytes ${offset + 1}-${offset + row.length} of ${segment.bytes.length}`;
      lines.push(`${(segment.offset + offset).toString(16).padStart(8, '0')}: ${hex}  |${ascii}|  # ${meaning}`);
    }
    cursor += segment.bytes.length;
  }
  if (cursor !== bytes.length) throw new Error('Annotated spans leave bytes unexplained');
  return lines.join('\n');
}

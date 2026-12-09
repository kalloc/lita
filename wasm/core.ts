// No objects, runtime allocation, imported functions or WASI. All state lives in
// scalar WASM globals and a caller-managed, fixed-size linear-memory arena.
// Strings are structurally length-checked byte spans; this kernel does not
// validate UTF-8. The JS materializer uses a fatal UTF-8 decoder.

export const ABI_VERSION: u32 = 1;
export const ARENA_BASE: u32 = 65536;
export const TOKEN_BYTES: u32 = 16;
export const MAX_DEPTH: u32 = 64;

// Tape token = { kind:u32, value:u32, payloadOffset:u32, subtreeEnd:u32 }.
// Payload offsets refer to the supplied source byte span. Tokens are preorder.
const NIL: u32 = 0;
const UINT: u32 = 1;
const STR: u32 = 2;
const BIN: u32 = 3;
const BOOL: u32 = 4;
const ARRAY: u32 = 5;
const MAP: u32 = 6;

const BOUNDS: i32 = -1;
const TRUNCATED: i32 = -2;
const UNSUPPORTED: i32 = -3;
const DEPTH: i32 = -4;
const TAPE_CAPACITY: i32 = -5;
const OUTPUT_CAPACITY: i32 = -6;
const MAP_KEY: i32 = -7;
const TAPE_FORMAT: i32 = -8;
const TRAILING: i32 = -9;
const OVERLAP: i32 = -10;

let lastOffset: u32 = 0;
export function last_error_offset(): u32 { return lastOffset; }
function abort(_message: usize, _file: usize, _line: u32, _column: u32): void { unreachable(); }

function validSpan(pointer: u32, length: u32): bool {
  const end = <u32>memory.size() << 16;
  return pointer >= ARENA_BASE && pointer <= end && length <= end - pointer;
}
function overlaps(a: u32, aLength: u32, b: u32, bLength: u32): bool {
  return aLength != 0 && bLength != 0 && a < b + bLength && b < a + aLength;
}

let pSource: u32 = 0, pPosition: u32 = 0, pEnd: u32 = 0;
let pTape: u32 = 0, pCapacity: u32 = 0, pCount: u32 = 0;
let pError: i32 = 0;

function parseFail(code: i32): i32 {
  if (pError == 0) { pError = code; lastOffset = pPosition - pSource; }
  return code;
}
function readUnsigned(bytes: u32): u32 {
  if (bytes > pEnd - pPosition) { parseFail(TRUNCATED); return 0; }
  let value: u32 = 0;
  for (let i: u32 = 0; i < bytes; i++) value = (value << 8) | load<u8>(pPosition++);
  return value;
}

function parseValue(key: bool, depth: u32): i32 {
  if (depth > MAX_DEPTH) return parseFail(DEPTH);
  if (pPosition >= pEnd) return parseFail(TRUNCATED);
  if (pCount >= pCapacity) return parseFail(TAPE_CAPACITY);
  const tag = <u32>load<u8>(pPosition++);
  let kind: u32 = UINT, value: u32 = 0;
  if (tag <= 0x7f) value = tag;
  else if ((tag & 0xf0) == 0x80) { kind = MAP; value = tag & 15; }
  else if ((tag & 0xf0) == 0x90) { kind = ARRAY; value = tag & 15; }
  else if ((tag & 0xe0) == 0xa0) { kind = STR; value = tag & 31; }
  else if (tag == 0xc0) kind = NIL;
  else if (tag == 0xc2 || tag == 0xc3) { kind = BOOL; value = tag - 0xc2; }
  else if (tag == 0xcc) value = readUnsigned(1);
  else if (tag == 0xcd) value = readUnsigned(2);
  else if (tag == 0xce) value = readUnsigned(4);
  else if (tag == 0xc4 || tag == 0xc5 || tag == 0xc6) {
    kind = BIN; value = readUnsigned(tag == 0xc4 ? 1 : tag == 0xc5 ? 2 : 4);
  } else if (tag == 0xd9 || tag == 0xda || tag == 0xdb) {
    kind = STR; value = readUnsigned(tag == 0xd9 ? 1 : tag == 0xda ? 2 : 4);
  } else if (tag == 0xdc || tag == 0xdd) {
    kind = ARRAY; value = readUnsigned(tag == 0xdc ? 2 : 4);
  } else if (tag == 0xde || tag == 0xdf) {
    kind = MAP; value = readUnsigned(tag == 0xde ? 2 : 4);
  } else return parseFail(UNSUPPORTED);
  if (pError != 0) return pError;
  if (key && (kind != UINT || value == 0)) return parseFail(MAP_KEY);
  const index = pCount++;
  const token = pTape + index * TOKEN_BYTES;
  store<u32>(token, kind);
  store<u32>(token + 4, value);
  store<u32>(token + 8, 0);
  if (kind == STR || kind == BIN) {
    if (value > pEnd - pPosition) return parseFail(TRUNCATED);
    store<u32>(token + 8, pPosition - pSource);
    pPosition += value;
  } else if (kind == ARRAY || kind == MAP) {
    // Every immediate child requires at least one token. Check before multiply
    // and loop so hostile 32-bit counts cannot wrap or run unbounded.
    if (kind == MAP) {
      if (value > (pCapacity - pCount) / 2) return parseFail(TAPE_CAPACITY);
      for (let i: u32 = 0; i < value; i++) {
        if (parseValue(true, depth + 1) < 0 || parseValue(false, depth + 1) < 0) return pError;
      }
    } else {
      if (value > pCapacity - pCount) return parseFail(TAPE_CAPACITY);
      for (let i: u32 = 0; i < value; i++) if (parseValue(false, depth + 1) < 0) return pError;
    }
  }
  store<u32>(token + 12, pCount);
  return <i32>pCount;
}

// Returns token count or a negative error. Input and output must not overlap.
export function parse(source: u32, sourceLength: u32, tape: u32, tapeCapacity: u32): i32 {
  lastOffset = 0;
  if (tapeCapacity > 0x0fffffff || (tape & 3) != 0 || !validSpan(source, sourceLength) || !validSpan(tape, tapeCapacity * TOKEN_BYTES)) return BOUNDS;
  if (overlaps(source, sourceLength, tape, tapeCapacity * TOKEN_BYTES)) return OVERLAP;
  pSource = source; pPosition = source; pEnd = source + sourceLength;
  pTape = tape; pCapacity = tapeCapacity; pCount = 0; pError = 0;
  const result = parseValue(false, 0);
  if (result < 0) return result;
  if (pPosition != pEnd) return parseFail(TRAILING);
  return result;
}

let eTape: u32 = 0, eCount: u32 = 0, eSource: u32 = 0, eSourceLength: u32 = 0;
let eOutput: u32 = 0, ePosition: u32 = 0, eEnd: u32 = 0;
let eError: i32 = 0;
function encodeFail(code: i32): i32 {
  if (eError == 0) { eError = code; lastOffset = ePosition - eOutput; }
  return code;
}
function put(value: u32): void {
  if (ePosition >= eEnd) { encodeFail(OUTPUT_CAPACITY); return; }
  store<u8>(ePosition++, <u8>value);
}
function putUnsigned(value: u32, bytes: u32): void {
  for (let i = <i32>bytes - 1; i >= 0; i--) put(value >>> (<u32>i * 8));
}
function putUint(value: u32): void {
  if (value < 128) put(value);
  else if (value <= 255) { put(0xcc); putUnsigned(value, 1); }
  else if (value <= 65535) { put(0xcd); putUnsigned(value, 2); }
  else { put(0xce); putUnsigned(value, 4); }
}
function putLength(kind: u32, value: u32): void {
  if (kind == STR) {
    if (value < 32) put(0xa0 | value);
    else if (value <= 255) { put(0xd9); putUnsigned(value, 1); }
    else if (value <= 65535) { put(0xda); putUnsigned(value, 2); }
    else { put(0xdb); putUnsigned(value, 4); }
  } else if (kind == BIN) {
    if (value <= 255) { put(0xc4); putUnsigned(value, 1); }
    else if (value <= 65535) { put(0xc5); putUnsigned(value, 2); }
    else { put(0xc6); putUnsigned(value, 4); }
  } else if (kind == ARRAY) {
    if (value < 16) put(0x90 | value);
    else if (value <= 65535) { put(0xdc); putUnsigned(value, 2); }
    else { put(0xdd); putUnsigned(value, 4); }
  } else {
    if (value < 16) put(0x80 | value);
    else if (value <= 65535) { put(0xde); putUnsigned(value, 2); }
    else { put(0xdf); putUnsigned(value, 4); }
  }
}

function encodeValue(index: u32, key: bool, depth: u32): i32 {
  if (depth > MAX_DEPTH) return encodeFail(DEPTH);
  if (index >= eCount) return encodeFail(TAPE_FORMAT);
  const token = eTape + index * TOKEN_BYTES;
  const kind = load<u32>(token), value = load<u32>(token + 4);
  const payload = load<u32>(token + 8), end = load<u32>(token + 12);
  if (kind > MAP || end <= index || end > eCount) return encodeFail(TAPE_FORMAT);
  if (key && (kind != UINT || value == 0)) return encodeFail(MAP_KEY);
  if (kind == ARRAY || kind == MAP) {
    if (kind == MAP ? value > (end - index - 1) / 2 : value > end - index - 1) return encodeFail(TAPE_FORMAT);
    putLength(kind, value);
    if (eError != 0) return eError;
    let child = index + 1;
    for (let i: u32 = 0; i < value; i++) {
      if (kind == MAP) {
        const keyEnd = encodeValue(child, true, depth + 1);
        if (keyEnd < 0) return keyEnd;
        child = <u32>keyEnd;
      }
      const childEnd = encodeValue(child, false, depth + 1);
      if (childEnd < 0) return childEnd;
      child = <u32>childEnd;
    }
    if (child != end) return encodeFail(TAPE_FORMAT);
  } else {
    if (end != index + 1) return encodeFail(TAPE_FORMAT);
    if (kind == NIL) { if (value != 0) return encodeFail(TAPE_FORMAT); put(0xc0); }
    else if (kind == BOOL) { if (value > 1) return encodeFail(TAPE_FORMAT); put(0xc2 + value); }
    else if (kind == UINT) putUint(value);
    else {
      if (payload > eSourceLength || value > eSourceLength - payload) return encodeFail(TAPE_FORMAT);
      putLength(kind, value);
      if (eError != 0) return eError;
      if (value > eEnd - ePosition) return encodeFail(OUTPUT_CAPACITY);
      memory.copy(ePosition, eSource + payload, value);
      ePosition += value;
    }
  }
  return eError != 0 ? eError : <i32>end;
}

// Returns encoded byte count or a negative error. Output is canonical shortest
// unsigned/length encoding, and can differ from a noncanonical accepted input.
export function encode(tape: u32, tokenCount: u32, source: u32, sourceLength: u32, output: u32, outputCapacity: u32): i32 {
  lastOffset = 0;
  if (tokenCount == 0 || tokenCount > 0x0fffffff || (tape & 3) != 0 || !validSpan(tape, tokenCount * TOKEN_BYTES) || !validSpan(source, sourceLength) || !validSpan(output, outputCapacity)) return BOUNDS;
  if (overlaps(output, outputCapacity, tape, tokenCount * TOKEN_BYTES) || overlaps(output, outputCapacity, source, sourceLength)) return OVERLAP;
  eTape = tape; eCount = tokenCount; eSource = source; eSourceLength = sourceLength;
  eOutput = output; ePosition = output; eEnd = output + outputCapacity; eError = 0;
  const end = encodeValue(0, false, 0);
  if (end < 0) return end;
  if (<u32>end != tokenCount) return encodeFail(TAPE_FORMAT);
  return <i32>(ePosition - eOutput);
}

// Parse descriptor: 6 u32 words = source,length,tape,capacity,result,errorOffset.
// Return summed token count, or first negative error; per-item result is stored.
export function parse_batch(descriptors: u32, count: u32): i32 {
  lastOffset = 0;
  if (count > 0x0aaaaaaa || (descriptors & 3) != 0 || !validSpan(descriptors, count * 24)) return BOUNDS;
  const descriptorBytes = count * 24;
  // Preflight every record before writing any result, so output cannot mutate
  // the current/future descriptors, and result words cannot alter an input.
  for (let i: u32 = 0; i < count; i++) {
    const d = descriptors + i * 24;
    const source = load<u32>(d), length = load<u32>(d + 4);
    const tape = load<u32>(d + 8), capacity = load<u32>(d + 12);
    if (capacity > 0x0fffffff || !validSpan(source, length) || !validSpan(tape, capacity * TOKEN_BYTES)) return BOUNDS;
    if (overlaps(descriptors, descriptorBytes, source, length) || overlaps(descriptors, descriptorBytes, tape, capacity * TOKEN_BYTES)) return OVERLAP;
  }
  let total: u32 = 0;
  for (let i: u32 = 0; i < count; i++) {
    const d = descriptors + i * 24;
    const result = parse(load<u32>(d), load<u32>(d + 4), load<u32>(d + 8), load<u32>(d + 12));
    store<i32>(d + 16, result); store<u32>(d + 20, lastOffset);
    if (result < 0) return result;
    total += <u32>result;
    if (total > 0x7fffffff) return BOUNDS;
  }
  return <i32>total;
}

// Encode descriptor: 8 u32 words = tape,count,source,length,out,capacity,result,errorOffset.
export function encode_batch(descriptors: u32, count: u32): i32 {
  lastOffset = 0;
  if (count > 0x07ffffff || (descriptors & 3) != 0 || !validSpan(descriptors, count * 32)) return BOUNDS;
  const descriptorBytes = count * 32;
  for (let i: u32 = 0; i < count; i++) {
    const d = descriptors + i * 32;
    const tape = load<u32>(d), tokens = load<u32>(d + 4);
    const source = load<u32>(d + 8), length = load<u32>(d + 12);
    const output = load<u32>(d + 16), capacity = load<u32>(d + 20);
    if (tokens > 0x0fffffff || !validSpan(tape, tokens * TOKEN_BYTES) || !validSpan(source, length) || !validSpan(output, capacity)) return BOUNDS;
    if (overlaps(descriptors, descriptorBytes, tape, tokens * TOKEN_BYTES) || overlaps(descriptors, descriptorBytes, source, length) || overlaps(descriptors, descriptorBytes, output, capacity)) return OVERLAP;
  }
  let total: u32 = 0;
  for (let i: u32 = 0; i < count; i++) {
    const d = descriptors + i * 32;
    const result = encode(load<u32>(d), load<u32>(d + 4), load<u32>(d + 8), load<u32>(d + 12), load<u32>(d + 16), load<u32>(d + 20));
    store<i32>(d + 24, result); store<u32>(d + 28, lastOffset);
    if (result < 0) return result;
    total += <u32>result;
    if (total > 0x7fffffff) return BOUNDS;
  }
  return <i32>total;
}

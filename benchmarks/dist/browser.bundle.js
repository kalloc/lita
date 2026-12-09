(() => {
  var __defProp = Object.defineProperty;
  var __export = (target3, all) => {
    for (var name in all)
      __defProp(target3, name, { get: all[name], enumerable: true });
  };

  // core.mjs
  var core_exports = {};
  __export(core_exports, {
    equalValue: () => equalValue,
    makeCodecs: () => makeCodecs,
    makeFixtures: () => makeFixtures,
    makeTypedCodecs: () => makeTypedCodecs,
    runBenchmarks: () => runBenchmarks
  });

  // node_modules/@msgpack/msgpack/dist.esm/utils/utf8.mjs
  function utf8Count(str) {
    const strLength = str.length;
    let byteLength = 0;
    let pos = 0;
    while (pos < strLength) {
      let value = str.charCodeAt(pos++);
      if ((value & 4294967168) === 0) {
        byteLength++;
        continue;
      } else if ((value & 4294965248) === 0) {
        byteLength += 2;
      } else {
        if (value >= 55296 && value <= 56319) {
          if (pos < strLength) {
            const extra = str.charCodeAt(pos);
            if ((extra & 64512) === 56320) {
              ++pos;
              value = ((value & 1023) << 10) + (extra & 1023) + 65536;
            }
          }
        }
        if ((value & 4294901760) === 0) {
          byteLength += 3;
        } else {
          byteLength += 4;
        }
      }
    }
    return byteLength;
  }
  function utf8EncodeJs(str, output, outputOffset) {
    const strLength = str.length;
    let offset = outputOffset;
    let pos = 0;
    while (pos < strLength) {
      let value = str.charCodeAt(pos++);
      if ((value & 4294967168) === 0) {
        output[offset++] = value;
        continue;
      } else if ((value & 4294965248) === 0) {
        output[offset++] = value >> 6 & 31 | 192;
      } else {
        if (value >= 55296 && value <= 56319) {
          if (pos < strLength) {
            const extra = str.charCodeAt(pos);
            if ((extra & 64512) === 56320) {
              ++pos;
              value = ((value & 1023) << 10) + (extra & 1023) + 65536;
            }
          }
        }
        if ((value & 4294901760) === 0) {
          output[offset++] = value >> 12 & 15 | 224;
          output[offset++] = value >> 6 & 63 | 128;
        } else {
          output[offset++] = value >> 18 & 7 | 240;
          output[offset++] = value >> 12 & 63 | 128;
          output[offset++] = value >> 6 & 63 | 128;
        }
      }
      output[offset++] = value & 63 | 128;
    }
  }
  var sharedTextEncoder = new TextEncoder();
  var TEXT_ENCODER_THRESHOLD = 50;
  function utf8EncodeTE(str, output, outputOffset) {
    sharedTextEncoder.encodeInto(str, output.subarray(outputOffset));
  }
  function utf8Encode(str, output, outputOffset) {
    if (str.length > TEXT_ENCODER_THRESHOLD) {
      utf8EncodeTE(str, output, outputOffset);
    } else {
      utf8EncodeJs(str, output, outputOffset);
    }
  }
  var CHUNK_SIZE = 4096;
  function utf8DecodeJs(bytes, inputOffset, byteLength) {
    let offset = inputOffset;
    const end = offset + byteLength;
    const units = [];
    let result = "";
    while (offset < end) {
      const byte1 = bytes[offset++];
      if ((byte1 & 128) === 0) {
        units.push(byte1);
      } else if ((byte1 & 224) === 192) {
        const byte2 = bytes[offset++] & 63;
        units.push((byte1 & 31) << 6 | byte2);
      } else if ((byte1 & 240) === 224) {
        const byte2 = bytes[offset++] & 63;
        const byte3 = bytes[offset++] & 63;
        units.push((byte1 & 31) << 12 | byte2 << 6 | byte3);
      } else if ((byte1 & 248) === 240) {
        const byte2 = bytes[offset++] & 63;
        const byte3 = bytes[offset++] & 63;
        const byte4 = bytes[offset++] & 63;
        let unit = (byte1 & 7) << 18 | byte2 << 12 | byte3 << 6 | byte4;
        if (unit > 65535) {
          unit -= 65536;
          units.push(unit >>> 10 & 1023 | 55296);
          unit = 56320 | unit & 1023;
        }
        units.push(unit);
      } else {
        units.push(byte1);
      }
      if (units.length >= CHUNK_SIZE) {
        result += String.fromCharCode(...units);
        units.length = 0;
      }
    }
    if (units.length > 0) {
      result += String.fromCharCode(...units);
    }
    return result;
  }
  var sharedTextDecoder = new TextDecoder();
  var TEXT_DECODER_THRESHOLD = 200;
  function utf8DecodeTD(bytes, inputOffset, byteLength) {
    const stringBytes = bytes.subarray(inputOffset, inputOffset + byteLength);
    return sharedTextDecoder.decode(stringBytes);
  }
  function utf8Decode(bytes, inputOffset, byteLength) {
    if (byteLength > TEXT_DECODER_THRESHOLD) {
      return utf8DecodeTD(bytes, inputOffset, byteLength);
    } else {
      return utf8DecodeJs(bytes, inputOffset, byteLength);
    }
  }

  // node_modules/@msgpack/msgpack/dist.esm/ExtData.mjs
  var ExtData = class {
    type;
    data;
    constructor(type, data) {
      this.type = type;
      this.data = data;
    }
  };

  // node_modules/@msgpack/msgpack/dist.esm/DecodeError.mjs
  var DecodeError = class _DecodeError extends Error {
    constructor(message) {
      super(message);
      const proto = Object.create(_DecodeError.prototype);
      Object.setPrototypeOf(this, proto);
      Object.defineProperty(this, "name", {
        configurable: true,
        enumerable: false,
        value: _DecodeError.name
      });
    }
  };

  // node_modules/@msgpack/msgpack/dist.esm/utils/int.mjs
  var UINT32_MAX = 4294967295;
  function setUint64(view, offset, value) {
    const high = value / 4294967296;
    const low = value;
    view.setUint32(offset, high);
    view.setUint32(offset + 4, low);
  }
  function setInt64(view, offset, value) {
    const high = Math.floor(value / 4294967296);
    const low = value;
    view.setUint32(offset, high);
    view.setUint32(offset + 4, low);
  }
  function getInt64(view, offset) {
    const high = view.getInt32(offset);
    const low = view.getUint32(offset + 4);
    return high * 4294967296 + low;
  }
  function getUint64(view, offset) {
    const high = view.getUint32(offset);
    const low = view.getUint32(offset + 4);
    return high * 4294967296 + low;
  }

  // node_modules/@msgpack/msgpack/dist.esm/timestamp.mjs
  var EXT_TIMESTAMP = -1;
  var TIMESTAMP32_MAX_SEC = 4294967296 - 1;
  var TIMESTAMP64_MAX_SEC = 17179869184 - 1;
  function encodeTimeSpecToTimestamp({ sec, nsec }) {
    if (sec >= 0 && nsec >= 0 && sec <= TIMESTAMP64_MAX_SEC) {
      if (nsec === 0 && sec <= TIMESTAMP32_MAX_SEC) {
        const rv = new Uint8Array(4);
        const view = new DataView(rv.buffer);
        view.setUint32(0, sec);
        return rv;
      } else {
        const secHigh = sec / 4294967296;
        const secLow = sec & 4294967295;
        const rv = new Uint8Array(8);
        const view = new DataView(rv.buffer);
        view.setUint32(0, nsec << 2 | secHigh & 3);
        view.setUint32(4, secLow);
        return rv;
      }
    } else {
      const rv = new Uint8Array(12);
      const view = new DataView(rv.buffer);
      view.setUint32(0, nsec);
      setInt64(view, 4, sec);
      return rv;
    }
  }
  function encodeDateToTimeSpec(date) {
    const msec = date.getTime();
    const sec = Math.floor(msec / 1e3);
    const nsec = (msec - sec * 1e3) * 1e6;
    const nsecInSec = Math.floor(nsec / 1e9);
    return {
      sec: sec + nsecInSec,
      nsec: nsec - nsecInSec * 1e9
    };
  }
  function encodeTimestampExtension(object) {
    if (object instanceof Date) {
      const timeSpec = encodeDateToTimeSpec(object);
      return encodeTimeSpecToTimestamp(timeSpec);
    } else {
      return null;
    }
  }
  function decodeTimestampToTimeSpec(data) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    switch (data.byteLength) {
      case 4: {
        const sec = view.getUint32(0);
        const nsec = 0;
        return { sec, nsec };
      }
      case 8: {
        const nsec30AndSecHigh2 = view.getUint32(0);
        const secLow32 = view.getUint32(4);
        const sec = (nsec30AndSecHigh2 & 3) * 4294967296 + secLow32;
        const nsec = nsec30AndSecHigh2 >>> 2;
        return { sec, nsec };
      }
      case 12: {
        const sec = getInt64(view, 4);
        const nsec = view.getUint32(0);
        return { sec, nsec };
      }
      default:
        throw new DecodeError(`Unrecognized data size for timestamp (expected 4, 8, or 12): ${data.length}`);
    }
  }
  function decodeTimestampExtension(data) {
    const timeSpec = decodeTimestampToTimeSpec(data);
    return new Date(timeSpec.sec * 1e3 + timeSpec.nsec / 1e6);
  }
  var timestampExtension = {
    type: EXT_TIMESTAMP,
    encode: encodeTimestampExtension,
    decode: decodeTimestampExtension
  };

  // node_modules/@msgpack/msgpack/dist.esm/ExtensionCodec.mjs
  var ExtensionCodec = class _ExtensionCodec {
    static defaultCodec = new _ExtensionCodec();
    // ensures ExtensionCodecType<X> matches ExtensionCodec<X>
    // this will make type errors a lot more clear
    // eslint-disable-next-line @typescript-eslint/naming-convention
    __brand;
    // built-in extensions
    builtInEncoders = [];
    builtInDecoders = [];
    // custom extensions
    encoders = [];
    decoders = [];
    constructor() {
      this.register(timestampExtension);
    }
    register({ type, encode: encode3, decode: decode3 }) {
      if (type >= 0) {
        this.encoders[type] = encode3;
        this.decoders[type] = decode3;
      } else {
        const index = -1 - type;
        this.builtInEncoders[index] = encode3;
        this.builtInDecoders[index] = decode3;
      }
    }
    tryToEncode(object, context) {
      for (let i = 0; i < this.builtInEncoders.length; i++) {
        const encodeExt = this.builtInEncoders[i];
        if (encodeExt != null) {
          const data = encodeExt(object, context);
          if (data != null) {
            const type = -1 - i;
            return new ExtData(type, data);
          }
        }
      }
      for (let i = 0; i < this.encoders.length; i++) {
        const encodeExt = this.encoders[i];
        if (encodeExt != null) {
          const data = encodeExt(object, context);
          if (data != null) {
            const type = i;
            return new ExtData(type, data);
          }
        }
      }
      if (object instanceof ExtData) {
        return object;
      }
      return null;
    }
    decode(data, type, context) {
      const decodeExt = type < 0 ? this.builtInDecoders[-1 - type] : this.decoders[type];
      if (decodeExt) {
        return decodeExt(data, type, context);
      } else {
        return new ExtData(type, data);
      }
    }
  };

  // node_modules/@msgpack/msgpack/dist.esm/utils/typedArrays.mjs
  function isArrayBufferLike(buffer) {
    return buffer instanceof ArrayBuffer || typeof SharedArrayBuffer !== "undefined" && buffer instanceof SharedArrayBuffer;
  }
  function ensureUint8Array(buffer) {
    if (buffer instanceof Uint8Array) {
      return buffer;
    } else if (ArrayBuffer.isView(buffer)) {
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    } else if (isArrayBufferLike(buffer)) {
      return new Uint8Array(buffer);
    } else {
      return Uint8Array.from(buffer);
    }
  }

  // node_modules/@msgpack/msgpack/dist.esm/Encoder.mjs
  var DEFAULT_MAX_DEPTH = 100;
  var DEFAULT_INITIAL_BUFFER_SIZE = 2048;
  var Encoder = class _Encoder {
    extensionCodec;
    context;
    useBigInt64;
    maxDepth;
    initialBufferSize;
    sortKeys;
    forceFloat32;
    ignoreUndefined;
    forceIntegerToFloat;
    pos;
    view;
    bytes;
    entered = false;
    constructor(options) {
      this.extensionCodec = options?.extensionCodec ?? ExtensionCodec.defaultCodec;
      this.context = options?.context;
      this.useBigInt64 = options?.useBigInt64 ?? false;
      this.maxDepth = options?.maxDepth ?? DEFAULT_MAX_DEPTH;
      this.initialBufferSize = options?.initialBufferSize ?? DEFAULT_INITIAL_BUFFER_SIZE;
      this.sortKeys = options?.sortKeys ?? false;
      this.forceFloat32 = options?.forceFloat32 ?? false;
      this.ignoreUndefined = options?.ignoreUndefined ?? false;
      this.forceIntegerToFloat = options?.forceIntegerToFloat ?? false;
      this.pos = 0;
      this.view = new DataView(new ArrayBuffer(this.initialBufferSize));
      this.bytes = new Uint8Array(this.view.buffer);
    }
    clone() {
      return new _Encoder({
        extensionCodec: this.extensionCodec,
        context: this.context,
        useBigInt64: this.useBigInt64,
        maxDepth: this.maxDepth,
        initialBufferSize: this.initialBufferSize,
        sortKeys: this.sortKeys,
        forceFloat32: this.forceFloat32,
        ignoreUndefined: this.ignoreUndefined,
        forceIntegerToFloat: this.forceIntegerToFloat
      });
    }
    reinitializeState() {
      this.pos = 0;
    }
    /**
     * This is almost equivalent to {@link Encoder#encode}, but it returns an reference of the encoder's internal buffer and thus much faster than {@link Encoder#encode}.
     *
     * @returns Encodes the object and returns a shared reference the encoder's internal buffer.
     */
    encodeSharedRef(object) {
      if (this.entered) {
        const instance = this.clone();
        return instance.encodeSharedRef(object);
      }
      try {
        this.entered = true;
        this.reinitializeState();
        this.doEncode(object, 1);
        return this.bytes.subarray(0, this.pos);
      } finally {
        this.entered = false;
      }
    }
    /**
     * @returns Encodes the object and returns a copy of the encoder's internal buffer.
     */
    encode(object) {
      if (this.entered) {
        const instance = this.clone();
        return instance.encode(object);
      }
      try {
        this.entered = true;
        this.reinitializeState();
        this.doEncode(object, 1);
        return this.bytes.slice(0, this.pos);
      } finally {
        this.entered = false;
      }
    }
    doEncode(object, depth) {
      if (depth > this.maxDepth) {
        throw new Error(`Too deep objects in depth ${depth}`);
      }
      if (object == null) {
        this.encodeNil();
      } else if (typeof object === "boolean") {
        this.encodeBoolean(object);
      } else if (typeof object === "number") {
        if (!this.forceIntegerToFloat) {
          this.encodeNumber(object);
        } else {
          this.encodeNumberAsFloat(object);
        }
      } else if (typeof object === "string") {
        this.encodeString(object);
      } else if (this.useBigInt64 && typeof object === "bigint") {
        this.encodeBigInt64(object);
      } else {
        this.encodeObject(object, depth);
      }
    }
    ensureBufferSizeToWrite(sizeToWrite) {
      const requiredSize = this.pos + sizeToWrite;
      if (this.view.byteLength < requiredSize) {
        this.resizeBuffer(requiredSize * 2);
      }
    }
    resizeBuffer(newSize) {
      const newBuffer = new ArrayBuffer(newSize);
      const newBytes = new Uint8Array(newBuffer);
      const newView = new DataView(newBuffer);
      newBytes.set(this.bytes);
      this.view = newView;
      this.bytes = newBytes;
    }
    encodeNil() {
      this.writeU8(192);
    }
    encodeBoolean(object) {
      if (object === false) {
        this.writeU8(194);
      } else {
        this.writeU8(195);
      }
    }
    encodeNumber(object) {
      if (!this.forceIntegerToFloat && Number.isSafeInteger(object)) {
        if (object >= 0) {
          if (object < 128) {
            this.writeU8(object);
          } else if (object < 256) {
            this.writeU8(204);
            this.writeU8(object);
          } else if (object < 65536) {
            this.writeU8(205);
            this.writeU16(object);
          } else if (object < 4294967296) {
            this.writeU8(206);
            this.writeU32(object);
          } else if (!this.useBigInt64) {
            this.writeU8(207);
            this.writeU64(object);
          } else {
            this.encodeNumberAsFloat(object);
          }
        } else {
          if (object >= -32) {
            this.writeU8(224 | object + 32);
          } else if (object >= -128) {
            this.writeU8(208);
            this.writeI8(object);
          } else if (object >= -32768) {
            this.writeU8(209);
            this.writeI16(object);
          } else if (object >= -2147483648) {
            this.writeU8(210);
            this.writeI32(object);
          } else if (!this.useBigInt64) {
            this.writeU8(211);
            this.writeI64(object);
          } else {
            this.encodeNumberAsFloat(object);
          }
        }
      } else {
        this.encodeNumberAsFloat(object);
      }
    }
    encodeNumberAsFloat(object) {
      if (this.forceFloat32) {
        this.writeU8(202);
        this.writeF32(object);
      } else {
        this.writeU8(203);
        this.writeF64(object);
      }
    }
    encodeBigInt64(object) {
      if (object >= BigInt(0)) {
        this.writeU8(207);
        this.writeBigUint64(object);
      } else {
        this.writeU8(211);
        this.writeBigInt64(object);
      }
    }
    writeStringHeader(byteLength) {
      if (byteLength < 32) {
        this.writeU8(160 + byteLength);
      } else if (byteLength < 256) {
        this.writeU8(217);
        this.writeU8(byteLength);
      } else if (byteLength < 65536) {
        this.writeU8(218);
        this.writeU16(byteLength);
      } else if (byteLength < 4294967296) {
        this.writeU8(219);
        this.writeU32(byteLength);
      } else {
        throw new Error(`Too long string: ${byteLength} bytes in UTF-8`);
      }
    }
    encodeString(object) {
      const maxHeaderSize = 1 + 4;
      const byteLength = utf8Count(object);
      this.ensureBufferSizeToWrite(maxHeaderSize + byteLength);
      this.writeStringHeader(byteLength);
      utf8Encode(object, this.bytes, this.pos);
      this.pos += byteLength;
    }
    encodeObject(object, depth) {
      const ext = this.extensionCodec.tryToEncode(object, this.context);
      if (ext != null) {
        this.encodeExtension(ext);
      } else if (Array.isArray(object)) {
        this.encodeArray(object, depth);
      } else if (ArrayBuffer.isView(object)) {
        this.encodeBinary(object);
      } else if (typeof object === "object") {
        this.encodeMap(object, depth);
      } else {
        throw new Error(`Unrecognized object: ${Object.prototype.toString.apply(object)}`);
      }
    }
    encodeBinary(object) {
      const size = object.byteLength;
      if (size < 256) {
        this.writeU8(196);
        this.writeU8(size);
      } else if (size < 65536) {
        this.writeU8(197);
        this.writeU16(size);
      } else if (size < 4294967296) {
        this.writeU8(198);
        this.writeU32(size);
      } else {
        throw new Error(`Too large binary: ${size}`);
      }
      const bytes = ensureUint8Array(object);
      this.writeU8a(bytes);
    }
    encodeArray(object, depth) {
      const size = object.length;
      if (size < 16) {
        this.writeU8(144 + size);
      } else if (size < 65536) {
        this.writeU8(220);
        this.writeU16(size);
      } else if (size < 4294967296) {
        this.writeU8(221);
        this.writeU32(size);
      } else {
        throw new Error(`Too large array: ${size}`);
      }
      for (const item of object) {
        this.doEncode(item, depth + 1);
      }
    }
    countWithoutUndefined(object, keys) {
      let count = 0;
      for (const key of keys) {
        if (object[key] !== void 0) {
          count++;
        }
      }
      return count;
    }
    encodeMap(object, depth) {
      const keys = Object.keys(object);
      if (this.sortKeys) {
        keys.sort();
      }
      const size = this.ignoreUndefined ? this.countWithoutUndefined(object, keys) : keys.length;
      if (size < 16) {
        this.writeU8(128 + size);
      } else if (size < 65536) {
        this.writeU8(222);
        this.writeU16(size);
      } else if (size < 4294967296) {
        this.writeU8(223);
        this.writeU32(size);
      } else {
        throw new Error(`Too large map object: ${size}`);
      }
      for (const key of keys) {
        const value = object[key];
        if (!(this.ignoreUndefined && value === void 0)) {
          this.encodeString(key);
          this.doEncode(value, depth + 1);
        }
      }
    }
    encodeExtension(ext) {
      if (typeof ext.data === "function") {
        const data = ext.data(this.pos + 6);
        const size2 = data.length;
        if (size2 >= 4294967296) {
          throw new Error(`Too large extension object: ${size2}`);
        }
        this.writeU8(201);
        this.writeU32(size2);
        this.writeI8(ext.type);
        this.writeU8a(data);
        return;
      }
      const size = ext.data.length;
      if (size === 1) {
        this.writeU8(212);
      } else if (size === 2) {
        this.writeU8(213);
      } else if (size === 4) {
        this.writeU8(214);
      } else if (size === 8) {
        this.writeU8(215);
      } else if (size === 16) {
        this.writeU8(216);
      } else if (size < 256) {
        this.writeU8(199);
        this.writeU8(size);
      } else if (size < 65536) {
        this.writeU8(200);
        this.writeU16(size);
      } else if (size < 4294967296) {
        this.writeU8(201);
        this.writeU32(size);
      } else {
        throw new Error(`Too large extension object: ${size}`);
      }
      this.writeI8(ext.type);
      this.writeU8a(ext.data);
    }
    writeU8(value) {
      this.ensureBufferSizeToWrite(1);
      this.view.setUint8(this.pos, value);
      this.pos++;
    }
    writeU8a(values) {
      const size = values.length;
      this.ensureBufferSizeToWrite(size);
      this.bytes.set(values, this.pos);
      this.pos += size;
    }
    writeI8(value) {
      this.ensureBufferSizeToWrite(1);
      this.view.setInt8(this.pos, value);
      this.pos++;
    }
    writeU16(value) {
      this.ensureBufferSizeToWrite(2);
      this.view.setUint16(this.pos, value);
      this.pos += 2;
    }
    writeI16(value) {
      this.ensureBufferSizeToWrite(2);
      this.view.setInt16(this.pos, value);
      this.pos += 2;
    }
    writeU32(value) {
      this.ensureBufferSizeToWrite(4);
      this.view.setUint32(this.pos, value);
      this.pos += 4;
    }
    writeI32(value) {
      this.ensureBufferSizeToWrite(4);
      this.view.setInt32(this.pos, value);
      this.pos += 4;
    }
    writeF32(value) {
      this.ensureBufferSizeToWrite(4);
      this.view.setFloat32(this.pos, value);
      this.pos += 4;
    }
    writeF64(value) {
      this.ensureBufferSizeToWrite(8);
      this.view.setFloat64(this.pos, value);
      this.pos += 8;
    }
    writeU64(value) {
      this.ensureBufferSizeToWrite(8);
      setUint64(this.view, this.pos, value);
      this.pos += 8;
    }
    writeI64(value) {
      this.ensureBufferSizeToWrite(8);
      setInt64(this.view, this.pos, value);
      this.pos += 8;
    }
    writeBigUint64(value) {
      this.ensureBufferSizeToWrite(8);
      this.view.setBigUint64(this.pos, value);
      this.pos += 8;
    }
    writeBigInt64(value) {
      this.ensureBufferSizeToWrite(8);
      this.view.setBigInt64(this.pos, value);
      this.pos += 8;
    }
  };

  // node_modules/@msgpack/msgpack/dist.esm/utils/prettyByte.mjs
  function prettyByte(byte) {
    return `${byte < 0 ? "-" : ""}0x${Math.abs(byte).toString(16).padStart(2, "0")}`;
  }

  // node_modules/@msgpack/msgpack/dist.esm/CachedKeyDecoder.mjs
  var DEFAULT_MAX_KEY_LENGTH = 16;
  var DEFAULT_MAX_LENGTH_PER_KEY = 16;
  var CachedKeyDecoder = class {
    hit = 0;
    miss = 0;
    caches;
    maxKeyLength;
    maxLengthPerKey;
    constructor(maxKeyLength = DEFAULT_MAX_KEY_LENGTH, maxLengthPerKey = DEFAULT_MAX_LENGTH_PER_KEY) {
      this.maxKeyLength = maxKeyLength;
      this.maxLengthPerKey = maxLengthPerKey;
      this.caches = [];
      for (let i = 0; i < this.maxKeyLength; i++) {
        this.caches.push([]);
      }
    }
    canBeCached(byteLength) {
      return byteLength > 0 && byteLength <= this.maxKeyLength;
    }
    find(bytes, inputOffset, byteLength) {
      const records = this.caches[byteLength - 1];
      FIND_CHUNK: for (const record of records) {
        const recordBytes = record.bytes;
        for (let j = 0; j < byteLength; j++) {
          if (recordBytes[j] !== bytes[inputOffset + j]) {
            continue FIND_CHUNK;
          }
        }
        return record.str;
      }
      return null;
    }
    store(bytes, value) {
      const records = this.caches[bytes.length - 1];
      const record = { bytes, str: value };
      if (records.length >= this.maxLengthPerKey) {
        records[Math.random() * records.length | 0] = record;
      } else {
        records.push(record);
      }
    }
    decode(bytes, inputOffset, byteLength) {
      const cachedValue = this.find(bytes, inputOffset, byteLength);
      if (cachedValue != null) {
        this.hit++;
        return cachedValue;
      }
      this.miss++;
      const str = utf8DecodeJs(bytes, inputOffset, byteLength);
      const slicedCopyOfBytes = Uint8Array.prototype.slice.call(bytes, inputOffset, inputOffset + byteLength);
      this.store(slicedCopyOfBytes, str);
      return str;
    }
  };

  // node_modules/@msgpack/msgpack/dist.esm/Decoder.mjs
  var STATE_ARRAY = "array";
  var STATE_MAP_KEY = "map_key";
  var STATE_MAP_VALUE = "map_value";
  var mapKeyConverter = (key) => {
    if (typeof key === "string" || typeof key === "number") {
      return key;
    }
    throw new DecodeError("The type of key must be string or number but " + typeof key);
  };
  var StackPool = class {
    stack = [];
    stackHeadPosition = -1;
    get length() {
      return this.stackHeadPosition + 1;
    }
    top() {
      return this.stack[this.stackHeadPosition];
    }
    pushArrayState(size) {
      const state = this.getUninitializedStateFromPool();
      state.type = STATE_ARRAY;
      state.position = 0;
      state.size = size;
      state.array = new Array(size);
    }
    pushMapState(size) {
      const state = this.getUninitializedStateFromPool();
      state.type = STATE_MAP_KEY;
      state.readCount = 0;
      state.size = size;
      state.map = {};
    }
    getUninitializedStateFromPool() {
      this.stackHeadPosition++;
      if (this.stackHeadPosition === this.stack.length) {
        const partialState = {
          type: void 0,
          size: 0,
          array: void 0,
          position: 0,
          readCount: 0,
          map: void 0,
          key: null
        };
        this.stack.push(partialState);
      }
      return this.stack[this.stackHeadPosition];
    }
    release(state) {
      const topStackState = this.stack[this.stackHeadPosition];
      if (topStackState !== state) {
        throw new Error("Invalid stack state. Released state is not on top of the stack.");
      }
      if (state.type === STATE_ARRAY) {
        const partialState = state;
        partialState.size = 0;
        partialState.array = void 0;
        partialState.position = 0;
        partialState.type = void 0;
      }
      if (state.type === STATE_MAP_KEY || state.type === STATE_MAP_VALUE) {
        const partialState = state;
        partialState.size = 0;
        partialState.map = void 0;
        partialState.readCount = 0;
        partialState.type = void 0;
      }
      this.stackHeadPosition--;
    }
    reset() {
      this.stack.length = 0;
      this.stackHeadPosition = -1;
    }
  };
  var HEAD_BYTE_REQUIRED = -1;
  var EMPTY_VIEW = new DataView(new ArrayBuffer(0));
  var EMPTY_BYTES = new Uint8Array(EMPTY_VIEW.buffer);
  try {
    EMPTY_VIEW.getInt8(0);
  } catch (e) {
    if (!(e instanceof RangeError)) {
      throw new Error("This module is not supported in the current JavaScript engine because DataView does not throw RangeError on out-of-bounds access");
    }
  }
  var MORE_DATA = new RangeError("Insufficient data");
  var sharedCachedKeyDecoder = new CachedKeyDecoder();
  var Decoder = class _Decoder {
    extensionCodec;
    context;
    useBigInt64;
    rawStrings;
    maxStrLength;
    maxBinLength;
    maxArrayLength;
    maxMapLength;
    maxExtLength;
    keyDecoder;
    mapKeyConverter;
    totalPos = 0;
    pos = 0;
    view = EMPTY_VIEW;
    bytes = EMPTY_BYTES;
    headByte = HEAD_BYTE_REQUIRED;
    stack = new StackPool();
    entered = false;
    constructor(options) {
      this.extensionCodec = options?.extensionCodec ?? ExtensionCodec.defaultCodec;
      this.context = options?.context;
      this.useBigInt64 = options?.useBigInt64 ?? false;
      this.rawStrings = options?.rawStrings ?? false;
      this.maxStrLength = options?.maxStrLength ?? UINT32_MAX;
      this.maxBinLength = options?.maxBinLength ?? UINT32_MAX;
      this.maxArrayLength = options?.maxArrayLength ?? UINT32_MAX;
      this.maxMapLength = options?.maxMapLength ?? UINT32_MAX;
      this.maxExtLength = options?.maxExtLength ?? UINT32_MAX;
      this.keyDecoder = options?.keyDecoder !== void 0 ? options.keyDecoder : sharedCachedKeyDecoder;
      this.mapKeyConverter = options?.mapKeyConverter ?? mapKeyConverter;
    }
    clone() {
      return new _Decoder({
        extensionCodec: this.extensionCodec,
        context: this.context,
        useBigInt64: this.useBigInt64,
        rawStrings: this.rawStrings,
        maxStrLength: this.maxStrLength,
        maxBinLength: this.maxBinLength,
        maxArrayLength: this.maxArrayLength,
        maxMapLength: this.maxMapLength,
        maxExtLength: this.maxExtLength,
        keyDecoder: this.keyDecoder
      });
    }
    reinitializeState() {
      this.totalPos = 0;
      this.headByte = HEAD_BYTE_REQUIRED;
      this.stack.reset();
    }
    setBuffer(buffer) {
      const bytes = ensureUint8Array(buffer);
      this.bytes = bytes;
      this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      this.pos = 0;
    }
    appendBuffer(buffer) {
      if (this.headByte === HEAD_BYTE_REQUIRED && !this.hasRemaining(1)) {
        this.setBuffer(buffer);
      } else {
        const remainingData = this.bytes.subarray(this.pos);
        const newData = ensureUint8Array(buffer);
        const newBuffer = new Uint8Array(remainingData.length + newData.length);
        newBuffer.set(remainingData);
        newBuffer.set(newData, remainingData.length);
        this.setBuffer(newBuffer);
      }
    }
    hasRemaining(size) {
      return this.view.byteLength - this.pos >= size;
    }
    createExtraByteError(posToShow) {
      const { view, pos } = this;
      return new RangeError(`Extra ${view.byteLength - pos} of ${view.byteLength} byte(s) found at buffer[${posToShow}]`);
    }
    /**
     * @throws {@link DecodeError}
     * @throws {@link RangeError}
     */
    decode(buffer) {
      if (this.entered) {
        const instance = this.clone();
        return instance.decode(buffer);
      }
      try {
        this.entered = true;
        this.reinitializeState();
        this.setBuffer(buffer);
        const object = this.doDecodeSync();
        if (this.hasRemaining(1)) {
          throw this.createExtraByteError(this.pos);
        }
        return object;
      } finally {
        this.entered = false;
      }
    }
    *decodeMulti(buffer) {
      if (this.entered) {
        const instance = this.clone();
        yield* instance.decodeMulti(buffer);
        return;
      }
      try {
        this.entered = true;
        this.reinitializeState();
        this.setBuffer(buffer);
        while (this.hasRemaining(1)) {
          yield this.doDecodeSync();
        }
      } finally {
        this.entered = false;
      }
    }
    async decodeAsync(stream) {
      if (this.entered) {
        const instance = this.clone();
        return instance.decodeAsync(stream);
      }
      try {
        this.entered = true;
        let decoded = false;
        let object;
        for await (const buffer of stream) {
          if (decoded) {
            this.entered = false;
            throw this.createExtraByteError(this.totalPos);
          }
          this.appendBuffer(buffer);
          try {
            object = this.doDecodeSync();
            decoded = true;
          } catch (e) {
            if (!(e instanceof RangeError)) {
              throw e;
            }
          }
          this.totalPos += this.pos;
        }
        if (decoded) {
          if (this.hasRemaining(1)) {
            throw this.createExtraByteError(this.totalPos);
          }
          return object;
        }
        const { headByte, pos, totalPos } = this;
        throw new RangeError(`Insufficient data in parsing ${prettyByte(headByte)} at ${totalPos} (${pos} in the current buffer)`);
      } finally {
        this.entered = false;
      }
    }
    decodeArrayStream(stream) {
      return this.decodeMultiAsync(stream, true);
    }
    decodeStream(stream) {
      return this.decodeMultiAsync(stream, false);
    }
    async *decodeMultiAsync(stream, isArray) {
      if (this.entered) {
        const instance = this.clone();
        yield* instance.decodeMultiAsync(stream, isArray);
        return;
      }
      try {
        this.entered = true;
        let isArrayHeaderRequired = isArray;
        let arrayItemsLeft = -1;
        for await (const buffer of stream) {
          if (isArray && arrayItemsLeft === 0) {
            throw this.createExtraByteError(this.totalPos);
          }
          this.appendBuffer(buffer);
          if (isArrayHeaderRequired) {
            arrayItemsLeft = this.readArraySize();
            isArrayHeaderRequired = false;
            this.complete();
          }
          try {
            while (true) {
              yield this.doDecodeSync();
              if (--arrayItemsLeft === 0) {
                break;
              }
            }
          } catch (e) {
            if (!(e instanceof RangeError)) {
              throw e;
            }
          }
          this.totalPos += this.pos;
        }
      } finally {
        this.entered = false;
      }
    }
    doDecodeSync() {
      DECODE: while (true) {
        const headByte = this.readHeadByte();
        let object;
        if (headByte >= 224) {
          object = headByte - 256;
        } else if (headByte < 192) {
          if (headByte < 128) {
            object = headByte;
          } else if (headByte < 144) {
            const size = headByte - 128;
            if (size !== 0) {
              this.pushMapState(size);
              this.complete();
              continue DECODE;
            } else {
              object = {};
            }
          } else if (headByte < 160) {
            const size = headByte - 144;
            if (size !== 0) {
              this.pushArrayState(size);
              this.complete();
              continue DECODE;
            } else {
              object = [];
            }
          } else {
            const byteLength = headByte - 160;
            object = this.decodeString(byteLength, 0);
          }
        } else if (headByte === 192) {
          object = null;
        } else if (headByte === 194) {
          object = false;
        } else if (headByte === 195) {
          object = true;
        } else if (headByte === 202) {
          object = this.readF32();
        } else if (headByte === 203) {
          object = this.readF64();
        } else if (headByte === 204) {
          object = this.readU8();
        } else if (headByte === 205) {
          object = this.readU16();
        } else if (headByte === 206) {
          object = this.readU32();
        } else if (headByte === 207) {
          if (this.useBigInt64) {
            object = this.readU64AsBigInt();
          } else {
            object = this.readU64();
          }
        } else if (headByte === 208) {
          object = this.readI8();
        } else if (headByte === 209) {
          object = this.readI16();
        } else if (headByte === 210) {
          object = this.readI32();
        } else if (headByte === 211) {
          if (this.useBigInt64) {
            object = this.readI64AsBigInt();
          } else {
            object = this.readI64();
          }
        } else if (headByte === 217) {
          const byteLength = this.lookU8();
          object = this.decodeString(byteLength, 1);
        } else if (headByte === 218) {
          const byteLength = this.lookU16();
          object = this.decodeString(byteLength, 2);
        } else if (headByte === 219) {
          const byteLength = this.lookU32();
          object = this.decodeString(byteLength, 4);
        } else if (headByte === 220) {
          const size = this.readU16();
          if (size !== 0) {
            this.pushArrayState(size);
            this.complete();
            continue DECODE;
          } else {
            object = [];
          }
        } else if (headByte === 221) {
          const size = this.readU32();
          if (size !== 0) {
            this.pushArrayState(size);
            this.complete();
            continue DECODE;
          } else {
            object = [];
          }
        } else if (headByte === 222) {
          const size = this.readU16();
          if (size !== 0) {
            this.pushMapState(size);
            this.complete();
            continue DECODE;
          } else {
            object = {};
          }
        } else if (headByte === 223) {
          const size = this.readU32();
          if (size !== 0) {
            this.pushMapState(size);
            this.complete();
            continue DECODE;
          } else {
            object = {};
          }
        } else if (headByte === 196) {
          const size = this.lookU8();
          object = this.decodeBinary(size, 1);
        } else if (headByte === 197) {
          const size = this.lookU16();
          object = this.decodeBinary(size, 2);
        } else if (headByte === 198) {
          const size = this.lookU32();
          object = this.decodeBinary(size, 4);
        } else if (headByte === 212) {
          object = this.decodeExtension(1, 0);
        } else if (headByte === 213) {
          object = this.decodeExtension(2, 0);
        } else if (headByte === 214) {
          object = this.decodeExtension(4, 0);
        } else if (headByte === 215) {
          object = this.decodeExtension(8, 0);
        } else if (headByte === 216) {
          object = this.decodeExtension(16, 0);
        } else if (headByte === 199) {
          const size = this.lookU8();
          object = this.decodeExtension(size, 1);
        } else if (headByte === 200) {
          const size = this.lookU16();
          object = this.decodeExtension(size, 2);
        } else if (headByte === 201) {
          const size = this.lookU32();
          object = this.decodeExtension(size, 4);
        } else {
          throw new DecodeError(`Unrecognized type byte: ${prettyByte(headByte)}`);
        }
        this.complete();
        const stack = this.stack;
        while (stack.length > 0) {
          const state = stack.top();
          if (state.type === STATE_ARRAY) {
            state.array[state.position] = object;
            state.position++;
            if (state.position === state.size) {
              object = state.array;
              stack.release(state);
            } else {
              continue DECODE;
            }
          } else if (state.type === STATE_MAP_KEY) {
            if (object === "__proto__") {
              throw new DecodeError("The key __proto__ is not allowed");
            }
            state.key = this.mapKeyConverter(object);
            state.type = STATE_MAP_VALUE;
            continue DECODE;
          } else {
            state.map[state.key] = object;
            state.readCount++;
            if (state.readCount === state.size) {
              object = state.map;
              stack.release(state);
            } else {
              state.key = null;
              state.type = STATE_MAP_KEY;
              continue DECODE;
            }
          }
        }
        return object;
      }
    }
    readHeadByte() {
      if (this.headByte === HEAD_BYTE_REQUIRED) {
        this.headByte = this.readU8();
      }
      return this.headByte;
    }
    complete() {
      this.headByte = HEAD_BYTE_REQUIRED;
    }
    readArraySize() {
      const headByte = this.readHeadByte();
      switch (headByte) {
        case 220:
          return this.readU16();
        case 221:
          return this.readU32();
        default: {
          if (headByte < 160) {
            return headByte - 144;
          } else {
            throw new DecodeError(`Unrecognized array type byte: ${prettyByte(headByte)}`);
          }
        }
      }
    }
    pushMapState(size) {
      if (size > this.maxMapLength) {
        throw new DecodeError(`Max length exceeded: map length (${size}) > maxMapLengthLength (${this.maxMapLength})`);
      }
      this.stack.pushMapState(size);
    }
    pushArrayState(size) {
      if (size > this.maxArrayLength) {
        throw new DecodeError(`Max length exceeded: array length (${size}) > maxArrayLength (${this.maxArrayLength})`);
      }
      this.stack.pushArrayState(size);
    }
    decodeString(byteLength, headerOffset) {
      if (!this.rawStrings || this.stateIsMapKey()) {
        return this.decodeUtf8String(byteLength, headerOffset);
      }
      return this.decodeBinary(byteLength, headerOffset);
    }
    /**
     * @throws {@link RangeError}
     */
    decodeUtf8String(byteLength, headerOffset) {
      if (byteLength > this.maxStrLength) {
        throw new DecodeError(`Max length exceeded: UTF-8 byte length (${byteLength}) > maxStrLength (${this.maxStrLength})`);
      }
      if (this.bytes.byteLength < this.pos + headerOffset + byteLength) {
        throw MORE_DATA;
      }
      const offset = this.pos + headerOffset;
      let object;
      if (this.stateIsMapKey() && this.keyDecoder?.canBeCached(byteLength)) {
        object = this.keyDecoder.decode(this.bytes, offset, byteLength);
      } else {
        object = utf8Decode(this.bytes, offset, byteLength);
      }
      this.pos += headerOffset + byteLength;
      return object;
    }
    stateIsMapKey() {
      if (this.stack.length > 0) {
        const state = this.stack.top();
        return state.type === STATE_MAP_KEY;
      }
      return false;
    }
    /**
     * @throws {@link RangeError}
     */
    decodeBinary(byteLength, headOffset) {
      if (byteLength > this.maxBinLength) {
        throw new DecodeError(`Max length exceeded: bin length (${byteLength}) > maxBinLength (${this.maxBinLength})`);
      }
      if (!this.hasRemaining(byteLength + headOffset)) {
        throw MORE_DATA;
      }
      const offset = this.pos + headOffset;
      const object = this.bytes.subarray(offset, offset + byteLength);
      this.pos += headOffset + byteLength;
      return object;
    }
    decodeExtension(size, headOffset) {
      if (size > this.maxExtLength) {
        throw new DecodeError(`Max length exceeded: ext length (${size}) > maxExtLength (${this.maxExtLength})`);
      }
      const extType = this.view.getInt8(this.pos + headOffset);
      const data = this.decodeBinary(
        size,
        headOffset + 1
        /* extType */
      );
      return this.extensionCodec.decode(data, extType, this.context);
    }
    lookU8() {
      return this.view.getUint8(this.pos);
    }
    lookU16() {
      return this.view.getUint16(this.pos);
    }
    lookU32() {
      return this.view.getUint32(this.pos);
    }
    readU8() {
      const value = this.view.getUint8(this.pos);
      this.pos++;
      return value;
    }
    readI8() {
      const value = this.view.getInt8(this.pos);
      this.pos++;
      return value;
    }
    readU16() {
      const value = this.view.getUint16(this.pos);
      this.pos += 2;
      return value;
    }
    readI16() {
      const value = this.view.getInt16(this.pos);
      this.pos += 2;
      return value;
    }
    readU32() {
      const value = this.view.getUint32(this.pos);
      this.pos += 4;
      return value;
    }
    readI32() {
      const value = this.view.getInt32(this.pos);
      this.pos += 4;
      return value;
    }
    readU64() {
      const value = getUint64(this.view, this.pos);
      this.pos += 8;
      return value;
    }
    readI64() {
      const value = getInt64(this.view, this.pos);
      this.pos += 8;
      return value;
    }
    readU64AsBigInt() {
      const value = this.view.getBigUint64(this.pos);
      this.pos += 8;
      return value;
    }
    readI64AsBigInt() {
      const value = this.view.getBigInt64(this.pos);
      this.pos += 8;
      return value;
    }
    readF32() {
      const value = this.view.getFloat32(this.pos);
      this.pos += 4;
      return value;
    }
    readF64() {
      const value = this.view.getFloat64(this.pos);
      this.pos += 8;
      return value;
    }
  };

  // node_modules/msgpackr/unpack.js
  var decoder;
  try {
    decoder = new TextDecoder();
  } catch (error) {
  }
  var src;
  var srcEnd;
  var position = 0;
  var EMPTY_ARRAY = [];
  var strings = EMPTY_ARRAY;
  var stringPosition = 0;
  var currentUnpackr = {};
  var currentStructures;
  var srcString;
  var srcStringStart = 0;
  var srcStringEnd = 0;
  var bundledStrings;
  var referenceMap;
  var currentExtensions = [];
  var dataView;
  var arrayAllocationBudget;
  var fragmentEnd = 0;
  var defaultOptions = {
    useRecords: false,
    mapsAsObjects: true
  };
  var C1Type = class {
  };
  var C1 = new C1Type();
  C1.name = "MessagePack 0xC1";
  var sequentialMode = false;
  var inlineObjectReadThreshold = 2;
  var Unpackr = class _Unpackr {
    constructor(options) {
      if (options) {
        if (options.useRecords === false && options.mapsAsObjects === void 0)
          options.mapsAsObjects = true;
        if (options.sequential && options.trusted !== false) {
          options.trusted = true;
          if (!options.structures && options.useRecords != false) {
            options.structures = [];
            if (!options.maxSharedStructures)
              options.maxSharedStructures = 0;
          }
        }
        if (options.structures)
          options.structures.sharedLength = options.structures.length;
        else if (options.getStructures) {
          (options.structures = []).uninitialized = true;
          options.structures.sharedLength = 0;
        }
        if (options.int64AsNumber) {
          options.int64AsType = "number";
        }
      }
      Object.assign(this, options);
    }
    unpack(source, options) {
      if (src) {
        return saveState(() => {
          clearSource();
          try {
            return this ? this.unpack(source, options) : _Unpackr.prototype.unpack.call(defaultOptions, source, options);
          } catch (error) {
            if (error && typeof error == "object")
              nestedUnpackErrors.add(error);
            throw error;
          }
        });
      }
      if (!source.buffer && source.constructor === ArrayBuffer)
        source = typeof Buffer !== "undefined" ? Buffer.from(source) : new Uint8Array(source);
      if (typeof options === "object") {
        srcEnd = options.end || source.length;
        position = options.start || 0;
      } else {
        position = 0;
        srcEnd = options > -1 ? options : source.length;
      }
      if (srcEnd > source.length) srcEnd = source.length;
      stringPosition = 0;
      srcStringEnd = 0;
      srcString = null;
      strings = EMPTY_ARRAY;
      bundledStrings = null;
      src = source;
      try {
        dataView = source.dataView || (source.dataView = new DataView(source.buffer, source.byteOffset, source.byteLength));
      } catch (error) {
        src = null;
        if (source instanceof Uint8Array)
          throw error;
        throw new Error("Source must be a Uint8Array or Buffer but was a " + (source && typeof source == "object" ? source.constructor.name : typeof source));
      }
      if (this instanceof _Unpackr) {
        currentUnpackr = this;
        if (this.structures) {
          currentStructures = this.structures;
          return checkedRead(options);
        } else if (!currentStructures || currentStructures.length > 0) {
          currentStructures = [];
        }
      } else {
        currentUnpackr = defaultOptions;
        if (!currentStructures || currentStructures.length > 0)
          currentStructures = [];
      }
      return checkedRead(options);
    }
    unpackMultiple(source, forEach) {
      if (src) {
        return saveState(() => {
          clearSource();
          try {
            return this ? this.unpackMultiple(source, forEach) : defaultUnpackr.unpackMultiple(source, forEach);
          } catch (error) {
            if (error && typeof error == "object")
              nestedUnpackErrors.add(error);
            throw error;
          }
        });
      }
      let values, lastPosition = 0;
      try {
        sequentialMode = true;
        let size = source.length;
        let value = this ? this.unpack(source, size) : defaultUnpackr.unpack(source, size);
        if (forEach) {
          let end = position;
          if (forEach(value, lastPosition, end) === false) return;
          while (end < size) {
            lastPosition = end;
            value = checkedRead();
            end = position;
            if (forEach(value, lastPosition, end) === false) {
              return;
            }
          }
        } else {
          values = [value];
          while (position < size) {
            lastPosition = position;
            values.push(checkedRead());
          }
          return values;
        }
      } catch (error) {
        if (error && typeof error == "object") {
          error.lastPosition = lastPosition;
          error.values = values;
        }
        throw error;
      } finally {
        sequentialMode = false;
        clearSource();
      }
    }
    _mergeStructures(loadedStructures, existingStructures) {
      if (this._onLoadedStructures)
        loadedStructures = this._onLoadedStructures(loadedStructures);
      loadedStructures = loadedStructures || [];
      if (Object.isFrozen(loadedStructures))
        loadedStructures = loadedStructures.map((structure) => structure.slice(0));
      for (let i = 0, l = loadedStructures.length; i < l; i++) {
        let structure = loadedStructures[i];
        if (structure) {
          structure.isShared = true;
          if (i >= 32)
            structure.highByte = i - 32 >> 5;
        }
      }
      loadedStructures.sharedLength = loadedStructures.length;
      for (let id in existingStructures || []) {
        if (id >= 0) {
          let structure = loadedStructures[id];
          let existing = existingStructures[id];
          if (existing) {
            if (structure)
              (loadedStructures.restoreStructures || (loadedStructures.restoreStructures = []))[id] = structure;
            loadedStructures[id] = existing;
          }
        }
      }
      return this.structures = loadedStructures;
    }
    decode(source, options) {
      return this.unpack(source, options);
    }
  };
  var nestedUnpackErrors = /* @__PURE__ */ new WeakSet();
  function checkedRead(options) {
    try {
      if (!currentUnpackr.trusted && !sequentialMode) {
        let sharedLength = currentStructures.sharedLength || 0;
        if (sharedLength < currentStructures.length)
          currentStructures.length = sharedLength;
      }
      let result;
      arrayAllocationBudget = srcEnd - position;
      if (currentUnpackr._readStruct && src[position] < 64 && src[position] >= 32) {
        result = currentUnpackr._readStruct(src, position, srcEnd);
        src = null;
        if (!(options && options.lazy) && result)
          result = result.toJSON();
        position = srcEnd;
      } else
        result = read();
      if (bundledStrings) {
        position = bundledStrings.postBundlePosition;
        bundledStrings = null;
      }
      if (sequentialMode && position <= srcEnd)
        currentStructures.restoreStructures = null;
      if (position == srcEnd) {
        if (currentStructures && currentStructures.restoreStructures)
          restoreStructures();
        currentStructures = null;
        src = null;
        if (referenceMap)
          referenceMap = null;
      } else if (position > srcEnd) {
        throw new Error("Unexpected end of MessagePack data");
      } else if (!sequentialMode) {
        let jsonView;
        try {
          jsonView = JSON.stringify(result, (_, value) => typeof value === "bigint" ? `${value}n` : value).slice(0, 100);
        } catch (error) {
          jsonView = "(JSON view not available " + error + ")";
        }
        throw new Error("Data read, but end of buffer not reached " + jsonView);
      }
      return result;
    } catch (error) {
      if (currentStructures && currentStructures.restoreStructures)
        restoreStructures();
      clearSource();
      classifyIncomplete(error);
      throw error;
    }
  }
  function classifyIncomplete(error) {
    if (!error || typeof error != "object")
      return;
    if (position > srcEnd) {
      error.incomplete = true;
    } else if (nestedUnpackErrors.has(error)) {
      if (error.incomplete)
        error.incomplete = false;
    } else if (error instanceof RangeError && position + 8 > srcEnd || typeof error.message == "string" && error.message.startsWith("Unexpected end of buffer")) {
      error.incomplete = true;
    }
  }
  function restoreStructures() {
    for (let id in currentStructures.restoreStructures) {
      currentStructures[id] = currentStructures.restoreStructures[id];
    }
    currentStructures.restoreStructures = null;
  }
  function read() {
    let token = src[position++];
    if (token < 160) {
      if (token < 128) {
        if (token < 64)
          return token;
        else {
          let structure = currentStructures[token & 63] || currentUnpackr.getStructures && loadStructures()[token & 63];
          if (structure) {
            if (!structure.read) {
              structure.read = createStructureReader(structure, token & 63);
            }
            return structure.read();
          } else
            return token;
        }
      } else if (token < 144) {
        token -= 128;
        if (currentUnpackr.mapsAsObjects) {
          let object = {};
          for (let i = 0; i < token; i++) {
            let key = readKey();
            if (key === "__proto__")
              key = "__proto_";
            object[key] = read();
          }
          return object;
        } else {
          let map = /* @__PURE__ */ new Map();
          for (let i = 0; i < token; i++) {
            map.set(read(), read());
          }
          return map;
        }
      } else {
        token -= 144;
        let array = new Array(token);
        for (let i = 0; i < token; i++) {
          array[i] = read();
        }
        if (currentUnpackr.freezeData)
          return Object.freeze(array);
        return array;
      }
    } else if (token < 192) {
      let length = token - 160;
      if (srcStringEnd >= position) {
        return srcString.slice(position - srcStringStart, (position += length) - srcStringStart);
      }
      if (srcStringEnd == 0 && srcEnd < 140) {
        let string = length < 16 ? shortStringInJS(length) : longStringInJS(length);
        if (string != null)
          return string;
      }
      return readFixedString(length);
    } else {
      let value;
      switch (token) {
        case 192:
          return null;
        case 193:
          if (bundledStrings) {
            value = read();
            if (value > 0)
              return bundledStrings[1].slice(bundledStrings.position1, bundledStrings.position1 += value);
            else
              return bundledStrings[0].slice(bundledStrings.position0, bundledStrings.position0 -= value);
          }
          return C1;
        // "never-used", return special object to denote that
        case 194:
          return false;
        case 195:
          return true;
        case 196:
          value = src[position++];
          if (value === void 0)
            throw new Error("Unexpected end of buffer");
          return readBin(value);
        case 197:
          value = dataView.getUint16(position);
          position += 2;
          if (value > srcEnd - position) throw endOfMessagePackError(position + value);
          return readBin(value);
        case 198:
          value = dataView.getUint32(position);
          position += 4;
          if (value > srcEnd - position) throw endOfMessagePackError(position + value);
          return readBin(value);
        case 199:
          return readExt(src[position++]);
        case 200:
          value = dataView.getUint16(position);
          position += 2;
          return readExt(value);
        case 201:
          value = dataView.getUint32(position);
          position += 4;
          return readExt(value);
        case 202:
          value = dataView.getFloat32(position);
          if (currentUnpackr.useFloat32 > 2) {
            let multiplier = mult10[(src[position] & 127) << 1 | src[position + 1] >> 7];
            position += 4;
            return (multiplier * value + (value > 0 ? 0.5 : -0.5) >> 0) / multiplier;
          }
          position += 4;
          return value;
        case 203:
          value = dataView.getFloat64(position);
          position += 8;
          return value;
        // uint handlers
        case 204:
          return src[position++];
        case 205:
          value = dataView.getUint16(position);
          position += 2;
          return value;
        case 206:
          value = dataView.getUint32(position);
          position += 4;
          return value;
        case 207:
          if (currentUnpackr.int64AsType === "number") {
            value = dataView.getUint32(position) * 4294967296;
            value += dataView.getUint32(position + 4);
          } else if (currentUnpackr.int64AsType === "string") {
            value = dataView.getBigUint64(position).toString();
          } else if (currentUnpackr.int64AsType === "auto") {
            value = dataView.getBigUint64(position);
            if (value <= BigInt(2) << BigInt(52)) value = Number(value);
          } else
            value = dataView.getBigUint64(position);
          position += 8;
          return value;
        // int handlers
        case 208:
          return dataView.getInt8(position++);
        case 209:
          value = dataView.getInt16(position);
          position += 2;
          return value;
        case 210:
          value = dataView.getInt32(position);
          position += 4;
          return value;
        case 211:
          if (currentUnpackr.int64AsType === "number") {
            value = dataView.getInt32(position) * 4294967296;
            value += dataView.getUint32(position + 4);
          } else if (currentUnpackr.int64AsType === "string") {
            value = dataView.getBigInt64(position).toString();
          } else if (currentUnpackr.int64AsType === "auto") {
            value = dataView.getBigInt64(position);
            if (value >= BigInt(-2) << BigInt(52) && value <= BigInt(2) << BigInt(52)) value = Number(value);
          } else
            value = dataView.getBigInt64(position);
          position += 8;
          return value;
        case 212:
          value = src[position++];
          if (value == 114) {
            return recordDefinition(src[position++] & 63);
          } else {
            let extension = currentExtensions[value];
            if (extension) {
              if (extension.read) {
                position++;
                return extension.read(read());
              } else if (extension.noBuffer) {
                position++;
                return extension();
              } else {
                if (position >= srcEnd) throw endOfMessagePackError();
                return extension(src.subarray(position, ++position));
              }
            } else
              throw new Error("Unknown extension " + value);
          }
        case 213:
          value = src[position];
          if (value == 114) {
            position++;
            return recordDefinition(src[position++] & 63, src[position++]);
          } else
            return readExt(2);
        case 214:
          return readExt(4);
        case 215:
          return readExt(8);
        case 216:
          return readExt(16);
        case 217:
          value = src[position++];
          if (srcStringEnd >= position) {
            return srcString.slice(position - srcStringStart, (position += value) - srcStringStart);
          }
          return readString8(value);
        case 218:
          value = dataView.getUint16(position);
          position += 2;
          if (value > srcEnd - position) throw endOfMessagePackError(position + value);
          if (srcStringEnd >= position) {
            return srcString.slice(position - srcStringStart, (position += value) - srcStringStart);
          }
          return readString16(value);
        case 219:
          value = dataView.getUint32(position);
          position += 4;
          if (value > srcEnd - position) throw endOfMessagePackError(position + value);
          if (srcStringEnd >= position) {
            return srcString.slice(position - srcStringStart, (position += value) - srcStringStart);
          }
          return readString32(value);
        case 220:
          value = dataView.getUint16(position);
          position += 2;
          return readArray(value);
        case 221:
          value = dataView.getUint32(position);
          position += 4;
          return readArray(value);
        case 222:
          value = dataView.getUint16(position);
          position += 2;
          return readMap(value);
        case 223:
          value = dataView.getUint32(position);
          position += 4;
          return readMap(value);
        default:
          if (token >= 224)
            return token - 256;
          if (token === void 0) throw endOfMessagePackError();
          throw new Error("Unknown MessagePack token " + token);
      }
    }
  }
  var validName = /^[a-zA-Z_$][a-zA-Z\d_$]*$/;
  function createStructureReader(structure, firstId) {
    function readObject() {
      if (readObject.count++ > inlineObjectReadThreshold) {
        let optimizedReadObject;
        try {
          optimizedReadObject = structure.read = new Function("r", "return function(){return " + (currentUnpackr.freezeData ? "Object.freeze" : "") + "({" + structure.map((key) => key === "__proto__" ? "__proto_:r()" : validName.test(key) ? key + ":r()" : "[" + JSON.stringify(key) + "]:r()").join(",") + "})}")(read);
        } catch (error) {
          inlineObjectReadThreshold = Infinity;
          return readObject();
        }
        structure.read0 = optimizedReadObject;
        if (structure.highByte === 0)
          structure.read = createSecondByteReader(firstId, structure.read);
        return optimizedReadObject();
      }
      let object = {};
      for (let i = 0, l = structure.length; i < l; i++) {
        let key = structure[i];
        if (key === "__proto__")
          key = "__proto_";
        object[key] = read();
      }
      if (currentUnpackr.freezeData)
        return Object.freeze(object);
      return object;
    }
    readObject.count = 0;
    structure.read0 = readObject;
    if (structure.highByte === 0) {
      return createSecondByteReader(firstId, readObject);
    }
    return readObject;
  }
  var createSecondByteReader = (firstId, read0) => {
    return function() {
      let highByte = src[position++];
      if (highByte === 0)
        return read0();
      let id = firstId < 32 ? -(firstId + (highByte << 5)) : firstId + (highByte << 5);
      let structure = currentStructures[id] || loadStructures()[id];
      if (!structure) {
        throw new Error("Record id is not defined for " + id);
      }
      if (!structure.read)
        structure.read = createStructureReader(structure, firstId);
      return structure.read();
    };
  };
  function loadStructures() {
    let loadedStructures = saveState(() => {
      src = null;
      return currentUnpackr.getStructures();
    });
    return currentStructures = currentUnpackr._mergeStructures(loadedStructures, currentStructures);
  }
  var readFixedString = readStringJS;
  var readString8 = readStringJS;
  var readString16 = readStringJS;
  var readString32 = readStringJS;
  var isNativeAccelerationEnabled = false;
  function readStringJS(length) {
    let result;
    if (length < 16) {
      if (result = shortStringInJS(length))
        return result;
    }
    if (length > 64 && decoder)
      return decoder.decode(src.subarray(position, position += length));
    const end = position + length;
    const units = [];
    result = "";
    while (position < end) {
      const byte1 = src[position++];
      if ((byte1 & 128) === 0) {
        units.push(byte1);
      } else if ((byte1 & 224) === 192) {
        if (byte1 < 194 || position >= end || (src[position] & 192) !== 128) {
          units.push(65533);
        } else {
          const byte2 = src[position++] & 63;
          units.push((byte1 & 31) << 6 | byte2);
        }
      } else if ((byte1 & 240) === 224) {
        const byte2 = position < end ? src[position] : 0;
        if (position >= end || (byte2 & 192) !== 128 || byte1 === 224 && byte2 < 160 || byte1 === 237 && byte2 >= 160) {
          units.push(65533);
        } else {
          position++;
          if (position >= end || (src[position] & 192) !== 128) {
            units.push(65533);
          } else {
            const byte3 = src[position++] & 63;
            units.push((byte1 & 31) << 12 | (byte2 & 63) << 6 | byte3);
          }
        }
      } else if ((byte1 & 248) === 240) {
        const byte2 = position < end ? src[position] : 0;
        if (byte1 > 244 || position >= end || (byte2 & 192) !== 128 || byte1 === 240 && byte2 < 144 || byte1 === 244 && byte2 >= 144) {
          units.push(65533);
        } else {
          position++;
          if (position >= end || (src[position] & 192) !== 128) {
            units.push(65533);
          } else {
            const byte3 = src[position++] & 63;
            if (position >= end || (src[position] & 192) !== 128) {
              units.push(65533);
            } else {
              const byte4 = src[position++] & 63;
              let unit = (byte1 & 7) << 18 | (byte2 & 63) << 12 | byte3 << 6 | byte4;
              unit -= 65536;
              units.push(unit >>> 10 & 1023 | 55296);
              units.push(56320 | unit & 1023);
            }
          }
        }
      } else {
        units.push(65533);
      }
      if (units.length >= 4096) {
        result += fromCharCode.apply(String, units);
        units.length = 0;
      }
    }
    if (units.length > 0) {
      result += fromCharCode.apply(String, units);
    }
    return result;
  }
  function endOfMessagePackError(end) {
    let error = new Error("Unexpected end of MessagePack data");
    error.incomplete = true;
    if (end > srcEnd && position <= srcEnd)
      error.missingBytes = end - srcEnd;
    return error;
  }
  function readArray(length) {
    if (length > srcEnd - position || (arrayAllocationBudget -= length) < 0) throw endOfMessagePackError(position + length);
    let array = new Array(length);
    for (let i = 0; i < length; i++) {
      array[i] = read();
    }
    if (currentUnpackr.freezeData)
      return Object.freeze(array);
    return array;
  }
  function readMap(length) {
    if (length > (srcEnd - position) / 2) throw endOfMessagePackError(position + 2 * length);
    if (currentUnpackr.mapsAsObjects) {
      let object = {};
      for (let i = 0; i < length; i++) {
        let key = readKey();
        if (key === "__proto__")
          key = "__proto_";
        object[key] = read();
      }
      return object;
    } else {
      let map = /* @__PURE__ */ new Map();
      for (let i = 0; i < length; i++) {
        map.set(read(), read());
      }
      return map;
    }
  }
  var fromCharCode = String.fromCharCode;
  function longStringInJS(length) {
    let start = position;
    if (src.latin1Slice) {
      let end = start + length;
      if (end > srcEnd)
        return;
      for (let i = start; i < end; i++) {
        if ((src[i] & 128) > 0)
          return;
      }
      position = end;
      return src.latin1Slice(start, end);
    }
    let bytes = new Array(length);
    for (let i = 0; i < length; i++) {
      const byte = src[position++];
      if ((byte & 128) > 0) {
        position = start;
        return;
      }
      bytes[i] = byte;
    }
    return fromCharCode.apply(String, bytes);
  }
  function shortStringInJS(length) {
    if (length < 4) {
      if (length < 2) {
        if (length === 0)
          return "";
        else {
          let a = src[position++];
          if ((a & 128) > 1) {
            position -= 1;
            return;
          }
          return fromCharCode(a);
        }
      } else {
        let a = src[position++];
        let b = src[position++];
        if ((a & 128) > 0 || (b & 128) > 0) {
          position -= 2;
          return;
        }
        if (length < 3)
          return fromCharCode(a, b);
        let c = src[position++];
        if ((c & 128) > 0) {
          position -= 3;
          return;
        }
        return fromCharCode(a, b, c);
      }
    } else {
      let a = src[position++];
      let b = src[position++];
      let c = src[position++];
      let d = src[position++];
      if ((a & 128) > 0 || (b & 128) > 0 || (c & 128) > 0 || (d & 128) > 0) {
        position -= 4;
        return;
      }
      if (length < 6) {
        if (length === 4)
          return fromCharCode(a, b, c, d);
        else {
          let e = src[position++];
          if ((e & 128) > 0) {
            position -= 5;
            return;
          }
          return fromCharCode(a, b, c, d, e);
        }
      } else if (length < 8) {
        let e = src[position++];
        let f = src[position++];
        if ((e & 128) > 0 || (f & 128) > 0) {
          position -= 6;
          return;
        }
        if (length < 7)
          return fromCharCode(a, b, c, d, e, f);
        let g = src[position++];
        if ((g & 128) > 0) {
          position -= 7;
          return;
        }
        return fromCharCode(a, b, c, d, e, f, g);
      } else {
        let e = src[position++];
        let f = src[position++];
        let g = src[position++];
        let h = src[position++];
        if ((e & 128) > 0 || (f & 128) > 0 || (g & 128) > 0 || (h & 128) > 0) {
          position -= 8;
          return;
        }
        if (length < 10) {
          if (length === 8)
            return fromCharCode(a, b, c, d, e, f, g, h);
          else {
            let i = src[position++];
            if ((i & 128) > 0) {
              position -= 9;
              return;
            }
            return fromCharCode(a, b, c, d, e, f, g, h, i);
          }
        } else if (length < 12) {
          let i = src[position++];
          let j = src[position++];
          if ((i & 128) > 0 || (j & 128) > 0) {
            position -= 10;
            return;
          }
          if (length < 11)
            return fromCharCode(a, b, c, d, e, f, g, h, i, j);
          let k = src[position++];
          if ((k & 128) > 0) {
            position -= 11;
            return;
          }
          return fromCharCode(a, b, c, d, e, f, g, h, i, j, k);
        } else {
          let i = src[position++];
          let j = src[position++];
          let k = src[position++];
          let l = src[position++];
          if ((i & 128) > 0 || (j & 128) > 0 || (k & 128) > 0 || (l & 128) > 0) {
            position -= 12;
            return;
          }
          if (length < 14) {
            if (length === 12)
              return fromCharCode(a, b, c, d, e, f, g, h, i, j, k, l);
            else {
              let m = src[position++];
              if ((m & 128) > 0) {
                position -= 13;
                return;
              }
              return fromCharCode(a, b, c, d, e, f, g, h, i, j, k, l, m);
            }
          } else {
            let m = src[position++];
            let n = src[position++];
            if ((m & 128) > 0 || (n & 128) > 0) {
              position -= 14;
              return;
            }
            if (length < 15)
              return fromCharCode(a, b, c, d, e, f, g, h, i, j, k, l, m, n);
            let o = src[position++];
            if ((o & 128) > 0) {
              position -= 15;
              return;
            }
            return fromCharCode(a, b, c, d, e, f, g, h, i, j, k, l, m, n, o);
          }
        }
      }
    }
  }
  function readOnlyJSString() {
    let token = src[position++];
    let length;
    if (token < 192) {
      length = token - 160;
    } else {
      switch (token) {
        case 217:
          length = src[position++];
          break;
        case 218:
          length = dataView.getUint16(position);
          position += 2;
          break;
        case 219:
          length = dataView.getUint32(position);
          position += 4;
          break;
        default:
          throw new Error("Expected string");
      }
    }
    return readStringJS(length);
  }
  function readBin(length) {
    return currentUnpackr.copyBuffers ? (
      // specifically use the copying slice (not the node one)
      Uint8Array.prototype.slice.call(src, position, position += length)
    ) : src.subarray(position, position += length);
  }
  function readExt(length) {
    if (length >= srcEnd - position) throw endOfMessagePackError(position + 1 + length);
    let type = src[position++];
    if (currentExtensions[type]) {
      let end;
      return currentExtensions[type](src.subarray(position, end = position += length), (readPosition) => {
        position = readPosition;
        try {
          return read();
        } finally {
          position = end;
        }
      });
    } else
      throw new Error("Unknown extension type " + type);
  }
  var keyCache = new Array(4096);
  function readKey() {
    let length = src[position++];
    if (length >= 160 && length < 192) {
      length = length - 160;
      if (srcStringEnd >= position)
        return srcString.slice(position - srcStringStart, (position += length) - srcStringStart);
      else if (!(srcStringEnd == 0 && srcEnd < 180))
        return readFixedString(length);
    } else {
      position--;
      return asSafeString(read());
    }
    if (length > srcEnd - position) throw endOfMessagePackError(position + length);
    let key = (length << 5 ^ (length > 1 ? dataView.getUint16(position) : length > 0 ? src[position] : 0)) & 4095;
    let entry = keyCache[key];
    let checkPosition = position;
    let end = position + length - 3;
    let chunk;
    let i = 0;
    if (entry && entry.bytes == length) {
      while (checkPosition < end) {
        chunk = dataView.getUint32(checkPosition);
        if (chunk != entry[i++]) {
          checkPosition = 1879048192;
          break;
        }
        checkPosition += 4;
      }
      end += 3;
      while (checkPosition < end) {
        chunk = src[checkPosition++];
        if (chunk != entry[i++]) {
          checkPosition = 1879048192;
          break;
        }
      }
      if (checkPosition === end) {
        position = checkPosition;
        return entry.string;
      }
      end -= 3;
      checkPosition = position;
    }
    entry = [];
    keyCache[key] = entry;
    entry.bytes = length;
    while (checkPosition < end) {
      chunk = dataView.getUint32(checkPosition);
      entry.push(chunk);
      checkPosition += 4;
    }
    end += 3;
    while (checkPosition < end) {
      chunk = src[checkPosition++];
      entry.push(chunk);
    }
    let string = length < 16 ? shortStringInJS(length) : longStringInJS(length);
    if (string != null)
      return entry.string = string;
    return entry.string = readFixedString(length);
  }
  function asSafeString(property) {
    if (typeof property === "string") return property;
    if (typeof property === "number" || typeof property === "boolean" || typeof property === "bigint") return property.toString();
    if (property == null) return property + "";
    if (currentUnpackr.allowArraysInMapKeys && Array.isArray(property) && property.flat().every((item) => ["string", "number", "boolean", "bigint"].includes(typeof item))) {
      return property.flat().toString();
    }
    throw new Error(`Invalid property type for record: ${typeof property}. A MessagePack map with non-string keys can be decoded as a Map with mapsAsObjects: false`);
  }
  var recordDefinition = (id, highByte) => {
    let structure = read().map(asSafeString);
    let firstByte = id;
    if (highByte !== void 0) {
      id = id < 32 ? -((highByte << 5) + id) : (highByte << 5) + id;
      structure.highByte = highByte;
    }
    let existingStructure = currentStructures[id];
    if (sequentialMode || existingStructure && existingStructure.isShared) {
      let restore = currentStructures.restoreStructures || (currentStructures.restoreStructures = []);
      if (!(id in restore))
        restore[id] = existingStructure;
    }
    currentStructures[id] = structure;
    structure.read = createStructureReader(structure, firstByte);
    return (structure.read0 || structure.read)();
  };
  currentExtensions[0] = () => {
  };
  currentExtensions[0].noBuffer = true;
  currentExtensions[66] = (data) => {
    let headLength = data.byteLength % 8 || 8;
    let head = BigInt(data[0] & 128 ? data[0] - 256 : data[0]);
    for (let i = 1; i < headLength; i++) {
      head <<= BigInt(8);
      head += BigInt(data[i]);
    }
    if (data.byteLength !== headLength) {
      let view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      let decode3 = (start, end) => {
        let length = end - start;
        if (length <= 40) {
          let out = view.getBigUint64(start);
          for (let i = start + 8; i < end; i += 8) {
            out <<= BigInt(64);
            out |= view.getBigUint64(i);
          }
          return out;
        }
        let middle = start + (length >> 4 << 3);
        let left = decode3(start, middle);
        let right = decode3(middle, end);
        return left << BigInt((end - middle) * 8) | right;
      };
      head = head << BigInt((view.byteLength - headLength) * 8) | decode3(headLength, view.byteLength);
    }
    return head;
  };
  var errors = {
    Error,
    EvalError,
    RangeError,
    ReferenceError,
    SyntaxError,
    TypeError,
    URIError,
    AggregateError: typeof AggregateError === "function" ? AggregateError : null
  };
  currentExtensions[101] = () => {
    let data = read();
    if (data[0] === "AggregateError" && errors.AggregateError) {
      return new errors.AggregateError(data[3] || [], data[1], { cause: data[2] });
    }
    if (!errors[data[0]]) {
      let error = Error(data[1], { cause: data[2] });
      error.name = data[0];
      return error;
    }
    return errors[data[0]](data[1], { cause: data[2] });
  };
  currentExtensions[105] = (data) => {
    if (currentUnpackr.structuredClone === false) throw new Error("Structured clone extension is disabled");
    let id = dataView.getUint32(position - 4);
    if (!referenceMap)
      referenceMap = /* @__PURE__ */ new Map();
    let token = src[position];
    let target3;
    if (token >= 144 && token < 160 || token == 220 || token == 221)
      target3 = [];
    else if (token >= 128 && token < 144 || token == 222 || token == 223)
      target3 = /* @__PURE__ */ new Map();
    else if ((token >= 199 && token <= 201 || token >= 212 && token <= 216) && src[position + 1] === 115)
      target3 = /* @__PURE__ */ new Set();
    else
      target3 = {};
    let refEntry = { target: target3 };
    referenceMap.set(id, refEntry);
    let targetProperties = read();
    if (!refEntry.used) {
      return refEntry.target = targetProperties;
    } else {
      Object.assign(target3, targetProperties);
    }
    if (target3 instanceof Map)
      for (let [k, v] of targetProperties.entries()) target3.set(k, v);
    if (target3 instanceof Set)
      for (let i of Array.from(targetProperties)) target3.add(i);
    return target3;
  };
  currentExtensions[112] = (data) => {
    if (currentUnpackr.structuredClone === false) throw new Error("Structured clone extension is disabled");
    let id = dataView.getUint32(position - 4);
    let refEntry = referenceMap.get(id);
    refEntry.used = true;
    return refEntry.target;
  };
  currentExtensions[115] = () => new Set(read());
  var typedArrays = ["Int8", "Uint8", "Uint8Clamped", "Int16", "Uint16", "Int32", "Uint32", "Float32", "Float64", "BigInt64", "BigUint64"].map((type) => type + "Array");
  var glbl = typeof globalThis === "object" ? globalThis : window;
  currentExtensions[116] = (data) => {
    let typeCode = data[0];
    let buffer = Uint8Array.prototype.slice.call(data, 1).buffer;
    let typedArrayName = typedArrays[typeCode];
    if (!typedArrayName) {
      if (typeCode === 16) return buffer;
      if (typeCode === 17) return new DataView(buffer);
      throw new Error("Could not find typed array for code " + typeCode);
    }
    return new glbl[typedArrayName](buffer);
  };
  currentExtensions[120] = () => {
    let data = read();
    return new RegExp(data[0], data[1]);
  };
  var TEMP_BUNDLE = [];
  currentExtensions[98] = (data) => {
    let dataSize = (data[0] << 24) + (data[1] << 16) + (data[2] << 8) + data[3];
    let dataPosition = position;
    position += dataSize - data.length;
    bundledStrings = TEMP_BUNDLE;
    bundledStrings = [readOnlyJSString(), readOnlyJSString()];
    bundledStrings.position0 = 0;
    bundledStrings.position1 = 0;
    bundledStrings.postBundlePosition = position;
    position = dataPosition;
    return read();
  };
  currentExtensions[255] = (data) => {
    if (data.length == 4)
      return new Date((data[0] * 16777216 + (data[1] << 16) + (data[2] << 8) + data[3]) * 1e3);
    else if (data.length == 8)
      return new Date(
        ((data[0] << 22) + (data[1] << 14) + (data[2] << 6) + (data[3] >> 2)) / 1e6 + ((data[3] & 3) * 4294967296 + data[4] * 16777216 + (data[5] << 16) + (data[6] << 8) + data[7]) * 1e3
      );
    else if (data.length == 12)
      return new Date(
        ((data[0] << 24) + (data[1] << 16) + (data[2] << 8) + data[3]) / 1e6 + ((data[4] & 128 ? -281474976710656 : 0) + data[6] * 1099511627776 + data[7] * 4294967296 + data[8] * 16777216 + (data[9] << 16) + (data[10] << 8) + data[11]) * 1e3
      );
    else
      return /* @__PURE__ */ new Date("invalid");
  };
  function saveState(callback) {
    if (currentUnpackr && currentUnpackr._onSaveState)
      currentUnpackr._onSaveState();
    let savedSrcEnd = srcEnd;
    let savedPosition = position;
    let savedStringPosition = stringPosition;
    let savedSrcStringStart = srcStringStart;
    let savedSrcStringEnd = srcStringEnd;
    let savedSrcString = srcString;
    let savedStrings = strings;
    let savedReferenceMap = referenceMap;
    let savedBundledStrings = bundledStrings;
    let savedArrayAllocationBudget = arrayAllocationBudget;
    let savedSrc = new Uint8Array(src.slice(0, srcEnd));
    let savedStructures = currentStructures;
    let savedStructuresContents = currentStructures.slice(0, currentStructures.length);
    let savedPackr = currentUnpackr;
    let savedSequentialMode = sequentialMode;
    let savedFragmentEnd = fragmentEnd;
    fragmentEnd = 0;
    try {
      return callback();
    } catch (error) {
      if (error && typeof error == "object")
        nestedUnpackErrors.add(error);
      throw error;
    } finally {
      srcEnd = savedSrcEnd;
      position = savedPosition;
      stringPosition = savedStringPosition;
      srcStringStart = savedSrcStringStart;
      srcStringEnd = savedSrcStringEnd;
      srcString = savedSrcString;
      strings = savedStrings;
      referenceMap = savedReferenceMap;
      bundledStrings = savedBundledStrings;
      arrayAllocationBudget = savedArrayAllocationBudget;
      src = savedSrc;
      sequentialMode = savedSequentialMode;
      fragmentEnd = savedFragmentEnd;
      currentStructures = savedStructures;
      currentStructures.splice(0, currentStructures.length, ...savedStructuresContents);
      currentUnpackr = savedPackr;
      dataView = new DataView(src.buffer, src.byteOffset, src.byteLength);
    }
  }
  function clearSource() {
    src = null;
    referenceMap = null;
    currentStructures = null;
  }
  var builtinExtensions = currentExtensions.slice(0);
  var mult10 = new Array(147);
  for (let i = 0; i < 256; i++) {
    mult10[i] = +("1e" + Math.floor(45.15 - i * 0.30103));
  }
  var defaultUnpackr = new Unpackr({ useRecords: false });
  var unpack = defaultUnpackr.unpack;
  var unpackMultiple = defaultUnpackr.unpackMultiple;
  var decode = defaultUnpackr.unpack;
  var FLOAT32_OPTIONS = {
    NEVER: 0,
    ALWAYS: 1,
    DECIMAL_ROUND: 3,
    DECIMAL_FIT: 4
  };
  var f32Array = new Float32Array(1);
  var u8Array = new Uint8Array(f32Array.buffer, 0, 4);
  Unpackr.SUPPORTS_STRUCT_HOOKS = true;

  // node_modules/msgpackr/pack.js
  var textEncoder;
  try {
    textEncoder = new TextEncoder();
  } catch (error) {
  }
  var extensions;
  var extensionClasses;
  var hasNodeBuffer = typeof Buffer !== "undefined";
  var ByteArrayAllocate = hasNodeBuffer ? function(length) {
    return Buffer.allocUnsafeSlow(length);
  } : Uint8Array;
  var ByteArray = hasNodeBuffer ? Buffer : Uint8Array;
  var MAX_BUFFER_SIZE = hasNodeBuffer ? 4294967296 : 2144337920;
  var target;
  var keysTarget;
  var targetView;
  var position2 = 0;
  var safeEnd;
  var bundledStrings2 = null;
  var packing = false;
  var MAX_BUNDLE_SIZE = 21760;
  var hasNonLatin = /[\u0080-\uFFFF]/;
  var RECORD_SYMBOL = /* @__PURE__ */ Symbol("record-id");
  var Packr = class extends Unpackr {
    constructor(options) {
      super(options);
      this.offset = 0;
      let typeBuffer;
      let start;
      let hasSharedUpdate;
      let structures;
      let referenceMap3;
      let encodeUtf8 = ByteArray.prototype.utf8Write ? function(string, position5) {
        return target.utf8Write(string, position5, target.byteLength - position5);
      } : textEncoder && textEncoder.encodeInto ? function(string, position5) {
        return textEncoder.encodeInto(string, target.subarray(position5)).written;
      } : false;
      let packr = this;
      if (!options)
        options = {};
      let isSequential = options && options.sequential;
      let hasSharedStructures = options.structures || options.saveStructures;
      let maxSharedStructures = options.maxSharedStructures;
      if (maxSharedStructures == null)
        maxSharedStructures = hasSharedStructures ? 32 : 0;
      if (maxSharedStructures > 8160)
        throw new Error("Maximum maxSharedStructure is 8160");
      if (options.structuredClone && options.moreTypes == void 0) {
        this.moreTypes = true;
      }
      let maxOwnStructures = options.maxOwnStructures;
      if (maxOwnStructures == null)
        maxOwnStructures = hasSharedStructures ? 32 : 64;
      if (!this.structures && options.useRecords != false)
        this.structures = [];
      let useTwoByteRecords = maxSharedStructures > 32 || maxOwnStructures + maxSharedStructures > 64;
      let sharedLimitId = maxSharedStructures + 64;
      let maxStructureId = maxSharedStructures + maxOwnStructures + 64;
      if (maxStructureId > 8256) {
        throw new Error("Maximum maxSharedStructure + maxOwnStructure is 8192");
      }
      let recordIdsToRemove = [];
      let transitionsCount = 0;
      let serializationsSinceTransitionRebuild = 0;
      let instancePacking = false;
      let reentrantDepth = 0;
      let pendingNestedStructures = null;
      this.pack = this.encode = function(value, encodeOptions) {
        if (packing) {
          return saveState3(value, encodeOptions);
        }
        if (!target) {
          target = new ByteArrayAllocate(8192);
          targetView = target.dataView || (target.dataView = new DataView(target.buffer, 0, 8192));
          position2 = 0;
        }
        safeEnd = target.length - 10;
        if (safeEnd - position2 < 2048) {
          target = new ByteArrayAllocate(target.length);
          targetView = target.dataView || (target.dataView = new DataView(target.buffer, 0, target.length));
          safeEnd = target.length - 10;
          position2 = 0;
        } else
          position2 = position2 + 7 & 2147483640;
        start = position2;
        if (encodeOptions & RESERVE_START_SPACE) position2 += encodeOptions & 255;
        referenceMap3 = packr.structuredClone ? /* @__PURE__ */ new Map() : null;
        if (packr.bundleStrings && typeof value !== "string") {
          bundledStrings2 = [];
          bundledStrings2.size = Infinity;
        } else
          bundledStrings2 = null;
        structures = packr.structures;
        if (structures) {
          if (structures.uninitialized)
            structures = packr._mergeStructures(packr.getStructures());
          let sharedLength = structures.sharedLength || 0;
          if (sharedLength > maxSharedStructures) {
            throw new Error("Shared structures is larger than maximum shared structures, try increasing maxSharedStructures to " + structures.sharedLength);
          }
          if (!structures.transitions) {
            rebuildTransitions(reentrantDepth && packr.saveStructures ? Math.min(sharedLength, packr.lastNamedStructuresLength || 0) : sharedLength);
            if (!reentrantDepth)
              packr.lastNamedStructuresLength = sharedLength;
          }
          if (!isSequential || !(structures.nextId >= sharedLength + 64)) {
            structures.nextId = sharedLength + 64;
          }
        }
        if (hasSharedUpdate)
          hasSharedUpdate = false;
        if (!reentrantDepth && pendingNestedStructures)
          pendingNestedStructures = null;
        let encodingError;
        packing = true;
        instancePacking = true;
        try {
          if (packr._writeStruct && !(reentrantDepth && packr.saveStructures) && value && typeof value === "object") {
            if (value.constructor === Object) writeStruct(value);
            else if (value.constructor !== Map && !Array.isArray(value) && !extensionClasses.some((extClass) => value instanceof extClass)) {
              writeStruct(packr.useToJSON !== false && value.toJSON ? value.toJSON() : value);
            } else pack2(value);
          } else
            pack2(value);
          let lastBundle = bundledStrings2;
          if (bundledStrings2)
            writeBundles(start, pack2, 0);
          if (referenceMap3 && referenceMap3.idsToInsert) {
            let idsToInsert = referenceMap3.idsToInsert.sort((a, b) => a.offset > b.offset ? 1 : -1);
            let i = idsToInsert.length;
            let incrementPosition = -1;
            while (lastBundle && i > 0) {
              let insertionPoint = idsToInsert[--i].offset + start;
              if (insertionPoint < lastBundle.stringsPosition + start && incrementPosition === -1)
                incrementPosition = 0;
              if (insertionPoint > lastBundle.position + start) {
                if (incrementPosition >= 0)
                  incrementPosition += 6;
              } else {
                if (incrementPosition >= 0) {
                  targetView.setUint32(
                    lastBundle.position + start,
                    targetView.getUint32(lastBundle.position + start) + incrementPosition
                  );
                  incrementPosition = -1;
                }
                lastBundle = lastBundle.previous;
                i++;
              }
            }
            if (incrementPosition >= 0 && lastBundle) {
              targetView.setUint32(
                lastBundle.position + start,
                targetView.getUint32(lastBundle.position + start) + incrementPosition
              );
            }
            position2 += idsToInsert.length * 6;
            if (position2 > safeEnd)
              makeRoom(position2);
            packr.offset = position2;
            let serialized = insertIds(target.subarray(start, position2), idsToInsert);
            referenceMap3 = null;
            return serialized;
          }
          packr.offset = position2;
          if (encodeOptions & REUSE_BUFFER_MODE) {
            target.start = start;
            target.end = position2;
            return target;
          }
          return target.subarray(start, position2);
        } catch (error) {
          encodingError = error;
          throw error;
        } finally {
          instancePacking = false;
          if (structures) {
            resetStructures();
            if (pendingNestedStructures && !reentrantDepth) {
              let toPromote = pendingNestedStructures;
              pendingNestedStructures = null;
              if (!encodingError && packr.saveStructures) {
                let sharedLength = structures.sharedLength || 0;
                if (!structures.transitions)
                  rebuildTransitions(sharedLength);
                for (let i = 0, l = toPromote.length; i < l && sharedLength < maxSharedStructures; i++) {
                  let keys = toPromote[i];
                  let nextTransition, transition = structures.transitions;
                  for (let j = 0, kl = keys.length; j < kl; j++) {
                    let key = keys[j];
                    nextTransition = transition[key];
                    if (!nextTransition)
                      nextTransition = transition[key] = /* @__PURE__ */ Object.create(null);
                    transition = nextTransition;
                  }
                  if (!transition[RECORD_SYMBOL]) {
                    let recordId = sharedLength + 64;
                    keys.highByte = recordId >= 96 && useTwoByteRecords ? recordId - 96 >> 5 : -1;
                    keys.isShared = true;
                    transition[RECORD_SYMBOL] = recordId;
                    transition.__keys__ = keys;
                    structures[sharedLength++] = keys;
                    structures.sharedLength = sharedLength;
                    hasSharedUpdate = true;
                  }
                }
                if (!isSequential || !(structures.nextId >= sharedLength + 64))
                  structures.nextId = sharedLength + 64;
              }
            }
            if (hasSharedUpdate && !reentrantDepth && packr.saveStructures) {
              let sharedLength = structures.sharedLength || 0;
              let returnBuffer = target.subarray(start, position2);
              if (!encodingError) {
                let saveSucceeded = false;
                try {
                  let newSharedData = (packr._prepareStructures || prepareStructures)(structures, packr);
                  if (packr.saveStructures(newSharedData, newSharedData.isCompatible) === false) {
                    structures.uninitialized = true;
                    saveSucceeded = true;
                    packing = false;
                    return packr.pack(value, encodeOptions);
                  }
                  saveSucceeded = true;
                } finally {
                  packing = false;
                  if (!saveSucceeded) {
                    structures = packr.structures;
                    if (packr.getStructures)
                      structures.uninitialized = true;
                    structures.length = structures.sharedLength = packr.lastNamedStructuresLength || 0;
                    structures.transitions = null;
                  }
                }
                packr.lastNamedStructuresLength = sharedLength;
                if (target.length > 1073741824) target = null;
                return returnBuffer;
              }
              if (packr.getStructures)
                structures.uninitialized = true;
              structures.length = structures.sharedLength = packr.lastNamedStructuresLength || 0;
              structures.transitions = null;
            }
          }
          packing = false;
          if (target.length > 1073741824) target = null;
          if (encodeOptions & RESET_BUFFER_MODE)
            position2 = start;
        }
      };
      const rebuildTransitions = (sharedLength) => {
        structures.transitions = /* @__PURE__ */ Object.create(null);
        for (let i = 0; i < sharedLength; i++) {
          let keys = structures[i];
          if (!keys)
            continue;
          let nextTransition, transition = structures.transitions;
          for (let j = 0, l = keys.length; j < l; j++) {
            let key = keys[j];
            nextTransition = transition[key];
            if (!nextTransition) {
              nextTransition = transition[key] = /* @__PURE__ */ Object.create(null);
            }
            transition = nextTransition;
          }
          transition[RECORD_SYMBOL] = i + 64;
        }
      };
      const saveState3 = (value, encodeOptions) => {
        let savedTarget = target;
        let savedTargetView = targetView;
        let savedPosition = position2;
        let savedSafeEnd = safeEnd;
        let savedBundledStrings = bundledStrings2;
        let savedStart = start;
        let savedReferenceMap = referenceMap3;
        let savedHasSharedUpdate = hasSharedUpdate;
        let wasInstancePacking = instancePacking;
        let savedStructures, savedTransitions, savedNextId, savedNextOwnId, savedRecordIdsToRemove, savedRecordIds, savedOwnStructures, savedSharedLength, savedLastNamedLength, savedUnsavedShared, savedTransitionsCount, savedPendingNestedLen;
        let nestedSucceeded = false;
        if (wasInstancePacking) {
          savedPendingNestedLen = pendingNestedStructures ? pendingNestedStructures.length : 0;
          reentrantDepth++;
        }
        try {
          if (wasInstancePacking && structures) {
            savedStructures = structures;
            savedTransitions = structures.transitions;
            savedNextId = structures.nextId;
            savedNextOwnId = structures.nextOwnId;
            savedLastNamedLength = packr.lastNamedStructuresLength;
            savedSharedLength = structures.sharedLength || 0;
            savedOwnStructures = structures.slice(savedSharedLength);
            savedRecordIdsToRemove = recordIdsToRemove;
            savedRecordIds = [];
            for (let i = 0, l = recordIdsToRemove.length; i < l; i++) {
              let transition = recordIdsToRemove[i];
              let recordId = transition[RECORD_SYMBOL];
              savedRecordIds[i] = recordId;
              transition[RECORD_SYMBOL] = 0;
              if (recordId >= savedSharedLength + 64 && transition.__keys__)
                savedOwnStructures[recordId - savedSharedLength - 64] = transition.__keys__;
            }
            recordIdsToRemove = [];
            if (savedHasSharedUpdate && packr.saveStructures && savedTransitions) {
              savedUnsavedShared = [];
              for (let i = savedLastNamedLength || 0; i < savedSharedLength; i++) {
                let keys = structures[i];
                if (!keys)
                  continue;
                let transition = savedTransitions;
                for (let j = 0, l = keys.length; j < l && transition; j++) {
                  transition = transition[keys[j]];
                }
                if (transition && transition[RECORD_SYMBOL] === i + 64) {
                  savedUnsavedShared.push(transition, i + 64, transition.__keys__);
                  transition[RECORD_SYMBOL] = 0;
                  transition.__keys__ = null;
                }
              }
            }
            structures.length = savedSharedLength;
            structures.nextId = savedSharedLength + 64;
            structures.nextOwnId = void 0;
            savedTransitionsCount = transitionsCount;
            transitionsCount = 0;
          }
          target = null;
          packing = false;
          instancePacking = false;
          let result = packr.pack(value, encodeOptions);
          nestedSucceeded = true;
          return result;
        } finally {
          if (!nestedSucceeded && wasInstancePacking && pendingNestedStructures)
            pendingNestedStructures.length = savedPendingNestedLen;
          packing = true;
          instancePacking = wasInstancePacking;
          target = savedTarget;
          targetView = savedTargetView;
          position2 = savedPosition;
          safeEnd = savedSafeEnd;
          bundledStrings2 = savedBundledStrings;
          start = savedStart;
          referenceMap3 = savedReferenceMap;
          if (wasInstancePacking) {
            reentrantDepth--;
            hasSharedUpdate = savedHasSharedUpdate || hasSharedUpdate;
            structures = packr.structures;
            if (structures && savedOwnStructures) {
              if (recordIdsToRemove !== savedRecordIdsToRemove) {
                for (let i = 0, l = recordIdsToRemove.length; i < l; i++) {
                  recordIdsToRemove[i][RECORD_SYMBOL] = 0;
                }
              }
              let currentSharedLength = structures.sharedLength || 0;
              if (structures !== savedStructures) {
                if (savedHasSharedUpdate || savedOwnStructures.length > 0) {
                  for (let i = 0; i < savedSharedLength; i++) {
                    if (savedStructures[i] !== void 0)
                      structures[i] = savedStructures[i];
                  }
                  currentSharedLength = structures.sharedLength = structures.length = savedSharedLength;
                  packr.lastNamedStructuresLength = savedLastNamedLength;
                } else if (!reentrantDepth && !hasSharedUpdate) {
                  packr.lastNamedStructuresLength = currentSharedLength;
                }
              }
              structures.length = Math.max(currentSharedLength, savedSharedLength + savedOwnStructures.length);
              for (let i = Math.max(0, currentSharedLength - savedSharedLength), l = savedOwnStructures.length; i < l; i++) {
                if (savedOwnStructures[i] !== void 0)
                  structures[savedSharedLength + i] = savedOwnStructures[i];
              }
              if (structures.transitions !== savedTransitions || structures !== savedStructures) {
                if (structures === savedStructures && !structures.transitions && currentSharedLength === savedSharedLength) {
                  structures.transitions = savedTransitions;
                } else {
                  rebuildTransitions(reentrantDepth && packr.saveStructures ? Math.min(currentSharedLength, packr.lastNamedStructuresLength || 0) : currentSharedLength);
                  savedUnsavedShared = null;
                  savedRecordIdsToRemove = [];
                  savedRecordIds = [];
                  for (let i = Math.max(0, currentSharedLength - savedSharedLength), l = savedOwnStructures.length; i < l; i++) {
                    let keys = savedOwnStructures[i];
                    if (!keys)
                      continue;
                    let nextTransition, transition = structures.transitions;
                    for (let j = 0, kl = keys.length; j < kl; j++) {
                      let key = keys[j];
                      nextTransition = transition[key];
                      if (!nextTransition)
                        nextTransition = transition[key] = /* @__PURE__ */ Object.create(null);
                      transition = nextTransition;
                    }
                    if (!transition[RECORD_SYMBOL]) {
                      savedRecordIdsToRemove.push(transition);
                      savedRecordIds.push(savedSharedLength + i + 64);
                    }
                  }
                }
              }
              if (savedUnsavedShared) {
                for (let i = 0, l = savedUnsavedShared.length; i < l; i += 3) {
                  savedUnsavedShared[i][RECORD_SYMBOL] = savedUnsavedShared[i + 1];
                  savedUnsavedShared[i].__keys__ = savedUnsavedShared[i + 2];
                }
              }
              recordIdsToRemove = savedRecordIdsToRemove;
              for (let i = 0, l = savedRecordIds.length; i < l; i++) {
                if (!recordIdsToRemove[i][RECORD_SYMBOL])
                  recordIdsToRemove[i][RECORD_SYMBOL] = savedRecordIds[i];
              }
              structures.nextId = !(savedNextId >= currentSharedLength + 64) ? currentSharedLength + 64 : savedNextId;
              structures.nextOwnId = savedNextOwnId;
              if (savedTransitionsCount !== void 0)
                transitionsCount += savedTransitionsCount;
            }
          } else {
            hasSharedUpdate = savedHasSharedUpdate;
          }
        }
      };
      const resetStructures = () => {
        if (serializationsSinceTransitionRebuild < 10)
          serializationsSinceTransitionRebuild++;
        let sharedLength = structures.sharedLength || 0;
        if (structures.length > sharedLength && !isSequential)
          structures.length = sharedLength;
        if (transitionsCount > 1e4 && !reentrantDepth) {
          structures.transitions = null;
          serializationsSinceTransitionRebuild = 0;
          transitionsCount = 0;
          if (recordIdsToRemove.length > 0)
            recordIdsToRemove = [];
        } else if (recordIdsToRemove.length > 0 && !isSequential) {
          for (let i = 0, l = recordIdsToRemove.length; i < l; i++) {
            recordIdsToRemove[i][RECORD_SYMBOL] = 0;
          }
          recordIdsToRemove = [];
        }
      };
      const packArray = (value) => {
        var length = value.length;
        if (length < 16) {
          target[position2++] = 144 | length;
        } else if (length < 65536) {
          target[position2++] = 220;
          target[position2++] = length >> 8;
          target[position2++] = length & 255;
        } else {
          target[position2++] = 221;
          targetView.setUint32(position2, length);
          position2 += 4;
        }
        for (let i = 0; i < length; i++) {
          pack2(value[i]);
        }
      };
      const pack2 = (value) => {
        if (position2 > safeEnd)
          target = makeRoom(position2);
        var type = typeof value;
        var length;
        if (type === "string") {
          let strLength = value.length;
          if (bundledStrings2 && strLength >= 4 && strLength < 4096) {
            if ((bundledStrings2.size += strLength) > MAX_BUNDLE_SIZE) {
              let extStart;
              let maxBytes2 = (bundledStrings2[0] ? bundledStrings2[0].length * 3 + bundledStrings2[1].length : 0) + 10;
              if (position2 + maxBytes2 > safeEnd)
                target = makeRoom(position2 + maxBytes2);
              let lastBundle;
              if (bundledStrings2.position) {
                lastBundle = bundledStrings2;
                target[position2] = 200;
                position2 += 3;
                target[position2++] = 98;
                extStart = position2 - start;
                position2 += 4;
                writeBundles(start, pack2, 0);
                targetView.setUint16(extStart + start - 3, position2 - start - extStart);
              } else {
                target[position2++] = 214;
                target[position2++] = 98;
                extStart = position2 - start;
                position2 += 4;
              }
              bundledStrings2 = ["", ""];
              bundledStrings2.previous = lastBundle;
              bundledStrings2.size = 0;
              bundledStrings2.position = extStart;
            }
            let twoByte = hasNonLatin.test(value);
            bundledStrings2[twoByte ? 0 : 1] += value;
            target[position2++] = 193;
            pack2(twoByte ? -strLength : strLength);
            return;
          }
          let headerSize;
          if (strLength < 32) {
            headerSize = 1;
          } else if (strLength < 256) {
            headerSize = 2;
          } else if (strLength < 65536) {
            headerSize = 3;
          } else {
            headerSize = 5;
          }
          let maxBytes = strLength * 3;
          if (position2 + maxBytes > safeEnd)
            target = makeRoom(position2 + maxBytes);
          if (strLength < 64 || !encodeUtf8) {
            let i, c1, c2, strPosition = position2 + headerSize;
            for (i = 0; i < strLength; i++) {
              c1 = value.charCodeAt(i);
              if (c1 < 128) {
                target[strPosition++] = c1;
              } else if (c1 < 2048) {
                target[strPosition++] = c1 >> 6 | 192;
                target[strPosition++] = c1 & 63 | 128;
              } else if ((c1 & 64512) === 55296 && ((c2 = value.charCodeAt(i + 1)) & 64512) === 56320) {
                c1 = 65536 + ((c1 & 1023) << 10) + (c2 & 1023);
                i++;
                target[strPosition++] = c1 >> 18 | 240;
                target[strPosition++] = c1 >> 12 & 63 | 128;
                target[strPosition++] = c1 >> 6 & 63 | 128;
                target[strPosition++] = c1 & 63 | 128;
              } else if ((c1 & 63488) === 55296) {
                target[strPosition++] = 239;
                target[strPosition++] = 191;
                target[strPosition++] = 189;
              } else {
                target[strPosition++] = c1 >> 12 | 224;
                target[strPosition++] = c1 >> 6 & 63 | 128;
                target[strPosition++] = c1 & 63 | 128;
              }
            }
            length = strPosition - position2 - headerSize;
          } else {
            length = encodeUtf8(value, position2 + headerSize);
          }
          if (length < 32) {
            target[position2++] = 160 | length;
          } else if (length < 256) {
            if (headerSize < 2) {
              target.copyWithin(position2 + 2, position2 + 1, position2 + 1 + length);
            }
            target[position2++] = 217;
            target[position2++] = length;
          } else if (length < 65536) {
            if (headerSize < 3) {
              target.copyWithin(position2 + 3, position2 + 2, position2 + 2 + length);
            }
            target[position2++] = 218;
            target[position2++] = length >> 8;
            target[position2++] = length & 255;
          } else {
            if (headerSize < 5) {
              target.copyWithin(position2 + 5, position2 + 3, position2 + 3 + length);
            }
            target[position2++] = 219;
            targetView.setUint32(position2, length);
            position2 += 4;
          }
          position2 += length;
        } else if (type === "number") {
          if (value >>> 0 === value) {
            if (value < 32 || value < 128 && this.useRecords === false || value < 64 && !this._writeStruct) {
              target[position2++] = value;
            } else if (value < 256) {
              target[position2++] = 204;
              target[position2++] = value;
            } else if (value < 65536) {
              target[position2++] = 205;
              target[position2++] = value >> 8;
              target[position2++] = value & 255;
            } else {
              target[position2++] = 206;
              targetView.setUint32(position2, value);
              position2 += 4;
            }
          } else if (value >> 0 === value) {
            if (value >= -32) {
              target[position2++] = 256 + value;
            } else if (value >= -128) {
              target[position2++] = 208;
              target[position2++] = value + 256;
            } else if (value >= -32768) {
              target[position2++] = 209;
              targetView.setInt16(position2, value);
              position2 += 2;
            } else {
              target[position2++] = 210;
              targetView.setInt32(position2, value);
              position2 += 4;
            }
          } else {
            let useFloat32;
            if ((useFloat32 = this.useFloat32) > 0 && value < 4294967296 && value >= -2147483648) {
              target[position2++] = 202;
              targetView.setFloat32(position2, value);
              let xShifted;
              if (useFloat32 < 4 || // this checks for rounding of numbers that were encoded in 32-bit float to nearest significant decimal digit that could be preserved
              (xShifted = value * mult10[(target[position2] & 127) << 1 | target[position2 + 1] >> 7]) >> 0 === xShifted) {
                position2 += 4;
                return;
              } else
                position2--;
            }
            target[position2++] = 203;
            targetView.setFloat64(position2, value);
            position2 += 8;
          }
        } else if (type === "object" || type === "function") {
          if (!value)
            target[position2++] = 192;
          else {
            if (referenceMap3) {
              let referee = referenceMap3.get(value);
              if (referee) {
                if (!referee.id) {
                  let idsToInsert = referenceMap3.idsToInsert || (referenceMap3.idsToInsert = []);
                  referee.id = idsToInsert.push(referee);
                }
                target[position2++] = 214;
                target[position2++] = 112;
                targetView.setUint32(position2, referee.id);
                position2 += 4;
                return;
              } else
                referenceMap3.set(value, { offset: position2 - start });
            }
            let constructor = value.constructor;
            if (constructor === Object) {
              writeObject(value);
            } else if (constructor === Array) {
              packArray(value);
            } else if (constructor === Map) {
              if (this.mapAsEmptyObject) target[position2++] = 128;
              else {
                length = value.size;
                if (length < 16) {
                  target[position2++] = 128 | length;
                } else if (length < 65536) {
                  target[position2++] = 222;
                  target[position2++] = length >> 8;
                  target[position2++] = length & 255;
                } else {
                  target[position2++] = 223;
                  targetView.setUint32(position2, length);
                  position2 += 4;
                }
                for (let [key, entryValue] of value) {
                  pack2(key);
                  pack2(entryValue);
                }
              }
            } else {
              for (let i = 0, l = extensions.length; i < l; i++) {
                let extensionClass = extensionClasses[i];
                if (value instanceof extensionClass) {
                  if (value.constructor !== extensionClass && i >= l - builtInExtensionCount && packr.useToJSON !== false && value.toJSON !== void 0 && value.toJSON !== dateToJSON && !ArrayBuffer.isView(value)) {
                    break;
                  }
                  let extension = extensions[i];
                  if (extension.write) {
                    if (extension.type) {
                      target[position2++] = 212;
                      target[position2++] = extension.type;
                      target[position2++] = 0;
                    }
                    let writeResult = extension.write.call(this, value);
                    if (writeResult === value) {
                      if (Array.isArray(value)) {
                        packArray(value);
                      } else {
                        writeObject(value);
                      }
                    } else {
                      pack2(writeResult);
                    }
                    return;
                  }
                  let currentTarget = target;
                  let currentTargetView = targetView;
                  let currentPosition = position2;
                  let currentBundledStrings = bundledStrings2;
                  target = null;
                  let result;
                  try {
                    result = extension.pack.call(this, value, (size) => {
                      target = currentTarget;
                      currentTarget = null;
                      position2 += size;
                      if (position2 > safeEnd)
                        makeRoom(position2);
                      return {
                        target,
                        targetView,
                        position: position2 - size
                      };
                    }, pack2);
                  } finally {
                    if (currentTarget) {
                      target = currentTarget;
                      targetView = currentTargetView;
                      position2 = currentPosition;
                      bundledStrings2 = currentBundledStrings;
                      safeEnd = target.length - 10;
                    }
                  }
                  if (result) {
                    if (result.length + position2 > safeEnd)
                      makeRoom(result.length + position2);
                    position2 = writeExtensionData(result, target, position2, extension.type);
                  }
                  return;
                }
              }
              if (Array.isArray(value)) {
                packArray(value);
              } else {
                if (packr.useToJSON !== false && value.toJSON) {
                  const json = value.toJSON();
                  if (json !== value)
                    return pack2(json);
                }
                if (type === "function")
                  return pack2(this.writeFunction && this.writeFunction(value));
                writeObject(value);
              }
            }
          }
        } else if (type === "boolean") {
          target[position2++] = value ? 195 : 194;
        } else if (type === "bigint") {
          if (value < 9223372036854776e3 && value >= -9223372036854776e3) {
            target[position2++] = 211;
            targetView.setBigInt64(position2, value);
          } else if (value < 18446744073709552e3 && value > 0) {
            target[position2++] = 207;
            targetView.setBigUint64(position2, value);
          } else {
            if (this.largeBigIntToFloat) {
              target[position2++] = 203;
              targetView.setFloat64(position2, Number(value));
            } else if (this.largeBigIntToString) {
              return pack2(value.toString());
            } else if (this.useBigIntExtension || this.moreTypes) {
              let empty = value < 0 ? BigInt(-1) : BigInt(0);
              let array;
              if (value >> BigInt(65536) === empty) {
                let mask = BigInt(18446744073709552e3) - BigInt(1);
                let chunks = [];
                while (true) {
                  chunks.push(value & mask);
                  if (value >> BigInt(63) === empty) break;
                  value >>= BigInt(64);
                }
                array = new Uint8Array(new BigUint64Array(chunks).buffer);
                array.reverse();
              } else {
                let invert = value < 0;
                let string = (invert ? ~value : value).toString(16);
                if (string.length % 2) {
                  string = "0" + string;
                } else if (parseInt(string.charAt(0), 16) >= 8) {
                  string = "00" + string;
                }
                if (hasNodeBuffer) {
                  array = Buffer.from(string, "hex");
                } else {
                  array = new Uint8Array(string.length / 2);
                  for (let i = 0; i < array.length; i++) {
                    array[i] = parseInt(string.slice(i * 2, i * 2 + 2), 16);
                  }
                }
                if (invert) {
                  for (let i = 0; i < array.length; i++) array[i] = ~array[i];
                }
              }
              if (array.length + position2 > safeEnd)
                makeRoom(array.length + position2);
              position2 = writeExtensionData(array, target, position2, 66);
              return;
            } else {
              throw new RangeError(value + " was too large to fit in MessagePack 64-bit integer format, use useBigIntExtension, or set largeBigIntToFloat to convert to float-64, or set largeBigIntToString to convert to string");
            }
          }
          position2 += 8;
        } else if (type === "undefined") {
          if (this.encodeUndefinedAsNil)
            target[position2++] = 192;
          else {
            target[position2++] = 212;
            target[position2++] = 0;
            target[position2++] = 0;
          }
        } else {
          throw new Error("Unknown type: " + type);
        }
      };
      const writePlainObject = this.variableMapSize || this.coercibleKeyAsNumber || this.skipValues ? (object) => {
        let keys;
        if (this.skipValues) {
          keys = [];
          for (let key2 in object) {
            if ((typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key2)) && !this.skipValues.includes(object[key2]))
              keys.push(key2);
          }
        } else {
          keys = Object.keys(object);
        }
        let length = keys.length;
        if (length < 16) {
          target[position2++] = 128 | length;
        } else if (length < 65536) {
          target[position2++] = 222;
          target[position2++] = length >> 8;
          target[position2++] = length & 255;
        } else {
          target[position2++] = 223;
          targetView.setUint32(position2, length);
          position2 += 4;
        }
        let key;
        if (this.coercibleKeyAsNumber) {
          for (let i = 0; i < length; i++) {
            key = keys[i];
            let num = Number(key);
            pack2(isNaN(num) ? key : num);
            pack2(object[key]);
          }
        } else {
          for (let i = 0; i < length; i++) {
            pack2(key = keys[i]);
            pack2(object[key]);
          }
        }
      } : (object) => {
        target[position2++] = 222;
        let objectOffset = position2 - start;
        position2 += 2;
        let size = 0;
        for (let key in object) {
          if (typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key)) {
            pack2(key);
            pack2(object[key]);
            size++;
          }
        }
        if (size > 65535) {
          throw new Error('Object is too large to serialize with fast 16-bit map size, use the "variableMapSize" option to serialize this object');
        }
        target[objectOffset++ + start] = size >> 8;
        target[objectOffset + start] = size & 255;
      };
      const writeRecord = this.useRecords === false ? writePlainObject : options.progressiveRecords && !useTwoByteRecords && maxOwnStructures > 0 ? (
        // this is about 2% faster for highly stable structures, since it only requires one for-in loop (but much more expensive when new structure needs to be written)
        (object) => {
          let nextTransition, transition = structures.transitions || (structures.transitions = /* @__PURE__ */ Object.create(null));
          let objectOffset = position2++ - start;
          let wroteKeys;
          for (let key in object) {
            if (typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key)) {
              nextTransition = transition[key];
              if (nextTransition)
                transition = nextTransition;
              else {
                let keys = Object.keys(object);
                let lastTransition = transition;
                transition = structures.transitions;
                let newTransitions = 0;
                for (let i = 0, l = keys.length; i < l; i++) {
                  let key2 = keys[i];
                  nextTransition = transition[key2];
                  if (!nextTransition) {
                    nextTransition = transition[key2] = /* @__PURE__ */ Object.create(null);
                    newTransitions++;
                  }
                  transition = nextTransition;
                }
                if (objectOffset + start + 1 == position2) {
                  position2--;
                  newRecord(transition, keys, newTransitions);
                } else
                  insertNewRecord(transition, keys, objectOffset, newTransitions);
                wroteKeys = true;
                transition = lastTransition[key];
              }
              pack2(object[key]);
            }
          }
          if (!wroteKeys) {
            let recordId = transition[RECORD_SYMBOL];
            if (recordId)
              target[objectOffset + start] = recordId;
            else
              insertNewRecord(transition, Object.keys(object), objectOffset, 0);
          }
        }
      ) : (object) => {
        let nextTransition, transition = structures.transitions || (structures.transitions = /* @__PURE__ */ Object.create(null));
        let newTransitions = 0;
        for (let key in object) if (typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key)) {
          nextTransition = transition[key];
          if (!nextTransition) {
            nextTransition = transition[key] = /* @__PURE__ */ Object.create(null);
            newTransitions++;
          }
          transition = nextTransition;
        }
        let recordId = transition[RECORD_SYMBOL];
        if (recordId) {
          if (recordId >= 96 && useTwoByteRecords) {
            target[position2++] = ((recordId -= 96) & 31) + 96;
            target[position2++] = recordId >> 5;
          } else
            target[position2++] = recordId;
        } else if (newRecord(transition, transition.__keys__ || Object.keys(object), newTransitions) === false) {
          return writePlainObject(object);
        }
        for (let key in object)
          if (typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key)) {
            pack2(object[key]);
          }
      };
      const checkUseRecords = typeof this.useRecords == "function" && this.useRecords;
      const writeObject = checkUseRecords ? (object) => {
        checkUseRecords(object) ? writeRecord(object) : writePlainObject(object);
      } : writeRecord;
      const writeStruct = (object) => {
        let newPosition = packr._writeStruct(object, target, start, position2, structures, makeRoom, (value, newPosition2, notifySharedUpdate) => {
          if (notifySharedUpdate)
            return hasSharedUpdate = true;
          position2 = newPosition2;
          let startTarget = target;
          pack2(value);
          resetStructures();
          if (startTarget !== target) {
            return { position: position2, targetView, target };
          }
          return position2;
        });
        if (newPosition === 0)
          return writeObject(object);
        position2 = newPosition;
      };
      const makeRoom = (end) => {
        let newSize;
        if (end > 16777216) {
          if (end - start > MAX_BUFFER_SIZE)
            throw new Error("Packed buffer would be larger than maximum buffer size");
          newSize = Math.min(
            MAX_BUFFER_SIZE,
            Math.round(Math.max((end - start) * (end > 67108864 ? 1.25 : 2), 4194304) / 4096) * 4096
          );
        } else
          newSize = (Math.max(end - start << 2, target.length - 1) >> 12) + 1 << 12;
        let newBuffer = new ByteArrayAllocate(newSize);
        targetView = newBuffer.dataView || (newBuffer.dataView = new DataView(newBuffer.buffer, 0, newSize));
        end = Math.min(end, target.length);
        if (target.copy)
          target.copy(newBuffer, 0, start, end);
        else
          newBuffer.set(target.slice(start, end));
        position2 -= start;
        start = 0;
        safeEnd = newBuffer.length - 10;
        return target = newBuffer;
      };
      const newRecord = (transition, keys, newTransitions) => {
        let recordId = structures.nextId;
        if (!recordId)
          recordId = 64;
        if (recordId < sharedLimitId && (reentrantDepth && this.saveStructures || this.shouldShareStructure && !this.shouldShareStructure(keys))) {
          if (reentrantDepth && this.saveStructures && !(this.shouldShareStructure && !this.shouldShareStructure(keys)))
            (pendingNestedStructures || (pendingNestedStructures = [])).push(keys);
          if (!maxOwnStructures)
            return false;
          recordId = structures.nextOwnId;
          if (!(recordId < maxStructureId))
            recordId = sharedLimitId;
          structures.nextOwnId = recordId + 1;
        } else {
          if (recordId >= maxStructureId) {
            if (!maxOwnStructures)
              return false;
            recordId = sharedLimitId;
          }
          structures.nextId = recordId + 1;
        }
        let highByte = keys.highByte = recordId >= 96 && useTwoByteRecords ? recordId - 96 >> 5 : -1;
        transition[RECORD_SYMBOL] = recordId;
        transition.__keys__ = keys;
        structures[recordId - 64] = keys;
        if (recordId < sharedLimitId) {
          keys.isShared = true;
          structures.sharedLength = recordId - 63;
          hasSharedUpdate = true;
          if (highByte >= 0) {
            target[position2++] = (recordId & 31) + 96;
            target[position2++] = highByte;
          } else {
            target[position2++] = recordId;
          }
        } else {
          if (highByte >= 0) {
            target[position2++] = 213;
            target[position2++] = 114;
            target[position2++] = (recordId & 31) + 96;
            target[position2++] = highByte;
          } else {
            target[position2++] = 212;
            target[position2++] = 114;
            target[position2++] = recordId;
          }
          if (newTransitions)
            transitionsCount += serializationsSinceTransitionRebuild * newTransitions;
          if (recordIdsToRemove.length >= maxOwnStructures)
            recordIdsToRemove.shift()[RECORD_SYMBOL] = 0;
          recordIdsToRemove.push(transition);
          pack2(keys);
        }
      };
      const insertNewRecord = (transition, keys, insertionOffset, newTransitions) => {
        let mainTarget = target;
        let mainPosition = position2;
        let mainSafeEnd = safeEnd;
        let mainStart = start;
        target = keysTarget;
        position2 = 0;
        start = 0;
        if (!target)
          keysTarget = target = new ByteArrayAllocate(8192);
        safeEnd = target.length - 10;
        newRecord(transition, keys, newTransitions);
        keysTarget = target;
        let keysPosition = position2;
        target = mainTarget;
        position2 = mainPosition;
        safeEnd = mainSafeEnd;
        start = mainStart;
        if (keysPosition > 1) {
          let newEnd = position2 + keysPosition - 1;
          if (newEnd > safeEnd)
            makeRoom(newEnd);
          let insertionPosition = insertionOffset + start;
          target.copyWithin(insertionPosition + keysPosition, insertionPosition + 1, position2);
          target.set(keysTarget.slice(0, keysPosition), insertionPosition);
          position2 = newEnd;
        } else {
          target[insertionOffset + start] = keysTarget[0];
        }
      };
    }
    useBuffer(buffer) {
      target = buffer;
      target.dataView || (target.dataView = new DataView(target.buffer, target.byteOffset, target.byteLength));
      targetView = target.dataView;
      position2 = 0;
    }
    set position(value) {
      position2 = value;
    }
    get position() {
      return position2;
    }
    clearSharedData() {
      if (this.structures) {
        this.structures = [];
        this.lastNamedStructuresLength = 0;
      }
      if (this.typedStructs)
        this.typedStructs = [];
    }
  };
  var dateToJSON = Date.prototype.toJSON;
  extensionClasses = [Date, Set, Error, RegExp, ArrayBuffer, Object.getPrototypeOf(Uint8Array.prototype).constructor, DataView, C1Type];
  extensions = [{
    pack(date, allocateForWrite, pack2) {
      let seconds = date.getTime() / 1e3;
      if ((this.useTimestamp32 || date.getMilliseconds() === 0) && seconds >= 0 && seconds < 4294967296) {
        let { target: target3, targetView: targetView3, position: position5 } = allocateForWrite(6);
        target3[position5++] = 214;
        target3[position5++] = 255;
        targetView3.setUint32(position5, seconds);
      } else if (seconds > 0 && seconds < 17179869184) {
        let { target: target3, targetView: targetView3, position: position5 } = allocateForWrite(10);
        target3[position5++] = 215;
        target3[position5++] = 255;
        targetView3.setUint32(position5, date.getMilliseconds() * 4e6 + (seconds / 4294967296 >> 0));
        targetView3.setUint32(position5 + 4, seconds);
      } else if (isNaN(seconds)) {
        if (this.onInvalidDate) {
          allocateForWrite(0);
          return pack2(this.onInvalidDate());
        }
        let { target: target3, targetView: targetView3, position: position5 } = allocateForWrite(3);
        target3[position5++] = 212;
        target3[position5++] = 255;
        target3[position5++] = 255;
      } else {
        let { target: target3, targetView: targetView3, position: position5 } = allocateForWrite(15);
        target3[position5++] = 199;
        target3[position5++] = 12;
        target3[position5++] = 255;
        targetView3.setUint32(position5, date.getMilliseconds() * 1e6);
        targetView3.setBigInt64(position5 + 4, BigInt(Math.floor(seconds)));
      }
    }
  }, {
    pack(set, allocateForWrite, pack2) {
      if (this.setAsEmptyObject) {
        allocateForWrite(0);
        return pack2({});
      }
      let array = Array.from(set);
      let { target: target3, position: position5 } = allocateForWrite(this.moreTypes ? 3 : 0);
      if (this.moreTypes) {
        target3[position5++] = 212;
        target3[position5++] = 115;
        target3[position5++] = 0;
      }
      pack2(array);
    }
  }, {
    pack(error, allocateForWrite, pack2) {
      let { target: target3, position: position5 } = allocateForWrite(this.moreTypes ? 3 : 0);
      if (this.moreTypes) {
        target3[position5++] = 212;
        target3[position5++] = 101;
        target3[position5++] = 0;
      }
      let errorData = [error.name, error.message, error.cause];
      if (typeof AggregateError === "function" && error instanceof AggregateError) {
        errorData.push(error.errors);
      }
      pack2(errorData);
    }
  }, {
    pack(regex, allocateForWrite, pack2) {
      let { target: target3, position: position5 } = allocateForWrite(this.moreTypes ? 3 : 0);
      if (this.moreTypes) {
        target3[position5++] = 212;
        target3[position5++] = 120;
        target3[position5++] = 0;
      }
      pack2([regex.source, regex.flags]);
    }
  }, {
    pack(arrayBuffer, allocateForWrite) {
      if (this.moreTypes)
        writeExtBuffer(arrayBuffer, 16, allocateForWrite);
      else
        writeBuffer(arrayBuffer, allocateForWrite);
    }
  }, {
    pack(typedArray, allocateForWrite) {
      let constructor = typedArray.constructor;
      if (constructor !== ByteArray && this.moreTypes)
        writeExtBuffer(typedArray, typedArrays.indexOf(constructor.name), allocateForWrite);
      else
        writeBuffer(typedArray, allocateForWrite);
    }
  }, {
    pack(arrayBuffer, allocateForWrite) {
      if (this.moreTypes)
        writeExtBuffer(arrayBuffer, 17, allocateForWrite);
      else
        writeBuffer(arrayBuffer, allocateForWrite);
    }
  }, {
    pack(c1, allocateForWrite) {
      let { target: target3, position: position5 } = allocateForWrite(1);
      target3[position5] = 193;
    }
  }];
  var builtInExtensionCount = extensions.length;
  function writeExtBuffer(typedArray, type, allocateForWrite, encode3) {
    let length = typedArray.byteLength;
    if (length + 1 < 256) {
      var { target: target3, position: position5 } = allocateForWrite(4 + length);
      target3[position5++] = 199;
      target3[position5++] = length + 1;
    } else if (length + 1 < 65536) {
      var { target: target3, position: position5 } = allocateForWrite(5 + length);
      target3[position5++] = 200;
      target3[position5++] = length + 1 >> 8;
      target3[position5++] = length + 1 & 255;
    } else {
      var { target: target3, position: position5, targetView: targetView3 } = allocateForWrite(7 + length);
      target3[position5++] = 201;
      targetView3.setUint32(position5, length + 1);
      position5 += 4;
    }
    target3[position5++] = 116;
    target3[position5++] = type;
    if (!typedArray.buffer) typedArray = new Uint8Array(typedArray);
    target3.set(new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength), position5);
  }
  function writeBuffer(buffer, allocateForWrite) {
    if (buffer.BYTES_PER_ELEMENT !== 1)
      buffer = buffer.buffer ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength) : new Uint8Array(buffer);
    let length = buffer.byteLength;
    var target3, position5;
    if (length < 256) {
      var { target: target3, position: position5 } = allocateForWrite(length + 2);
      target3[position5++] = 196;
      target3[position5++] = length;
    } else if (length < 65536) {
      var { target: target3, position: position5 } = allocateForWrite(length + 3);
      target3[position5++] = 197;
      target3[position5++] = length >> 8;
      target3[position5++] = length & 255;
    } else {
      var { target: target3, position: position5, targetView: targetView3 } = allocateForWrite(length + 5);
      target3[position5++] = 198;
      targetView3.setUint32(position5, length);
      position5 += 4;
    }
    target3.set(buffer, position5);
  }
  function writeExtensionData(result, target3, position5, type) {
    let length = result.length;
    switch (length) {
      case 1:
        target3[position5++] = 212;
        break;
      case 2:
        target3[position5++] = 213;
        break;
      case 4:
        target3[position5++] = 214;
        break;
      case 8:
        target3[position5++] = 215;
        break;
      case 16:
        target3[position5++] = 216;
        break;
      default:
        if (length < 256) {
          target3[position5++] = 199;
          target3[position5++] = length;
        } else if (length < 65536) {
          target3[position5++] = 200;
          target3[position5++] = length >> 8;
          target3[position5++] = length & 255;
        } else {
          target3[position5++] = 201;
          target3[position5++] = length >> 24;
          target3[position5++] = length >> 16 & 255;
          target3[position5++] = length >> 8 & 255;
          target3[position5++] = length & 255;
        }
    }
    target3[position5++] = type;
    target3.set(result, position5);
    position5 += length;
    return position5;
  }
  function insertIds(serialized, idsToInsert) {
    let nextId;
    let distanceToMove = idsToInsert.length * 6;
    let lastEnd = serialized.length - distanceToMove;
    while (nextId = idsToInsert.pop()) {
      let offset = nextId.offset;
      let id = nextId.id;
      serialized.copyWithin(offset + distanceToMove, offset, lastEnd);
      distanceToMove -= 6;
      let position5 = offset + distanceToMove;
      serialized[position5++] = 214;
      serialized[position5++] = 105;
      serialized[position5++] = id >> 24;
      serialized[position5++] = id >> 16 & 255;
      serialized[position5++] = id >> 8 & 255;
      serialized[position5++] = id & 255;
      lastEnd = offset;
    }
    return serialized;
  }
  function writeBundles(start, pack2, incrementPosition) {
    if (bundledStrings2.length > 0) {
      targetView.setUint32(bundledStrings2.position + start, position2 + incrementPosition - bundledStrings2.position - start);
      bundledStrings2.stringsPosition = position2 - start;
      let writeStrings = bundledStrings2;
      bundledStrings2 = null;
      pack2(writeStrings[0]);
      pack2(writeStrings[1]);
    }
  }
  function prepareStructures(structures, packr) {
    structures.isCompatible = (existingStructures) => {
      let compatible = !existingStructures || (packr.lastNamedStructuresLength || 0) === existingStructures.length;
      if (!compatible)
        packr._mergeStructures(existingStructures);
      return compatible;
    };
    return structures;
  }
  Packr.SUPPORTS_STRUCT_HOOKS = true;
  var defaultPackr = new Packr({ useRecords: false });
  var pack = defaultPackr.pack;
  var encode = defaultPackr.pack;
  var { NEVER, ALWAYS, DECIMAL_ROUND, DECIMAL_FIT } = FLOAT32_OPTIONS;
  var REUSE_BUFFER_MODE = 512;
  var RESET_BUFFER_MODE = 1024;
  var RESERVE_START_SPACE = 2048;

  // node_modules/cbor-x/decode.js
  var decoder2;
  try {
    decoder2 = new TextDecoder();
  } catch (error) {
  }
  var src2;
  var srcEnd2;
  var position3 = 0;
  var EMPTY_ARRAY2 = [];
  var LEGACY_RECORD_INLINE_ID = 105;
  var RECORD_DEFINITIONS_ID = 57342;
  var RECORD_INLINE_ID = 57343;
  var BUNDLED_STRINGS_ID = 57337;
  var PACKED_REFERENCE_TAG_ID = 6;
  var maxArraySize = 11281e4;
  var maxMapSize = 1681e4;
  var maxObjectSize = 1671e4;
  var objectSizeLimit = maxObjectSize;
  var strings2 = EMPTY_ARRAY2;
  var stringPosition2 = 0;
  var currentDecoder = {};
  var currentStructures2;
  var srcString2;
  var srcStringStart2 = 0;
  var srcStringEnd2 = 0;
  var bundledStrings3;
  var referenceMap2;
  var currentExtensions2 = [];
  var currentExtensionRanges = [];
  var packedValues;
  var dataView2;
  var restoreMapsAsObject;
  var defaultOptions2 = {
    useRecords: false,
    mapsAsObjects: true
  };
  var sequentialMode2 = false;
  var inlineObjectReadThreshold2 = 2;
  try {
    new Function("");
  } catch (error) {
    inlineObjectReadThreshold2 = Infinity;
  }
  var Decoder3 = class _Decoder {
    constructor(options) {
      if (options) {
        if ((options.keyMap || options._keyMap) && !options.useRecords) {
          options.useRecords = false;
          options.mapsAsObjects = true;
        }
        if (options.useRecords === false && options.mapsAsObjects === void 0)
          options.mapsAsObjects = true;
        if (options.getStructures)
          options.getShared = options.getStructures;
        if (options.getShared && !options.structures)
          (options.structures = []).uninitialized = true;
        if (options.keyMap) {
          this.mapKey = /* @__PURE__ */ new Map();
          for (let [k, v] of Object.entries(options.keyMap)) this.mapKey.set(v, k);
        }
      }
      Object.assign(this, options);
    }
    /*
    decodeKey(key) {
    	return this.keyMap
    		? Object.keys(this.keyMap)[Object.values(this.keyMap).indexOf(key)] || key
    		: key
    }
    */
    decodeKey(key) {
      return this.keyMap ? this.mapKey.get(key) || key : key;
    }
    encodeKey(key) {
      return this.keyMap && this.keyMap.hasOwnProperty(key) ? this.keyMap[key] : key;
    }
    encodeKeys(rec) {
      if (!this._keyMap) return rec;
      let map = /* @__PURE__ */ new Map();
      for (let [k, v] of Object.entries(rec)) map.set(this._keyMap.hasOwnProperty(k) ? this._keyMap[k] : k, v);
      return map;
    }
    decodeKeys(map) {
      if (!this._keyMap || map.constructor.name != "Map") return map;
      if (!this._mapKey) {
        this._mapKey = /* @__PURE__ */ new Map();
        for (let [k, v] of Object.entries(this._keyMap)) this._mapKey.set(v, k);
      }
      let res = {};
      map.forEach((v, k) => res[safeKey(this._mapKey.has(k) ? this._mapKey.get(k) : k)] = v);
      return res;
    }
    mapDecode(source, end) {
      let res = this.decode(source);
      if (this._keyMap) {
        switch (res.constructor.name) {
          case "Array":
            return res.map((r) => this.decodeKeys(r));
        }
      }
      return res;
    }
    decode(source, end) {
      if (src2) {
        return saveState2(() => {
          clearSource2();
          return this ? this.decode(source, end) : _Decoder.prototype.decode.call(defaultOptions2, source, end);
        });
      }
      srcEnd2 = end > -1 && end < source.length ? end : source.length;
      position3 = 0;
      stringPosition2 = 0;
      srcStringEnd2 = 0;
      srcString2 = null;
      strings2 = EMPTY_ARRAY2;
      bundledStrings3 = null;
      src2 = source;
      try {
        dataView2 = source.dataView || (source.dataView = new DataView(source.buffer, source.byteOffset, source.byteLength));
      } catch (error) {
        src2 = null;
        if (source instanceof Uint8Array)
          throw error;
        throw new Error("Source must be a Uint8Array or Buffer but was a " + (source && typeof source == "object" ? source.constructor.name : typeof source));
      }
      if (this instanceof _Decoder) {
        currentDecoder = this;
        packedValues = this.sharedValues && (this.pack ? new Array(this.maxPrivatePackedValues || 16).concat(this.sharedValues) : this.sharedValues);
        if (this.structures) {
          currentStructures2 = this.structures;
          return checkedRead2();
        } else if (!currentStructures2 || currentStructures2.length > 0) {
          currentStructures2 = [];
        }
      } else {
        currentDecoder = defaultOptions2;
        if (!currentStructures2 || currentStructures2.length > 0)
          currentStructures2 = [];
        packedValues = null;
      }
      return checkedRead2();
    }
    decodeMultiple(source, forEach) {
      if (src2) {
        return saveState2(() => {
          clearSource2();
          return this ? this.decodeMultiple(source, forEach) : defaultDecoder.decodeMultiple(source, forEach);
        });
      }
      let values, lastPosition = 0;
      try {
        let size = source.length;
        sequentialMode2 = true;
        let value = this ? this.decode(source, size) : defaultDecoder.decode(source, size);
        if (forEach) {
          let end = position3;
          if (forEach(value) === false) {
            return;
          }
          while (end < size) {
            lastPosition = end;
            value = checkedRead2();
            end = position3;
            if (forEach(value) === false) {
              return;
            }
          }
        } else {
          values = [value];
          while (position3 < size) {
            lastPosition = position3;
            values.push(checkedRead2());
          }
          return values;
        }
      } catch (error) {
        if (error && (typeof error == "object" || typeof error == "function")) {
          error.lastPosition = lastPosition;
          error.values = values;
        }
        throw error;
      } finally {
        sequentialMode2 = false;
        clearSource2();
      }
    }
  };
  var nestedDecodeErrors = /* @__PURE__ */ new WeakSet();
  var arrayAllocationBudget2;
  function checkedRead2() {
    try {
      arrayAllocationBudget2 = srcEnd2 - position3;
      let result = read2();
      if (bundledStrings3) {
        if (position3 >= bundledStrings3.postBundlePosition)
          throw new Error("Unexpected bundle position");
        position3 = bundledStrings3.postBundlePosition;
        bundledStrings3 = null;
      }
      if (position3 == srcEnd2) {
        currentStructures2 = null;
        src2 = null;
        if (referenceMap2)
          referenceMap2 = null;
      } else if (position3 > srcEnd2) {
        let error = new Error("Unexpected end of CBOR data");
        error.incomplete = true;
        throw error;
      } else if (!sequentialMode2) {
        throw new Error("Data read, but end of buffer not reached");
      }
      return result;
    } catch (error) {
      clearSource2();
      if (nestedDecodeErrors.has(error)) {
        if (error.incomplete)
          error.incomplete = false;
      } else if (error instanceof RangeError && position3 + 8 > srcEnd2 || error && typeof error.message == "string" && error.message.startsWith("Unexpected end of buffer")) {
        error.incomplete = true;
      }
      throw error;
    }
  }
  function readBreak() {
    if (position3 < srcEnd2 && src2[position3] === 255) {
      position3++;
      return true;
    }
    return false;
  }
  function endOfCBORError(neededEnd) {
    let error = new Error("Unexpected end of CBOR data");
    error.incomplete = true;
    if (neededEnd)
      error.neededEnd = neededEnd;
    return error;
  }
  function read2() {
    if (!(position3 < srcEnd2)) throw endOfCBORError();
    let token = src2[position3++];
    let majorType = token >> 5;
    token = token & 31;
    if (token > 23) {
      switch (token) {
        case 24:
          if (position3 >= srcEnd2) throw endOfCBORError();
          token = src2[position3++];
          break;
        case 25:
          if (majorType == 7) {
            return getFloat16();
          }
          token = dataView2.getUint16(position3);
          position3 += 2;
          break;
        case 26:
          if (majorType == 7) {
            let value = dataView2.getFloat32(position3);
            if (currentDecoder.useFloat32 > 2) {
              let multiplier = mult102[(src2[position3] & 127) << 1 | src2[position3 + 1] >> 7];
              position3 += 4;
              return (multiplier * value + (value > 0 ? 0.5 : -0.5) >> 0) / multiplier;
            }
            position3 += 4;
            return value;
          }
          token = dataView2.getUint32(position3);
          position3 += 4;
          if (majorType === 1) return -1 - token;
          break;
        case 27:
          if (majorType == 7) {
            let value = dataView2.getFloat64(position3);
            position3 += 8;
            return value;
          }
          if (majorType > 1) {
            if (dataView2.getUint32(position3) > 0)
              throw new Error("JavaScript does not support arrays, maps, or strings with length over 4294967295");
            token = dataView2.getUint32(position3 + 4);
          } else if (currentDecoder.int64AsNumber) {
            token = dataView2.getUint32(position3) * 4294967296;
            token += dataView2.getUint32(position3 + 4);
            position3 += 8;
            if (majorType === 1) return -1 - token;
            break;
          } else token = dataView2.getBigUint64(position3);
          position3 += 8;
          break;
        case 31:
          switch (majorType) {
            case 2:
            // byte string
            case 3:
              throw new Error("Indefinite length not supported for byte or text strings");
            case 4:
              let array = [];
              let i = 0;
              while (!readBreak()) {
                if (i >= maxArraySize) throw new Error(`Array length exceeds ${maxArraySize}`);
                array[i++] = read2();
              }
              return majorType == 4 ? array : majorType == 3 ? array.join("") : Buffer.concat(array);
            case 5:
              let key;
              if (currentDecoder.mapsAsObjects) {
                let object = {};
                let i2 = 0;
                if (currentDecoder.keyMap) {
                  while (!readBreak()) {
                    key = read2();
                    if (i2++ >= objectSizeLimit) throw new Error(`Property count exceeds ${objectSizeLimit}`);
                    object[safeKey(currentDecoder.decodeKey(key))] = read2();
                  }
                } else {
                  while (!readBreak()) {
                    key = read2();
                    if (i2++ >= objectSizeLimit) throw new Error(`Property count exceeds ${objectSizeLimit}`);
                    object[safeKey(key)] = read2();
                  }
                }
                return object;
              } else {
                if (restoreMapsAsObject) {
                  currentDecoder.mapsAsObjects = true;
                  restoreMapsAsObject = false;
                }
                let map = /* @__PURE__ */ new Map();
                if (currentDecoder.keyMap) {
                  let i2 = 0;
                  while (!readBreak()) {
                    key = read2();
                    if (i2++ >= maxMapSize) {
                      throw new Error(`Map size exceeds ${maxMapSize}`);
                    }
                    map.set(currentDecoder.decodeKey(key), read2());
                  }
                } else {
                  let i2 = 0;
                  while (!readBreak()) {
                    key = read2();
                    if (i2++ >= maxMapSize) {
                      throw new Error(`Map size exceeds ${maxMapSize}`);
                    }
                    map.set(key, read2());
                  }
                }
                return map;
              }
            case 7:
              throw new Error("Unexpected break stop code outside of an indefinite-length item");
            default:
              throw new Error("Invalid major type for indefinite length " + majorType);
          }
        default:
          throw new Error("Unknown token " + token);
      }
    }
    switch (majorType) {
      case 0:
        return token;
      case 1:
        return ~token;
      case 2:
        if (token > srcEnd2 - position3) throw endOfCBORError(position3 + token);
        return readBin2(token);
      case 3:
        if (srcStringEnd2 >= position3) {
          return srcString2.slice(position3 - srcStringStart2, (position3 += token) - srcStringStart2);
        }
        if (token > srcEnd2 - position3) throw endOfCBORError(position3 + token);
        if (srcStringEnd2 == 0 && srcEnd2 < 140 && token < 32) {
          let string = token < 16 ? shortStringInJS2(token) : longStringInJS2(token);
          if (string != null)
            return string;
        }
        return readFixedString2(token);
      case 4:
        if (token > maxArraySize) throw new Error(`Array length exceeds ${maxArraySize}`);
        if (token > srcEnd2 - position3 || (arrayAllocationBudget2 -= token) < 0) throw endOfCBORError(position3 + token);
        let array = new Array(token);
        for (let i = 0; i < token; i++) array[i] = read2();
        return array;
      case 5:
        if (currentDecoder.mapsAsObjects) {
          if (token > objectSizeLimit) throw new Error(`Property count exceeds ${objectSizeLimit}`);
          if (token > (srcEnd2 - position3) / 2) throw endOfCBORError(position3 + 2 * token);
          let object = {};
          if (currentDecoder.keyMap) for (let i = 0; i < token; i++) object[safeKey(currentDecoder.decodeKey(read2()))] = read2();
          else for (let i = 0; i < token; i++) object[safeKey(read2())] = read2();
          return object;
        } else {
          if (restoreMapsAsObject) {
            currentDecoder.mapsAsObjects = true;
            restoreMapsAsObject = false;
          }
          if (token > maxMapSize) throw new Error(`Map size exceeds ${maxMapSize}`);
          if (token > (srcEnd2 - position3) / 2) throw endOfCBORError(position3 + 2 * token);
          let map = /* @__PURE__ */ new Map();
          if (currentDecoder.keyMap) for (let i = 0; i < token; i++) map.set(currentDecoder.decodeKey(read2()), read2());
          else for (let i = 0; i < token; i++) map.set(read2(), read2());
          return map;
        }
      case 6:
        if (token >= BUNDLED_STRINGS_ID) {
          let structure = currentStructures2[token & 8191];
          if (structure) {
            if (!structure.read) structure.read = createStructureReader2(structure);
            return structure.read();
          }
          if (token < 65536) {
            if (token == RECORD_INLINE_ID) {
              let length = readJustLength();
              let id = read2();
              let structure2 = read2();
              recordDefinition2(id, structure2);
              let object = {};
              if (currentDecoder.keyMap) for (let i = 2; i < length; i++) {
                let key = currentDecoder.decodeKey(structure2[i - 2]);
                object[safeKey(key)] = read2();
              }
              else for (let i = 2; i < length; i++) {
                let key = structure2[i - 2];
                object[safeKey(key)] = read2();
              }
              return object;
            } else if (token == RECORD_DEFINITIONS_ID) {
              let length = readJustLength();
              let id = read2();
              for (let i = 2; i < length; i++) {
                recordDefinition2(id++, read2());
              }
              return read2();
            } else if (token == BUNDLED_STRINGS_ID) {
              return readBundleExt();
            }
            if (currentDecoder.getShared) {
              loadShared();
              structure = currentStructures2[token & 8191];
              if (structure) {
                if (!structure.read)
                  structure.read = createStructureReader2(structure);
                return structure.read();
              }
            }
          }
        }
        let extension = currentExtensions2[token];
        if (extension) {
          if (extension.handlesRead)
            return extension(read2);
          else
            return extension(read2());
        } else {
          let input = read2();
          for (let i = 0; i < currentExtensionRanges.length; i++) {
            let value = currentExtensionRanges[i](token, input);
            if (value !== void 0)
              return value;
          }
          return new Tag(input, token);
        }
      case 7:
        switch (token) {
          case 20:
            return false;
          case 21:
            return true;
          case 22:
            return null;
          case 23:
            return;
          // undefined
          case 31:
          default:
            let packedValue = (packedValues || getPackedValues())[token];
            if (packedValue !== void 0)
              return packedValue;
            throw new Error("Unknown token " + token);
        }
      default:
        if (isNaN(token)) throw endOfCBORError();
        throw new Error("Unknown CBOR token " + token);
    }
  }
  var validName2 = /^[a-zA-Z_$][a-zA-Z\d_$]*$/;
  function createStructureReader2(structure) {
    if (!structure) throw new Error("Structure is required in record definition");
    function readObject() {
      let length = src2[position3++];
      length = length & 31;
      if (length > 23) {
        switch (length) {
          case 24:
            length = src2[position3++];
            break;
          case 25:
            length = dataView2.getUint16(position3);
            position3 += 2;
            break;
          case 26:
            length = dataView2.getUint32(position3);
            position3 += 4;
            break;
          default:
            throw new Error("Expected array header, but got " + src2[position3 - 1]);
        }
      }
      let compiledReader = this.compiledReader;
      while (compiledReader) {
        if (compiledReader.propertyCount === length)
          return compiledReader(read2);
        compiledReader = compiledReader.next;
      }
      if (this.slowReads++ >= inlineObjectReadThreshold2) {
        let array = this.length == length ? this : this.slice(0, length);
        compiledReader = currentDecoder.keyMap ? new Function("r", "return {" + array.map((k) => currentDecoder.decodeKey(k)).map((k) => validName2.test(k) ? safeKey(k) + ":r()" : "[" + JSON.stringify(k) + "]:r()").join(",") + "}") : new Function("r", "return {" + array.map((key) => validName2.test(key) ? safeKey(key) + ":r()" : "[" + JSON.stringify(key) + "]:r()").join(",") + "}");
        if (this.compiledReader)
          compiledReader.next = this.compiledReader;
        compiledReader.propertyCount = length;
        this.compiledReader = compiledReader;
        return compiledReader(read2);
      }
      let object = {};
      if (currentDecoder.keyMap) for (let i = 0; i < length; i++) object[safeKey(currentDecoder.decodeKey(this[i]))] = read2();
      else for (let i = 0; i < length; i++) {
        object[safeKey(this[i])] = read2();
      }
      return object;
    }
    structure.slowReads = 0;
    return readObject;
  }
  function safeKey(key) {
    if (typeof key === "string") return key === "__proto__" ? "__proto_" : key;
    if (typeof key === "number" || typeof key === "boolean" || typeof key === "bigint") return key.toString();
    if (key == null) return key + "";
    throw new Error("Invalid property name type " + typeof key);
  }
  var readFixedString2 = readStringJS2;
  var isNativeAccelerationEnabled2 = false;
  function readStringJS2(length) {
    let result;
    if (length < 16) {
      if (result = shortStringInJS2(length))
        return result;
    }
    if (length > 64 && decoder2)
      return decoder2.decode(src2.subarray(position3, position3 += length));
    const end = position3 + length;
    const units = [];
    result = "";
    while (position3 < end) {
      const byte1 = src2[position3++];
      if ((byte1 & 128) === 0) {
        units.push(byte1);
      } else if ((byte1 & 224) === 192) {
        if (byte1 < 194 || position3 >= end || (src2[position3] & 192) !== 128) {
          units.push(65533);
        } else {
          const byte2 = src2[position3++] & 63;
          units.push((byte1 & 31) << 6 | byte2);
        }
      } else if ((byte1 & 240) === 224) {
        const byte2 = position3 < end ? src2[position3] : 0;
        if (position3 >= end || (byte2 & 192) !== 128 || byte1 === 224 && byte2 < 160 || byte1 === 237 && byte2 >= 160) {
          units.push(65533);
        } else {
          position3++;
          if (position3 >= end || (src2[position3] & 192) !== 128) {
            units.push(65533);
          } else {
            const byte3 = src2[position3++] & 63;
            units.push((byte1 & 31) << 12 | (byte2 & 63) << 6 | byte3);
          }
        }
      } else if ((byte1 & 248) === 240) {
        const byte2 = position3 < end ? src2[position3] : 0;
        if (byte1 > 244 || position3 >= end || (byte2 & 192) !== 128 || byte1 === 240 && byte2 < 144 || byte1 === 244 && byte2 >= 144) {
          units.push(65533);
        } else {
          position3++;
          if (position3 >= end || (src2[position3] & 192) !== 128) {
            units.push(65533);
          } else {
            const byte3 = src2[position3++] & 63;
            if (position3 >= end || (src2[position3] & 192) !== 128) {
              units.push(65533);
            } else {
              const byte4 = src2[position3++] & 63;
              let unit = (byte1 & 7) << 18 | (byte2 & 63) << 12 | byte3 << 6 | byte4;
              unit -= 65536;
              units.push(unit >>> 10 & 1023 | 55296);
              units.push(56320 | unit & 1023);
            }
          }
        }
      } else {
        units.push(65533);
      }
      if (units.length >= 4096) {
        result += fromCharCode2.apply(String, units);
        units.length = 0;
      }
    }
    if (units.length > 0) {
      result += fromCharCode2.apply(String, units);
    }
    return result;
  }
  var fromCharCode2 = String.fromCharCode;
  function longStringInJS2(length) {
    let start = position3;
    let bytes = new Array(length);
    for (let i = 0; i < length; i++) {
      const byte = src2[position3++];
      if ((byte & 128) > 0) {
        position3 = start;
        return;
      }
      bytes[i] = byte;
    }
    return fromCharCode2.apply(String, bytes);
  }
  function shortStringInJS2(length) {
    if (length < 4) {
      if (length < 2) {
        if (length === 0)
          return "";
        else {
          let a = src2[position3++];
          if ((a & 128) > 1) {
            position3 -= 1;
            return;
          }
          return fromCharCode2(a);
        }
      } else {
        let a = src2[position3++];
        let b = src2[position3++];
        if ((a & 128) > 0 || (b & 128) > 0) {
          position3 -= 2;
          return;
        }
        if (length < 3)
          return fromCharCode2(a, b);
        let c = src2[position3++];
        if ((c & 128) > 0) {
          position3 -= 3;
          return;
        }
        return fromCharCode2(a, b, c);
      }
    } else {
      let a = src2[position3++];
      let b = src2[position3++];
      let c = src2[position3++];
      let d = src2[position3++];
      if ((a & 128) > 0 || (b & 128) > 0 || (c & 128) > 0 || (d & 128) > 0) {
        position3 -= 4;
        return;
      }
      if (length < 6) {
        if (length === 4)
          return fromCharCode2(a, b, c, d);
        else {
          let e = src2[position3++];
          if ((e & 128) > 0) {
            position3 -= 5;
            return;
          }
          return fromCharCode2(a, b, c, d, e);
        }
      } else if (length < 8) {
        let e = src2[position3++];
        let f = src2[position3++];
        if ((e & 128) > 0 || (f & 128) > 0) {
          position3 -= 6;
          return;
        }
        if (length < 7)
          return fromCharCode2(a, b, c, d, e, f);
        let g = src2[position3++];
        if ((g & 128) > 0) {
          position3 -= 7;
          return;
        }
        return fromCharCode2(a, b, c, d, e, f, g);
      } else {
        let e = src2[position3++];
        let f = src2[position3++];
        let g = src2[position3++];
        let h = src2[position3++];
        if ((e & 128) > 0 || (f & 128) > 0 || (g & 128) > 0 || (h & 128) > 0) {
          position3 -= 8;
          return;
        }
        if (length < 10) {
          if (length === 8)
            return fromCharCode2(a, b, c, d, e, f, g, h);
          else {
            let i = src2[position3++];
            if ((i & 128) > 0) {
              position3 -= 9;
              return;
            }
            return fromCharCode2(a, b, c, d, e, f, g, h, i);
          }
        } else if (length < 12) {
          let i = src2[position3++];
          let j = src2[position3++];
          if ((i & 128) > 0 || (j & 128) > 0) {
            position3 -= 10;
            return;
          }
          if (length < 11)
            return fromCharCode2(a, b, c, d, e, f, g, h, i, j);
          let k = src2[position3++];
          if ((k & 128) > 0) {
            position3 -= 11;
            return;
          }
          return fromCharCode2(a, b, c, d, e, f, g, h, i, j, k);
        } else {
          let i = src2[position3++];
          let j = src2[position3++];
          let k = src2[position3++];
          let l = src2[position3++];
          if ((i & 128) > 0 || (j & 128) > 0 || (k & 128) > 0 || (l & 128) > 0) {
            position3 -= 12;
            return;
          }
          if (length < 14) {
            if (length === 12)
              return fromCharCode2(a, b, c, d, e, f, g, h, i, j, k, l);
            else {
              let m = src2[position3++];
              if ((m & 128) > 0) {
                position3 -= 13;
                return;
              }
              return fromCharCode2(a, b, c, d, e, f, g, h, i, j, k, l, m);
            }
          } else {
            let m = src2[position3++];
            let n = src2[position3++];
            if ((m & 128) > 0 || (n & 128) > 0) {
              position3 -= 14;
              return;
            }
            if (length < 15)
              return fromCharCode2(a, b, c, d, e, f, g, h, i, j, k, l, m, n);
            let o = src2[position3++];
            if ((o & 128) > 0) {
              position3 -= 15;
              return;
            }
            return fromCharCode2(a, b, c, d, e, f, g, h, i, j, k, l, m, n, o);
          }
        }
      }
    }
  }
  function readBin2(length) {
    return currentDecoder.copyBuffers ? (
      // specifically use the copying slice (not the node one)
      Uint8Array.prototype.slice.call(src2, position3, position3 += length)
    ) : src2.subarray(position3, position3 += length);
  }
  var f32Array2 = new Float32Array(1);
  var u8Array2 = new Uint8Array(f32Array2.buffer, 0, 4);
  function getFloat16() {
    let byte0 = src2[position3++];
    let byte1 = src2[position3++];
    let exponent = (byte0 & 127) >> 2;
    if (exponent === 31) {
      if (byte1 || byte0 & 3)
        return NaN;
      return byte0 & 128 ? -Infinity : Infinity;
    }
    if (exponent === 0) {
      let abs = ((byte0 & 3) << 8 | byte1) / (1 << 24);
      return byte0 & 128 ? -abs : abs;
    }
    u8Array2[3] = byte0 & 128 | // sign bit
    (exponent >> 1) + 56;
    u8Array2[2] = (byte0 & 7) << 5 | // last exponent bit and first two mantissa bits
    byte1 >> 3;
    u8Array2[1] = byte1 << 5;
    u8Array2[0] = 0;
    return f32Array2[0];
  }
  var keyCache2 = new Array(4096);
  var Tag = class {
    constructor(value, tag) {
      this.value = value;
      this.tag = tag;
    }
  };
  currentExtensions2[0] = (dateString) => {
    return new Date(dateString);
  };
  currentExtensions2[1] = (epochSec) => {
    return new Date(Math.round(epochSec * 1e3));
  };
  currentExtensions2[2] = (buffer) => {
    let value = BigInt(0);
    for (let i = 0, l = buffer.byteLength; i < l; i++) {
      value = BigInt(buffer[i]) + (value << BigInt(8));
    }
    return value;
  };
  currentExtensions2[3] = (buffer) => {
    return BigInt(-1) - currentExtensions2[2](buffer);
  };
  currentExtensions2[4] = (fraction) => {
    return +(fraction[1] + "e" + fraction[0]);
  };
  currentExtensions2[5] = (fraction) => {
    return fraction[1] * Math.exp(fraction[0] * Math.log(2));
  };
  var recordDefinition2 = (id, structure) => {
    id = id - 57344;
    let existingStructure = currentStructures2[id];
    if (existingStructure && existingStructure.isShared) {
      (currentStructures2.restoreStructures || (currentStructures2.restoreStructures = []))[id] = existingStructure;
    }
    currentStructures2[id] = structure;
    structure.read = createStructureReader2(structure);
  };
  currentExtensions2[LEGACY_RECORD_INLINE_ID] = (data) => {
    let length = data.length;
    let structure = data[1];
    recordDefinition2(data[0], structure);
    let object = {};
    for (let i = 2; i < length; i++) {
      let key = structure[i - 2];
      object[safeKey(key)] = data[i];
    }
    return object;
  };
  var legacyRecordDefinition = currentExtensions2[LEGACY_RECORD_INLINE_ID];
  currentExtensions2[14] = (value) => {
    if (bundledStrings3)
      return bundledStrings3[0].slice(bundledStrings3.position0, bundledStrings3.position0 += value);
    return new Tag(value, 14);
  };
  currentExtensions2[15] = (value) => {
    if (bundledStrings3)
      return bundledStrings3[1].slice(bundledStrings3.position1, bundledStrings3.position1 += value);
    return new Tag(value, 15);
  };
  var glbl2 = { Error, RegExp };
  currentExtensions2[27] = (data) => {
    return (glbl2[data[0]] || Error)(data[1], data[2]);
  };
  var packedTable = (read3) => {
    if (!(position3 < srcEnd2)) throw endOfCBORError();
    if (src2[position3++] != 132)
      throw new Error("Packed values structure must be followed by a 4 element array");
    let newPackedValues = read3();
    if (!Array.isArray(newPackedValues) || !newPackedValues.length)
      throw new Error("Packed values structure must be followed by a 4 element array");
    packedValues = packedValues ? newPackedValues.concat(packedValues.slice(newPackedValues.length)) : newPackedValues;
    packedValues.prefixes = read3();
    packedValues.suffixes = read3();
    return read3();
  };
  packedTable.handlesRead = true;
  currentExtensions2[51] = packedTable;
  currentExtensions2[PACKED_REFERENCE_TAG_ID] = (data) => {
    if (!packedValues) {
      if (currentDecoder.getShared)
        loadShared();
      else
        return new Tag(data, PACKED_REFERENCE_TAG_ID);
    }
    if (typeof data == "number")
      return packedValues[16 + (data >= 0 ? 2 * data : -2 * data - 1)];
    throw new Error("No support for non-integer packed references yet");
  };
  currentExtensions2[28] = (read3) => {
    if (!referenceMap2) {
      referenceMap2 = /* @__PURE__ */ new Map();
      referenceMap2.id = 0;
    }
    let id = referenceMap2.id++;
    let startingPosition = position3;
    let token = src2[position3];
    let target3;
    if (token >> 5 == 4)
      target3 = [];
    else
      target3 = {};
    let refEntry = { target: target3 };
    referenceMap2.set(id, refEntry);
    let targetProperties = read3();
    if (refEntry.used) {
      if (Object.getPrototypeOf(target3) !== Object.getPrototypeOf(targetProperties)) {
        position3 = startingPosition;
        target3 = targetProperties;
        referenceMap2.set(id, { target: target3 });
        targetProperties = read3();
      }
      return Object.assign(target3, targetProperties);
    }
    refEntry.target = targetProperties;
    return targetProperties;
  };
  currentExtensions2[28].handlesRead = true;
  currentExtensions2[29] = (id) => {
    let refEntry = referenceMap2.get(id);
    refEntry.used = true;
    return refEntry.target;
  };
  currentExtensions2[258] = (array) => new Set(array);
  (currentExtensions2[259] = (read3) => {
    let decoder3 = currentDecoder;
    if (decoder3.mapsAsObjects) {
      decoder3.mapsAsObjects = false;
      restoreMapsAsObject = true;
      try {
        return read3();
      } finally {
        if (restoreMapsAsObject) {
          decoder3.mapsAsObjects = true;
          restoreMapsAsObject = false;
        }
      }
    }
    return read3();
  }).handlesRead = true;
  function combine(a, b) {
    if (typeof a === "string")
      return a + b;
    if (a instanceof Array)
      return a.concat(b);
    return Object.assign({}, a, b);
  }
  function getPackedValues() {
    if (!packedValues) {
      if (currentDecoder.getShared)
        loadShared();
      else
        throw new Error("No packed values available");
    }
    return packedValues;
  }
  var SHARED_DATA_TAG_ID = 1399353956;
  currentExtensionRanges.push((tag, input) => {
    if (tag >= 225 && tag <= 255)
      return combine(getPackedValues().prefixes[tag - 224], input);
    if (tag >= 28704 && tag <= 32767)
      return combine(getPackedValues().prefixes[tag - 28672], input);
    if (tag >= 1879052288 && tag <= 2147483647)
      return combine(getPackedValues().prefixes[tag - 1879048192], input);
    if (tag >= 216 && tag <= 223)
      return combine(input, getPackedValues().suffixes[tag - 216]);
    if (tag >= 27647 && tag <= 28671)
      return combine(input, getPackedValues().suffixes[tag - 27639]);
    if (tag >= 1811940352 && tag <= 1879048191)
      return combine(input, getPackedValues().suffixes[tag - 1811939328]);
    if (tag == SHARED_DATA_TAG_ID) {
      return {
        packedValues,
        structures: currentStructures2.slice(0),
        version: input
      };
    }
    if (tag == 55799)
      return input;
  });
  var isLittleEndianMachine = new Uint8Array(new Uint16Array([1]).buffer)[0] == 1;
  var typedArrays2 = [
    Uint8Array,
    Uint8ClampedArray,
    Uint16Array,
    Uint32Array,
    typeof BigUint64Array == "undefined" ? { name: "BigUint64Array" } : BigUint64Array,
    Int8Array,
    Int16Array,
    Int32Array,
    typeof BigInt64Array == "undefined" ? { name: "BigInt64Array" } : BigInt64Array,
    Float32Array,
    Float64Array
  ];
  var typedArrayTags = [64, 68, 69, 70, 71, 72, 77, 78, 79, 85, 86];
  for (let i = 0; i < typedArrays2.length; i++) {
    registerTypedArray(typedArrays2[i], typedArrayTags[i]);
  }
  function registerTypedArray(TypedArray, tag) {
    let dvMethod = "get" + TypedArray.name.slice(0, -5);
    let bytesPerElement;
    if (typeof TypedArray === "function")
      bytesPerElement = TypedArray.BYTES_PER_ELEMENT;
    else
      TypedArray = null;
    for (let littleEndian = 0; littleEndian < 2; littleEndian++) {
      if (!littleEndian && bytesPerElement == 1)
        continue;
      let sizeShift = bytesPerElement == 2 ? 1 : bytesPerElement == 4 ? 2 : bytesPerElement == 8 ? 3 : 0;
      currentExtensions2[littleEndian ? tag : tag - 4] = bytesPerElement == 1 || littleEndian == isLittleEndianMachine ? (buffer) => {
        if (!TypedArray)
          throw new Error("Could not find typed array for code " + tag);
        if (!currentDecoder.copyBuffers) {
          if (bytesPerElement === 1 || bytesPerElement === 2 && !(buffer.byteOffset & 1) || bytesPerElement === 4 && !(buffer.byteOffset & 3) || bytesPerElement === 8 && !(buffer.byteOffset & 7))
            return new TypedArray(buffer.buffer, buffer.byteOffset, buffer.byteLength >> sizeShift);
        }
        return new TypedArray(Uint8Array.prototype.slice.call(buffer, 0).buffer);
      } : (buffer) => {
        if (!TypedArray)
          throw new Error("Could not find typed array for code " + tag);
        let dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
        let elements = buffer.length >> sizeShift;
        let ta = new TypedArray(elements);
        let method = dv[dvMethod];
        for (let i = 0; i < elements; i++) {
          ta[i] = method.call(dv, i << sizeShift, littleEndian);
        }
        return ta;
      };
    }
  }
  function readBundleExt() {
    let length = readJustLength();
    let bundlePosition = position3 + read2();
    for (let i = 2; i < length; i++) {
      let bundleLength = readJustLength();
      position3 += bundleLength;
    }
    let dataPosition = position3;
    position3 = bundlePosition;
    bundledStrings3 = [readStringJS2(readJustLength()), readStringJS2(readJustLength())];
    bundledStrings3.position0 = 0;
    bundledStrings3.position1 = 0;
    bundledStrings3.postBundlePosition = position3;
    position3 = dataPosition;
    return read2();
  }
  function readJustLength() {
    if (!(position3 < srcEnd2)) throw endOfCBORError();
    let token = src2[position3++] & 31;
    if (token > 23) {
      switch (token) {
        case 24:
          if (position3 >= srcEnd2) throw endOfCBORError();
          token = src2[position3++];
          break;
        case 25:
          if (position3 + 2 > srcEnd2) throw endOfCBORError();
          token = dataView2.getUint16(position3);
          position3 += 2;
          break;
        case 26:
          if (position3 + 4 > srcEnd2) throw endOfCBORError();
          token = dataView2.getUint32(position3);
          position3 += 4;
          break;
      }
    }
    return token;
  }
  function loadShared() {
    if (currentDecoder.getShared) {
      let sharedData = saveState2(() => {
        src2 = null;
        return currentDecoder.getShared();
      }) || {};
      let updatedStructures = sharedData.structures || [];
      currentDecoder.sharedVersion = sharedData.version;
      packedValues = currentDecoder.sharedValues = sharedData.packedValues;
      if (currentStructures2 === true)
        currentDecoder.structures = currentStructures2 = updatedStructures;
      else
        currentStructures2.splice.apply(currentStructures2, [0, updatedStructures.length].concat(updatedStructures));
    }
  }
  function saveState2(callback) {
    let savedFragmentEnd = fragmentEnd2;
    let savedFragmentReader = fragmentReadString;
    let savedReadFixedString = readFixedString2;
    let savedSrcEnd = srcEnd2;
    let savedPosition = position3;
    let savedStringPosition = stringPosition2;
    let savedSrcStringStart = srcStringStart2;
    let savedSrcStringEnd = srcStringEnd2;
    let savedSrcString = srcString2;
    let savedStrings = strings2;
    let savedReferenceMap = referenceMap2;
    let savedBundledStrings = bundledStrings3;
    let savedPackedValues = packedValues;
    let savedSrc = new Uint8Array(src2.slice(0, srcEnd2));
    let savedStructures = currentStructures2;
    let savedDecoder = currentDecoder;
    let savedSequentialMode = sequentialMode2;
    let savedRestoreMapsAsObject = restoreMapsAsObject;
    let savedArrayAllocationBudget = arrayAllocationBudget2;
    fragmentEnd2 = 0;
    if (fragmentReadString) readFixedString2 = fragmentReadString;
    fragmentReadString = null;
    restoreMapsAsObject = false;
    try {
      return callback();
    } catch (error) {
      if (error && (typeof error == "object" || typeof error == "function"))
        nestedDecodeErrors.add(error);
      throw error;
    } finally {
      fragmentEnd2 = savedFragmentEnd;
      fragmentReadString = savedFragmentReader;
      readFixedString2 = savedReadFixedString;
      srcEnd2 = savedSrcEnd;
      position3 = savedPosition;
      stringPosition2 = savedStringPosition;
      srcStringStart2 = savedSrcStringStart;
      srcStringEnd2 = savedSrcStringEnd;
      srcString2 = savedSrcString;
      strings2 = savedStrings;
      referenceMap2 = savedReferenceMap;
      bundledStrings3 = savedBundledStrings;
      packedValues = savedPackedValues;
      src2 = savedSrc;
      sequentialMode2 = savedSequentialMode;
      currentStructures2 = savedStructures;
      currentDecoder = savedDecoder;
      restoreMapsAsObject = savedRestoreMapsAsObject;
      arrayAllocationBudget2 = savedArrayAllocationBudget;
      dataView2 = new DataView(src2.buffer, src2.byteOffset, src2.byteLength);
    }
  }
  function clearSource2() {
    src2 = null;
    referenceMap2 = null;
    currentStructures2 = null;
  }
  var fragmentEnd2 = 0;
  var fragmentReadString;
  var builtinScanTags = /* @__PURE__ */ new Map([[LEGACY_RECORD_INLINE_ID, legacyRecordDefinition], [259, currentExtensions2[259]]]);
  var mult102 = new Array(147);
  for (let i = 0; i < 256; i++) {
    mult102[i] = +("1e" + Math.floor(45.15 - i * 0.30103));
  }
  var defaultDecoder = new Decoder3({ useRecords: false });
  var decode2 = defaultDecoder.decode;
  var decodeMultiple = defaultDecoder.decodeMultiple;
  var FLOAT32_OPTIONS2 = {
    NEVER: 0,
    ALWAYS: 1,
    DECIMAL_ROUND: 3,
    DECIMAL_FIT: 4
  };

  // node_modules/cbor-x/encode.js
  var textEncoder2;
  try {
    textEncoder2 = new TextEncoder();
  } catch (error) {
  }
  var extensions2;
  var extensionClasses2;
  var Buffer2 = typeof globalThis === "object" && globalThis.Buffer;
  var hasNodeBuffer2 = typeof Buffer2 !== "undefined";
  var ByteArrayAllocate2 = hasNodeBuffer2 ? Buffer2.allocUnsafeSlow : Uint8Array;
  var ByteArray2 = hasNodeBuffer2 ? Buffer2 : Uint8Array;
  var MAX_STRUCTURES = 256;
  var MAX_BUFFER_SIZE2 = hasNodeBuffer2 ? 4294967296 : 2144337920;
  var throwOnIterable;
  var target2;
  var targetView2;
  var position4 = 0;
  var safeEnd2;
  var bundledStrings4 = null;
  var MAX_BUNDLE_SIZE2 = 61440;
  var hasNonLatin2 = /[\u0080-\uFFFF]/;
  var RECORD_SYMBOL2 = /* @__PURE__ */ Symbol("record-id");
  var Encoder3 = class extends Decoder3 {
    constructor(options) {
      super(options);
      this.offset = 0;
      let typeBuffer;
      let start;
      let sharedStructures;
      let hasSharedUpdate;
      let structures;
      let referenceMap3;
      options = options || {};
      let encodeUtf8 = ByteArray2.prototype.utf8Write ? function(string, position5) {
        return target2.utf8Write(string, position5, target2.byteLength - position5);
      } : textEncoder2 && textEncoder2.encodeInto ? function(string, position5) {
        return textEncoder2.encodeInto(string, target2.subarray(position5)).written;
      } : false;
      let encoder = this;
      let hasSharedStructures = options.structures || options.saveStructures;
      let maxSharedStructures = options.maxSharedStructures;
      if (maxSharedStructures == null)
        maxSharedStructures = hasSharedStructures ? 128 : 0;
      if (maxSharedStructures > 8190)
        throw new Error("Maximum maxSharedStructure is 8190");
      let isSequential = options.sequential;
      if (isSequential) {
        maxSharedStructures = 0;
      }
      if (!this.structures)
        this.structures = [];
      if (this.saveStructures)
        this.saveShared = this.saveStructures;
      let samplingPackedValues, packedObjectMap2, sharedValues = options.sharedValues;
      let sharedPackedObjectMap2;
      if (sharedValues) {
        sharedPackedObjectMap2 = /* @__PURE__ */ Object.create(null);
        for (let i = 0, l = sharedValues.length; i < l; i++) {
          sharedPackedObjectMap2[sharedValues[i]] = i;
        }
      }
      let recordIdsToRemove = [];
      let transitionsCount = 0;
      let serializationsSinceTransitionRebuild = 0;
      this.mapEncode = function(value, encodeOptions) {
        if (this._keyMap && !this._mapped) {
          switch (value.constructor.name) {
            case "Array":
              value = value.map((r) => this.encodeKeys(r));
              break;
          }
        }
        return this.encode(value, encodeOptions);
      };
      this.encode = function(value, encodeOptions) {
        if (!target2) {
          target2 = new ByteArrayAllocate2(8192);
          targetView2 = new DataView(target2.buffer, 0, 8192);
          position4 = 0;
        }
        safeEnd2 = target2.length - 10;
        if (safeEnd2 - position4 < 2048) {
          target2 = new ByteArrayAllocate2(target2.length);
          targetView2 = new DataView(target2.buffer, 0, target2.length);
          safeEnd2 = target2.length - 10;
          position4 = 0;
        } else if (encodeOptions === REUSE_BUFFER_MODE2)
          position4 = position4 + 7 & 2147483640;
        start = position4;
        if (encoder.useSelfDescribedHeader) {
          targetView2.setUint32(position4, 3654940416);
          position4 += 3;
        }
        referenceMap3 = encoder.structuredClone ? /* @__PURE__ */ new Map() : null;
        if (encoder.bundleStrings && typeof value !== "string") {
          bundledStrings4 = [];
          bundledStrings4.size = Infinity;
        } else
          bundledStrings4 = null;
        sharedStructures = encoder.structures;
        if (sharedStructures) {
          if (sharedStructures.uninitialized) {
            let sharedData = encoder.getShared() || {};
            encoder.structures = sharedStructures = sharedData.structures || [];
            encoder.sharedVersion = sharedData.version;
            let sharedValues2 = encoder.sharedValues = sharedData.packedValues;
            if (sharedValues2) {
              sharedPackedObjectMap2 = {};
              for (let i = 0, l = sharedValues2.length; i < l; i++)
                sharedPackedObjectMap2[sharedValues2[i]] = i;
            }
          }
          let sharedStructuresLength = sharedStructures.length;
          if (sharedStructuresLength > maxSharedStructures && !isSequential)
            sharedStructuresLength = maxSharedStructures;
          if (!sharedStructures.transitions) {
            sharedStructures.transitions = /* @__PURE__ */ Object.create(null);
            for (let i = 0; i < sharedStructuresLength; i++) {
              let keys = sharedStructures[i];
              if (!keys)
                continue;
              let nextTransition, transition = sharedStructures.transitions;
              for (let j = 0, l = keys.length; j < l; j++) {
                if (transition[RECORD_SYMBOL2] === void 0)
                  transition[RECORD_SYMBOL2] = i;
                let key = keys[j];
                nextTransition = transition[key];
                if (!nextTransition) {
                  nextTransition = transition[key] = /* @__PURE__ */ Object.create(null);
                }
                transition = nextTransition;
              }
              transition[RECORD_SYMBOL2] = i | 1048576;
            }
          }
          if (!isSequential)
            sharedStructures.nextId = sharedStructuresLength;
        }
        if (hasSharedUpdate)
          hasSharedUpdate = false;
        structures = sharedStructures || [];
        packedObjectMap2 = sharedPackedObjectMap2;
        if (options.pack) {
          let packedValues2 = /* @__PURE__ */ new Map();
          packedValues2.values = [];
          packedValues2.encoder = encoder;
          packedValues2.maxValues = options.maxPrivatePackedValues || (sharedPackedObjectMap2 ? 16 : Infinity);
          packedValues2.objectMap = sharedPackedObjectMap2 || false;
          packedValues2.samplingPackedValues = samplingPackedValues;
          findRepetitiveStrings(value, packedValues2);
          if (packedValues2.values.length > 0) {
            target2[position4++] = 216;
            target2[position4++] = 51;
            writeArrayHeader(4);
            let valuesArray = packedValues2.values;
            encode3(valuesArray);
            writeArrayHeader(0);
            writeArrayHeader(0);
            packedObjectMap2 = Object.create(sharedPackedObjectMap2 || null);
            for (let i = 0, l = valuesArray.length; i < l; i++) {
              packedObjectMap2[valuesArray[i]] = i;
            }
          }
        }
        throwOnIterable = encodeOptions & THROW_ON_ITERABLE;
        try {
          if (throwOnIterable)
            return;
          encode3(value);
          if (bundledStrings4 && bundledStrings4.position) {
            writeBundles2(start, encode3);
          }
          encoder.offset = position4;
          if (referenceMap3 && referenceMap3.idsToInsert) {
            position4 += referenceMap3.idsToInsert.length * 2;
            if (position4 > safeEnd2)
              makeRoom(position4);
            encoder.offset = position4;
            let serialized = insertIds2(target2.subarray(start, position4), referenceMap3.idsToInsert);
            referenceMap3 = null;
            return serialized;
          }
          if (encodeOptions & REUSE_BUFFER_MODE2) {
            target2.start = start;
            target2.end = position4;
            return target2;
          }
          return target2.subarray(start, position4);
        } finally {
          if (sharedStructures) {
            if (serializationsSinceTransitionRebuild < 10)
              serializationsSinceTransitionRebuild++;
            if (sharedStructures.length > maxSharedStructures)
              sharedStructures.length = maxSharedStructures;
            if (transitionsCount > 1e4) {
              sharedStructures.transitions = null;
              serializationsSinceTransitionRebuild = 0;
              transitionsCount = 0;
              if (recordIdsToRemove.length > 0)
                recordIdsToRemove = [];
            } else if (recordIdsToRemove.length > 0 && !isSequential) {
              for (let i = 0, l = recordIdsToRemove.length; i < l; i++) {
                recordIdsToRemove[i][RECORD_SYMBOL2] = void 0;
              }
              recordIdsToRemove = [];
            }
          }
          if (hasSharedUpdate && encoder.saveShared) {
            if (encoder.structures.length > maxSharedStructures) {
              encoder.structures = encoder.structures.slice(0, maxSharedStructures);
            }
            let returnBuffer = target2.subarray(start, position4);
            if (encoder.updateSharedData() === false)
              return encoder.encode(value);
            return returnBuffer;
          }
          if (encodeOptions & RESET_BUFFER_MODE2)
            position4 = start;
        }
      };
      this.findCommonStringsToPack = () => {
        samplingPackedValues = /* @__PURE__ */ new Map();
        if (!sharedPackedObjectMap2)
          sharedPackedObjectMap2 = /* @__PURE__ */ Object.create(null);
        return (options2) => {
          let threshold = options2 && options2.threshold || 4;
          let position5 = this.pack ? options2.maxPrivatePackedValues || 16 : 0;
          if (!sharedValues)
            sharedValues = this.sharedValues = [];
          for (let [key, status] of samplingPackedValues) {
            if (status.count > threshold) {
              sharedPackedObjectMap2[key] = position5++;
              sharedValues.push(key);
              hasSharedUpdate = true;
            }
          }
          while (this.saveShared && this.updateSharedData() === false) {
          }
          samplingPackedValues = null;
        };
      };
      const encode3 = (value) => {
        if (position4 > safeEnd2)
          target2 = makeRoom(position4);
        var type = typeof value;
        var length;
        if (type === "string") {
          if (packedObjectMap2) {
            let packedPosition = packedObjectMap2[value];
            if (packedPosition >= 0) {
              if (packedPosition < 16)
                target2[position4++] = packedPosition + 224;
              else {
                target2[position4++] = 198;
                if (packedPosition & 1)
                  encode3(15 - packedPosition >> 1);
                else
                  encode3(packedPosition - 16 >> 1);
              }
              return;
            } else if (samplingPackedValues && !options.pack) {
              let status = samplingPackedValues.get(value);
              if (status)
                status.count++;
              else
                samplingPackedValues.set(value, {
                  count: 1
                });
            }
          }
          let strLength = value.length;
          if (bundledStrings4 && strLength >= 4 && strLength < 1024) {
            if ((bundledStrings4.size += strLength) > MAX_BUNDLE_SIZE2) {
              let extStart;
              let maxBytes2 = (bundledStrings4[0] ? bundledStrings4[0].length * 3 + bundledStrings4[1].length : 0) + 10;
              if (position4 + maxBytes2 > safeEnd2)
                target2 = makeRoom(position4 + maxBytes2);
              target2[position4++] = 217;
              target2[position4++] = 223;
              target2[position4++] = 249;
              target2[position4++] = bundledStrings4.position ? 132 : 130;
              target2[position4++] = 26;
              extStart = position4 - start;
              position4 += 4;
              if (bundledStrings4.position) {
                writeBundles2(start, encode3);
              }
              bundledStrings4 = ["", ""];
              bundledStrings4.size = 0;
              bundledStrings4.position = extStart;
            }
            let twoByte = hasNonLatin2.test(value);
            bundledStrings4[twoByte ? 0 : 1] += value;
            target2[position4++] = twoByte ? 206 : 207;
            encode3(strLength);
            return;
          }
          let headerSize;
          if (strLength < 32) {
            headerSize = 1;
          } else if (strLength < 256) {
            headerSize = 2;
          } else if (strLength < 65536) {
            headerSize = 3;
          } else {
            headerSize = 5;
          }
          let maxBytes = strLength * 3;
          if (position4 + maxBytes > safeEnd2)
            target2 = makeRoom(position4 + maxBytes);
          if (strLength < 64 || !encodeUtf8) {
            let i, c1, c2, strPosition = position4 + headerSize;
            for (i = 0; i < strLength; i++) {
              c1 = value.charCodeAt(i);
              if (c1 < 128) {
                target2[strPosition++] = c1;
              } else if (c1 < 2048) {
                target2[strPosition++] = c1 >> 6 | 192;
                target2[strPosition++] = c1 & 63 | 128;
              } else if ((c1 & 64512) === 55296 && ((c2 = value.charCodeAt(i + 1)) & 64512) === 56320) {
                c1 = 65536 + ((c1 & 1023) << 10) + (c2 & 1023);
                i++;
                target2[strPosition++] = c1 >> 18 | 240;
                target2[strPosition++] = c1 >> 12 & 63 | 128;
                target2[strPosition++] = c1 >> 6 & 63 | 128;
                target2[strPosition++] = c1 & 63 | 128;
              } else {
                target2[strPosition++] = c1 >> 12 | 224;
                target2[strPosition++] = c1 >> 6 & 63 | 128;
                target2[strPosition++] = c1 & 63 | 128;
              }
            }
            length = strPosition - position4 - headerSize;
          } else {
            length = encodeUtf8(value, position4 + headerSize, maxBytes);
          }
          if (length < 24) {
            target2[position4++] = 96 | length;
          } else if (length < 256) {
            if (headerSize < 2) {
              target2.copyWithin(position4 + 2, position4 + 1, position4 + 1 + length);
            }
            target2[position4++] = 120;
            target2[position4++] = length;
          } else if (length < 65536) {
            if (headerSize < 3) {
              target2.copyWithin(position4 + 3, position4 + 2, position4 + 2 + length);
            }
            target2[position4++] = 121;
            target2[position4++] = length >> 8;
            target2[position4++] = length & 255;
          } else {
            if (headerSize < 5) {
              target2.copyWithin(position4 + 5, position4 + 3, position4 + 3 + length);
            }
            target2[position4++] = 122;
            targetView2.setUint32(position4, length);
            position4 += 4;
          }
          position4 += length;
        } else if (type === "number") {
          if (!this.alwaysUseFloat && value >>> 0 === value) {
            if (value < 24) {
              target2[position4++] = value;
            } else if (value < 256) {
              target2[position4++] = 24;
              target2[position4++] = value;
            } else if (value < 65536) {
              target2[position4++] = 25;
              target2[position4++] = value >> 8;
              target2[position4++] = value & 255;
            } else {
              target2[position4++] = 26;
              targetView2.setUint32(position4, value);
              position4 += 4;
            }
          } else if (!this.alwaysUseFloat && value >> 0 === value) {
            if (value >= -24) {
              target2[position4++] = 31 - value;
            } else if (value >= -256) {
              target2[position4++] = 56;
              target2[position4++] = ~value;
            } else if (value >= -65536) {
              target2[position4++] = 57;
              targetView2.setUint16(position4, ~value);
              position4 += 2;
            } else {
              target2[position4++] = 58;
              targetView2.setUint32(position4, ~value);
              position4 += 4;
            }
          } else if (!this.alwaysUseFloat && value < 0 && value >= -4294967296 && Math.floor(value) === value) {
            target2[position4++] = 58;
            targetView2.setUint32(position4, -1 - value);
            position4 += 4;
          } else {
            let useFloat32;
            if ((useFloat32 = this.useFloat32) > 0 && value < 4294967296 && value >= -2147483648) {
              target2[position4++] = 250;
              targetView2.setFloat32(position4, value);
              let xShifted;
              if (useFloat32 < 4 || // this checks for rounding of numbers that were encoded in 32-bit float to nearest significant decimal digit that could be preserved
              (xShifted = value * mult102[(target2[position4] & 127) << 1 | target2[position4 + 1] >> 7]) >> 0 === xShifted) {
                position4 += 4;
                return;
              } else
                position4--;
            }
            target2[position4++] = 251;
            targetView2.setFloat64(position4, value);
            position4 += 8;
          }
        } else if (type === "object") {
          if (!value)
            target2[position4++] = 246;
          else {
            if (referenceMap3) {
              let referee = referenceMap3.get(value);
              if (referee) {
                target2[position4++] = 216;
                target2[position4++] = 29;
                target2[position4++] = 25;
                if (!referee.references) {
                  let idsToInsert = referenceMap3.idsToInsert || (referenceMap3.idsToInsert = []);
                  referee.references = [];
                  idsToInsert.push(referee);
                }
                referee.references.push(position4 - start);
                position4 += 2;
                return;
              } else
                referenceMap3.set(value, { offset: position4 - start });
            }
            let constructor = value.constructor;
            if (constructor === Object) {
              if (this.skipFunction === true) {
                value = Object.fromEntries([...Object.keys(value).filter((x) => typeof value[x] !== "function").map((x) => [x, value[x]])]);
              }
              writeObject(value);
            } else if (constructor === Array) {
              length = value.length;
              if (length < 24) {
                target2[position4++] = 128 | length;
              } else {
                writeArrayHeader(length);
              }
              for (let i = 0; i < length; i++) {
                encode3(value[i]);
              }
            } else if (constructor === Map) {
              if (this.mapsAsObjects ? this.useTag259ForMaps !== false : this.useTag259ForMaps) {
                target2[position4++] = 217;
                target2[position4++] = 1;
                target2[position4++] = 3;
              }
              length = value.size;
              if (length < 24) {
                target2[position4++] = 160 | length;
              } else if (length < 256) {
                target2[position4++] = 184;
                target2[position4++] = length;
              } else if (length < 65536) {
                target2[position4++] = 185;
                target2[position4++] = length >> 8;
                target2[position4++] = length & 255;
              } else {
                target2[position4++] = 186;
                targetView2.setUint32(position4, length);
                position4 += 4;
              }
              if (encoder.keyMap) {
                for (let [key, entryValue] of value) {
                  encode3(encoder.encodeKey(key));
                  encode3(entryValue);
                }
              } else {
                for (let [key, entryValue] of value) {
                  encode3(key);
                  encode3(entryValue);
                }
              }
            } else {
              for (let i = 0, l = extensions2.length; i < l; i++) {
                let extensionClass = extensionClasses2[i];
                if (value instanceof extensionClass) {
                  let extension = extensions2[i];
                  let tag = extension.tag;
                  if (tag == void 0)
                    tag = extension.getTag && extension.getTag.call(this, value);
                  if (tag < 24) {
                    target2[position4++] = 192 | tag;
                  } else if (tag < 256) {
                    target2[position4++] = 216;
                    target2[position4++] = tag;
                  } else if (tag < 65536) {
                    target2[position4++] = 217;
                    target2[position4++] = tag >> 8;
                    target2[position4++] = tag & 255;
                  } else if (tag > -1) {
                    target2[position4++] = 218;
                    targetView2.setUint32(position4, tag);
                    position4 += 4;
                  }
                  extension.encode.call(this, value, encode3, makeRoom);
                  return;
                }
              }
              if (value[Symbol.iterator]) {
                if (throwOnIterable) {
                  let error = new Error("Iterable should be serialized as iterator");
                  error.iteratorNotHandled = true;
                  throw error;
                }
                target2[position4++] = 159;
                for (let entry of value) {
                  encode3(entry);
                }
                target2[position4++] = 255;
                return;
              }
              if (value[Symbol.asyncIterator] || isBlob(value)) {
                let error = new Error("Iterable/blob should be serialized as iterator");
                error.iteratorNotHandled = true;
                throw error;
              }
              if (this.useToJSON && value.toJSON) {
                const json = value.toJSON();
                if (json !== value)
                  return encode3(json);
              }
              if (constructor === DataView) {
                writeBuffer2(new Uint8Array(value.buffer, value.byteOffset, value.byteLength), makeRoom);
                return;
              }
              writeObject(value);
            }
          }
        } else if (type === "boolean") {
          target2[position4++] = value ? 245 : 244;
        } else if (type === "bigint") {
          if (value < BigInt(1) << BigInt(64) && value >= 0) {
            target2[position4++] = 27;
            targetView2.setBigUint64(position4, value);
          } else if (value > -(BigInt(1) << BigInt(64)) && value < 0) {
            target2[position4++] = 59;
            targetView2.setBigUint64(position4, -value - BigInt(1));
          } else {
            if (this.largeBigIntToFloat) {
              target2[position4++] = 251;
              targetView2.setFloat64(position4, Number(value));
            } else {
              if (value >= BigInt(0))
                target2[position4++] = 194;
              else {
                target2[position4++] = 195;
                value = BigInt(-1) - value;
              }
              let bytes = [];
              while (value) {
                bytes.push(Number(value & BigInt(255)));
                value >>= BigInt(8);
              }
              writeBuffer2(new Uint8Array(bytes.reverse()), makeRoom);
              return;
            }
          }
          position4 += 8;
        } else if (type === "undefined") {
          target2[position4++] = 247;
        } else {
          throw new Error("Unknown type: " + type);
        }
      };
      const writeObject = this.useRecords === false ? this.variableMapSize ? (object) => {
        let keys = Object.keys(object);
        let vals = Object.values(object);
        let length = keys.length;
        if (length < 24) {
          target2[position4++] = 160 | length;
        } else if (length < 256) {
          target2[position4++] = 184;
          target2[position4++] = length;
        } else if (length < 65536) {
          target2[position4++] = 185;
          target2[position4++] = length >> 8;
          target2[position4++] = length & 255;
        } else {
          target2[position4++] = 186;
          targetView2.setUint32(position4, length);
          position4 += 4;
        }
        let key;
        if (encoder.keyMap) {
          for (let i = 0; i < length; i++) {
            encode3(encoder.encodeKey(keys[i]));
            encode3(vals[i]);
          }
        } else {
          for (let i = 0; i < length; i++) {
            encode3(keys[i]);
            encode3(vals[i]);
          }
        }
      } : (object) => {
        target2[position4++] = 185;
        let objectOffset = position4 - start;
        position4 += 2;
        let size = 0;
        if (encoder.keyMap) {
          for (let key in object) if (typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key)) {
            encode3(encoder.encodeKey(key));
            encode3(object[key]);
            size++;
          }
        } else {
          for (let key in object) if (typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key)) {
            encode3(key);
            encode3(object[key]);
            size++;
          }
        }
        if (size < 65536) {
          target2[objectOffset++ + start] = size >> 8;
          target2[objectOffset + start] = size & 255;
        } else {
          if (position4 + 2 > safeEnd2)
            makeRoom(position4 + 2);
          let headerPosition = objectOffset + start;
          target2.copyWithin(headerPosition + 4, headerPosition + 2, position4);
          position4 += 2;
          target2[headerPosition - 1] = 186;
          targetView2.setUint32(headerPosition, size);
        }
      } : (object, skipValues) => {
        let nextTransition, transition = structures.transitions || (structures.transitions = /* @__PURE__ */ Object.create(null));
        let newTransitions = 0;
        let length = 0;
        let parentRecordId;
        let keys;
        if (this.keyMap) {
          keys = Object.keys(object).map((k) => this.encodeKey(k));
          length = keys.length;
          for (let i = 0; i < length; i++) {
            let key = keys[i];
            nextTransition = transition[key];
            if (!nextTransition) {
              nextTransition = transition[key] = /* @__PURE__ */ Object.create(null);
              newTransitions++;
            }
            transition = nextTransition;
          }
        } else {
          for (let key in object) if (typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key)) {
            nextTransition = transition[key];
            if (!nextTransition) {
              if (transition[RECORD_SYMBOL2] & 1048576) {
                parentRecordId = transition[RECORD_SYMBOL2] & 65535;
              }
              nextTransition = transition[key] = /* @__PURE__ */ Object.create(null);
              newTransitions++;
            }
            transition = nextTransition;
            length++;
          }
        }
        let recordId = transition[RECORD_SYMBOL2];
        if (recordId !== void 0) {
          recordId &= 65535;
          target2[position4++] = 217;
          target2[position4++] = recordId >> 8 | 224;
          target2[position4++] = recordId & 255;
        } else {
          if (!keys)
            keys = transition.__keys__ || (transition.__keys__ = Object.keys(object));
          if (parentRecordId === void 0) {
            recordId = structures.nextId++;
            if (!recordId) {
              recordId = 0;
              structures.nextId = 1;
            }
            if (recordId >= MAX_STRUCTURES) {
              structures.nextId = (recordId = maxSharedStructures) + 1;
            }
          } else {
            recordId = parentRecordId;
          }
          structures[recordId] = keys;
          if (recordId < maxSharedStructures) {
            target2[position4++] = 217;
            target2[position4++] = recordId >> 8 | 224;
            target2[position4++] = recordId & 255;
            transition = structures.transitions;
            for (let i = 0; i < length; i++) {
              if (transition[RECORD_SYMBOL2] === void 0 || transition[RECORD_SYMBOL2] & 1048576)
                transition[RECORD_SYMBOL2] = recordId;
              transition = transition[keys[i]];
            }
            transition[RECORD_SYMBOL2] = recordId | 1048576;
            hasSharedUpdate = true;
          } else {
            transition[RECORD_SYMBOL2] = recordId;
            targetView2.setUint32(position4, 3655335680);
            position4 += 3;
            if (newTransitions)
              transitionsCount += serializationsSinceTransitionRebuild * newTransitions;
            if (recordIdsToRemove.length >= MAX_STRUCTURES - maxSharedStructures)
              recordIdsToRemove.shift()[RECORD_SYMBOL2] = void 0;
            recordIdsToRemove.push(transition);
            writeArrayHeader(length + 2);
            encode3(57344 + recordId);
            encode3(keys);
            if (skipValues) return;
            for (let key in object)
              if (typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key))
                encode3(object[key]);
            return;
          }
        }
        if (length < 24) {
          target2[position4++] = 128 | length;
        } else {
          writeArrayHeader(length);
        }
        if (skipValues) return;
        for (let key in object)
          if (typeof object.hasOwnProperty !== "function" || object.hasOwnProperty(key))
            encode3(object[key]);
      };
      const makeRoom = (end) => {
        let newSize;
        if (end > 16777216) {
          if (end - start > MAX_BUFFER_SIZE2)
            throw new Error("Encoded buffer would be larger than maximum buffer size");
          newSize = Math.min(
            MAX_BUFFER_SIZE2,
            Math.round(Math.max((end - start) * (end > 67108864 ? 1.25 : 2), 4194304) / 4096) * 4096
          );
        } else
          newSize = (Math.max(end - start << 2, target2.length - 1) >> 12) + 1 << 12;
        let newBuffer = new ByteArrayAllocate2(newSize);
        targetView2 = new DataView(newBuffer.buffer, 0, newSize);
        if (target2.copy)
          target2.copy(newBuffer, 0, start, end);
        else
          newBuffer.set(target2.slice(start, end));
        position4 -= start;
        start = 0;
        safeEnd2 = newBuffer.length - 10;
        return target2 = newBuffer;
      };
      let chunkThreshold = 100;
      let continuedChunkThreshold = 1e3;
      this.encodeAsIterable = function(value, options2) {
        return startEncoding(value, options2, encodeObjectAsIterable);
      };
      this.encodeAsAsyncIterable = function(value, options2) {
        return startEncoding(value, options2, encodeObjectAsAsyncIterable);
      };
      function* encodeObjectAsIterable(object, iterateProperties, finalIterable) {
        let constructor = object.constructor;
        if (constructor === Object) {
          let useRecords = encoder.useRecords !== false;
          if (useRecords)
            writeObject(object, true);
          else
            writeEntityLength(Object.keys(object).length, 160);
          for (let key in object) {
            let value = object[key];
            if (!useRecords) encode3(key);
            if (value && typeof value === "object") {
              if (iterateProperties[key])
                yield* encodeObjectAsIterable(value, iterateProperties[key]);
              else
                yield* tryEncode(value, iterateProperties, key);
            } else encode3(value);
          }
        } else if (constructor === Array) {
          let length = object.length;
          writeArrayHeader(length);
          for (let i = 0; i < length; i++) {
            let value = object[i];
            if (value && (typeof value === "object" || position4 - start > chunkThreshold)) {
              if (iterateProperties.element)
                yield* encodeObjectAsIterable(value, iterateProperties.element);
              else
                yield* tryEncode(value, iterateProperties, "element");
            } else encode3(value);
          }
        } else if (object[Symbol.iterator] && !object.buffer) {
          target2[position4++] = 159;
          for (let value of object) {
            if (value && (typeof value === "object" || position4 - start > chunkThreshold)) {
              if (iterateProperties.element)
                yield* encodeObjectAsIterable(value, iterateProperties.element);
              else
                yield* tryEncode(value, iterateProperties, "element");
            } else encode3(value);
          }
          target2[position4++] = 255;
        } else if (isBlob(object)) {
          writeEntityLength(object.size, 64);
          yield target2.subarray(start, position4);
          yield object;
          restartEncoding();
        } else if (object[Symbol.asyncIterator]) {
          target2[position4++] = 159;
          yield target2.subarray(start, position4);
          yield object;
          restartEncoding();
          target2[position4++] = 255;
        } else {
          encode3(object);
        }
        if (finalIterable && position4 > start) yield target2.subarray(start, position4);
        else if (position4 - start > chunkThreshold) {
          yield target2.subarray(start, position4);
          restartEncoding();
        }
      }
      function* tryEncode(value, iterateProperties, key) {
        let restart = position4 - start;
        try {
          encode3(value);
          if (position4 - start > chunkThreshold) {
            yield target2.subarray(start, position4);
            restartEncoding();
          }
        } catch (error) {
          if (error.iteratorNotHandled) {
            iterateProperties[key] = {};
            position4 = start + restart;
            yield* encodeObjectAsIterable.call(this, value, iterateProperties[key]);
          } else throw error;
        }
      }
      function restartEncoding() {
        chunkThreshold = continuedChunkThreshold;
        encoder.encode(null, THROW_ON_ITERABLE);
      }
      function startEncoding(value, options2, encodeIterable) {
        if (options2 && options2.chunkThreshold)
          chunkThreshold = continuedChunkThreshold = options2.chunkThreshold;
        else
          chunkThreshold = 100;
        if (value && typeof value === "object") {
          encoder.encode(null, THROW_ON_ITERABLE);
          return encodeIterable(value, encoder.iterateProperties || (encoder.iterateProperties = {}), true);
        }
        return [encoder.encode(value)];
      }
      async function* encodeObjectAsAsyncIterable(value, iterateProperties) {
        for (let encodedValue of encodeObjectAsIterable(value, iterateProperties, true)) {
          let constructor = encodedValue.constructor;
          if (constructor === ByteArray2 || constructor === Uint8Array)
            yield encodedValue;
          else if (isBlob(encodedValue)) {
            let reader = encodedValue.stream().getReader();
            let next;
            while (!(next = await reader.read()).done) {
              yield next.value;
            }
          } else if (encodedValue[Symbol.asyncIterator]) {
            for await (let asyncValue of encodedValue) {
              restartEncoding();
              if (asyncValue)
                yield* encodeObjectAsAsyncIterable(asyncValue, iterateProperties.async || (iterateProperties.async = {}));
              else yield encoder.encode(asyncValue);
            }
          } else {
            yield encodedValue;
          }
        }
      }
    }
    useBuffer(buffer) {
      target2 = buffer;
      targetView2 = new DataView(target2.buffer, target2.byteOffset, target2.byteLength);
      position4 = 0;
    }
    clearSharedData() {
      if (this.structures)
        this.structures = [];
      if (this.sharedValues)
        this.sharedValues = void 0;
    }
    updateSharedData() {
      let lastVersion = this.sharedVersion || 0;
      this.sharedVersion = lastVersion + 1;
      let structuresCopy = this.structures.slice(0);
      let sharedData = new SharedData(structuresCopy, this.sharedValues, this.sharedVersion);
      let saveResults = this.saveShared(
        sharedData,
        (existingShared) => (existingShared && existingShared.version || 0) == lastVersion
      );
      if (saveResults === false) {
        sharedData = this.getShared() || {};
        this.structures = sharedData.structures || [];
        this.sharedValues = sharedData.packedValues;
        this.sharedVersion = sharedData.version;
        this.structures.nextId = this.structures.length;
      } else {
        structuresCopy.forEach((structure, i) => this.structures[i] = structure);
      }
      return saveResults;
    }
  };
  function writeEntityLength(length, majorValue) {
    if (length < 24)
      target2[position4++] = majorValue | length;
    else if (length < 256) {
      target2[position4++] = majorValue | 24;
      target2[position4++] = length;
    } else if (length < 65536) {
      target2[position4++] = majorValue | 25;
      target2[position4++] = length >> 8;
      target2[position4++] = length & 255;
    } else {
      target2[position4++] = majorValue | 26;
      targetView2.setUint32(position4, length);
      position4 += 4;
    }
  }
  var SharedData = class {
    constructor(structures, values, version) {
      this.structures = structures;
      this.packedValues = values;
      this.version = version;
    }
  };
  function writeArrayHeader(length) {
    if (length < 24)
      target2[position4++] = 128 | length;
    else if (length < 256) {
      target2[position4++] = 152;
      target2[position4++] = length;
    } else if (length < 65536) {
      target2[position4++] = 153;
      target2[position4++] = length >> 8;
      target2[position4++] = length & 255;
    } else {
      target2[position4++] = 154;
      targetView2.setUint32(position4, length);
      position4 += 4;
    }
  }
  var BlobConstructor = typeof Blob === "undefined" ? function() {
  } : Blob;
  function isBlob(object) {
    if (object instanceof BlobConstructor)
      return true;
    let tag = object[Symbol.toStringTag];
    return tag === "Blob" || tag === "File";
  }
  function findRepetitiveStrings(value, packedValues2) {
    switch (typeof value) {
      case "string":
        if (value.length > 3) {
          if (packedValues2.objectMap[value] > -1 || packedValues2.values.length >= packedValues2.maxValues)
            return;
          let packedStatus = packedValues2.get(value);
          if (packedStatus) {
            if (++packedStatus.count == 2) {
              packedValues2.values.push(value);
            }
          } else {
            packedValues2.set(value, {
              count: 1
            });
            if (packedValues2.samplingPackedValues) {
              let status = packedValues2.samplingPackedValues.get(value);
              if (status)
                status.count++;
              else
                packedValues2.samplingPackedValues.set(value, {
                  count: 1
                });
            }
          }
        }
        break;
      case "object":
        if (value) {
          if (value instanceof Array) {
            for (let i = 0, l = value.length; i < l; i++) {
              findRepetitiveStrings(value[i], packedValues2);
            }
          } else {
            let includeKeys = !packedValues2.encoder.useRecords;
            for (var key in value) {
              if (value.hasOwnProperty(key)) {
                if (includeKeys)
                  findRepetitiveStrings(key, packedValues2);
                findRepetitiveStrings(value[key], packedValues2);
              }
            }
          }
        }
        break;
      case "function":
        console.log(value);
    }
  }
  var isLittleEndianMachine2 = new Uint8Array(new Uint16Array([1]).buffer)[0] == 1;
  extensionClasses2 = [
    Date,
    Set,
    Error,
    RegExp,
    Tag,
    ArrayBuffer,
    Uint8Array,
    Uint8ClampedArray,
    Uint16Array,
    Uint32Array,
    typeof BigUint64Array == "undefined" ? function() {
    } : BigUint64Array,
    Int8Array,
    Int16Array,
    Int32Array,
    typeof BigInt64Array == "undefined" ? function() {
    } : BigInt64Array,
    Float32Array,
    Float64Array,
    SharedData
  ];
  extensions2 = [
    {
      // Date
      tag: 1,
      encode(date, encode3) {
        let seconds = date.getTime() / 1e3;
        if ((this.useTimestamp32 || date.getMilliseconds() === 0) && seconds >= 0 && seconds < 4294967296) {
          target2[position4++] = 26;
          targetView2.setUint32(position4, seconds);
          position4 += 4;
        } else {
          target2[position4++] = 251;
          targetView2.setFloat64(position4, seconds);
          position4 += 8;
        }
      }
    },
    {
      // Set
      tag: 258,
      // https://github.com/input-output-hk/cbor-sets-spec/blob/master/CBOR_SETS.md
      encode(set, encode3) {
        let array = Array.from(set);
        encode3(array);
      }
    },
    {
      // Error
      tag: 27,
      // http://cbor.schmorp.de/generic-object
      encode(error, encode3) {
        encode3([error.name, error.message]);
      }
    },
    {
      // RegExp
      tag: 27,
      // http://cbor.schmorp.de/generic-object
      encode(regex, encode3) {
        encode3(["RegExp", regex.source, regex.flags]);
      }
    },
    {
      // Tag
      getTag(tag) {
        return tag.tag;
      },
      encode(tag, encode3) {
        encode3(tag.value);
      }
    },
    {
      // ArrayBuffer
      encode(arrayBuffer, encode3, makeRoom) {
        writeBuffer2(arrayBuffer, makeRoom);
      }
    },
    {
      // Uint8Array
      getTag(typedArray) {
        if (typedArray.constructor === Uint8Array) {
          if (this.tagUint8Array || hasNodeBuffer2 && this.tagUint8Array !== false)
            return 64;
        }
      },
      encode(typedArray, encode3, makeRoom) {
        writeBuffer2(typedArray, makeRoom);
      }
    },
    typedArrayEncoder(68, 1),
    typedArrayEncoder(69, 2),
    typedArrayEncoder(70, 4),
    typedArrayEncoder(71, 8),
    typedArrayEncoder(72, 1),
    typedArrayEncoder(77, 2),
    typedArrayEncoder(78, 4),
    typedArrayEncoder(79, 8),
    typedArrayEncoder(85, 4),
    typedArrayEncoder(86, 8),
    {
      encode(sharedData, encode3) {
        let packedValues2 = sharedData.packedValues || [];
        let sharedStructures = sharedData.structures || [];
        if (packedValues2.values.length > 0) {
          target2[position4++] = 216;
          target2[position4++] = 51;
          writeArrayHeader(4);
          let valuesArray = packedValues2.values;
          encode3(valuesArray);
          writeArrayHeader(0);
          writeArrayHeader(0);
          packedObjectMap = Object.create(sharedPackedObjectMap || null);
          for (let i = 0, l = valuesArray.length; i < l; i++) {
            packedObjectMap[valuesArray[i]] = i;
          }
        }
        if (sharedStructures) {
          targetView2.setUint32(position4, 3655335424);
          position4 += 3;
          let definitions = sharedStructures.slice(0);
          definitions.unshift(57344);
          definitions.push(new Tag(sharedData.version, 1399353956));
          encode3(definitions);
        } else
          encode3(new Tag(sharedData.version, 1399353956));
      }
    }
  ];
  function typedArrayEncoder(tag, size) {
    if (!isLittleEndianMachine2 && size > 1)
      tag -= 4;
    return {
      tag,
      encode: function writeExtBuffer2(typedArray, encode3) {
        let length = typedArray.byteLength;
        let offset = typedArray.byteOffset || 0;
        let buffer = typedArray.buffer || typedArray;
        encode3(hasNodeBuffer2 ? Buffer2.from(buffer, offset, length) : new Uint8Array(buffer, offset, length));
      }
    };
  }
  function writeBuffer2(buffer, makeRoom) {
    let length = buffer.byteLength;
    if (length < 24) {
      target2[position4++] = 64 + length;
    } else if (length < 256) {
      target2[position4++] = 88;
      target2[position4++] = length;
    } else if (length < 65536) {
      target2[position4++] = 89;
      target2[position4++] = length >> 8;
      target2[position4++] = length & 255;
    } else {
      target2[position4++] = 90;
      targetView2.setUint32(position4, length);
      position4 += 4;
    }
    if (position4 + length >= target2.length) {
      makeRoom(position4 + length);
    }
    target2.set(buffer.buffer ? buffer : new Uint8Array(buffer), position4);
    position4 += length;
  }
  function insertIds2(serialized, idsToInsert) {
    let nextId;
    let distanceToMove = idsToInsert.length * 2;
    let lastEnd = serialized.length - distanceToMove;
    idsToInsert.sort((a, b) => a.offset > b.offset ? 1 : -1);
    for (let id = 0; id < idsToInsert.length; id++) {
      let referee = idsToInsert[id];
      referee.id = id;
      for (let position5 of referee.references) {
        serialized[position5++] = id >> 8;
        serialized[position5] = id & 255;
      }
    }
    while (nextId = idsToInsert.pop()) {
      let offset = nextId.offset;
      serialized.copyWithin(offset + distanceToMove, offset, lastEnd);
      distanceToMove -= 2;
      let position5 = offset + distanceToMove;
      serialized[position5++] = 216;
      serialized[position5++] = 28;
      lastEnd = offset;
    }
    return serialized;
  }
  function writeBundles2(start, encode3) {
    targetView2.setUint32(bundledStrings4.position + start, position4 - bundledStrings4.position - start + 1);
    let writeStrings = bundledStrings4;
    bundledStrings4 = null;
    encode3(writeStrings[0]);
    encode3(writeStrings[1]);
  }
  var defaultEncoder = new Encoder3({ useRecords: false });
  var encode2 = defaultEncoder.encode;
  var encodeAsIterable = defaultEncoder.encodeAsIterable;
  var encodeAsAsyncIterable = defaultEncoder.encodeAsAsyncIterable;
  var { NEVER: NEVER2, ALWAYS: ALWAYS2, DECIMAL_ROUND: DECIMAL_ROUND2, DECIMAL_FIT: DECIMAL_FIT2 } = FLOAT32_OPTIONS2;
  var REUSE_BUFFER_MODE2 = 512;
  var RESET_BUFFER_MODE2 = 1024;
  var THROW_ON_ITERABLE = 2048;

  // core.mjs
  var FIXTURE_SEED = 1279874113;
  var MAX_ITERATIONS = 1048576;
  var observableSink;
  function makeRandom(seed) {
    let state = seed >>> 0;
    return () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
  }
  function makeEntity(index) {
    const random = makeRandom(FIXTURE_SEED + Math.imul(index + 1, 2654435761) >>> 0);
    const chains = ["solana", "ton", "ethereum"];
    return {
      id: `asset-${String(index).padStart(6, "0")}`,
      username: `example_${index}`,
      name: `Synthetic asset ${index}`,
      chain: chains[index % chains.length],
      owner: `owner_${Math.floor(random() * 1e6).toString(16).padStart(10, "0")}`,
      price: Math.floor(random() * 1e6) / 100,
      amountDecimal: `${1e5 + index}.${String(index % 1e4).padStart(4, "0")}`,
      supply: 1e6 + index,
      rank: index % 1e3,
      verified: index % 3 === 0,
      active: index % 7 !== 0,
      description: `Synthetic benchmark record ${index}; no production user data.`,
      tags: ["collectible", chains[index % 3], index % 2 ? "name" : "token"],
      category: index % 4 === 0 ? null : "digital_asset",
      updatedAtMs: 17911584e5 + index * 1e3,
      stats: {
        volume24h: Math.floor(random() * 1e7) / 100,
        changePercent: (index % 101 - 50) / 16,
        sales: index % 401,
        watchers: Math.floor(random() * 5e4)
      },
      market: { venue: `venue-${index % 5}`, currency: chains[index % 3].toUpperCase() },
      links: { profile: `https://example.invalid/asset/${index}`, image: null }
    };
  }
  function makeQuery(index) {
    return {
      id: `query-${index}`,
      version: 1,
      operation: "query",
      selections: [
        {
          alias: "assets",
          entity: "asset",
          fields: ["id", "username", "price", "verified", { stats: ["sales", "volume24h"] }],
          filter: {
            language: "lita-expr",
            expression: "price >= minPrice && verified == true",
            params: { minPrice: 50 + index, chain: ["solana", "ton", "ethereum"][index % 3] }
          },
          orderBy: [{ field: "price", direction: index % 2 ? "asc" : "desc" }],
          limit: 25
        },
        {
          alias: "owner",
          entity: "user",
          fields: ["id", "name", "reputation"],
          arguments: { id: `owner-${index}` }
        }
      ],
      deadlineMs: 5e3,
      metadata: { trace: `trace-${index}`, client: "synthetic-benchmark" }
    };
  }
  function makeProjection(index) {
    const entity = makeEntity(index + 1e4);
    const mask = Math.imul(index + 1, 2654435761) >>> 0;
    const projection = { id: entity.id };
    const keys = Object.keys(entity).filter((key) => key !== "id");
    for (let bit = 0; bit < keys.length; bit += 1) {
      if (mask >>> bit & 1) projection[keys[bit]] = entity[keys[bit]];
    }
    return projection;
  }
  function makeNested(index) {
    return {
      id: `nested-${index}`,
      type: "data",
      branch: "assets",
      items: Array.from({ length: 10 }, (_, itemIndex) => {
        const number = index * 10 + itemIndex;
        return {
          ...makeEntity(number),
          seller: {
            id: `seller-${number % 11}`,
            profile: { displayName: `Seller ${number}`, rating: 4 + number % 10 / 10 },
            recentSales: Array.from({ length: 3 }, (_2, sale) => ({
              id: `sale-${number}-${sale}`,
              price: 250 + number / 8 + sale,
              buyer: { id: `buyer-${number}-${sale}`, verified: sale % 2 === 0 }
            }))
          }
        };
      }),
      pageInfo: { hasNext: true, endCursor: `cursor-${index}-10` }
    };
  }
  function makeBatch(index) {
    return {
      id: `batch-${index}`,
      type: "data",
      branch: "assets",
      items: Array.from({ length: 100 }, (_, itemIndex) => makeEntity(index * 100 + itemIndex)),
      pageInfo: { hasNext: index % 2 === 0, endCursor: `cursor-${index}-100` }
    };
  }
  function makeUnicode(index) {
    const snippets = [
      "\u0421\u0438\u043D\u0442\u0435\u0442\u0438\u0447\u0435\u0441\u043A\u0438\u0435 \u0434\u0430\u043D\u043D\u044B\u0435: \u0444\u0438\u043B\u044C\u0442\u0440\u0430\u0446\u0438\u044F \u0438 \u043F\u043E\u0441\u0442\u0435\u043F\u0435\u043D\u043D\u0430\u044F \u043F\u0435\u0440\u0435\u0434\u0430\u0447\u0430 \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u0430.",
      "\u52A8\u6001\u67E5\u8BE2\u4E0E\u6D41\u5F0F\u54CD\u5E94\uFF1A\u6BCF\u4E2A\u5DF2\u7ECF\u51C6\u5907\u597D\u7684\u7ED3\u679C\u90FD\u53EF\u4EE5\u5355\u72EC\u53D1\u9001\u3002",
      "Unicode payload: caf\xE9, na\xEFve, r\xE9sum\xE9, \u0395\u03BB\u03BB\u03B7\u03BD\u03B9\u03BA\u03AC, \u0627\u0644\u0639\u0631\u0628\u064A\u0629.",
      'Escaping: "quoted", \\backslash,	tab; emoji: \u{1F408} \u{1F680} \u{1F9EA} \u{1F30D}.'
    ];
    return {
      id: `unicode-${index}`,
      title: `\u0414\u0430\u043D\u043D\u044B\u0435 / \u6570\u636E / data ${index} \u{1F408}`,
      body: Array.from({ length: 320 }, (_, line) => `${index}:${line} ${snippets[(line + index) % snippets.length]}`).join("\n"),
      labels: snippets,
      metadata: { languages: ["ru", "zh", "en", "el", "ar"], normalized: false, note: null }
    };
  }
  function makeFixtures() {
    return [
      { id: "query", description: "Small query envelope with projections and a parameterized filter", values: Array.from({ length: 64 }, (_, i) => makeQuery(i)) },
      { id: "entity", description: "Entity with mixed scalar fields and small nested objects", values: Array.from({ length: 64 }, (_, i) => makeEntity(i)) },
      { id: "projections", description: "64 varying selections of entity fields, with varying values", values: Array.from({ length: 64 }, (_, i) => makeProjection(i)) },
      { id: "nested10", description: "Ten entities with sellers, profiles and nested recent sales", values: Array.from({ length: 8 }, (_, i) => makeNested(i)) },
      { id: "batch100", description: "One complete result message containing 100 entities", values: Array.from({ length: 8 }, (_, i) => makeBatch(i)) },
      { id: "unicode", description: "Long multilingual UTF-8 text including emoji and JSON escapes", values: Array.from({ length: 8 }, (_, i) => makeUnicode(i)) }
    ];
  }
  function buildCodecs(typed2) {
    const textEncoder3 = new TextEncoder();
    const textDecoder = new TextDecoder("utf-8");
    const messagePackEncoderOptions = {
      useBigInt64: typed2,
      forceFloat32: false,
      forceIntegerToFloat: false,
      sortKeys: false,
      ignoreUndefined: false
    };
    const messagePackDecoderOptions = { useBigInt64: typed2, rawStrings: false };
    const messagePackEncoder = new Encoder(messagePackEncoderOptions);
    const messagePackDecoder = new Decoder(messagePackDecoderOptions);
    const commonOptions = {
      useRecords: false,
      structuredClone: false,
      bundleStrings: false,
      mapsAsObjects: true,
      useFloat32: 0,
      variableMapSize: false,
      sequential: false,
      copyBuffers: false
    };
    const msgpackrOptions = {
      ...commonOptions,
      moreTypes: false,
      useBigIntExtension: false,
      largeBigIntToFloat: false,
      largeBigIntToString: false,
      int64AsType: typed2 ? "bigint" : "number"
    };
    const cborOptions = {
      ...commonOptions,
      pack: false,
      alwaysUseFloat: false,
      tagUint8Array: false,
      useTag259ForMaps: false,
      largeBigIntToFloat: false,
      int64AsNumber: !typed2
    };
    const packr = new Packr({ ...msgpackrOptions });
    const unpackr = new Unpackr({ ...msgpackrOptions });
    const cborEncoder = new Encoder3({ ...cborOptions });
    const cborDecoder = new Decoder3({ ...cborOptions });
    return [
      {
        id: "json",
        format: "JSON UTF-8",
        encode: (value) => textEncoder3.encode(JSON.stringify(value)),
        decode: (bytes) => JSON.parse(textDecoder.decode(bytes)),
        options: { encoding: "UTF-8", textEncoderReused: true, textDecoderReused: true, customReplacer: false, customReviver: false },
        nativeAcceleration: false
      },
      {
        id: "msgpack",
        format: "MessagePack",
        encode: (value) => messagePackEncoder.encode(value),
        decode: (bytes) => messagePackDecoder.decode(bytes),
        options: { encoder: messagePackEncoderOptions, decoder: messagePackDecoderOptions, reusedInstances: true },
        nativeAcceleration: false
      },
      {
        id: "msgpackr",
        format: "MessagePack",
        encode: (value) => packr.pack(value),
        decode: (bytes) => unpackr.unpack(bytes),
        options: { ...msgpackrOptions, reusedInstances: true },
        nativeAcceleration: Boolean(isNativeAccelerationEnabled)
      },
      {
        id: "cbor-x",
        format: "CBOR",
        encode: (value) => cborEncoder.encode(value),
        decode: (bytes) => cborDecoder.decode(bytes),
        options: { ...cborOptions, reusedInstances: true },
        nativeAcceleration: Boolean(isNativeAccelerationEnabled2)
      }
    ];
  }
  function makeCodecs() {
    return buildCodecs(false);
  }
  function makeTypedCodecs() {
    return buildCodecs(true);
  }
  function equalValue(a, b) {
    const seen = /* @__PURE__ */ new WeakMap();
    const compare = (left, right) => {
      if (Object.is(left, right)) return true;
      if (typeof left !== typeof right || left === null || right === null) return false;
      if (typeof left !== "object") return false;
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
      if (!rights) seen.set(left, rights = /* @__PURE__ */ new WeakSet());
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
    const position5 = (sorted.length - 1) * fraction;
    const lower = Math.floor(position5);
    const upper = Math.ceil(position5);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position5 - lower);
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
    if (operation === "encode") {
      for (let i = 0; i < iterations; i += 1) {
        output = codec.encode(values[(i + offset) % corpusSize]);
        checksum = checksum + output.byteLength + output[0] + output[output.byteLength - 1] >>> 0;
      }
    } else {
      for (let i = 0; i < iterations; i += 1) {
        output = codec.decode(buffers[(i + offset) % corpusSize]);
        checksum = checksum + output.id.length + output.id.charCodeAt(0) >>> 0;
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
    do {
      const sample = runSample(codec, operation, values, buffers, iterations);
      checksum = checksum + sample.checksum >>> 0;
      elapsed += sample.elapsedMs;
      if (sample.elapsedMs > 0) rates.push(sample.elapsedMs / iterations);
      const multiplier = Math.min(4, Math.max(0.25, 10 / Math.max(sample.elapsedMs, 1e-3)));
      iterations = roundIterations(iterations * multiplier, corpusSize);
    } while (elapsed < warmupMs || rates.length < 2);
    const msPerOperation = quantile(rates.slice(-3), 0.5);
    return {
      iterations: roundIterations(targetMs / msPerOperation, corpusSize),
      checksum
    };
  }
  function assertEqual(actual, expected, description) {
    if (!equalValue(actual, expected)) throw new Error(`Correctness failure: ${description}`);
  }
  function codecProfile(codec) {
    return { id: codec.id, format: codec.format, options: codec.options, nativeAcceleration: codec.nativeAcceleration };
  }
  async function runBenchmarks({ rounds = 7, targetMs = 60, warmupMs = 80, progress = () => {
  } } = {}) {
    if (!Number.isInteger(rounds) || rounds < 2) throw new RangeError("rounds must be an integer >= 2");
    if (!Number.isFinite(targetMs) || targetMs <= 0) throw new RangeError("targetMs must be positive");
    if (!Number.isFinite(warmupMs) || warmupMs < 0) throw new RangeError("warmupMs must be non-negative");
    if (typeof progress !== "function") throw new TypeError("progress must be a function");
    const fixtures = makeFixtures();
    const codecs = makeCodecs();
    const results = [];
    const correctness = { passed: true, checks: 0, details: [] };
    let checksum = 0;
    for (let fixtureIndex = 0; fixtureIndex < fixtures.length; fixtureIndex += 1) {
      const fixture = fixtures[fixtureIndex];
      await progress(`${fixture.id}: preparing corpus and checking round trips`);
      const prepared = codecs.map((codec) => {
        const buffers = fixture.values.map((value, index) => {
          const bytes = Uint8Array.from(codec.encode(value));
          assertEqual(codec.decode(bytes), value, `${fixture.id}/${codec.id}/before/${index}`);
          correctness.checks += 1;
          return bytes;
        });
        return {
          codec,
          buffers,
          rawBytesMean: buffers.reduce((sum, bytes) => sum + bytes.byteLength, 0) / buffers.length
        };
      });
      for (const operation of ["encode", "decode"]) {
        await progress(`${fixture.id}: ${operation}, warming and measuring ${rounds} rounds`);
        const states = prepared.map((entry) => {
          const calibration = warmAndCalibrate(entry.codec, operation, fixture.values, entry.buffers, warmupMs, targetMs);
          checksum = checksum + calibration.checksum >>> 0;
          return { ...entry, iterations: calibration.iterations, samplesUs: [] };
        });
        for (let round = 0; round < rounds; round += 1) {
          for (let position5 = 0; position5 < states.length; position5 += 1) {
            const state = states[(position5 + round + fixtureIndex) % states.length];
            const sample = runSample(state.codec, operation, fixture.values, state.buffers, state.iterations, round % fixture.values.length);
            state.samplesUs.push(sample.elapsedMs * 1e3 / state.iterations);
            checksum = checksum + sample.checksum >>> 0;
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
            corpusSize: fixture.values.length
          });
        }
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
          passed: true
        });
      }
    }
    if (observableSink instanceof Uint8Array) checksum = checksum + observableSink.byteLength >>> 0;
    else if (observableSink?.id) checksum = checksum + observableSink.id.length >>> 0;
    return {
      settings: {
        rounds,
        targetMs,
        warmupMs,
        timer: "performance.now",
        fixtureSeed: FIXTURE_SEED,
        profile: "common-json-values",
        utf8Baseline: "reused TextEncoder and TextDecoder in both environments",
        iterationPolicy: "calibrated per codec/fixture/operation; whole corpus multiples; fixed across rounds",
        maxIterations: MAX_ITERATIONS,
        orderPolicy: "rotated per round and fixture",
        quantileMethod: "linear interpolation at (n - 1) * p",
        sampleMetric: "microseconds per operation averaged over one timed batch",
        includesCompression: false,
        includesTransport: false,
        fixtureDescriptions: fixtures.map(({ id, description, values }) => ({ id, description, corpusSize: values.length }))
      },
      codecProfiles: codecs.map(codecProfile),
      correctness,
      results,
      checksum
    };
  }

  // fidelity.mjs
  var fidelity_exports = {};
  __export(fidelity_exports, {
    checkFidelity: () => checkFidelity,
    exportFidelity: () => exportFidelity,
    fidelityCaseIds: () => fidelityCaseIds,
    fidelitySelfTest: () => fidelitySelfTest,
    fidelityValue: () => fidelityValue
  });
  var fidelityCaseIds = [
    "safe-integer",
    "bigint-zero",
    "int64-min",
    "int64-max",
    "uint64-max",
    "uint64-overflow",
    "uint128-max",
    "null",
    "bytes-empty",
    "bytes-32",
    "bytes-65536"
  ];
  function fidelityValue(id) {
    switch (id) {
      case "safe-integer":
        return Number.MAX_SAFE_INTEGER;
      case "bigint-zero":
        return 0n;
      case "int64-min":
        return -(1n << 63n);
      case "int64-max":
        return (1n << 63n) - 1n;
      case "uint64-max":
        return (1n << 64n) - 1n;
      case "uint64-overflow":
        return 1n << 64n;
      case "uint128-max":
        return (1n << 128n) - 1n;
      case "null":
        return null;
      case "bytes-empty":
        return new Uint8Array(0);
      case "bytes-32":
        return Uint8Array.from({ length: 32 }, (_, i) => i * 73 + 19 & 255);
      case "bytes-65536":
        return Uint8Array.from({ length: 65536 }, (_, i) => i * 73 + 19 & 255);
      default:
        throw new Error("Unknown fidelity case: " + id);
    }
  }
  function toBase64(bytes) {
    let text = "";
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  }
  function fromBase64(text) {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  }
  var typed = () => makeTypedCodecs();
  function exportFidelity(codecId, caseId) {
    const codec = typed().find((c) => c.id === codecId);
    if (!codec) throw new Error("Unknown codec: " + codecId);
    try {
      const bytes = Uint8Array.from(codec.encode(fidelityValue(caseId)));
      return { status: "encoded", bytes: bytes.byteLength, base64: toBase64(bytes) };
    } catch (error) {
      return { status: "encode-error", error: String(error.message ?? error) };
    }
  }
  function checkFidelity(codecId, caseId, serialized) {
    if (serialized.status !== "encoded") return { status: serialized.status, error: serialized.error };
    const codec = typed().find((c) => c.id === codecId);
    try {
      const actual = codec.decode(fromBase64(serialized.base64));
      const expected = fidelityValue(caseId);
      const exact = equalValue(actual, expected);
      const describe = (value) => value instanceof Uint8Array ? `Uint8Array(${value.length})` : `${typeof value}:${String(value)}`;
      return {
        status: exact ? "exact" : "mismatch",
        bytes: serialized.bytes,
        ...exact ? {} : { expected: describe(expected), actual: describe(actual) }
      };
    } catch (error) {
      return { status: "decode-error", error: String(error.message ?? error) };
    }
  }
  function fidelitySelfTest() {
    return typed().flatMap((codec) => fidelityCaseIds.map((caseId) => ({
      codec: codec.id,
      case: caseId,
      direction: "same-runtime",
      ...checkFidelity(codec.id, caseId, exportFidelity(codec.id, caseId))
    })));
  }

  // browser-entry.mjs
  function renderResults(result) {
    const body = document.querySelector("#results");
    body.replaceChildren();
    for (const row of result.results) {
      const tr = document.createElement("tr");
      for (const value of [row.fixture, row.codec, row.operation, row.medianUs.toFixed(3), row.iqrUs.toFixed(3), row.rawBytesMean.toFixed(0)]) {
        const td = document.createElement("td");
        td.textContent = value;
        tr.append(td);
      }
      body.append(tr);
    }
  }
  async function run(options = {}) {
    const status = document.querySelector("#status");
    const result = await runBenchmarks({ ...options, progress(message) {
      status.textContent = typeof message === "string" ? message : JSON.stringify(message);
      console.log("BENCH_PROGRESS " + status.textContent);
    } });
    const wrapped = {
      environment: {
        runtime: "browser",
        userAgent: navigator.userAgent,
        hardwareConcurrency: navigator.hardwareConcurrency,
        crossOriginIsolated: globalThis.crossOriginIsolated
      },
      recordedAt: (/* @__PURE__ */ new Date()).toISOString(),
      ...result
    };
    globalThis.lastBenchmarkResult = wrapped;
    renderResults(result);
    status.textContent = "Done. These are codec timings for this runtime, excluding the network and application UI.";
    return wrapped;
  }
  async function gate(codecId, token) {
    const codec = makeCodecs().find((c) => c.id === codecId);
    if (!codec) throw new Error("Unknown codec");
    const started = performance.now();
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 15e3);
    let pending = new Uint8Array(0), released = false, firstMs = null;
    const events = [];
    try {
      const response = await fetch(`/gate?codec=${encodeURIComponent(codecId)}&token=${encodeURIComponent(token)}`, { signal: abort.signal });
      if (!response.ok || !response.body) throw new Error("Gate response unavailable");
      const reader = response.body.getReader();
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        const joined = new Uint8Array(pending.length + part.value.length);
        joined.set(pending);
        joined.set(part.value, pending.length);
        pending = joined;
        while (pending.length >= 4) {
          const size = new DataView(pending.buffer, pending.byteOffset, pending.byteLength).getUint32(0, false);
          if (size > 1024 * 1024) throw new Error("Frame exceeds limit");
          if (pending.length < size + 4) break;
          const event = codec.decode(pending.subarray(4, size + 4));
          pending = pending.slice(size + 4);
          if (firstMs === null) firstMs = performance.now() - started;
          events.push(event);
          if (events.length === 9) {
            if (!events.every((e, i) => e.kind === "data" && e.entity === i)) throw new Error("Unexpected fast results");
            const release = await fetch("/release?token=" + encodeURIComponent(token), { method: "POST", signal: abort.signal });
            if (!release.ok) throw new Error("Gate release failed");
            released = true;
          }
        }
      }
      if (pending.length) throw new Error("Truncated frame");
      if (!released || events.length !== 11 || events[9].entity !== 9 || events[10].kind !== "complete") throw new Error("Unexpected gate completion");
      return {
        codec: codecId,
        passed: true,
        fastResultsBeforeRelease: 9,
        events: events.length,
        firstObservedMs: firstMs,
        elapsedMs: performance.now() - started,
        note: "Deterministic delivery check over loopback HTTP; timings are not codec ranking."
      };
    } finally {
      clearTimeout(timeout);
    }
  }
  globalThis.LitaBench = { ...core_exports, ...fidelity_exports, run, gate };
  document.querySelector("#run").addEventListener("click", () => run().catch((error) => {
    document.querySelector("#status").textContent = String(error);
  }));
  document.querySelector("#download").addEventListener("click", () => {
    if (!globalThis.lastBenchmarkResult) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(globalThis.lastBenchmarkResult, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "browser.json";
    a.click();
    URL.revokeObjectURL(url);
  });
})();

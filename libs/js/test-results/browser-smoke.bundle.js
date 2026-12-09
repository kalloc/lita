"use strict";
(() => {
  // src/types.mjs
  var MAX_SAFE = Number.MAX_SAFE_INTEGER;
  var MAX_U32 = 4294967295;
  var MIN_I64 = -(1n << 63n);
  var MAX_I64 = (1n << 63n) - 1n;
  var MAX_U64 = (1n << 64n) - 1n;
  var LIMITS = Object.freeze({ maxBytes: 1048576, maxDepth: 64, maxValues: 1e5, maxStreams: 4096 });
  var LitaError = class extends Error {
    constructor(code, message) {
      super(message);
      this.name = "LitaError";
      this.code = code;
    }
  };
  function fail(code, message) {
    throw new LitaError(code, message);
  }
  function integer(value, minimum, maximum, what = "integer") {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum || value > maximum) fail("value", `invalid ${what}`);
    return value;
  }
  function exactBigInt(value, what = "integer") {
    if (typeof value === "bigint") return value;
    if (typeof value === "number" && Number.isSafeInteger(value) && !Object.is(value, -0)) return BigInt(value);
    fail("value", `${what} requires an exact bigint or safe integer`);
  }
  function magnitudeLength(value) {
    const magnitude = value < 0n ? -value : value;
    return magnitude === 0n ? 0 : Math.ceil(magnitude.toString(16).length / 2);
  }
  var StreamRef = class {
    constructor(streamId, mode = 0, order = 0) {
      this.streamId = integer(streamId, 1, MAX_U32, "stream ID");
      this.mode = integer(mode, 0, 1, "stream mode");
      this.order = integer(order, 0, 1, "stream order");
      Object.freeze(this);
    }
  };
  var I64 = class {
    constructor(value) {
      this.value = exactBigInt(value);
      if (this.value < MIN_I64 || this.value > MAX_I64) fail("value", "I64 out of range");
      Object.freeze(this);
    }
  };
  var U64 = class {
    constructor(value) {
      this.value = exactBigInt(value);
      if (this.value < 0n || this.value > MAX_U64) fail("value", "U64 out of range");
      Object.freeze(this);
    }
  };
  var BigInteger = class {
    constructor(value) {
      this.value = exactBigInt(value);
      if (magnitudeLength(this.value) > 4096) fail("limit", "BigInteger exceeds 4096 magnitude bytes");
      Object.freeze(this);
    }
  };
  var Decimal = class {
    constructor(exponent, coefficient) {
      this.exponent = integer(exponent, -2147483648, 2147483647, "decimal exponent");
      this.coefficient = exactBigInt(coefficient);
      if (magnitudeLength(this.coefficient) > 4096) fail("limit", "Decimal coefficient exceeds 4096 magnitude bytes");
      Object.freeze(this);
    }
  };
  var Float64 = class {
    constructor(value) {
      if (typeof value !== "number" || !Number.isFinite(value)) fail("value", "Float64 must be finite");
      this.value = value;
      Object.freeze(this);
    }
  };
  function wellFormed(value) {
    if (typeof value.isWellFormed === "function") return value.isWellFormed();
    for (let i = 0; i < value.length; i++) {
      const first = value.charCodeAt(i);
      if (first >= 55296 && first <= 56319) {
        const second = value.charCodeAt(++i);
        if (!(second >= 56320 && second <= 57343)) return false;
      } else if (first >= 56320 && first <= 57343) return false;
    }
    return true;
  }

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
    constructor(options2) {
      if (options2) {
        if (options2.useRecords === false && options2.mapsAsObjects === void 0)
          options2.mapsAsObjects = true;
        if (options2.sequential && options2.trusted !== false) {
          options2.trusted = true;
          if (!options2.structures && options2.useRecords != false) {
            options2.structures = [];
            if (!options2.maxSharedStructures)
              options2.maxSharedStructures = 0;
          }
        }
        if (options2.structures)
          options2.structures.sharedLength = options2.structures.length;
        else if (options2.getStructures) {
          (options2.structures = []).uninitialized = true;
          options2.structures.sharedLength = 0;
        }
        if (options2.int64AsNumber) {
          options2.int64AsType = "number";
        }
      }
      Object.assign(this, options2);
    }
    unpack(source, options2) {
      if (src) {
        return saveState(() => {
          clearSource();
          try {
            return this ? this.unpack(source, options2) : _Unpackr.prototype.unpack.call(defaultOptions, source, options2);
          } catch (error) {
            if (error && typeof error == "object")
              nestedUnpackErrors.add(error);
            throw error;
          }
        });
      }
      if (!source.buffer && source.constructor === ArrayBuffer)
        source = typeof Buffer !== "undefined" ? Buffer.from(source) : new Uint8Array(source);
      if (typeof options2 === "object") {
        srcEnd = options2.end || source.length;
        position = options2.start || 0;
      } else {
        position = 0;
        srcEnd = options2 > -1 ? options2 : source.length;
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
          return checkedRead(options2);
        } else if (!currentStructures || currentStructures.length > 0) {
          currentStructures = [];
        }
      } else {
        currentUnpackr = defaultOptions;
        if (!currentStructures || currentStructures.length > 0)
          currentStructures = [];
      }
      return checkedRead(options2);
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
    decode(source, options2) {
      return this.unpack(source, options2);
    }
  };
  var nestedUnpackErrors = /* @__PURE__ */ new WeakSet();
  function checkedRead(options2) {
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
        if (!(options2 && options2.lazy) && result)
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
      let view2 = new DataView(data.buffer, data.byteOffset, data.byteLength);
      let decode2 = (start, end) => {
        let length = end - start;
        if (length <= 40) {
          let out = view2.getBigUint64(start);
          for (let i = start + 8; i < end; i += 8) {
            out <<= BigInt(64);
            out |= view2.getBigUint64(i);
          }
          return out;
        }
        let middle = start + (length >> 4 << 3);
        let left = decode2(start, middle);
        let right = decode2(middle, end);
        return left << BigInt((end - middle) * 8) | right;
      };
      head = head << BigInt((view2.byteLength - headLength) * 8) | decode2(headLength, view2.byteLength);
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
    let target2;
    if (token >= 144 && token < 160 || token == 220 || token == 221)
      target2 = [];
    else if (token >= 128 && token < 144 || token == 222 || token == 223)
      target2 = /* @__PURE__ */ new Map();
    else if ((token >= 199 && token <= 201 || token >= 212 && token <= 216) && src[position + 1] === 115)
      target2 = /* @__PURE__ */ new Set();
    else
      target2 = {};
    let refEntry = { target: target2 };
    referenceMap.set(id, refEntry);
    let targetProperties = read();
    if (!refEntry.used) {
      return refEntry.target = targetProperties;
    } else {
      Object.assign(target2, targetProperties);
    }
    if (target2 instanceof Map)
      for (let [k, v] of targetProperties.entries()) target2.set(k, v);
    if (target2 instanceof Set)
      for (let i of Array.from(targetProperties)) target2.add(i);
    return target2;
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
  function addExtension(extension) {
    if (extension.unpack)
      currentExtensions[extension.type] = extension.unpack;
    else
      currentExtensions[extension.type] = extension;
  }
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
    constructor(options2) {
      super(options2);
      this.offset = 0;
      let typeBuffer;
      let start;
      let hasSharedUpdate;
      let structures;
      let referenceMap2;
      let encodeUtf8 = ByteArray.prototype.utf8Write ? function(string, position3) {
        return target.utf8Write(string, position3, target.byteLength - position3);
      } : textEncoder && textEncoder.encodeInto ? function(string, position3) {
        return textEncoder.encodeInto(string, target.subarray(position3)).written;
      } : false;
      let packr = this;
      if (!options2)
        options2 = {};
      let isSequential = options2 && options2.sequential;
      let hasSharedStructures = options2.structures || options2.saveStructures;
      let maxSharedStructures = options2.maxSharedStructures;
      if (maxSharedStructures == null)
        maxSharedStructures = hasSharedStructures ? 32 : 0;
      if (maxSharedStructures > 8160)
        throw new Error("Maximum maxSharedStructure is 8160");
      if (options2.structuredClone && options2.moreTypes == void 0) {
        this.moreTypes = true;
      }
      let maxOwnStructures = options2.maxOwnStructures;
      if (maxOwnStructures == null)
        maxOwnStructures = hasSharedStructures ? 32 : 64;
      if (!this.structures && options2.useRecords != false)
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
          return saveState2(value, encodeOptions);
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
        referenceMap2 = packr.structuredClone ? /* @__PURE__ */ new Map() : null;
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
          if (referenceMap2 && referenceMap2.idsToInsert) {
            let idsToInsert = referenceMap2.idsToInsert.sort((a, b) => a.offset > b.offset ? 1 : -1);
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
            referenceMap2 = null;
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
      const saveState2 = (value, encodeOptions) => {
        let savedTarget = target;
        let savedTargetView = targetView;
        let savedPosition = position2;
        let savedSafeEnd = safeEnd;
        let savedBundledStrings = bundledStrings2;
        let savedStart = start;
        let savedReferenceMap = referenceMap2;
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
          referenceMap2 = savedReferenceMap;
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
            if (referenceMap2) {
              let referee = referenceMap2.get(value);
              if (referee) {
                if (!referee.id) {
                  let idsToInsert = referenceMap2.idsToInsert || (referenceMap2.idsToInsert = []);
                  referee.id = idsToInsert.push(referee);
                }
                target[position2++] = 214;
                target[position2++] = 112;
                targetView.setUint32(position2, referee.id);
                position2 += 4;
                return;
              } else
                referenceMap2.set(value, { offset: position2 - start });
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
      const writeRecord = this.useRecords === false ? writePlainObject : options2.progressiveRecords && !useTwoByteRecords && maxOwnStructures > 0 ? (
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
        let { target: target2, targetView: targetView2, position: position3 } = allocateForWrite(6);
        target2[position3++] = 214;
        target2[position3++] = 255;
        targetView2.setUint32(position3, seconds);
      } else if (seconds > 0 && seconds < 17179869184) {
        let { target: target2, targetView: targetView2, position: position3 } = allocateForWrite(10);
        target2[position3++] = 215;
        target2[position3++] = 255;
        targetView2.setUint32(position3, date.getMilliseconds() * 4e6 + (seconds / 4294967296 >> 0));
        targetView2.setUint32(position3 + 4, seconds);
      } else if (isNaN(seconds)) {
        if (this.onInvalidDate) {
          allocateForWrite(0);
          return pack2(this.onInvalidDate());
        }
        let { target: target2, targetView: targetView2, position: position3 } = allocateForWrite(3);
        target2[position3++] = 212;
        target2[position3++] = 255;
        target2[position3++] = 255;
      } else {
        let { target: target2, targetView: targetView2, position: position3 } = allocateForWrite(15);
        target2[position3++] = 199;
        target2[position3++] = 12;
        target2[position3++] = 255;
        targetView2.setUint32(position3, date.getMilliseconds() * 1e6);
        targetView2.setBigInt64(position3 + 4, BigInt(Math.floor(seconds)));
      }
    }
  }, {
    pack(set, allocateForWrite, pack2) {
      if (this.setAsEmptyObject) {
        allocateForWrite(0);
        return pack2({});
      }
      let array = Array.from(set);
      let { target: target2, position: position3 } = allocateForWrite(this.moreTypes ? 3 : 0);
      if (this.moreTypes) {
        target2[position3++] = 212;
        target2[position3++] = 115;
        target2[position3++] = 0;
      }
      pack2(array);
    }
  }, {
    pack(error, allocateForWrite, pack2) {
      let { target: target2, position: position3 } = allocateForWrite(this.moreTypes ? 3 : 0);
      if (this.moreTypes) {
        target2[position3++] = 212;
        target2[position3++] = 101;
        target2[position3++] = 0;
      }
      let errorData = [error.name, error.message, error.cause];
      if (typeof AggregateError === "function" && error instanceof AggregateError) {
        errorData.push(error.errors);
      }
      pack2(errorData);
    }
  }, {
    pack(regex, allocateForWrite, pack2) {
      let { target: target2, position: position3 } = allocateForWrite(this.moreTypes ? 3 : 0);
      if (this.moreTypes) {
        target2[position3++] = 212;
        target2[position3++] = 120;
        target2[position3++] = 0;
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
      let { target: target2, position: position3 } = allocateForWrite(1);
      target2[position3] = 193;
    }
  }];
  var builtInExtensionCount = extensions.length;
  function writeExtBuffer(typedArray, type, allocateForWrite, encode2) {
    let length = typedArray.byteLength;
    if (length + 1 < 256) {
      var { target: target2, position: position3 } = allocateForWrite(4 + length);
      target2[position3++] = 199;
      target2[position3++] = length + 1;
    } else if (length + 1 < 65536) {
      var { target: target2, position: position3 } = allocateForWrite(5 + length);
      target2[position3++] = 200;
      target2[position3++] = length + 1 >> 8;
      target2[position3++] = length + 1 & 255;
    } else {
      var { target: target2, position: position3, targetView: targetView2 } = allocateForWrite(7 + length);
      target2[position3++] = 201;
      targetView2.setUint32(position3, length + 1);
      position3 += 4;
    }
    target2[position3++] = 116;
    target2[position3++] = type;
    if (!typedArray.buffer) typedArray = new Uint8Array(typedArray);
    target2.set(new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength), position3);
  }
  function writeBuffer(buffer, allocateForWrite) {
    if (buffer.BYTES_PER_ELEMENT !== 1)
      buffer = buffer.buffer ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength) : new Uint8Array(buffer);
    let length = buffer.byteLength;
    var target2, position3;
    if (length < 256) {
      var { target: target2, position: position3 } = allocateForWrite(length + 2);
      target2[position3++] = 196;
      target2[position3++] = length;
    } else if (length < 65536) {
      var { target: target2, position: position3 } = allocateForWrite(length + 3);
      target2[position3++] = 197;
      target2[position3++] = length >> 8;
      target2[position3++] = length & 255;
    } else {
      var { target: target2, position: position3, targetView: targetView2 } = allocateForWrite(length + 5);
      target2[position3++] = 198;
      targetView2.setUint32(position3, length);
      position3 += 4;
    }
    target2.set(buffer, position3);
  }
  function writeExtensionData(result, target2, position3, type) {
    let length = result.length;
    switch (length) {
      case 1:
        target2[position3++] = 212;
        break;
      case 2:
        target2[position3++] = 213;
        break;
      case 4:
        target2[position3++] = 214;
        break;
      case 8:
        target2[position3++] = 215;
        break;
      case 16:
        target2[position3++] = 216;
        break;
      default:
        if (length < 256) {
          target2[position3++] = 199;
          target2[position3++] = length;
        } else if (length < 65536) {
          target2[position3++] = 200;
          target2[position3++] = length >> 8;
          target2[position3++] = length & 255;
        } else {
          target2[position3++] = 201;
          target2[position3++] = length >> 24;
          target2[position3++] = length >> 16 & 255;
          target2[position3++] = length >> 8 & 255;
          target2[position3++] = length & 255;
        }
    }
    target2[position3++] = type;
    target2.set(result, position3);
    position3 += length;
    return position3;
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
      let position3 = offset + distanceToMove;
      serialized[position3++] = 214;
      serialized[position3++] = 105;
      serialized[position3++] = id >> 24;
      serialized[position3++] = id >> 16 & 255;
      serialized[position3++] = id >> 8 & 255;
      serialized[position3++] = id & 255;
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
  function addExtension2(extension) {
    if (extension.Class) {
      if (!extension.pack && !extension.write)
        throw new Error("Extension has no pack or write function");
      if (extension.pack && !extension.type)
        throw new Error("Extension has no type (numeric code to identify the extension)");
      extensionClasses.unshift(extension.Class);
      extensions.unshift(extension);
    }
    addExtension(extension);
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

  // src/codec.mjs
  var utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  var encoder = new TextEncoder();
  var view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function bigintBody(value) {
    let magnitude = value < 0n ? -value : value;
    const output = new Uint8Array(1 + magnitudeLength(value));
    output[0] = Number(value < 0n);
    for (let i = output.length - 1; i > 0; i--) {
      output[i] = Number(magnitude & 255n);
      magnitude >>= 8n;
    }
    return output;
  }
  function bigintFromBody(bytes) {
    if (bytes.length < 1 || bytes.length > 4097 || bytes[0] > 1 || bytes.length > 1 && bytes[1] === 0 || bytes.length === 1 && bytes[0] === 1) fail("extension", "invalid BigInteger body");
    let value = 0n;
    for (let i = 1; i < bytes.length; i++) value = value << 8n | BigInt(bytes[i]);
    return bytes[0] ? -value : value;
  }
  function extensionValue(type, bytes) {
    const data = view(bytes);
    switch (type) {
      case 1:
        if (bytes.length !== 6) fail("extension", "StreamRef body must contain 6 bytes");
        return new StreamRef(data.getUint32(0), bytes[4], bytes[5]);
      case 2:
        return new BigInteger(bigintFromBody(bytes));
      case 3:
        if (bytes.length < 5 || bytes.length > 4101) fail("extension", "invalid Decimal body");
        return new Decimal(data.getInt32(0), bigintFromBody(bytes.subarray(4)));
      case 4:
        if (bytes.length !== 8) fail("extension", "I64 body must contain 8 bytes");
        return new I64(data.getBigInt64(0));
      case 5:
        if (bytes.length !== 8) fail("extension", "U64 body must contain 8 bytes");
        return new U64(data.getBigUint64(0));
      default:
        fail("extension", "unknown MessagePack extension");
    }
  }
  for (const [Class, type, pack2] of [
    [StreamRef, 1, (value) => {
      const out = new Uint8Array(6);
      view(out).setUint32(0, value.streamId);
      out[4] = value.mode;
      out[5] = value.order;
      return out;
    }],
    [BigInteger, 2, (value) => bigintBody(value.value)],
    [Decimal, 3, (value) => {
      const coefficient = bigintBody(value.coefficient), out = new Uint8Array(4 + coefficient.length);
      view(out).setInt32(0, value.exponent);
      out.set(coefficient, 4);
      return out;
    }],
    [I64, 4, (value) => {
      const out = new Uint8Array(8);
      view(out).setBigInt64(0, value.value);
      return out;
    }],
    [U64, 5, (value) => {
      const out = new Uint8Array(8);
      view(out).setBigUint64(0, value.value);
      return out;
    }]
  ]) addExtension2({ Class, type, pack: pack2, unpack: (bytes) => extensionValue(type, bytes) });
  var NativeScalar = class {
    constructor(kind, value) {
      this.kind = kind;
      this.value = value;
    }
  };
  addExtension2({ Class: NativeScalar, type: 99, pack(value, allocate) {
    const out = allocate(9);
    if (value.kind === "float") {
      out.target[out.position] = 203;
      out.targetView.setFloat64(out.position + 1, value.value);
    } else if (value.value < 0n) {
      out.target[out.position] = 211;
      out.targetView.setBigInt64(out.position + 1, value.value);
    } else {
      out.target[out.position] = 207;
      out.targetView.setBigUint64(out.position + 1, value.value);
    }
  } });
  var options = Object.freeze({ useRecords: false, mapsAsObjects: false, sequential: false, structuredClone: false, bundleStrings: false, useFloat32: 0, variableMapSize: true, moreTypes: false, useBigIntExtension: false, largeBigIntToFloat: false, largeBigIntToString: false, int64AsType: "bigint", copyBuffers: true, useToJSON: false });
  function prepare(value, limits) {
    let nodes = 0, estimatedBytes = 0;
    const ancestors = /* @__PURE__ */ new Set();
    function account(bytes) {
      estimatedBytes += bytes;
      if (estimatedBytes > limits.maxBytes) fail("limit", "encoded value exceeds byte budget");
    }
    const containerHeader = (count) => count < 16 ? 1 : count <= 65535 ? 3 : 5;
    const extSize = (length) => length + ([1, 2, 4, 8, 16].includes(length) ? 2 : length <= 255 ? 3 : length <= 65535 ? 4 : 6);
    function visit(item, depth) {
      if (depth > limits.maxDepth || ++nodes > limits.maxValues) fail("limit", "value depth or node budget exceeded");
      if (item === null || typeof item === "boolean") {
        account(1);
        return item;
      }
      if (typeof item === "string") {
        if (item.length > limits.maxBytes || !wellFormed(item)) fail("value", "invalid UTF-16 string or byte budget");
        const length = encoder.encode(item).length;
        account(length + (length < 32 ? 1 : length <= 255 ? 2 : length <= 65535 ? 3 : 5));
        return item;
      }
      if (item instanceof Float64) {
        account(9);
        return new NativeScalar("float", new Float64(item.value).value);
      }
      if (typeof item === "number") {
        if (!Number.isFinite(item)) fail("value", "non-finite number");
        if (Object.is(item, -0) || !Number.isInteger(item)) {
          account(9);
          return new NativeScalar("float", item);
        }
        if (!Number.isSafeInteger(item)) fail("value", "unsafe Number integer; pass bigint or Float64");
        account(item >= 0 ? item < 128 ? 1 : item <= 255 ? 2 : item <= 65535 ? 3 : item <= MAX_U32 ? 5 : 9 : item >= -32 ? 1 : item >= -128 ? 2 : item >= -32768 ? 3 : item >= -2147483648 ? 5 : 9);
        return item < -2147483648 || item > MAX_U32 ? new NativeScalar("integer", BigInt(item)) : item;
      }
      if (typeof item === "bigint") {
        if (item < MIN_I64 || item > MAX_U64) fail("value", "generic integer exceeds native64; use BigInteger");
        account(item >= 0n ? item < 128n ? 1 : item <= 255n ? 2 : item <= 65535n ? 3 : item <= BigInt(MAX_U32) ? 5 : 9 : item >= -32n ? 1 : item >= -128n ? 2 : item >= -32768n ? 3 : item >= -2147483648n ? 5 : 9);
        return item >= -2147483648n && item <= BigInt(MAX_U32) ? Number(item) : new NativeScalar("integer", item);
      }
      if (item instanceof Uint8Array) {
        account(item.length + (item.length <= 255 ? 2 : item.length <= 65535 ? 3 : 5));
        return item;
      }
      if (item instanceof StreamRef) {
        account(extSize(6));
        return new StreamRef(item.streamId, item.mode, item.order);
      }
      if (item instanceof I64) {
        account(extSize(8));
        return new I64(item.value);
      }
      if (item instanceof U64) {
        account(extSize(8));
        return new U64(item.value);
      }
      if (item instanceof BigInteger) {
        const result = new BigInteger(item.value);
        account(extSize(1 + magnitudeLength(result.value)));
        return result;
      }
      if (item instanceof Decimal) {
        const result = new Decimal(item.exponent, item.coefficient);
        account(extSize(5 + magnitudeLength(result.coefficient)));
        return result;
      }
      if (Array.isArray(item) || item instanceof Map) {
        if (ancestors.has(item)) fail("value", "cyclic value");
        ancestors.add(item);
        let output;
        if (item instanceof Map) {
          if (item.size * 2 > limits.maxValues - nodes) fail("limit", "map count exceeds node budget");
          account(containerHeader(item.size));
          const keys = [...item.keys()];
          for (const key of keys) if (typeof key !== "number" || !Number.isInteger(key) || key < 1 || key > MAX_U32) fail("map-key", "map key must be positive u32");
          keys.sort((a, b) => a - b);
          output = /* @__PURE__ */ new Map();
          for (const key of keys) {
            visit(key, depth + 1);
            output.set(key, visit(item.get(key), depth + 1));
          }
        } else {
          if (item.length > limits.maxValues - nodes) fail("limit", "array count exceeds node budget");
          account(containerHeader(item.length));
          output = item.map((child) => visit(child, depth + 1));
          if (Object.keys(output).length !== item.length) fail("value", "sparse arrays are unsupported");
        }
        ancestors.delete(item);
        return output;
      }
      fail("value", "unsupported JavaScript value; use numeric Map");
    }
    return visit(value, 0);
  }
  function validateValue(value, limits = LIMITS) {
    prepare(value, limits);
    return value;
  }
  function scan(bytes, limits = LIMITS) {
    if (!(bytes instanceof Uint8Array)) fail("value", "expected Uint8Array");
    if (!bytes.length || bytes.length > limits.maxBytes) fail("limit", "encoded value size out of range");
    const data = view(bytes), overrides = [], path = [];
    let cursor = 0, nodes = 0;
    const need = (count) => {
      if (!Number.isSafeInteger(count) || count < 0 || count > bytes.length - cursor) fail("truncated", "truncated MessagePack value");
    };
    const length = (width) => {
      need(width);
      const n = width === 1 ? bytes[cursor] : width === 2 ? data.getUint16(cursor) : data.getUint32(cursor);
      cursor += width;
      return n;
    };
    function read2(depth, isKey = false) {
      if (depth > limits.maxDepth || ++nodes > limits.maxValues) fail("limit", "value depth or node budget exceeded");
      need(1);
      const tag = bytes[cursor++];
      let numeric, count, kind, extensionType;
      if (tag <= 127) numeric = tag;
      else if (tag >= 224) numeric = tag - 256;
      else if ((tag & 240) === 128) {
        kind = "map";
        count = tag & 15;
      } else if ((tag & 240) === 144) {
        kind = "array";
        count = tag & 15;
      } else if ((tag & 224) === 160) {
        kind = "string";
        count = tag & 31;
      } else switch (tag) {
        case 192:
        case 194:
        case 195:
          kind = "scalar";
          break;
        case 204:
          numeric = length(1);
          break;
        case 205:
          numeric = length(2);
          break;
        case 206:
          numeric = length(4);
          break;
        case 207:
          need(8);
          numeric = data.getBigUint64(cursor);
          cursor += 8;
          break;
        case 208:
          need(1);
          numeric = data.getInt8(cursor++);
          break;
        case 209:
          need(2);
          numeric = data.getInt16(cursor);
          cursor += 2;
          break;
        case 210:
          need(4);
          numeric = data.getInt32(cursor);
          cursor += 4;
          break;
        case 211:
          need(8);
          numeric = data.getBigInt64(cursor);
          cursor += 8;
          break;
        case 203: {
          need(8);
          const value = data.getFloat64(cursor);
          cursor += 8;
          if (!Number.isFinite(value)) fail("value", "non-finite Float64");
          overrides.push({ path: [...path], value: new Float64(value) });
          kind = "scalar";
          break;
        }
        case 196:
        case 197:
        case 198:
          kind = "bytes";
          count = length(1 << tag - 196);
          break;
        case 217:
        case 218:
        case 219:
          kind = "string";
          count = length(1 << tag - 217);
          break;
        case 220:
        case 221:
          kind = "array";
          count = length(tag === 220 ? 2 : 4);
          break;
        case 222:
        case 223:
          kind = "map";
          count = length(tag === 222 ? 2 : 4);
          break;
        case 199:
        case 200:
        case 201:
          kind = "extension";
          count = length(1 << tag - 199);
          break;
        case 212:
        case 213:
        case 214:
        case 215:
        case 216:
          kind = "extension";
          count = 1 << tag - 212;
          break;
        default:
          fail("type", tag === 202 ? "float32 is outside the profile" : "unsupported MessagePack tag");
      }
      if (isKey) {
        if (numeric === void 0 || numeric < 1 || numeric > MAX_U32) fail("map-key", "map key must be positive u32 integer");
        return Number(numeric);
      }
      if (numeric !== void 0 || kind === "scalar") return;
      if (kind === "string" || kind === "bytes") {
        need(count);
        if (kind === "string") {
          let value;
          try {
            value = utf8.decode(bytes.subarray(cursor, cursor + count));
          } catch {
            fail("utf8", "invalid UTF-8 string");
          }
          if (value.charCodeAt(0) === 65279) overrides.push({ path: [...path], value });
        }
        cursor += count;
        return;
      }
      if (kind === "extension") {
        need(count + 1);
        extensionType = data.getInt8(cursor++);
        extensionValue(extensionType, bytes.subarray(cursor, cursor + count));
        cursor += count;
        return;
      }
      if (kind === "array") {
        if (count > limits.maxValues - nodes || count > bytes.length - cursor) fail("limit", "array count exceeds input or node budget");
        for (let i = 0; i < count; i++) {
          path.push(i);
          read2(depth + 1);
          path.pop();
        }
        return;
      }
      if (kind === "map") {
        if (count * 2 > limits.maxValues - nodes || count * 2 > bytes.length - cursor) fail("limit", "map count exceeds input or node budget");
        const seen = /* @__PURE__ */ new Set();
        for (let i = 0; i < count; i++) {
          const key = read2(depth + 1, true);
          if (seen.has(key)) fail("duplicate-key", "duplicate numeric map key");
          seen.add(key);
          path.push(key);
          read2(depth + 1);
          path.pop();
        }
        return;
      }
      fail("type", "unsupported MessagePack value");
    }
    read2(0);
    if (cursor !== bytes.length) fail("trailing", "trailing bytes after MessagePack value");
    return { overrides, nodes };
  }
  function normalize(value) {
    if (typeof value === "bigint") return value >= -BigInt(MAX_SAFE) && value <= BigInt(MAX_SAFE) ? Number(value) : value;
    if (value instanceof Map) {
      const output = /* @__PURE__ */ new Map();
      for (const [key, child] of value) output.set(Number(key), normalize(child));
      return output;
    }
    if (Array.isArray(value)) return value.map(normalize);
    return value;
  }
  function createValueCodec(options2 = {}) {
    const limits = Object.freeze({ ...LIMITS, ...options2 });
    for (const key of ["maxBytes", "maxDepth", "maxValues"]) if (!Number.isSafeInteger(limits[key]) || limits[key] < (key === "maxDepth" ? 0 : 1) || limits[key] > LIMITS[key]) fail("limit", `invalid ${key}`);
    const packer = new Packr(optionsForCodec()), unpacker = new Unpackr(optionsForCodec());
    return Object.freeze({
      limits,
      encode(value) {
        try {
          const prepared = prepare(value, limits), bytes = packer.pack(prepared);
          if (bytes.length > limits.maxBytes) fail("limit", "encoded value exceeds byte budget");
          scan(bytes, limits);
          return Uint8Array.from(bytes);
        } catch (error) {
          if (error instanceof LitaError) throw error;
          throw new LitaError("encode", error.message);
        }
      },
      decode(bytes) {
        try {
          const { overrides } = scan(bytes, limits);
          let result = normalize(unpacker.unpack(bytes));
          for (const override of overrides) {
            if (!override.path.length) {
              result = override.value;
              continue;
            }
            let parent = result;
            for (let i = 0; i < override.path.length - 1; i++) parent = parent instanceof Map ? parent.get(override.path[i]) : parent[override.path[i]];
            const key = override.path.at(-1);
            if (parent instanceof Map) parent.set(key, override.value);
            else parent[key] = override.value;
          }
          return result;
        } catch (error) {
          if (error instanceof LitaError) throw error;
          throw new LitaError("decode", error.message);
        }
      }
    });
  }
  function optionsForCodec() {
    return { ...options };
  }

  // src/protocol.mjs
  var Op = Object.freeze({ QUERY: 1, START: 16, RESULT: 17, ERROR: 18, STREAM_ITEM: 19, STREAM_END: 20, COMPLETE: 21, REJECT: 22, CREDIT: 32, CANCEL: 33 });
  var CLIENT_OPS = /* @__PURE__ */ new Set([1, 32, 33]);
  var SERVER_OPS = /* @__PURE__ */ new Set([16, 17, 18, 19, 20, 21, 22]);
  var DEFAULT_PROFILE = "0.5";
  function profileInfo(profile = DEFAULT_PROFILE) {
    if (profile !== "0.4" && profile !== "0.5") fail("profile", "unsupported Lita profile");
    return Object.freeze({ profile, prefix: Uint8Array.of(76, 73, 84, 65, 0, profile === "0.5" ? 5 : 4, 1, 0), subprotocol: `lita.v${profile}.msgpack`, mediaType: `application/vnd.lita.stream;version=${profile};codec=msgpack` });
  }
  function exactMap(value, required, optional = [], what = "record") {
    if (!(value instanceof Map)) fail("event", `${what} must be a numeric Map`);
    for (const key of required) if (!value.has(key)) fail("event", `${what} missing key ${key}`);
    for (const key of value.keys()) if (!required.includes(key) && !optional.includes(key)) fail("event", `${what} has unsupported key ${String(key)}`);
    return value;
  }
  function text(value, nonempty = false, what = "string") {
    if (typeof value !== "string" || nonempty && !value.length) fail("event", `invalid ${what}`);
  }
  var uint = (value, what = "ID") => integer(value, 1, MAX_U32, what);
  var safe = (value, what = "counter") => integer(value, 0, MAX_SAFE, what);
  function errorRecord(value) {
    exactMap(value, [1, 2], [3], "error");
    text(value.get(1), true, "error code");
    text(value.get(2), false, "error message");
    if (value.has(3) && typeof value.get(3) !== "boolean") fail("event", "retryable must be bool");
  }
  function references(value) {
    const found = [], ancestors = /* @__PURE__ */ new Set();
    let count = 0;
    function visit(item, depth) {
      if (depth > 64 || ++count > 1e5) fail("limit", "value traversal budget exceeded");
      if (item instanceof StreamRef) {
        found.push(item);
        return;
      }
      if (Array.isArray(item) || item instanceof Map) {
        if (ancestors.has(item)) fail("value", "cyclic value");
        ancestors.add(item);
        for (const child of item instanceof Map ? item.values() : item) visit(child, depth + 1);
        ancestors.delete(item);
      }
    }
    visit(value, 0);
    return found;
  }
  function selection(value, depth = 0) {
    if (depth > 64 || !Array.isArray(value) || !value.length) fail("event", "selection must be nonempty ordered array");
    for (const item of value) {
      if (item instanceof Map) {
        exactMap(item, [1, 2], [], "nested field");
        uint(item.get(1), "field ID");
        selection(item.get(2), depth + 1);
      } else uint(item, "field ID");
    }
  }
  function branchRecord(value) {
    exactMap(value, [1, 2, 3, 4], [], "branch");
    uint(value.get(1), "API ID");
    uint(value.get(2), "method ID");
    if (!(value.get(3) instanceof Map)) fail("event", "arguments must be a numeric Map");
    if (references(value.get(3)).length) fail("event", "StreamRef not allowed in query arguments");
    selection(value.get(4));
  }
  function checkEvent(event, profile = DEFAULT_PROFILE, direction) {
    profileInfo(profile);
    if (direction !== void 0 && direction !== "client" && direction !== "server") fail("direction", "direction must be client or server");
    if (!(event instanceof Map)) fail("event", "event must be a numeric Map");
    const op = event.get(1), rules = {
      1: [[4], [5]],
      16: [[6, 7], []],
      17: [[8, 9], []],
      18: [[8, 10], []],
      19: [[11, 12, 9], [13]],
      20: [[11, 14], [10]],
      21: [[14, 15, 16], []],
      22: [[10], []],
      32: [[11, 18], []],
      33: [[17], [11]]
    };
    if (!Number.isInteger(op) || !rules[op]) fail("event", "unknown operation");
    if (direction && !(direction === "client" ? CLIENT_OPS : SERVER_OPS).has(op)) fail("direction", "event has wrong direction");
    exactMap(event, [1, 2, 3, ...rules[op][0]], [...rules[op][1], 255], "event");
    const requestId = event.get(2);
    if (typeof requestId !== "string" || requestId.length < 1 || requestId.length > 64 || /[^A-Za-z0-9._:-]/.test(requestId)) fail("event", "invalid request ID");
    safe(event.get(3), "seq");
    if ([1, 16, 22].includes(op) && event.get(3) !== 0) fail("event", "query/start/reject seq must be zero");
    if (event.has(255) && !(event.get(255) instanceof Map)) fail("event", "meta must be a numeric Map");
    for (const [key, value] of event) if (!(key === 9 && (op === 17 || op === 19)) && references(value).length) fail("event", "StreamRef allowed only in result or stream_item data");
    switch (op) {
      case 1: {
        const selected = event.get(4);
        if (profile === "0.4") {
          exactMap(selected, [1, 2], [], "select");
          if (selected.get(1) !== "lita/0.4") fail("event", "unsupported source notation");
          text(selected.get(2), true, "source");
        } else {
          exactMap(selected, [1, 2, 3], [], "select");
          if (selected.get(1) !== 1) fail("event", "unsupported AST format");
          if (!(selected.get(2) instanceof Uint8Array) || selected.get(2).length !== 32) fail("event", "contract fingerprint must be bin32");
          const branches = selected.get(3);
          if (!Array.isArray(branches) || !branches.length) fail("event", "branches must be a nonempty array");
          branches.forEach(branchRecord);
        }
        if (event.has(5)) {
          exactMap(event.get(5), [], [1], "options");
          if (event.get(5).has(1)) integer(event.get(5).get(1), 0, 1, "flow");
        }
        break;
      }
      case 16: {
        const branches = event.get(6);
        if (!Array.isArray(branches) || !branches.length || branches.length > MAX_U32) fail("event", "invalid start branches");
        for (let i = 0; i < branches.length; i++) if (branches[i] !== i + 1) fail("event", "start branches must be contiguous from 1");
        integer(event.get(7), 0, 1, "flow");
        break;
      }
      case 17:
        uint(event.get(8), "branch ID");
        break;
      case 18:
        uint(event.get(8), "branch ID");
        errorRecord(event.get(10));
        break;
      case 19:
        uint(event.get(11), "stream ID");
        safe(event.get(12), "itemSeq");
        if (event.has(13)) safe(event.get(13), "position");
        break;
      case 20: {
        uint(event.get(11), "stream ID");
        const status = integer(event.get(14), 0, 2, "stream status");
        if (status === 0) {
          if (event.has(10)) fail("event", "successful stream end cannot contain error");
        } else {
          if (!event.has(10)) fail("event", "unsuccessful stream end requires error");
          errorRecord(event.get(10));
          if (event.get(10).get(1) === "CANCELLED" !== (status === 2)) fail("event", "stream end error code/status mismatch");
        }
        break;
      }
      case 21: {
        const status = integer(event.get(14), 0, 3, "complete status"), reason = integer(event.get(15), 0, 2, "complete reason");
        const summary = exactMap(event.get(16), [1, 2], [], "summary");
        let S = 0, F = 0, C = 0;
        for (const counts of [summary.get(1), summary.get(2)]) {
          exactMap(counts, [1, 2, 3, 4], [], "summary counts");
          for (const n of counts.values()) safe(n, "summary count");
          const total = BigInt(counts.get(2)) + BigInt(counts.get(3)) + BigInt(counts.get(4));
          if (total !== BigInt(counts.get(1))) fail("event", "summary totals do not match outcomes");
          S += counts.get(2);
          F += counts.get(3);
          C += counts.get(4);
        }
        if (reason === 2 !== (status === 2)) fail("event", "complete cancellation reason/status mismatch");
        if (reason !== 2 && status !== (F + C === 0 ? 0 : S > 0 ? 3 : 1)) fail("event", "complete status disagrees with summary");
        break;
      }
      case 22:
        errorRecord(event.get(10));
        break;
      case 32:
        uint(event.get(11), "stream ID");
        integer(event.get(18), 1, 65535, "credit");
        break;
      case 33: {
        const target2 = integer(event.get(17), 0, 1, "cancel target");
        if (target2 === 1) {
          if (!event.has(11)) fail("event", "stream cancel requires stream ID");
          uint(event.get(11), "stream ID");
        } else if (event.has(11)) fail("event", "request cancel forbids stream ID");
        break;
      }
    }
    return event;
  }
  var Codec = class {
    constructor({ profile = DEFAULT_PROFILE, ...limits } = {}) {
      this.info = profileInfo(profile);
      this.profile = profile;
      this.values = createValueCodec(limits);
    }
    encode(value) {
      return this.values.encode(value);
    }
    decode(bytes) {
      return this.values.decode(bytes);
    }
    validateEvent(event, direction) {
      this.values.encode(event);
      return checkEvent(event, this.profile, direction);
    }
    encodeEvent(event, direction) {
      const bytes = this.values.encode(event);
      checkEvent(event, this.profile, direction);
      return bytes;
    }
    decodeEvent(bytes, direction) {
      return checkEvent(this.values.decode(bytes), this.profile, direction);
    }
  };
  function field(id, children) {
    uint(id, "field ID");
    if (children === void 0) return id;
    const result = /* @__PURE__ */ new Map([[1, id], [2, children]]);
    validateValue(result);
    selection(children);
    return result;
  }
  function branch(api, method, args, fields) {
    const result = /* @__PURE__ */ new Map([[1, api], [2, method], [3, args], [4, fields]]);
    validateValue(result);
    branchRecord(result);
    return result;
  }
  function query(requestId, contractHash, branches, { flow } = {}) {
    if (!(contractHash instanceof Uint8Array) || contractHash.length !== 32) fail("event", "contract fingerprint must be bin32");
    const event = /* @__PURE__ */ new Map([[1, 1], [2, requestId], [3, 0], [4, /* @__PURE__ */ new Map([[1, 1], [2, Uint8Array.from(contractHash)], [3, branches]])]]);
    if (flow !== void 0) event.set(5, /* @__PURE__ */ new Map([[1, flow]]));
    validateValue(event);
    return checkEvent(event, "0.5", "client");
  }
  function sourceQuery(requestId, source, { flow } = {}) {
    const event = /* @__PURE__ */ new Map([[1, 1], [2, requestId], [3, 0], [4, /* @__PURE__ */ new Map([[1, "lita/0.4"], [2, source]])]]);
    if (flow !== void 0) event.set(5, /* @__PURE__ */ new Map([[1, flow]]));
    validateValue(event);
    return checkEvent(event, "0.4", "client");
  }

  // src/framing.mjs
  var FrameEncoder = class {
    constructor(options2 = {}) {
      this.codec = new Codec(options2);
      this.started = false;
    }
    encode(event, direction) {
      const payload = this.codec.encodeEvent(event, direction), start = this.started ? 0 : 8;
      const output = new Uint8Array(start + 4 + payload.length);
      if (start) output.set(profileInfo(this.codec.profile).prefix);
      new DataView(output.buffer).setUint32(start, payload.length);
      output.set(payload, start + 4);
      this.started = true;
      return output;
    }
  };
  function encodeFrames(events, options2 = {}) {
    const encoder2 = new FrameEncoder(options2), parts = [];
    let size = 0;
    for (const event of events) {
      const frame = encoder2.encode(event, options2.direction);
      parts.push(frame);
      size += frame.length;
    }
    if (!parts.length) return profileInfo(encoder2.codec.profile).prefix;
    const output = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      output.set(part, offset);
      offset += part.length;
    }
    return output;
  }
  var FrameDecoder = class {
    constructor({ direction, ...options2 } = {}) {
      this.codec = new Codec(options2);
      this.direction = direction;
      this.expectedPrefix = profileInfo(this.codec.profile).prefix;
      this.prefix = new Uint8Array(8);
      this.prefixUsed = 0;
      this.header = new Uint8Array(4);
      this.headerUsed = 0;
      this.body = null;
      this.bodyUsed = 0;
      this.closed = false;
    }
    feed(chunk) {
      if (this.closed) fail("framing", "frame decoder is closed");
      try {
        if (!(chunk instanceof Uint8Array)) fail("framing", "expected Uint8Array chunk");
        const events = [];
        let position3 = 0;
        while (position3 < chunk.length) {
          if (this.prefixUsed < 8) {
            const count2 = Math.min(8 - this.prefixUsed, chunk.length - position3);
            this.prefix.set(chunk.subarray(position3, position3 + count2), this.prefixUsed);
            this.prefixUsed += count2;
            position3 += count2;
            if (this.prefixUsed === 8 && this.prefix.some((byte, i) => byte !== this.expectedPrefix[i])) fail("profile", "unsupported Lita stream prefix");
            continue;
          }
          if (this.body === null) {
            const count2 = Math.min(4 - this.headerUsed, chunk.length - position3);
            this.header.set(chunk.subarray(position3, position3 + count2), this.headerUsed);
            this.headerUsed += count2;
            position3 += count2;
            if (this.headerUsed < 4) continue;
            const length = new DataView(this.header.buffer).getUint32(0);
            if (length < 1 || length > this.codec.values.limits.maxBytes) fail("limit", "frame length out of range");
            this.body = new Uint8Array(length);
            this.bodyUsed = 0;
            this.headerUsed = 0;
          }
          const count = Math.min(this.body.length - this.bodyUsed, chunk.length - position3);
          this.body.set(chunk.subarray(position3, position3 + count), this.bodyUsed);
          this.bodyUsed += count;
          position3 += count;
          if (this.bodyUsed === this.body.length) {
            events.push(this.codec.decodeEvent(this.body, this.direction));
            this.body = null;
            this.bodyUsed = 0;
          }
        }
        return events;
      } catch (error) {
        this.closed = true;
        this.body = null;
        throw error;
      }
    }
    finish() {
      if (this.closed) fail("framing", "frame decoder is closed");
      this.closed = true;
      if (this.prefixUsed !== 8 || this.headerUsed !== 0 || this.body !== null) {
        this.body = null;
        fail("incomplete", "truncated Lita stream prefix/header/body");
      }
    }
  };

  // src/operation.mjs
  var Operation = class {
    constructor({ profile = "0.5", expectedContract } = {}) {
      this.codec = new Codec({ profile });
      if (expectedContract !== void 0 && (!(expectedContract instanceof Uint8Array) || expectedContract.length !== 32)) fail("event", "expectedContract must be bin32");
      this.expectedContract = expectedContract === void 0 ? void 0 : Uint8Array.from(expectedContract);
      this.state = "new";
      this.next = { client: 0, server: 0 };
      this.requestId = void 0;
      this.roots = /* @__PURE__ */ new Map();
      this.streams = /* @__PURE__ */ new Map();
      this.activeStreams = 0;
      this.cancelRequested = false;
    }
    accept(direction, event) {
      try {
        return this.#accept(direction, event);
      } catch (error) {
        this.state = "failed";
        throw error;
      }
    }
    #accept(direction, event) {
      if (["complete", "rejected", "failed"].includes(this.state)) fail("state", "operation is terminal or failed");
      this.codec.validateEvent(event, direction);
      const op = event.get(1), seq = event.get(3);
      if (direction !== "client" && direction !== "server") fail("direction", "direction must be client or server");
      if (seq !== this.next[direction] || seq > MAX_SAFE) fail("sequence", "unexpected operation sequence");
      if (this.state === "new") {
        if (direction !== "client" || op !== 1) fail("state", "first event must be a client query");
        this.requestId = event.get(2);
        this.flow = event.get(5)?.get(1) ?? 0;
        if (this.codec.profile === "0.5") {
          const selected = event.get(4);
          this.branchCount = selected.get(3).length;
          if (this.expectedContract && this.expectedContract.some((byte, i) => byte !== selected.get(2)[i])) fail("contract", "contract fingerprint mismatch");
        }
        this.state = "pending";
        this.next.client++;
        return this.state;
      }
      if (event.get(2) !== this.requestId) fail("state", "request ID changed within operation");
      if (direction === "client") {
        if (op === 1) fail("state", "query already received");
        if (op === 33) {
          if (event.get(17) === 0) this.cancelRequested = true;
          else if (!this.streams.has(event.get(11))) fail("state", "cancel references unknown stream");
        } else {
          if (this.state !== "active" || this.flow !== 1) fail("state", "credit requires active credit-mode operation");
          const stream = this.#stream(event.get(11));
          if (stream.credit + event.get(18) > 65535) fail("credit", "outstanding credit exceeds 65535");
          stream.credit += event.get(18);
        }
      } else if (this.state === "pending") {
        if (op === 22) this.state = "rejected";
        else if (op === 16) {
          if (event.get(7) !== this.flow) fail("state", "server flow does not match query");
          if (this.branchCount !== void 0 && event.get(6).length !== this.branchCount) fail("state", "start branch count does not match query");
          for (const id of event.get(6)) this.roots.set(id, null);
          this.state = "active";
        } else fail("state", "first server event must be start or reject");
      } else {
        switch (op) {
          case 17:
          case 18: {
            const root = event.get(8);
            if (!this.roots.has(root) || this.roots.get(root) !== null) fail("state", "unknown or already resolved root");
            if (op === 17) {
              this.#register(event.get(9), null, root);
              this.roots.set(root, 0);
            } else this.roots.set(root, event.get(10).get(1) === "CANCELLED" ? 2 : 1);
            break;
          }
          case 19: {
            const stream = this.#stream(event.get(11));
            if (event.get(12) !== stream.nextItem) fail("sequence", "unexpected stream item sequence");
            if (this.flow === 1 && stream.credit < 1) fail("credit", "stream item has no credit");
            this.#register(event.get(9), event.get(11), stream.root);
            stream.nextItem++;
            if (this.flow === 1) stream.credit--;
            break;
          }
          case 20: {
            const stream = this.#stream(event.get(11));
            stream.status = event.get(14);
            stream.active = false;
            this.activeStreams--;
            break;
          }
          case 21: {
            if ([...this.roots.values()].some((value) => value === null) || this.activeStreams) fail("state", "complete arrived before roots and streams terminated");
            const actual = this.summary(), supplied = event.get(16);
            for (const group of [1, 2]) for (const key of [1, 2, 3, 4]) if (actual.get(group).get(key) !== supplied.get(group).get(key)) fail("state", "complete summary disagrees with observed events");
            if (event.get(15) === 2 && !this.cancelRequested) fail("state", "request cancellation was not observed");
            this.state = "complete";
            break;
          }
          default:
            fail("state", "server event invalid in active operation");
        }
      }
      this.next[direction]++;
      return this.state;
    }
    #stream(id) {
      const stream = this.streams.get(id);
      if (!stream || !stream.active) fail("state", "unknown or closed stream");
      return stream;
    }
    #register(data, parent, root) {
      const refs = references(data), ids = /* @__PURE__ */ new Set();
      if (this.activeStreams + refs.length > LIMITS.maxStreams || this.streams.size + refs.length > 1e5) fail("limit", "stream budget exceeded");
      for (const ref of refs) {
        if (ids.has(ref.streamId) || this.streams.has(ref.streamId)) fail("state", "stream ID was already declared");
        ids.add(ref.streamId);
      }
      for (const ref of refs) this.streams.set(ref.streamId, { active: true, parent, root, nextItem: 0, credit: 0, status: null, mode: ref.mode, order: ref.order });
      this.activeStreams += refs.length;
    }
    activeDescendants(id) {
      if (this.state === "failed") fail("state", "operation failed");
      integer(id, 1, 4294967295, "stream ID");
      if (!this.streams.has(id)) fail("state", "unknown stream");
      const included = /* @__PURE__ */ new Set([id]);
      for (const [childId, stream] of this.streams) if (included.has(stream.parent)) included.add(childId);
      return [...included].filter((childId) => this.streams.get(childId).active).sort((a, b) => a - b);
    }
    summary() {
      const count = (total, statuses) => {
        const out = /* @__PURE__ */ new Map([[1, total], [2, 0], [3, 0], [4, 0]]);
        for (const status of statuses) if (status !== null) out.set(status + 2, out.get(status + 2) + 1);
        return out;
      };
      return /* @__PURE__ */ new Map([[1, count(this.roots.size, this.roots.values())], [2, count(this.streams.size, [...this.streams.values()].map((stream) => stream.status))]]);
    }
    finish() {
      if (this.state !== "complete" && this.state !== "rejected") {
        this.state = "failed";
        fail("incomplete", "operation ended without complete or reject");
      }
      return this.state;
    }
  };

  // src/diagnostic.mjs
  function fromHex(value) {
    if (typeof value !== "string" || value.length % 2 || /[^0-9a-f]/.test(value)) fail("diagnostic", "expected lowercase even-length hex");
    const output = new Uint8Array(value.length / 2);
    for (let i = 0; i < output.length; i++) output[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
    return output;
  }
  function toHex(value) {
    return Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  function toTagged(value) {
    if (value === null) return ["null"];
    if (typeof value === "boolean") return ["bool", value];
    if (typeof value === "string") return ["str", value];
    if (typeof value === "bigint") return ["int", value.toString()];
    if (value instanceof Float64 || typeof value === "number" && (!Number.isInteger(value) || Object.is(value, -0))) {
      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setFloat64(0, value instanceof Float64 ? value.value : value);
      return ["float64", toHex(bytes)];
    }
    if (typeof value === "number" && Number.isSafeInteger(value)) return ["int", String(value)];
    if (value instanceof Uint8Array) return ["bin", toHex(value)];
    if (Array.isArray(value)) return ["array", value.map(toTagged)];
    if (value instanceof Map) return ["map", [...value].sort(([a], [b]) => a - b).map(([key, child]) => [key, toTagged(child)])];
    if (value instanceof StreamRef) return ["stream", value.streamId, value.mode, value.order];
    if (value instanceof I64) return ["i64", value.value.toString()];
    if (value instanceof U64) return ["u64", value.value.toString()];
    if (value instanceof BigInteger) return ["bigint", value.value.toString()];
    if (value instanceof Decimal) return ["decimal", value.exponent, value.coefficient.toString()];
    fail("diagnostic", "cannot represent value");
  }

  // src/index.mjs
  var defaultCodec = new Codec();

  // test/smoke.mjs
  function runSmoke() {
    let assertions = 0;
    const check = (condition, name) => {
      assertions++;
      if (!condition) throw new Error(name);
    };
    const same = (left, right, name) => check(JSON.stringify(toTagged(left)) === JSON.stringify(toTagged(right)), name);
    const fails = (invoke, name) => {
      let failed = false;
      try {
        invoke();
      } catch {
        failed = true;
      }
      check(failed, name);
    };
    const codec = new Codec(), digest = new Uint8Array(32).fill(17);
    const values = [
      null,
      true,
      false,
      0,
      127,
      128,
      -33,
      65536,
      4294967296,
      Number.MAX_SAFE_INTEGER,
      -9223372036854775808n,
      18446744073709551615n,
      "\u041F\u0440\u0438\u0432\u0435\u0442 \u{1F355}",
      "\uFEFF" + "x".repeat(200),
      new Float64(1),
      new Float64(-0),
      new Float64(1.25),
      new Float64(Number.MAX_VALUE),
      new I64(1n),
      new I64(-9223372036854775808n),
      new U64(18446744073709551615n),
      new BigInteger(0n),
      new BigInteger(1n << 100n),
      new Decimal(-2, -12345n),
      new StreamRef(7, 1, 0),
      Uint8Array.of(0, 255),
      /* @__PURE__ */ new Map([[100, [new Float64(-0), "\uFEFF" + "\u0430".repeat(500)]], [1, null]])
    ];
    for (const value of values) same(codec.decode(codec.encode(value)), value, "value roundtrip");
    same(new StreamRef(7), new StreamRef(7, 0, 0), "StreamRef defaults to finite source order");
    same(codec.decode(codec.encode(new StreamRef(7))), new StreamRef(7, 0, 0), "default StreamRef wire value");
    check(toHex(codec.encode(4294967296)) === "cf0000000100000000", "native integer retains integer kind");
    check(toHex(codec.encode(new Float64(1))) === "cb3ff0000000000000", "integer-valued float retained");
    for (const bytes of ["820101cc0102", "81a13101", "810001", "81cb3ff000000000000001", "a1ff", "ca3f800000", "cb7ff0000000000000", "d4ff00", "d40201", "c702020000", "0102", "ddffffffff", "df7fffffff"]) fails(() => codec.decode(fromHex(bytes)), "malformed message rejected: " + bytes);
    for (const value of [void 0, {}, /* @__PURE__ */ new Date(), NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "\uD800", /* @__PURE__ */ new Map([[0, 1]]), /* @__PURE__ */ new Map([["1", 1]])]) fails(() => codec.encode(value), "unsupported JS value");
    const cycle = [];
    cycle.push(cycle);
    fails(() => codec.encode(cycle), "cycle rejected");
    let deep = 1;
    for (let i = 0; i < 65; i++) deep = [deep];
    fails(() => codec.encode(deep), "depth rejected");
    const leaf = Uint8Array.of(1, 2, 3), held = codec.encode(/* @__PURE__ */ new Map([[1, leaf]]));
    leaf.fill(9);
    codec.encode("reuse");
    same(codec.decode(held), /* @__PURE__ */ new Map([[1, Uint8Array.of(1, 2, 3)]]), "encode owns result");
    const input = codec.encode(Uint8Array.of(4, 5)), decoded = codec.decode(input);
    input.fill(0);
    codec.encode("next");
    same(decoded, Uint8Array.of(4, 5), "decode owns binary leaves");
    const q = query("req-js", digest, [branch(1, 1, /* @__PURE__ */ new Map([[1, "order-1"]]), [field(1), field(100, [field(2)])]), branch(1, 6, /* @__PURE__ */ new Map([[1, "chat-1"]]), [field(4, [field(3)])])]);
    same(codec.decodeEvent(codec.encodeEvent(q, "client"), "client"), q, "query roundtrip");
    fails(() => codec.encodeEvent(q, "server"), "wrong direction");
    const legacy = sourceQuery("legacy", 'request Q { x = Pizza.order(id: "1") { id }; }');
    same(new Codec({ profile: "0.4" }).decodeEvent(new Codec({ profile: "0.4" }).encodeEvent(legacy)), legacy, "explicit source profile");
    fails(() => codec.encodeEvent(legacy), "profile not guessed");
    const event = (op, seq, pairs = []) => new Map([[1, op], [2, "req-js"], [3, seq], ...pairs]);
    const streamEvents = [
      event(16, 0, [[6, [1, 2]], [7, 0]]),
      event(17, 1, [[8, 2], [9, new StreamRef(10, 1, 0)]]),
      event(19, 2, [[11, 10], [12, 0], [9, /* @__PURE__ */ new Map([[1, "hello"], [2, new StreamRef(20, 0, 1)]])]]),
      event(20, 3, [[11, 10], [14, 0]]),
      event(17, 4, [[8, 1], [9, /* @__PURE__ */ new Map([[1, "order ready"]])]])
    ];
    const tracker = new Operation({ expectedContract: digest });
    tracker.accept("client", q);
    for (const e of streamEvents) tracker.accept("server", e);
    check(JSON.stringify(tracker.activeDescendants(10)) === "[20]", "closed parent retains active child");
    tracker.accept("client", event(33, 1, [[17, 1], [11, 10]]));
    check(JSON.stringify(tracker.activeDescendants(10)) === "[20]", "cancel does not fabricate terminal");
    const cancelled = event(20, 5, [[11, 20], [14, 2], [10, /* @__PURE__ */ new Map([[1, "CANCELLED"], [2, "subscription cancelled"]])]]);
    tracker.accept("server", cancelled);
    const complete = event(21, 6, [[14, 3], [15, 0], [16, tracker.summary()]]);
    tracker.accept("server", complete);
    check(tracker.finish() === "complete", "partial complete after stream cancel");
    fails(() => tracker.accept("server", complete), "terminal event ends operation");
    const frames = encodeFrames([q, ...streamEvents, cancelled, complete]);
    const fragmented = new FrameDecoder(), found = [];
    for (const byte of frames) found.push(...fragmented.feed(Uint8Array.of(byte)));
    fragmented.finish();
    check(found.length === 8, "one-byte framing");
    check(toHex(frames.subarray(0, 8)) === "4c49544100050100", "explicit profile prefix");
    const together = new FrameDecoder();
    check(together.feed(frames).length === 8, "multiple frames in one chunk");
    together.finish();
    fails(() => together.feed(new Uint8Array()), "feed after finish");
    const truncated = new FrameDecoder();
    truncated.feed(frames.subarray(0, frames.length - 1));
    fails(() => truncated.finish(), "incomplete frame");
    const badLength = new FrameDecoder();
    fails(() => badLength.feed(fromHex("4c49544100050100ffffffff")), "reject length before allocation");
    fails(() => badLength.feed(frames), "decoder poisoned after failure");
    const incomplete = new Operation();
    incomplete.accept("client", q);
    incomplete.accept("server", streamEvents[0]);
    fails(() => incomplete.finish(), "EOF without complete");
    return { passed: true, assertions, specialTypes: true, duplicateKeys: true, ownedBuffers: true, framing: true, lifecycle: true };
  }

  // test/browser-entry.mjs
  globalThis.LitaSDKSmoke = runSmoke;
})();

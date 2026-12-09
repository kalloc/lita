(() => {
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
    let entry2 = keyCache[key];
    let checkPosition = position;
    let end = position + length - 3;
    let chunk;
    let i = 0;
    if (entry2 && entry2.bytes == length) {
      while (checkPosition < end) {
        chunk = dataView.getUint32(checkPosition);
        if (chunk != entry2[i++]) {
          checkPosition = 1879048192;
          break;
        }
        checkPosition += 4;
      }
      end += 3;
      while (checkPosition < end) {
        chunk = src[checkPosition++];
        if (chunk != entry2[i++]) {
          checkPosition = 1879048192;
          break;
        }
      }
      if (checkPosition === end) {
        position = checkPosition;
        return entry2.string;
      }
      end -= 3;
      checkPosition = position;
    }
    entry2 = [];
    keyCache[key] = entry2;
    entry2.bytes = length;
    while (checkPosition < end) {
      chunk = dataView.getUint32(checkPosition);
      entry2.push(chunk);
      checkPosition += 4;
    }
    end += 3;
    while (checkPosition < end) {
      chunk = src[checkPosition++];
      entry2.push(chunk);
    }
    let string = length < 16 ? shortStringInJS(length) : longStringInJS(length);
    if (string != null)
      return entry2.string = string;
    return entry2.string = readFixedString(length);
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
    constructor(options) {
      super(options);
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

  // numeric-core.mjs
  var I64 = class {
    constructor(value) {
      this.value = BigInt(value);
      if (this.value < -(1n << 63n) || this.value >= 1n << 63n) throw new RangeError("I64");
    }
    toJSON() {
      return { $lita: ["i64", this.value.toString()] };
    }
  };
  var U64 = class {
    constructor(value) {
      this.value = BigInt(value);
      if (this.value < 0n || this.value >= 1n << 64n) throw new RangeError("U64");
    }
    toJSON() {
      return { $lita: ["u64", this.value.toString()] };
    }
  };
  var StreamRef = class {
    constructor(streamId, mode = 1, order = 0) {
      if (!Number.isInteger(streamId) || streamId < 1 || streamId > 4294967295) throw new RangeError("streamId");
      if (mode !== 0 && mode !== 1 || order !== 0 && order !== 1) throw new RangeError("stream flags");
      this.streamId = streamId;
      this.mode = mode;
      this.order = order;
    }
    toJSON() {
      return { $lita: ["stream", this.streamId, this.mode, this.order] };
    }
  };
  function view(bytes, size) {
    if (bytes.byteLength !== size) throw new RangeError("extension size");
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  addExtension2({
    Class: StreamRef,
    type: 1,
    pack(value) {
      const bytes = new Uint8Array(6);
      new DataView(bytes.buffer).setUint32(0, value.streamId, false);
      bytes[4] = value.mode;
      bytes[5] = value.order;
      return bytes;
    },
    unpack(bytes) {
      return new StreamRef(view(bytes, 6).getUint32(0, false), bytes[4], bytes[5]);
    }
  });
  addExtension2({
    Class: I64,
    type: 4,
    pack(value) {
      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setBigInt64(0, value.value, false);
      return bytes;
    },
    unpack(bytes) {
      return new I64(view(bytes, 8).getBigInt64(0, false));
    }
  });
  addExtension2({
    Class: U64,
    type: 5,
    pack(value) {
      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setBigUint64(0, value.value, false);
      return bytes;
    },
    unpack(bytes) {
      return new U64(view(bytes, 8).getBigUint64(0, false));
    }
  });
  var scalar = (type) => Object.freeze({ kind: "scalar", type });
  var record = (...fields) => Object.freeze({ kind: "record", fields: Object.freeze(fields.map(
    ([name, fieldId, shape], index) => Object.freeze({ name, fieldId, slot: index + 1, shape })
  )) });
  var list = (item) => Object.freeze({ kind: "list", item });
  var stream = (item) => Object.freeze({ kind: "stream", item });
  var nullable = (item) => Object.freeze({ kind: "nullable", item });
  var str = scalar("string");
  var u32 = scalar("u32");
  var i64 = scalar("i64");
  var u64 = scalar("u64");
  var moneyShape = record(["minor", 1, i64], ["currency", 2, str]);
  var profileShape = record(["avatar_url", 1, nullable(str)], ["bio", 2, nullable(str)], ["city", 3, nullable(str)]);
  var userShape = record(["id", 1, str], ["name", 2, str], ["profile", 3, nullable(profileShape)]);
  var customerShape = record(["id", 1, str], ["name", 2, str], ["user", 3, userShape]);
  var itemShape = record(["id", 1, str], ["name", 2, str], ["quantity", 3, u32], ["unit_price", 4, moneyShape]);
  var orderShape = record(
    ["id", 1, str],
    ["status", 2, scalar("OrderStatus")],
    ["customer", 100, customerShape],
    ["items", 101, list(itemShape)],
    ["total", 102, moneyShape]
  );
  var messageShape = record(["id", 1, str], ["sender", 2, userShape], ["text", 3, str], ["sent_at_ms", 4, u64]);
  var participantShape = record(["user", 1, userShape], ["joined_at_ms", 2, u64]);
  var conversationShape = record(
    ["id", 1, str],
    ["title", 2, nullable(str)],
    ["participants", 3, list(participantShape)],
    ["new_messages", 4, stream(messageShape)]
  );
  function plan(branches, roots = {}, streams = {}) {
    return Object.freeze({
      branches: Object.freeze(branches),
      roots: Object.freeze(roots),
      streams: Object.freeze(streams),
      branchIds: Object.freeze(Object.fromEntries(branches.map((name, index) => [name, index + 1])))
    });
  }
  var ORDER_PLAN = plan(["order"], { order: nullable(orderShape) });
  var CHAT_PLAN = plan(["chat"], { chat: nullable(conversationShape) }, { 1: messageShape });
  var SCREEN_PLAN = plan(["order", "chat"], { order: nullable(orderShape), chat: nullable(conversationShape) }, { 1: messageShape });
  var CONTROL_PLAN = plan(["order", "payment", "chat"]);
  function toNumericData(value, shape) {
    if (shape.kind === "nullable") return value === null ? null : toNumericData(value, shape.item);
    if (shape.kind === "record") {
      const output = /* @__PURE__ */ new Map();
      for (const field of shape.fields) output.set(field.slot, toNumericData(value[field.name], field.shape));
      return output;
    }
    if (shape.kind === "list") return value.map((item) => toNumericData(item, shape.item));
    return value;
  }
  function fromNumericData(value, shape) {
    if (shape.kind === "nullable") return value === null ? null : fromNumericData(value, shape.item);
    if (shape.kind === "record") {
      const output = {};
      for (const field of shape.fields) output[field.name] = fromNumericData(value.get(field.slot), field.shape);
      return output;
    }
    if (shape.kind === "list") return value.map((item) => fromNumericData(item, shape.item));
    return value;
  }
  var FLOW = ["transport", "credit"];
  var TARGET = ["request", "stream"];
  var STREAM_STATUS = ["success", "error", "cancelled"];
  var COMPLETE_STATUS = ["success", "failed", "cancelled", "partial"];
  var REASON = ["finished", "deadline", "cancelled"];
  function encodeError(error) {
    const output = /* @__PURE__ */ new Map([[1, error.code], [2, error.message]]);
    if (error.retryable !== void 0) output.set(3, error.retryable);
    return output;
  }
  function decodeError(error) {
    const output = { code: error.get(1), message: error.get(2) };
    if (error.has(3)) output.retryable = error.get(3);
    return output;
  }
  function encodeCounts(value, first) {
    return /* @__PURE__ */ new Map([[1, value[first]], [2, value.succeeded], [3, value.failed], [4, value.cancelled]]);
  }
  function decodeCounts(value, first) {
    return { [first]: value.get(1), succeeded: value.get(2), failed: value.get(3), cancelled: value.get(4) };
  }
  function numericEvent(entry2) {
    const v = entry2.value, p = entry2.plan;
    const output = /* @__PURE__ */ new Map([[1, v.op], [2, v.requestId], [3, v.seq]]);
    switch (v.op) {
      case 1:
        output.set(4, /* @__PURE__ */ new Map([[1, v.select.notation], [2, v.select.source]]));
        if (v.options !== void 0) output.set(5, new Map(v.options.flow === void 0 ? [] : [[1, FLOW.indexOf(v.options.flow)]]));
        break;
      case 16:
        output.set(6, v.branches.map((name) => p.branchIds[name]));
        output.set(7, FLOW.indexOf(v.flow));
        break;
      case 17:
        output.set(8, p.branchIds[v.branchId]);
        output.set(9, toNumericData(v.data, p.roots[v.branchId]));
        break;
      case 18:
        output.set(8, p.branchIds[v.branchId]);
        output.set(10, encodeError(v.error));
        break;
      case 19:
        output.set(9, toNumericData(v.data, p.streams[v.streamId]));
        output.set(11, v.streamId);
        output.set(12, v.itemSeq);
        if (v.position !== void 0) output.set(13, v.position);
        break;
      case 20:
        if (v.error !== void 0) output.set(10, encodeError(v.error));
        output.set(11, v.streamId);
        output.set(14, STREAM_STATUS.indexOf(v.status));
        break;
      case 21:
        output.set(14, COMPLETE_STATUS.indexOf(v.status));
        output.set(15, REASON.indexOf(v.reason));
        output.set(16, /* @__PURE__ */ new Map([[1, encodeCounts(v.summary.roots, "total")], [2, encodeCounts(v.summary.streams, "opened")]]));
        break;
      case 22:
        output.set(10, encodeError(v.error));
        break;
      case 32:
        output.set(11, v.streamId);
        output.set(18, v.items);
        break;
      case 33:
        if (v.target === "stream") output.set(11, v.streamId);
        output.set(17, TARGET.indexOf(v.target));
        break;
      default:
        throw new Error("Unsupported benchmark op " + v.op);
    }
    return output;
  }
  function namedEvent(raw, entry2) {
    const p = entry2.plan;
    const output = { op: raw.get(1), requestId: raw.get(2), seq: raw.get(3) };
    switch (output.op) {
      case 1:
        output.select = { notation: raw.get(4).get(1), source: raw.get(4).get(2) };
        if (raw.has(5)) output.options = raw.get(5).has(1) ? { flow: FLOW[raw.get(5).get(1)] } : {};
        break;
      case 16:
        output.branches = raw.get(6).map((id) => p.branches[id - 1]);
        output.flow = FLOW[raw.get(7)];
        break;
      case 17:
        output.branchId = p.branches[raw.get(8) - 1];
        output.data = fromNumericData(raw.get(9), p.roots[output.branchId]);
        break;
      case 18:
        output.branchId = p.branches[raw.get(8) - 1];
        output.error = decodeError(raw.get(10));
        break;
      case 19:
        output.streamId = raw.get(11);
        output.itemSeq = raw.get(12);
        output.data = fromNumericData(raw.get(9), p.streams[output.streamId]);
        if (raw.has(13)) output.position = raw.get(13);
        break;
      case 20:
        output.streamId = raw.get(11);
        output.status = STREAM_STATUS[raw.get(14)];
        if (raw.has(10)) output.error = decodeError(raw.get(10));
        break;
      case 21:
        output.status = COMPLETE_STATUS[raw.get(14)];
        output.reason = REASON[raw.get(15)];
        output.summary = { roots: decodeCounts(raw.get(16).get(1), "total"), streams: decodeCounts(raw.get(16).get(2), "opened") };
        break;
      case 22:
        output.error = decodeError(raw.get(10));
        break;
      case 32:
        output.streamId = raw.get(11);
        output.items = raw.get(18);
        break;
      case 33:
        output.target = TARGET[raw.get(17)];
        if (output.target === "stream") output.streamId = raw.get(11);
        break;
      default:
        throw new Error("Unsupported benchmark op " + output.op);
    }
    return output;
  }
  function jsonReady(value) {
    if (value instanceof I64 || value instanceof U64 || value instanceof StreamRef) return value.toJSON();
    if (Array.isArray(value)) return value.map(jsonReady);
    if (value !== null && typeof value === "object") {
      const output = {};
      for (const key of Object.keys(value)) output[key] = jsonReady(value[key]);
      return output;
    }
    return value;
  }
  function restoreJson(value) {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) value[i] = restoreJson(value[i]);
      return value;
    }
    if (Object.hasOwn(value, "$lita")) {
      const [tag, ...args] = value.$lita;
      if (tag === "i64") return new I64(args[0]);
      if (tag === "u64") return new U64(args[0]);
      if (tag === "stream") return new StreamRef(...args);
      throw new Error("Unsupported benchmark JSON tag " + tag);
    }
    for (const key of Object.keys(value)) value[key] = restoreJson(value[key]);
    return value;
  }
  function makeCodecs() {
    const encoder = new TextEncoder();
    const decoder2 = new TextDecoder("utf-8", { fatal: true });
    const options = {
      useRecords: false,
      mapsAsObjects: false,
      sequential: false,
      structuredClone: false,
      bundleStrings: false,
      useFloat32: 0,
      variableMapSize: true,
      moreTypes: false,
      useBigIntExtension: false,
      largeBigIntToFloat: false,
      largeBigIntToString: false,
      int64AsType: "bigint",
      copyBuffers: false
    };
    const packr = new Packr({ ...options });
    const unpackr = new Unpackr({ ...options });
    const json = {
      id: "json",
      label: "Named JSON lita-0.3",
      format: "JSON UTF-8",
      nativeAcceleration: false,
      options: {
        encoding: "UTF-8",
        reusedTextCodecs: true,
        fatalUtf8: true,
        preparedWire: "plain named objects with prebuilt exact I64/U64/StreamRef tags",
        semanticEncode: "JSON.stringify canonical objects; typed wrappers implement toJSON; no full-tree pre-clone",
        semanticDecode: "JSON.parse then in-place restoration of typed tags",
        scope: "trusted fixture subset; no full duplicate-key/UTF-8-surrogate/limit validation"
      },
      prepare: (entry2) => jsonReady(entry2.value),
      encodeWire: (prepared) => encoder.encode(JSON.stringify(prepared)),
      decodeWire: (bytes) => JSON.parse(decoder2.decode(bytes)),
      materialize: (raw) => restoreJson(raw),
      encode: (entry2) => encoder.encode(JSON.stringify(entry2.value)),
      decode: (bytes) => restoreJson(JSON.parse(decoder2.decode(bytes))),
      encodeWireText: (prepared) => JSON.stringify(prepared),
      decodeWireText: (text) => JSON.parse(text),
      encodeText: (entry2) => JSON.stringify(entry2.value),
      decodeText: (text) => restoreJson(JSON.parse(text))
    };
    const binary = {
      id: "msgpack",
      label: "Numeric MessagePack wire-0.4",
      format: "MessagePack",
      nativeAcceleration: Boolean(isNativeAccelerationEnabled),
      options: {
        ...options,
        reusedInstances: true,
        extensions: { StreamRef: 1, I64: 4, U64: 5 },
        semanticEncode: "fixed protocol/selection plan builds numeric Maps; then generic MessagePack encode",
        semanticDecode: "generic decode to numeric Maps/typed extensions; then plan restores named objects",
        scope: "trusted fixture subset; no full duplicate-key/limit/lifecycle validation"
      },
      prepare: numericEvent,
      encodeWire: (prepared) => packr.pack(prepared),
      decodeWire: (bytes) => unpackr.unpack(bytes),
      materialize: namedEvent,
      encode: (entry2) => packr.pack(numericEvent(entry2)),
      decode: (bytes, entry2) => namedEvent(unpackr.unpack(bytes), entry2)
    };
    return [json, binary];
  }
  var USER_SELECTION = "id, name, profile { avatar_url, bio, city }";
  var ORDER_SELECTION = `id, status, customer { id, name, user { ${USER_SELECTION} } }, items { id, name, quantity, unit_price { minor, currency } }, total { minor, currency }`;
  var MESSAGE_SELECTION = `id, sender { ${USER_SELECTION} }, text, sent_at_ms`;
  var CONVERSATION_SELECTION = `id, title, participants { user { ${USER_SELECTION} }, joined_at_ms }, new_messages { ${MESSAGE_SELECTION} }`;
  var NAME = ["Anna", "Nikita", "Mikhail", "Sofia", "Lena", "Oleg", "Ivan", "Daria"];
  var PIZZA = ["Margherita", "Pepperoni", "Four cheese", "Mushrooms", "Vegetarian", "Diablo"];
  var TEXT = [
    "\u0417\u0430\u043A\u0430\u0437 \u043F\u0440\u0438\u043D\u044F\u0442. \u041F\u0438\u0446\u0446\u0430 \u0433\u043E\u0442\u043E\u0432\u0438\u0442\u0441\u044F \u{1F355}",
    "Delivery address confirmed. Please call when you arrive.",
    "\u53EF\u4EE5\u5C11\u653E\u4E00\u70B9\u8FA3\u6912\u5417\uFF1F\u8C22\u8C22\uFF01",
    'Code: "pizza-42"; details: \\entrance	2\nThank you!'
  ];
  function makeUser(index) {
    return {
      id: `user-${String(index).padStart(6, "0")}`,
      name: NAME[index % NAME.length],
      profile: index % 7 === 0 ? null : {
        avatar_url: index % 3 === 0 ? null : `https://example.test/a/${index}.webp`,
        bio: index % 5 === 0 ? null : `Pizza customer ${index}`,
        city: ["Moscow", "Helsinki", "Kazan"][index % 3]
      }
    };
  }
  function makeOrder(index, itemCount) {
    const user = makeUser(index + 11);
    const items = Array.from({ length: itemCount }, (_, at) => ({
      id: `item-${index}-${at}`,
      name: PIZZA[(index + at) % PIZZA.length],
      quantity: (index + at) % 3 + 1,
      unit_price: { minor: new I64(35000n + BigInt((index * 17 + at * 13) % 650) * 100n), currency: "RUB" }
    }));
    return {
      id: `order-${String(index).padStart(6, "0")}`,
      status: index % 6 + 1,
      customer: { id: `customer-${index}`, name: user.name, user },
      items,
      total: { minor: new I64(items.reduce((total, item) => total + item.unit_price.minor.value * BigInt(item.quantity), 0n)), currency: "RUB" }
    };
  }
  function makeMessage(index, long = false) {
    return {
      id: `msg-${String(index).padStart(6, "0")}`,
      sender: makeUser(index + 5),
      text: long ? Array.from({ length: 240 }, (_, line) => `${index}:${line} ${TEXT[(line + index) % TEXT.length]}`).join("\n") : TEXT[index % TEXT.length],
      sent_at_ms: new U64(1797000000000n + BigInt(index) * 1000n)
    };
  }
  function entry(value, selectedPlan) {
    return { value, plan: selectedPlan };
  }
  function corpus(id, description, count, make, selectionSource) {
    return { id, description, entries: Array.from({ length: count }, (_, i) => make(i)), selectionSource };
  }
  function makeFixtures() {
    return [
      corpus("query", "Source-form request; identical DSL text in both representations", 64, (i) => entry({
        op: 1,
        requestId: `req-query-${i}`,
        seq: 0,
        select: { notation: "lita/0.4", source: `request Screen { order = Pizza.order(id: "order-${String(i).padStart(6, "0")}") { ${ORDER_SELECTION} }; chat = Pizza.conversation(id: "chat-${i}") { ${CONVERSATION_SELECTION} }; }` }
      }, SCREEN_PLAN)),
      corpus("cancel", "Per-stream cancellation with string request identifier retained", 64, (i) => entry({
        op: 33,
        requestId: `req-cancel-${i}`,
        seq: 1,
        target: "stream",
        streamId: 1
      }, CONTROL_PLAN)),
      corpus("order_small", "Order result with three line items, customer/profile and exact I64 money", 64, (i) => entry({
        op: 17,
        requestId: `req-order-${i}`,
        seq: 1,
        branchId: "order",
        data: makeOrder(i, 3)
      }, ORDER_PLAN), `request One { order = Pizza.order(id: "order-000000") { ${ORDER_SELECTION} }; }`),
      corpus("chat_open", "Conversation result with three participants and an open StreamRef", 64, (i) => entry({
        op: 17,
        requestId: `req-chat-${i}`,
        seq: 1,
        branchId: "chat",
        data: {
          id: `chat-${i}`,
          title: i % 4 === 0 ? null : `Order chat ${i}`,
          participants: Array.from({ length: 3 }, (_, at) => ({ user: makeUser(i * 3 + at), joined_at_ms: new U64(1797000000000n + BigInt(at * 1e3)) })),
          new_messages: new StreamRef(1, 1, 0)
        }
      }, CHAT_PLAN), `request Chat { chat = Pizza.conversation(id: "chat-0") { ${CONVERSATION_SELECTION} }; }`),
      corpus("chat_item", "One chat stream item with nested sender/profile and exact U64 timestamp", 64, (i) => entry({
        op: 19,
        requestId: `req-chat-${i}`,
        seq: i + 2,
        streamId: 1,
        itemSeq: i,
        data: makeMessage(i)
      }, CHAT_PLAN), `new_messages { ${MESSAGE_SELECTION} }`),
      corpus("order_items10", "One valid Order result with ten OrderItem values; not list<Order>", 8, (i) => entry({
        op: 17,
        requestId: `req-order10-${i}`,
        seq: 1,
        branchId: "order",
        data: makeOrder(100 + i, 10)
      }, ORDER_PLAN), `request One { order = Pizza.order(id: "order-000100") { ${ORDER_SELECTION} }; }`),
      corpus("order_items100", "One valid Order result with 100 OrderItem values; not batched protocol events", 8, (i) => entry({
        op: 17,
        requestId: `req-order100-${i}`,
        seq: 1,
        branchId: "order",
        data: makeOrder(1e3 + i, 100)
      }, ORDER_PLAN), `request One { order = Pizza.order(id: "order-001000") { ${ORDER_SELECTION} }; }`),
      corpus("unicode_chat", "Long multilingual chat item with quotes, slashes, newlines and emoji", 8, (i) => entry({
        op: 19,
        requestId: `req-long-${i}`,
        seq: i + 2,
        streamId: 1,
        itemSeq: i,
        data: makeMessage(i, true)
      }, CHAT_PLAN), `new_messages { ${MESSAGE_SELECTION} }`)
    ];
  }
  function equalValue(left, right) {
    if (Object.is(left, right)) return true;
    if (typeof left !== typeof right || left === null || right === null || typeof left !== "object") return false;
    if (left instanceof I64 || left instanceof U64) return left.constructor === right.constructor && left.value === right.value;
    if (left instanceof StreamRef) return right instanceof StreamRef && left.streamId === right.streamId && left.mode === right.mode && left.order === right.order;
    if (left instanceof Uint8Array) return right instanceof Uint8Array && left.length === right.length && left.every((value, i) => value === right[i]);
    if (left instanceof Map) {
      if (!(right instanceof Map) || left.size !== right.size) return false;
      for (const [key, value] of left) if (!right.has(key) || !equalValue(value, right.get(key))) return false;
      return true;
    }
    if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length && left.every((value, i) => equalValue(value, right[i]));
    if (Object.getPrototypeOf(left) !== Object.prototype || Object.getPrototypeOf(right) !== Object.prototype) return false;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && equalValue(left[key], right[key]));
  }
  function assertNumericKeys(value) {
    if (value instanceof I64 || value instanceof U64 || value instanceof StreamRef || value instanceof Uint8Array) return true;
    if (value instanceof Map) {
      for (const [key, child] of value) {
        if (!Number.isInteger(key) || key < 1 || key > 4294967295) throw new Error("Non-numeric/out-of-range binary key");
        assertNumericKeys(child);
      }
    } else if (Array.isArray(value)) {
      for (const child of value) assertNumericKeys(child);
    } else if (value !== null && typeof value === "object") {
      throw new Error("Plain object reached numeric wire tree");
    }
    return true;
  }
  function selfTest() {
    const codecs = makeCodecs();
    let checks = 0;
    for (const fixture of makeFixtures()) for (const sample2 of fixture.entries) for (const codec of codecs) {
      const bytes = Uint8Array.from(codec.encode(sample2));
      const raw = codec.decodeWire(bytes);
      if (codec.id === "msgpack") assertNumericKeys(raw);
      if (!equalValue(codec.materialize(raw, sample2), sample2.value)) throw new Error("Semantic mismatch: " + fixture.id + "/" + codec.id);
      if (!equalValue(codec.decode(Uint8Array.from(codec.encodeWire(codec.prepare(sample2))), sample2), sample2.value)) throw new Error("Prepared mismatch");
      checks += 2;
    }
    const aliasShape = record(["first", 1, str], ["second", 1, str], ["profile", 3, record(["city", 3, str])]);
    const alias = entry({
      op: 17,
      requestId: "alias-case",
      seq: 1,
      branchId: "user",
      data: { first: "user-7", second: "user-7", profile: { city: "Moscow" } }
    }, plan(["user"], { user: aliasShape }));
    for (const codec of codecs) {
      if (!equalValue(codec.decode(Uint8Array.from(codec.encode(alias)), alias), alias.value)) throw new Error("Alias mismatch");
      checks++;
    }
    const binary = codecs.find((codec) => codec.id === "msgpack");
    for (const value of [new I64(0n), new I64(-(1n << 63n)), new I64((1n << 63n) - 1n), new U64(0n), new U64((1n << 64n) - 1n), new StreamRef(4294967295, 1, 0)]) {
      const wire = /* @__PURE__ */ new Map([[1, value]]);
      const bytes = Uint8Array.from(binary.encodeWire(wire));
      if (!equalValue(binary.decodeWire(bytes), wire)) throw new Error("Typed boundary mismatch");
      if (!equalValue(restoreJson(jsonReady(value)), value)) throw new Error("Typed JSON boundary mismatch");
      checks += 2;
    }
    const cancel = entry({ op: 33, requestId: "req-ws-1", seq: 1, target: "stream", streamId: 1 }, CONTROL_PLAN);
    const expectedHex = "85012102a87265712d77732d3103010b011101";
    const actualHex = Array.from(binary.encode(cancel), (value) => value.toString(16).padStart(2, "0")).join("");
    if (actualHex !== expectedHex) throw new Error("Cancel golden bytes mismatch: " + actualHex);
    checks++;
    return {
      passed: true,
      checks,
      fixtures: makeFixtures().map((f) => ({ id: f.id, entries: f.entries.length })),
      aliasRepeatedField: true,
      typedBoundaries: true,
      numericKeys: true,
      cancellationGolden19Bytes: true,
      scope: "valid fixture semantic equality and listed boundary cases; not full malformed-input or lifecycle conformance"
    };
  }

  // numeric-browser.mjs
  var MAX_ITERATIONS = 1048576;
  var observableSink;
  var quantile = (values, fraction) => {
    const sorted = [...values].sort((a, b) => a - b);
    const position3 = (sorted.length - 1) * fraction;
    const low = Math.floor(position3);
    return sorted[low] + (sorted[Math.ceil(position3)] - sorted[low]) * (position3 - low);
  };
  var round = (value) => Math.round(value * 1e6) / 1e6;
  var iterationsFor = (value, size) => Math.min(
    Math.floor(MAX_ITERATIONS / size) * size,
    Math.max(size, Math.ceil(value / size) * size)
  );
  function observe(value) {
    if (value instanceof Uint8Array) return value.byteLength + value[0] + value[value.byteLength - 1];
    if (typeof value === "string") return value.length + value.charCodeAt(0) + value.charCodeAt(value.length - 1);
    if (value instanceof Map) return value.size + Number(value.get(1) ?? 0);
    return Number(value?.op ?? 0);
  }
  function sample(state, iterations, offset = 0) {
    const invoke = state.invoke;
    const length = state.corpusSize;
    let checksum = 0;
    let value;
    const started = performance.now();
    for (let i = 0; i < iterations; i += 1) {
      value = invoke((i + offset) % length);
      checksum = checksum + observe(value) >>> 0;
    }
    const elapsedMs = performance.now() - started;
    observableSink = value;
    return { elapsedMs, checksum };
  }
  function calibrate(state, warmupMs, targetMs) {
    let iterations = state.corpusSize;
    let elapsed = 0;
    let checksum = 0;
    const rates = [];
    do {
      const measured = sample(state, iterations);
      elapsed += measured.elapsedMs;
      checksum = checksum + measured.checksum >>> 0;
      if (measured.elapsedMs > 0) rates.push(measured.elapsedMs / iterations);
      iterations = iterationsFor(iterations * Math.min(4, Math.max(0.25, 10 / Math.max(measured.elapsedMs, 1e-3))), state.corpusSize);
    } while (elapsed < warmupMs || rates.length < 2);
    return { iterations: iterationsFor(targetMs / quantile(rates.slice(-3), 0.5), state.corpusSize), checksum };
  }
  function assertEqual(actual, expected, label) {
    if (!equalValue(actual, expected)) throw new Error("Semantic mismatch: " + label);
  }
  function prepareFixture(fixture, codecs, correctness) {
    if (!fixture.entries?.length) throw new Error("Empty fixture: " + fixture.id);
    return codecs.map((codec) => {
      const entries = fixture.entries;
      const prepared = entries.map((entry2) => codec.prepare(entry2));
      const rawBuffers = prepared.map((value) => Uint8Array.from(codec.encodeWire(value)));
      const buffers = entries.map((entry2) => Uint8Array.from(codec.encode(entry2)));
      const text = codec.id === "json" ? entries.map((entry2) => codec.encodeText(entry2)) : null;
      for (let i = 0; i < entries.length; i += 1) {
        const raw = codec.decodeWire(rawBuffers[i]);
        if (codec.id === "msgpack") {
          assertNumericKeys(prepared[i]);
          assertNumericKeys(raw);
          correctness.numericTreesChecked += 2;
        }
        assertEqual(codec.materialize(raw, entries[i]), entries[i].value, `${fixture.id}/${codec.id}/raw/${i}`);
        assertEqual(codec.decode(buffers[i], entries[i]), entries[i].value, `${fixture.id}/${codec.id}/e2e/${i}`);
        correctness.semanticChecks += 2;
        if (text) {
          assertEqual(codec.decodeText(text[i], entries[i]), entries[i].value, `${fixture.id}/json/text/${i}`);
          assertEqual(codec.materialize(codec.decodeWireText(codec.encodeWireText(prepared[i])), entries[i]), entries[i].value, `${fixture.id}/json/text-raw/${i}`);
          correctness.semanticChecks += 2;
        }
      }
      correctness.details.push({ fixture: fixture.id, codec: codec.id, values: entries.length, passed: true });
      return { codec, entries, prepared, rawBuffers, buffers, text };
    });
  }
  function statesFor(item) {
    const { codec, entries, prepared, rawBuffers, buffers, text } = item;
    const tasks = [
      ["encodeWire", (i) => codec.encodeWire(prepared[i])],
      ["encodeEndToEnd", (i) => codec.encode(entries[i])],
      ["decodeWire", (i) => codec.decodeWire(rawBuffers[i])],
      ["decodeEndToEnd", (i) => codec.decode(buffers[i], entries[i])]
    ];
    if (codec.id === "json") {
      const wireText = prepared.map((value) => codec.encodeWireText(value));
      tasks.push(
        ["jsonTextEncodeWire", (i) => codec.encodeWireText(prepared[i])],
        ["jsonTextEncodeEndToEnd", (i) => codec.encodeText(entries[i])],
        ["jsonTextDecodeWire", (i) => codec.decodeWireText(wireText[i])],
        ["jsonTextDecodeEndToEnd", (i) => codec.decodeText(text[i], entries[i])]
      );
    }
    const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
    return tasks.map(([operation, invoke]) => ({
      codec: codec.id,
      operation,
      invoke,
      corpusSize: entries.length,
      rawBytesMean: mean((operation.endsWith("Wire") ? rawBuffers : buffers).map((b) => b.byteLength)),
      samplesUs: [],
      samplesMs: []
    }));
  }
  async function runNumericBenchmarks({ rounds = 7, targetMs = 60, warmupMs = 80, progress = () => {
  } } = {}) {
    if (!Number.isInteger(rounds) || rounds < 2) throw new RangeError("rounds must be >= 2");
    if (!(targetMs > 0) || !(warmupMs >= 0)) throw new RangeError("Invalid timing settings");
    const startedAt = (/* @__PURE__ */ new Date()).toISOString();
    const initialSelfTest = await selfTest();
    const fixtures = makeFixtures();
    const codecs = makeCodecs();
    const correctness = { passed: true, semanticChecks: 0, numericTreesChecked: 0, details: [], selfTest: initialSelfTest };
    const results = [];
    let checksum = 0;
    for (let fixtureIndex = 0; fixtureIndex < fixtures.length; fixtureIndex += 1) {
      const fixture = fixtures[fixtureIndex];
      await progress({ fixture: fixture.id, stage: "prepare-and-validate" });
      const prepared = prepareFixture(fixture, codecs, correctness);
      const states = prepared.flatMap(statesFor);
      await progress({ fixture: fixture.id, stage: "warmup-and-calibration", tasks: states.length });
      for (let index = 0; index < states.length; index += 1) {
        const state = states[(index + fixtureIndex) % states.length];
        const calibration = calibrate(state, warmupMs, targetMs);
        state.iterations = calibration.iterations;
        checksum = checksum + calibration.checksum >>> 0;
      }
      for (let pass = 0; pass < rounds; pass += 1) {
        await progress({ fixture: fixture.id, stage: "measure", round: pass + 1, rounds });
        for (let position3 = 0; position3 < states.length; position3 += 1) {
          const state = states[(position3 + pass + fixtureIndex) % states.length];
          const measured = sample(state, state.iterations, pass % fixture.entries.length);
          state.samplesUs.push(measured.elapsedMs * 1e3 / state.iterations);
          state.samplesMs.push(measured.elapsedMs);
          checksum = checksum + measured.checksum >>> 0;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      for (const state of states) results.push({
        fixture: fixture.id,
        codec: state.codec,
        operation: state.operation,
        iterations: state.iterations,
        samplesUs: state.samplesUs.map(round),
        samplesMs: state.samplesMs.map(round),
        medianUs: round(quantile(state.samplesUs, 0.5)),
        iqrUs: round(quantile(state.samplesUs, 0.75) - quantile(state.samplesUs, 0.25)),
        rawBytesMean: round(state.rawBytesMean),
        corpusSize: state.corpusSize
      });
      for (const item of prepared) for (let i = 0; i < item.entries.length; i += 1) {
        assertEqual(item.codec.decode(item.buffers[i], item.entries[i]), item.entries[i].value, `${fixture.id}/${item.codec.id}/retained-after/${i}`);
        const newBytes = Uint8Array.from(item.codec.encode(item.entries[i]));
        assertEqual(item.codec.decode(newBytes, item.entries[i]), item.entries[i].value, `${fixture.id}/${item.codec.id}/new-after/${i}`);
        correctness.semanticChecks += 2;
      }
    }
    checksum = checksum + observe(observableSink) >>> 0;
    return {
      startedAt,
      finishedAt: (/* @__PURE__ */ new Date()).toISOString(),
      settings: {
        rounds,
        targetMs,
        warmupMs,
        maxIterations: MAX_ITERATIONS,
        timer: "performance.now",
        sampleMetric: "microseconds per full event averaged over each timed batch; not individual-message latency percentiles",
        quantileMethod: "linear interpolation at (n - 1) * p",
        iterationPolicy: "calibrated per fixture/codec/metric; whole corpus multiples; fixed across measured rounds",
        orderPolicy: "metric and codec order rotated per round and fixture; Node and browser measured sequentially",
        observableSink: "O(1) output header/size read and final output retained; no recursive walk during raw decode",
        utf8Baseline: "JSON UTF-8 includes reused TextEncoder/TextDecoder; jsonText metrics omit explicit UTF-8 work",
        textMetricScope: "JS string processing suitable for WebSocket text API; browser-managed UTF-8 and network work is not measured",
        includedEndToEnd: "named semantic event to encoded representation, or encoded representation to same named typed event, using prebuilt selection plan",
        excluded: ["query parsing", "plan compilation", "model validation", "full untrusted-wire validation", "resolver execution", "network", "WebSocket framing", "compression"],
        fixtureDescriptions: fixtures.map(({ id, description, entries }) => ({ id, description, corpusSize: entries.length }))
      },
      codecProfiles: codecs.map((codec) => ({ id: codec.id, label: codec.label, format: codec.format, options: codec.options, nativeAcceleration: codec.nativeAcceleration })),
      correctness,
      results,
      checksum
    };
  }
  function exportCrossVectors() {
    const codecs = makeCodecs();
    return makeFixtures().flatMap((fixture) => codecs.map((codec) => ({
      fixture: fixture.id,
      codec: codec.id,
      variant: 0,
      bytes: Array.from(codec.encode(fixture.entries[0]))
    })));
  }
  function checkCrossVectors(vectors) {
    const fixtures = new Map(makeFixtures().map((fixture) => [fixture.id, fixture]));
    const codecs = new Map(makeCodecs().map((codec) => [codec.id, codec]));
    return vectors.map((vector) => {
      const entry2 = fixtures.get(vector.fixture)?.entries[vector.variant];
      const codec = codecs.get(vector.codec);
      if (!entry2 || !codec) throw new Error("Unknown cross-runtime fixture/codec");
      const bytes = Uint8Array.from(vector.bytes);
      assertEqual(codec.decode(bytes, entry2), entry2.value, `cross/${vector.fixture}/${vector.codec}`);
      if (codec.id === "msgpack") assertNumericKeys(codec.decodeWire(bytes));
      return { fixture: vector.fixture, codec: vector.codec, variant: vector.variant, bytes: bytes.byteLength, passed: true };
    });
  }
  if (typeof document !== "undefined") {
    let show = function(result) {
      table.replaceChildren();
      for (const row of result.results) {
        const tr = document.createElement("tr");
        for (const value of [row.fixture, row.codec, row.operation, row.medianUs.toFixed(3), row.iqrUs.toFixed(3), row.rawBytesMean.toFixed(1)]) {
          const td = document.createElement("td");
          td.textContent = String(value);
          tr.append(td);
        }
        table.append(tr);
      }
    };
    const status = document.getElementById("status");
    const button = document.getElementById("run");
    const table = document.getElementById("results");
    let latest;
    let active = false;
    globalThis.LitaNumericBench = {
      async run(options = {}) {
        if (active) throw new Error("A benchmark is already running");
        active = true;
        button.disabled = true;
        try {
          const result = await runNumericBenchmarks({ ...options, progress(message) {
            status.textContent = JSON.stringify(message);
            console.log("NUMERIC_BENCH_PROGRESS " + JSON.stringify(message));
          } });
          result.environment = {
            userAgent: navigator.userAgent,
            hardwareConcurrency: navigator.hardwareConcurrency,
            crossOriginIsolated: globalThis.crossOriginIsolated,
            language: navigator.language
          };
          latest = result;
          show(result);
          status.textContent = "Done. Value checks passed.";
          return result;
        } finally {
          active = false;
          button.disabled = false;
        }
      },
      exportCrossVectors,
      checkCrossVectors
    };
    button.addEventListener("click", () => globalThis.LitaNumericBench.run().catch((error) => {
      status.textContent = String(error.stack ?? error);
    }));
    document.getElementById("download").addEventListener("click", () => {
      if (!latest) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(latest, null, 2) + "\n"], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "lita-numeric-browser.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1e3);
    });
  }
})();

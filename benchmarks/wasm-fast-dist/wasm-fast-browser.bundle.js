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
      let decode2 = (start, end) => {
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
        let left = decode2(start, middle);
        let right = decode2(middle, end);
        return left << BigInt((end - middle) * 8) | right;
      };
      head = head << BigInt((view.byteLength - headLength) * 8) | decode2(headLength, view.byteLength);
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

  // ../wasm/codec.mjs
  var TOKEN = Object.freeze({ NIL: 0, UINT: 1, STR: 2, BIN: 3, BOOL: 4, ARRAY: 5, MAP: 6 });
  var ERRORS = Object.freeze({
    1: "bounds",
    2: "truncated",
    3: "unsupported-type",
    4: "depth-limit",
    5: "tape-capacity",
    6: "output-capacity",
    7: "numeric-map-key",
    8: "tape-format",
    9: "trailing-bytes",
    10: "overlap"
  });
  var CodecError = class extends Error {
    constructor(code, offset = 0) {
      super(`Lita WASM: ${ERRORS[-code] ?? `error-${code}`} at ${offset}`);
      this.name = "CodecError";
      this.code = code;
      this.offset = offset;
    }
  };
  var textEncoder2 = new TextEncoder();
  var textDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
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
  function asBytes(value) {
    if (!(value instanceof Uint8Array)) throw new TypeError("expected Uint8Array");
    return value;
  }
  function validBundle(bundle) {
    if (!bundle || !(bundle.source instanceof Uint8Array) || !(bundle.tape instanceof Uint32Array) || !Number.isInteger(bundle.count) || bundle.count < 1 || bundle.tape.length !== bundle.count * 4) throw new TypeError("invalid tape bundle");
    return bundle;
  }
  function prepareMap(value) {
    const words = [], chunks = [];
    let payloadLength = 0;
    const ancestors = /* @__PURE__ */ new Set();
    function visit(item, isKey, depth) {
      if (depth > 64) throw new CodecError(-4);
      if (isKey && (!Number.isInteger(item) || item < 1 || item > 4294967295)) throw new CodecError(-7);
      const index = words.length / 4;
      words.push(0, 0, 0, 0);
      if (item === null) words[index * 4] = TOKEN.NIL;
      else if (typeof item === "boolean") {
        words[index * 4] = TOKEN.BOOL;
        words[index * 4 + 1] = Number(item);
      } else if (typeof item === "number") {
        if (!Number.isInteger(item) || Object.is(item, -0) || item < 0 || item > 4294967295) throw new CodecError(-3);
        words[index * 4] = TOKEN.UINT;
        words[index * 4 + 1] = item;
      } else if (typeof item === "string" || item instanceof Uint8Array) {
        if (typeof item === "string" && !wellFormed(item)) throw new TypeError("string contains an unpaired UTF-16 surrogate");
        const bytes = typeof item === "string" ? textEncoder2.encode(item) : item;
        if (payloadLength + bytes.length > 4294967295) throw new CodecError(-1);
        words[index * 4] = typeof item === "string" ? TOKEN.STR : TOKEN.BIN;
        words[index * 4 + 1] = bytes.length;
        words[index * 4 + 2] = payloadLength;
        chunks.push(bytes);
        payloadLength += bytes.length;
      } else if (Array.isArray(item) || item instanceof Map) {
        if (ancestors.has(item)) throw new TypeError("cyclic input");
        ancestors.add(item);
        words[index * 4] = item instanceof Map ? TOKEN.MAP : TOKEN.ARRAY;
        words[index * 4 + 1] = item instanceof Map ? item.size : item.length;
        if (item instanceof Map) for (const [key, child] of item) {
          visit(key, true, depth + 1);
          visit(child, false, depth + 1);
        }
        else for (const child of item) visit(child, false, depth + 1);
        ancestors.delete(item);
      } else throw new CodecError(-3);
      words[index * 4 + 3] = words.length / 4;
    }
    visit(value, false, 0);
    const source = new Uint8Array(payloadLength);
    let position3 = 0;
    for (const chunk of chunks) {
      source.set(chunk, position3);
      position3 += chunk.length;
    }
    return { source, tape: Uint32Array.from(words), count: words.length / 4 };
  }
  function outputCapacity(bundle) {
    let size = 0;
    for (let i = 0; i < bundle.count; i++) {
      const kind = bundle.tape[i * 4], value = bundle.tape[i * 4 + 1];
      size += 5 + (kind === TOKEN.STR || kind === TOKEN.BIN ? value : 0);
      if (size > 4294967295) throw new CodecError(-1);
    }
    return size;
  }
  async function createCodec(wasmBytes) {
    if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error("this prototype requires a little-endian JavaScript host");
    const module = wasmBytes instanceof WebAssembly.Module ? wasmBytes : await WebAssembly.compile(wasmBytes);
    if (WebAssembly.Module.imports(module).length) throw new Error("codec module must have no imports");
    const instance = await WebAssembly.instantiate(module, {});
    const api = instance.exports, memory = api.memory;
    if (!(memory instanceof WebAssembly.Memory) || Number(api.ABI_VERSION.value) !== 1 || Number(api.TOKEN_BYTES.value) !== 16) throw new Error("unsupported codec ABI");
    const arenaBase = Number(api.ARENA_BASE.value);
    let cursor = arenaBase, generation = 0;
    const states = /* @__PURE__ */ new WeakMap();
    const bytes = new Uint8Array(memory.buffer), words = new Uint32Array(memory.buffer);
    function reset() {
      cursor = arenaBase;
      generation++;
    }
    function allocate(length) {
      if (!Number.isInteger(length) || length < 0) throw new CodecError(-1);
      cursor = Math.ceil(cursor / 4) * 4;
      if (length > bytes.length - cursor) throw new CodecError(-1);
      const pointer = cursor;
      cursor += length;
      return pointer;
    }
    function makeHandle(kind, state2) {
      const handle = Object.freeze({ kind, generation, count: state2.items?.length ?? 1 });
      states.set(handle, state2);
      return handle;
    }
    function stateFor(handle, kind) {
      const state2 = states.get(handle);
      if (!state2 || handle.generation !== generation || handle.kind !== kind) throw new Error("stale or foreign WASM staging handle");
      return state2;
    }
    function checkResult(result) {
      if (result < 0) throw new CodecError(result, api.last_error_offset());
      return result;
    }
    function stageInput(value) {
      asBytes(value);
      const source = allocate(value.byteLength);
      bytes.set(value, source);
      const capacity = Math.max(1, value.byteLength);
      const tape = allocate(capacity * 16);
      return { source, sourceLength: value.byteLength, tape, capacity, result: 0 };
    }
    function stageBundle(bundle) {
      validBundle(bundle);
      const source = allocate(bundle.source.byteLength);
      bytes.set(bundle.source, source);
      const tape = allocate(bundle.tape.byteLength);
      words.set(bundle.tape, tape / 4);
      const capacity = outputCapacity(bundle), output = allocate(capacity);
      return { source, sourceLength: bundle.source.byteLength, tape, tokenCount: bundle.count, output, capacity, result: 0 };
    }
    function copyBundle(item) {
      if (item.result < 1) throw new Error("parse has not completed");
      return { source: bytes.slice(item.source, item.source + item.sourceLength), tape: words.slice(item.tape / 4, item.tape / 4 + item.result * 4), count: item.result };
    }
    function copyOutput(item) {
      if (item.result < 1) throw new Error("build has not completed");
      return bytes.slice(item.output, item.output + item.result);
    }
    function materialize(item) {
      let tokenIndex = 0;
      function read2() {
        const at = item.tape / 4 + tokenIndex++ * 4;
        const kind = words[at], value2 = words[at + 1], payload = words[at + 2];
        if (kind === TOKEN.NIL) return null;
        if (kind === TOKEN.UINT) return value2;
        if (kind === TOKEN.BOOL) return Boolean(value2);
        if (kind === TOKEN.STR) return textDecoder.decode(bytes.subarray(item.source + payload, item.source + payload + value2));
        if (kind === TOKEN.BIN) return bytes.slice(item.source + payload, item.source + payload + value2);
        if (kind === TOKEN.ARRAY) {
          const array = new Array(value2);
          for (let i = 0; i < value2; i++) array[i] = read2();
          return array;
        }
        if (kind === TOKEN.MAP) {
          const map = /* @__PURE__ */ new Map();
          for (let i = 0; i < value2; i++) {
            const key = read2();
            map.set(key, read2());
          }
          return map;
        }
        throw new CodecError(-8);
      }
      const value = read2();
      if (tokenIndex !== item.result) throw new CodecError(-8);
      return value;
    }
    const codec = {
      instance,
      module,
      memory,
      arenaBase,
      tokenBytes: 16,
      maxDepth: 64,
      prepareMap,
      stageWire(value) {
        reset();
        return makeHandle("parse", stageInput(value));
      },
      runParse(handle) {
        const item = stateFor(handle, "parse");
        item.result = 0;
        item.result = checkResult(api.parse(item.source, item.sourceLength, item.tape, item.capacity));
        return item.result;
      },
      copyTape(handle) {
        return copyBundle(stateFor(handle, "parse"));
      },
      stageTape(bundle) {
        reset();
        return makeHandle("build", stageBundle(bundle));
      },
      runBuild(handle) {
        const item = stateFor(handle, "build");
        item.result = 0;
        item.result = checkResult(api.encode(item.tape, item.tokenCount, item.source, item.sourceLength, item.output, item.capacity));
        return item.result;
      },
      copyWire(handle) {
        return copyOutput(stateFor(handle, "build"));
      },
      parseToTape(value) {
        const handle = codec.stageWire(value);
        codec.runParse(handle);
        return codec.copyTape(handle);
      },
      encodeTape(bundle) {
        const handle = codec.stageTape(bundle);
        codec.runBuild(handle);
        return codec.copyWire(handle);
      },
      encodeMap(value) {
        return codec.encodeTape(prepareMap(value));
      },
      decodeMap(value) {
        const handle = codec.stageWire(value);
        codec.runParse(handle);
        return materialize(stateFor(handle, "parse"));
      },
      stageWireBatch(values) {
        if (!Array.isArray(values)) throw new TypeError("expected input array");
        reset();
        const descriptors = allocate(values.length * 24), items = values.map(stageInput);
        for (let i = 0; i < items.length; i++) {
          const item = items[i], at = descriptors / 4 + i * 6;
          words.set([item.source, item.sourceLength, item.tape, item.capacity, 0, 0], at);
        }
        return makeHandle("parseBatch", { descriptors, items, completed: false });
      },
      runParseBatch(handle) {
        const state2 = stateFor(handle, "parseBatch");
        state2.completed = false;
        const result = checkResult(api.parse_batch(state2.descriptors, state2.items.length));
        state2.completed = true;
        return result;
      },
      copyTapeBatch(handle) {
        const state2 = stateFor(handle, "parseBatch");
        if (!state2.completed) throw new Error("batch parse has not completed successfully");
        return state2.items.map((item, i) => {
          item.result = words[state2.descriptors / 4 + i * 6 + 4] | 0;
          return copyBundle(item);
        });
      },
      stageTapeBatch(bundles) {
        if (!Array.isArray(bundles)) throw new TypeError("expected tape array");
        reset();
        const descriptors = allocate(bundles.length * 32), items = bundles.map(stageBundle);
        for (let i = 0; i < items.length; i++) {
          const item = items[i], at = descriptors / 4 + i * 8;
          words.set([item.tape, item.tokenCount, item.source, item.sourceLength, item.output, item.capacity, 0, 0], at);
        }
        return makeHandle("buildBatch", { descriptors, items, completed: false });
      },
      runBuildBatch(handle) {
        const state2 = stateFor(handle, "buildBatch");
        state2.completed = false;
        const result = checkResult(api.encode_batch(state2.descriptors, state2.items.length));
        state2.completed = true;
        return result;
      },
      copyWireBatch(handle) {
        const state2 = stateFor(handle, "buildBatch");
        if (!state2.completed) throw new Error("batch build has not completed successfully");
        return state2.items.map((item, i) => {
          item.result = words[state2.descriptors / 4 + i * 8 + 6] | 0;
          return copyOutput(item);
        });
      }
    };
    return Object.freeze(codec);
  }

  // ../wasm/codec-fast.mjs
  var TOKEN2 = Object.freeze({ NIL: 0, UINT: 1, STR: 2, BIN: 3, BOOL: 4, ARRAY: 5, MAP: 6 });
  var ERRORS2 = Object.freeze({
    1: "bounds",
    2: "truncated",
    3: "unsupported-type",
    4: "depth-limit",
    5: "tape-capacity",
    6: "output-capacity",
    7: "numeric-map-key",
    8: "tape-format",
    9: "trailing-bytes",
    10: "overlap"
  });
  var CodecError2 = class extends Error {
    constructor(code, offset = 0) {
      super(`Lita WASM: ${ERRORS2[-code] ?? `error-${code}`} at ${offset}`);
      this.name = "CodecError";
      this.code = code;
      this.offset = offset;
    }
  };
  var textEncoder3 = new TextEncoder();
  var textDecoder2 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  function wellFormed2(value) {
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
  function align4(value) {
    return Math.ceil(value / 4) * 4;
  }
  async function createCodecFast(wasmBytesOrModule, { tapeCapacityTokens = 65536 } = {}) {
    if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error("this prototype requires a little-endian JavaScript host");
    const module = wasmBytesOrModule instanceof WebAssembly.Module ? wasmBytesOrModule : await WebAssembly.compile(wasmBytesOrModule);
    if (WebAssembly.Module.imports(module).length) throw new Error("codec module must have no imports");
    const instance = await WebAssembly.instantiate(module, {});
    const api = instance.exports, memory = api.memory;
    if (!(memory instanceof WebAssembly.Memory) || Number(api.ABI_VERSION.value) !== 1 || Number(api.TOKEN_BYTES.value) !== 16) throw new Error("unsupported codec ABI");
    const arenaBase = Number(api.ARENA_BASE.value);
    const bytes = new Uint8Array(memory.buffer), words = new Uint32Array(memory.buffer);
    if (!Number.isInteger(tapeCapacityTokens) || tapeCapacityTokens < 1 || tapeCapacityTokens * 16 >= bytes.length - arenaBase) throw new RangeError("invalid tapeCapacityTokens");
    const sourceBase = arenaBase + tapeCapacityTokens * 16;
    const tapeBaseWords = arenaBase / 4;
    const ancestors = /* @__PURE__ */ new Set();
    let busy = false;
    let tokenCount = 0, payloadCursor = sourceBase, outputCapacity2 = 0;
    let outputPointer = 0, outputLength = 0;
    let parsedTapeWords = 0, parsedCount = 0, parsedSourceLength = 0, readIndex = 0;
    function begin() {
      if (busy) throw new Error("reentrant WASM arena operation");
      busy = true;
    }
    function checkResult(result) {
      if (result < 0) throw new CodecError2(result, api.last_error_offset());
      return result;
    }
    function visit(item, isKey, depth) {
      if (depth > 64) throw new CodecError2(-4);
      if (isKey && (!Number.isInteger(item) || item < 1 || item > 4294967295)) throw new CodecError2(-7);
      if (tokenCount >= tapeCapacityTokens) throw new CodecError2(-5);
      const at = tapeBaseWords + tokenCount++ * 4;
      words[at + 2] = 0;
      if (item === null) {
        words[at] = TOKEN2.NIL;
        words[at + 1] = 0;
        outputCapacity2++;
      } else if (typeof item === "boolean") {
        words[at] = TOKEN2.BOOL;
        words[at + 1] = Number(item);
        outputCapacity2++;
      } else if (typeof item === "number") {
        if (!Number.isInteger(item) || Object.is(item, -0) || item < 0 || item > 4294967295) throw new CodecError2(-3);
        words[at] = TOKEN2.UINT;
        words[at + 1] = item;
        outputCapacity2 += item < 128 ? 1 : item <= 255 ? 2 : item <= 65535 ? 3 : 5;
      } else if (typeof item === "string") {
        if (!wellFormed2(item)) throw new TypeError("string contains an unpaired UTF-16 surrogate");
        const { read: read3, written } = textEncoder3.encodeInto(item, bytes.subarray(payloadCursor));
        if (read3 !== item.length) throw new CodecError2(-1);
        words[at] = TOKEN2.STR;
        words[at + 1] = written;
        words[at + 2] = payloadCursor - sourceBase;
        payloadCursor += written;
        outputCapacity2 += written + (written < 32 ? 1 : written <= 255 ? 2 : written <= 65535 ? 3 : 5);
      } else if (item instanceof Uint8Array) {
        if (item.buffer === bytes.buffer) throw new TypeError("copy a borrowed WASM view before using it as encode input");
        if (item.byteLength > bytes.length - payloadCursor) throw new CodecError2(-1);
        words[at] = TOKEN2.BIN;
        words[at + 1] = item.byteLength;
        words[at + 2] = payloadCursor - sourceBase;
        bytes.set(item, payloadCursor);
        payloadCursor += item.byteLength;
        outputCapacity2 += item.byteLength + (item.byteLength <= 255 ? 2 : item.byteLength <= 65535 ? 3 : 5);
      } else if (Array.isArray(item) || item instanceof Map) {
        if (ancestors.has(item)) throw new TypeError("cyclic input");
        ancestors.add(item);
        const isMap = item instanceof Map, length = isMap ? item.size : item.length;
        words[at] = isMap ? TOKEN2.MAP : TOKEN2.ARRAY;
        words[at + 1] = length;
        outputCapacity2 += length < 16 ? 1 : length <= 65535 ? 3 : 5;
        if (isMap) for (const [key, child] of item) {
          visit(key, true, depth + 1);
          visit(child, false, depth + 1);
        }
        else for (const child of item) visit(child, false, depth + 1);
        ancestors.delete(item);
      } else throw new CodecError2(-3);
      words[at + 3] = tokenCount;
    }
    function build(value) {
      tokenCount = 0;
      payloadCursor = sourceBase;
      outputCapacity2 = 0;
      outputLength = 0;
      ancestors.clear();
      try {
        visit(value, false, 0);
      } finally {
        ancestors.clear();
      }
      outputPointer = align4(payloadCursor);
      if (outputCapacity2 > bytes.length - outputPointer) throw new CodecError2(-1);
      outputLength = checkResult(api.encode(arenaBase, tokenCount, sourceBase, payloadCursor - sourceBase, outputPointer, outputCapacity2));
      if (outputLength !== outputCapacity2) throw new Error("encoder capacity accounting mismatch");
    }
    function parse(value) {
      if (!(value instanceof Uint8Array)) throw new TypeError("expected Uint8Array");
      parsedCount = 0;
      parsedSourceLength = value.byteLength;
      const tapePointer = align4(arenaBase + value.byteLength), capacity = Math.max(1, value.byteLength);
      if (tapePointer > bytes.length || capacity * 16 > bytes.length - tapePointer) throw new CodecError2(-1);
      bytes.set(value, arenaBase);
      parsedTapeWords = tapePointer / 4;
      parsedCount = checkResult(api.parse(arenaBase, value.byteLength, tapePointer, capacity));
    }
    function read2() {
      const at = parsedTapeWords + readIndex++ * 4;
      const kind = words[at], value = words[at + 1], payload = words[at + 2];
      if (kind === TOKEN2.NIL) return null;
      if (kind === TOKEN2.UINT) return value;
      if (kind === TOKEN2.BOOL) return Boolean(value);
      if (kind === TOKEN2.STR) return textDecoder2.decode(bytes.subarray(arenaBase + payload, arenaBase + payload + value));
      if (kind === TOKEN2.BIN) return bytes.slice(arenaBase + payload, arenaBase + payload + value);
      if (kind === TOKEN2.ARRAY) {
        const array = new Array(value);
        for (let i = 0; i < value; i++) array[i] = read2();
        return array;
      }
      if (kind === TOKEN2.MAP) {
        const map = /* @__PURE__ */ new Map();
        for (let i = 0; i < value; i++) {
          const key = read2();
          map.set(key, read2());
        }
        return map;
      }
      throw new CodecError2(-8);
    }
    return Object.freeze({
      module,
      arenaBase,
      tokenBytes: 16,
      maxDepth: 64,
      memoryBytes: bytes.byteLength,
      encodeTapeCapacityTokens: tapeCapacityTokens,
      encodeTapeReservationBytes: tapeCapacityTokens * 16,
      encodeSourceOffset: sourceBase,
      encodeMap(value) {
        begin();
        try {
          build(value);
          return bytes.slice(outputPointer, outputPointer + outputLength);
        } finally {
          busy = false;
        }
      },
      encodeMapView(value) {
        begin();
        try {
          build(value);
          return bytes.subarray(outputPointer, outputPointer + outputLength);
        } finally {
          busy = false;
        }
      },
      decodeMap(value) {
        begin();
        try {
          parse(value);
          readIndex = 0;
          const result = read2();
          if (readIndex !== parsedCount) throw new CodecError2(-8);
          return result;
        } finally {
          busy = false;
        }
      },
      withParsedTape(value, consume) {
        if (typeof consume !== "function") throw new TypeError("expected synchronous tape consumer");
        begin();
        try {
          parse(value);
          const result = consume({
            tape: words.subarray(parsedTapeWords, parsedTapeWords + parsedCount * 4),
            source: bytes.subarray(arenaBase, arenaBase + parsedSourceLength),
            count: parsedCount
          });
          if (result !== null && (typeof result === "object" || typeof result === "function") && typeof result.then === "function") throw new TypeError("tape consumer must be synchronous");
          return result;
        } finally {
          busy = false;
        }
      }
    });
  }

  // ../wasm/query-adapter-fast.mjs
  var UINT = 1;
  var STR = 2;
  var BIN = 3;
  var ARRAY = 5;
  var MAP = 6;
  function createQueryAdapter({ descriptor, contractBytes, contractBase64 }) {
    if (descriptor?.profile !== "lita/query-ast/0.5" || descriptor.format !== 1) throw new TypeError("unsupported query descriptor");
    if (!(contractBytes instanceof Uint8Array) || contractBytes.length !== 32 || typeof contractBase64 !== "string") throw new TypeError("invalid contract fingerprint");
    for (const [actual, expected] of [
      [descriptor.envelope, { op: 1, requestId: 2, seq: 3, select: 4 }],
      [descriptor.select, { format: 1, contract: 2, branches: 3 }],
      [descriptor.branch, { api: 1, method: 2, args: 3, selection: 4 }],
      [descriptor.nestedSelection, { field: 1, selection: 2 }]
    ]) {
      if (!actual || Object.keys(actual).length !== Object.keys(expected).length || Object.entries(expected).some(([key, value]) => actual[key] !== value)) throw new TypeError("unsupported query record layout");
    }
    const expectedContract = Uint8Array.from(contractBytes);
    const modelNames2 = new Set(descriptor.models.map((model) => model.name));
    function referencedModel2(type) {
      let base = type.endsWith("?") ? type.slice(0, -1) : type;
      if (base.startsWith("list<")) base = base.slice(5, -1);
      if (base.startsWith("stream<")) base = base.slice(7, -1).split(",")[0];
      return modelNames2.has(base) ? base : null;
    }
    const models = new Map(descriptor.models.map((model) => [model.name, new Map(model.fields.map((field) => [field.id, { name: field.name, model: referencedModel2(field.type) }]))]));
    let maxArgs = 0;
    const apis = new Map(descriptor.apis.map((api) => [api.id, {
      name: api.name,
      methods: new Map(api.methods.map((method) => {
        maxArgs = Math.max(maxArgs, method.args.length);
        const args2 = method.args.map((arg, index) => {
          if (arg.type !== "string" && arg.type !== "u32") throw new TypeError("unsupported query argument type");
          return { id: arg.id, name: arg.name, type: arg.type, index };
        });
        return [method.id, { name: method.name, model: referencedModel2(method.returns), args: args2, byId: new Map(args2.map((arg) => [arg.id, arg])) }];
      }))
    }]));
    const textDecoder3 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const recordSlots = new Int32Array(4);
    const argumentSlots = new Int32Array(maxArgs), argumentOrder = new Int32Array(maxArgs);
    let tape = null, source = null, active = false;
    function fail(message) {
      throw new TypeError(message);
    }
    function uintAt(index, message) {
      if (tape[index * 4] !== UINT) fail(message);
      return tape[index * 4 + 1];
    }
    function stringAt(index, message) {
      const at = index * 4;
      if (tape[at] !== STR) fail(message);
      const length = tape[at + 1], offset = tape[at + 2];
      return textDecoder3.decode(source.subarray(offset, offset + length));
    }
    function validateDiscardedStrings(index) {
      const end = tape[index * 4 + 3];
      for (let cursor = index; cursor < end; cursor++) {
        if (tape[cursor * 4] === STR) stringAt(cursor, "expected string");
      }
    }
    function recordAt(index, width, what) {
      const at = index * 4;
      if (tape[at] !== MAP) fail(`${what}: unsupported or missing key`);
      for (let i = 0; i < width; i++) recordSlots[i] = -1;
      let mask = 0, cursor = index + 1;
      const pairs = tape[at + 1];
      for (let i = 0; i < pairs; i++) {
        const key = tape[cursor * 4 + 1], valueIndex = cursor + 1;
        if (key < 1 || key > width) fail(`${what}: unsupported key`);
        const slot = key - 1;
        if (recordSlots[slot] !== -1) validateDiscardedStrings(recordSlots[slot]);
        recordSlots[slot] = valueIndex;
        mask |= 1 << slot;
        cursor = tape[valueIndex * 4 + 3];
      }
      if (mask !== (1 << width) - 1) fail(`${what}: unsupported or missing key`);
      return recordSlots;
    }
    function argumentsAt(index, method) {
      const at = index * 4;
      if (tape[at] !== MAP) fail("missing or unsupported argument");
      const expected = method.args.length;
      for (let i = 0; i < expected; i++) argumentSlots[i] = -1;
      let distinct = 0, cursor = index + 1;
      for (let i = 0; i < tape[at + 1]; i++) {
        const id = tape[cursor * 4 + 1], valueIndex = cursor + 1;
        const arg = method.byId.get(id);
        if (!arg) fail("unknown argument ID");
        const slot = arg.index;
        if (argumentSlots[slot] === -1) argumentOrder[distinct++] = slot;
        else validateDiscardedStrings(argumentSlots[slot]);
        argumentSlots[slot] = valueIndex;
        cursor = tape[valueIndex * 4 + 3];
      }
      if (distinct !== expected) fail("missing or unsupported argument");
      const output = {};
      for (let i = 0; i < distinct; i++) {
        const arg = method.args[argumentOrder[i]], valueIndex = argumentSlots[arg.index];
        output[arg.name] = arg.type === "string" ? stringAt(valueIndex, `unsupported argument type/value: ${arg.name}`) : uintAt(valueIndex, `unsupported argument type/value: ${arg.name}`);
      }
      return output;
    }
    function selectionAt(index, modelName) {
      const at = index * 4, length = tape[at + 1];
      if (tape[at] !== ARRAY || !length) fail("expected nonempty numeric selection");
      const model = models.get(modelName);
      if (!model) fail("unsupported result type");
      const output = {};
      let cursor = index + 1;
      for (let i = 0; i < length; i++) {
        const item = cursor, end = tape[item * 4 + 3];
        let fieldId, child = -1;
        if (tape[item * 4] === UINT) fieldId = tape[item * 4 + 1];
        else {
          const slots = recordAt(item, 2, "nested selection");
          const fieldIndex = slots[0];
          child = slots[1];
          fieldId = uintAt(fieldIndex, "unknown field ID");
        }
        const field = model.get(fieldId);
        if (!field) fail(`unknown field ID: ${modelName}.${fieldId}`);
        if (Object.hasOwn(output, field.name)) fail("duplicate selection requires an extended named AST");
        if (field.model) {
          if (child === -1) fail(`nested selection required: ${field.name}`);
          output[field.name] = selectionAt(child, field.model);
        } else {
          if (child !== -1) fail(`scalar cannot have nested selection: ${field.name}`);
          output[field.name] = true;
        }
        cursor = end;
      }
      return output;
    }
    function branchAt(index) {
      const slots = recordAt(index, 4, "branch");
      const apiIndex = slots[0], methodIndex = slots[1], argsIndex = slots[2], selectionIndex = slots[3];
      const api = apis.get(uintAt(apiIndex, "unknown API or method ID"));
      const method = api?.methods.get(uintAt(methodIndex, "unknown API or method ID"));
      if (!method) fail("unknown API or method ID");
      return { api: api.name, method: method.name, args: argumentsAt(argsIndex, method), selection: selectionAt(selectionIndex, method.model) };
    }
    function materializeTape(bundle) {
      if (active) throw new Error("query adapter is not reentrant");
      if (!(bundle?.tape instanceof Uint32Array) || !(bundle.source instanceof Uint8Array) || !Number.isInteger(bundle.count) || bundle.count < 1 || bundle.tape.length !== bundle.count * 4) throw new TypeError("invalid parsed tape bundle");
      active = true;
      tape = bundle.tape;
      source = bundle.source;
      try {
        const eventSlots = recordAt(0, 4, "event");
        const opIndex = eventSlots[0], requestIndex = eventSlots[1], seqIndex = eventSlots[2], selectIndex = eventSlots[3];
        const op = uintAt(opIndex, "unsupported query header");
        const requestId = stringAt(requestIndex, "unsupported query header");
        const seq = uintAt(seqIndex, "unsupported query header");
        const selectSlots = recordAt(selectIndex, 3, "select");
        const formatIndex = selectSlots[0], contractIndex = selectSlots[1], branchesIndex = selectSlots[2];
        const format = uintAt(formatIndex, "unsupported query header");
        if (op !== 1 || seq !== 0 || format !== 1) fail("unsupported query header");
        const contractAt = contractIndex * 4;
        if (tape[contractAt] !== BIN || tape[contractAt + 1] !== 32) fail("contract fingerprint mismatch");
        const contractOffset = tape[contractAt + 2];
        for (let i = 0; i < 32; i++) if (source[contractOffset + i] !== expectedContract[i]) fail("contract fingerprint mismatch");
        const branchesAt = branchesIndex * 4, length = tape[branchesAt + 1];
        if (tape[branchesAt] !== ARRAY || !length) fail("expected branches");
        const branches = new Array(length);
        let cursor = branchesIndex + 1;
        for (let i = 0; i < length; i++) {
          const end = tape[cursor * 4 + 3];
          branches[i] = branchAt(cursor);
          cursor = end;
        }
        return { op, requestId, seq, select: { format, contract: contractBase64, branches } };
      } finally {
        tape = null;
        source = null;
        active = false;
      }
    }
    return Object.freeze({ materializeTape });
  }

  // query-core.mjs
  var fields = (...items) => items.map(([id, name, type]) => ({ id, name, type }));
  var args = (...items) => fields(...items);
  var CONTRACT_DESCRIPTOR = {
    profile: "lita/query-ast/0.5",
    format: 1,
    supported: ["pure-projection", "string-argument", "u32-argument"],
    envelope: { op: 1, requestId: 2, seq: 3, select: 4 },
    select: { format: 1, contract: 2, branches: 3 },
    branch: { api: 1, method: 2, args: 3, selection: 4 },
    nestedSelection: { field: 1, selection: 2 },
    selectionOrder: "one-based-output-slots",
    models: [
      { name: "Money", fields: fields([1, "minor", "i64"], [2, "currency", "string"]) },
      { name: "Profile", fields: fields([1, "avatar_url", "string?"], [2, "bio", "string?"], [3, "city", "string?"]) },
      { name: "User", fields: fields([1, "id", "string"], [2, "name", "string"], [3, "profile", "Profile?"]) },
      { name: "Customer", fields: fields([1, "id", "string"], [2, "name", "string"], [3, "user", "User"]) },
      { name: "OrderItem", fields: fields([1, "id", "string"], [2, "name", "string"], [3, "quantity", "u32"], [4, "unit_price", "Money"]) },
      { name: "OrderEvent", fields: fields([1, "id", "string"], [2, "order_id", "string"], [3, "kind", "string"], [4, "status", "OrderStatus?"], [5, "at_ms", "u64"]) },
      { name: "Order", fields: fields([1, "id", "string"], [2, "status", "OrderStatus"], [100, "customer", "Customer"], [101, "items", "list<OrderItem>"], [102, "total", "Money"], [103, "events", "stream<OrderEvent,open>"]) },
      { name: "Payment", fields: fields([1, "id", "string"], [2, "status", "PaymentStatus"], [3, "amount", "Money"]) },
      { name: "PizzaVariant", fields: fields([1, "id", "string"], [2, "name", "string"], [3, "size_cm", "u32"], [4, "price_minor", "i64"], [5, "currency", "string"], [6, "available", "bool"]) },
      { name: "StockBalance", fields: fields([1, "warehouse_id", "string"], [2, "ingredient_id", "string"], [3, "ingredient_name", "string"], [4, "on_hand", "decimal"], [5, "reserved", "decimal"], [6, "available", "decimal"], [7, "reorder_point", "decimal"], [8, "unit", "string"]) },
      { name: "Message", fields: fields([1, "id", "string"], [2, "sender", "User"], [3, "text", "string"], [4, "sent_at_ms", "u64"]) },
      { name: "ConversationParticipant", fields: fields([1, "user", "User"], [2, "joined_at_ms", "u64"]) },
      { name: "Conversation", fields: fields([1, "id", "string"], [2, "title", "string?"], [3, "participants", "list<ConversationParticipant>"], [4, "new_messages", "stream<Message,open>"]) }
    ],
    enums: [
      { name: "OrderStatus", values: [[1, "accepted"], [2, "preparing"], [3, "ready"], [4, "delivering"], [5, "delivered"], [6, "cancelled"]] },
      { name: "PaymentStatus", values: [[1, "pending"], [2, "paid"], [3, "failed"], [4, "refunded"]] }
    ],
    apis: [{
      id: 1,
      name: "Pizza",
      methods: [
        { id: 1, name: "order", args: args([1, "id", "string"]), returns: "Order?" },
        { id: 2, name: "orders", args: args([1, "kitchen_id", "string"]), returns: "stream<Order,finite>" },
        { id: 3, name: "payment", args: args([1, "order_id", "string"]), returns: "Payment?" },
        { id: 4, name: "menu", args: args([1, "kitchen_id", "string"], [2, "size_cm", "u32"]), returns: "list<PizzaVariant>" },
        { id: 5, name: "stock", args: args([1, "kitchen_id", "string"]), returns: "list<StockBalance>" },
        { id: 6, name: "conversation", args: args([1, "id", "string"]), returns: "Conversation?" },
        { id: 7, name: "order_history", args: args([1, "order_id", "string"]), returns: "stream<OrderEvent,finite>" },
        { id: 8, name: "order_changes", args: args([1, "order_id", "string"]), returns: "stream<OrderEvent,open>" }
      ]
    }]
  };
  var CONTRACT_JSON = JSON.stringify(CONTRACT_DESCRIPTOR);
  var CONTRACT_BASE64 = "rOLUzMywVkv9//NlFXNbo5JAjMMRUye+tb393DYVdL0=";
  var CONTRACT_BYTES = Uint8Array.from([172, 226, 212, 204, 204, 176, 86, 75, 253, 255, 243, 101, 21, 115, 91, 163, 146, 64, 140, 195, 17, 83, 39, 190, 181, 189, 253, 220, 54, 21, 116, 189]);
  var modelNames = new Set(CONTRACT_DESCRIPTOR.models.map((model) => model.name));
  function referencedModel(type) {
    let base = type.endsWith("?") ? type.slice(0, -1) : type;
    if (base.startsWith("list<")) base = base.slice(5, -1);
    if (base.startsWith("stream<")) base = base.slice(7, -1).split(",")[0];
    return modelNames.has(base) ? base : null;
  }
  var MODELS = new Map(CONTRACT_DESCRIPTOR.models.map((model) => {
    const resolved = model.fields.map((field) => ({ ...field, model: referencedModel(field.type) }));
    return [model.name, { byName: new Map(resolved.map((field) => [field.name, field])), byId: new Map(resolved.map((field) => [field.id, field])) }];
  }));
  var APIs = CONTRACT_DESCRIPTOR.apis.map((api) => {
    const methods = api.methods.map((method) => ({
      ...method,
      model: referencedModel(method.returns),
      argsByName: new Map(method.args.map((arg) => [arg.name, arg])),
      argsById: new Map(method.args.map((arg) => [arg.id, arg]))
    }));
    return { ...api, byName: new Map(methods.map((method) => [method.name, method])), byId: new Map(methods.map((method) => [method.id, method])) };
  });
  var API_BY_NAME = new Map(APIs.map((api) => [api.name, api]));
  var API_BY_ID = new Map(APIs.map((api) => [api.id, api]));
  var EVENT_NAMES = ["op", "requestId", "seq", "select"];
  var SELECT_NAMES = ["format", "contract", "branches"];
  var BRANCH_NAMES = ["api", "method", "args", "selection"];
  function plainObject(value) {
    return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
  }
  function namedKeys(value, expected, what) {
    if (!plainObject(value)) throw new TypeError(`${what}: expected object`);
    const keys = Object.keys(value);
    if (keys.length !== expected.length || keys.some((key) => !expected.includes(key))) throw new TypeError(`${what}: unsupported or missing key`);
  }
  function mapKeys(value, expected, what) {
    if (!(value instanceof Map) || value.size !== expected.length) throw new TypeError(`${what}: unsupported or missing key`);
    for (const key of value.keys()) if (!expected.includes(key)) throw new TypeError(`${what}: unsupported key`);
  }
  function checkContractBytes(value) {
    if (!(value instanceof Uint8Array) || value.byteLength !== CONTRACT_BYTES.byteLength) throw new TypeError("contract fingerprint mismatch");
    for (let i = 0; i < CONTRACT_BYTES.byteLength; i++) if (value[i] !== CONTRACT_BYTES[i]) throw new TypeError("contract fingerprint mismatch");
  }
  function checkHeader(op, requestId, seq, format) {
    if (op !== 1 || typeof requestId !== "string" || seq !== 0 || format !== 1) throw new TypeError("unsupported query header");
  }
  function checkArgument(value, arg) {
    if (arg.type === "string" && typeof value === "string") return;
    if (arg.type === "u32" && Number.isInteger(value) && value >= 0 && value <= 4294967295) return;
    throw new TypeError(`unsupported argument type/value: ${arg.name}`);
  }
  function namedMethod(branch) {
    namedKeys(branch, BRANCH_NAMES, "branch");
    const api = API_BY_NAME.get(branch.api);
    const method = api?.byName.get(branch.method);
    if (!method) throw new TypeError("unknown API or method");
    return { api, method };
  }
  function numericMethod(branch) {
    mapKeys(branch, [1, 2, 3, 4], "branch");
    const api = API_BY_ID.get(branch.get(1));
    const method = api?.byId.get(branch.get(2));
    if (!method) throw new TypeError("unknown API or method ID");
    return { api, method };
  }
  function namedSelectionToIR(selection, modelName) {
    if (!plainObject(selection)) throw new TypeError("expected named selection");
    const model = MODELS.get(modelName);
    if (!model) throw new TypeError("unsupported result type");
    const output = [];
    for (const [name, child] of Object.entries(selection)) {
      const field = model.byName.get(name);
      if (!field) throw new TypeError(`unknown field or unsupported stage: ${modelName}.${name}`);
      if (field.model) {
        if (!plainObject(child)) throw new TypeError(`nested selection required: ${name}`);
        output.push(/* @__PURE__ */ new Map([[1, field.id], [2, namedSelectionToIR(child, field.model)]]));
      } else {
        if (child !== true) throw new TypeError(`scalar selection must be true: ${name}`);
        output.push(field.id);
      }
    }
    if (!output.length) throw new TypeError("empty selection");
    return output;
  }
  function selectionFromIR(selection, modelName) {
    if (!Array.isArray(selection) || !selection.length) throw new TypeError("expected nonempty numeric selection");
    const model = MODELS.get(modelName);
    if (!model) throw new TypeError("unsupported result type");
    const output = {};
    for (const item of selection) {
      let fieldId, child;
      if (Number.isInteger(item)) fieldId = item;
      else {
        mapKeys(item, [1, 2], "nested selection");
        fieldId = item.get(1);
        child = item.get(2);
      }
      const field = model.byId.get(fieldId);
      if (!field) throw new TypeError(`unknown field ID: ${modelName}.${fieldId}`);
      if (Object.hasOwn(output, field.name)) throw new TypeError("duplicate selection requires an extended named AST");
      if (field.model) {
        if (child === void 0) throw new TypeError(`nested selection required: ${field.name}`);
        output[field.name] = selectionFromIR(child, field.model);
      } else {
        if (child !== void 0) throw new TypeError(`scalar cannot have nested selection: ${field.name}`);
        output[field.name] = true;
      }
    }
    return output;
  }
  function checkNamedHeader(value) {
    namedKeys(value, EVENT_NAMES, "event");
    namedKeys(value.select, SELECT_NAMES, "select");
    checkHeader(value.op, value.requestId, value.seq, value.select.format);
    if (value.select.contract !== CONTRACT_BASE64) throw new TypeError("contract fingerprint mismatch");
    if (!Array.isArray(value.select.branches) || !value.select.branches.length) throw new TypeError("expected branches");
    for (const branch of value.select.branches) namedMethod(branch);
    return value;
  }
  function checkIRHeader(value) {
    mapKeys(value, [1, 2, 3, 4], "event");
    const select = value.get(4);
    mapKeys(select, [1, 2, 3], "select");
    checkHeader(value.get(1), value.get(2), value.get(3), select.get(1));
    checkContractBytes(select.get(2));
    const branches = select.get(3);
    if (!Array.isArray(branches) || !branches.length) throw new TypeError("expected branches");
    for (const branch of branches) numericMethod(branch);
    return value;
  }
  function namedQueryToIR(value) {
    checkNamedHeader(value);
    const branches = value.select.branches.map((branch) => {
      const { api, method } = namedMethod(branch);
      if (!plainObject(branch.args) || Object.keys(branch.args).length !== method.args.length) throw new TypeError("missing or unsupported argument");
      const numberedArgs = /* @__PURE__ */ new Map();
      for (const [name, argumentValue] of Object.entries(branch.args)) {
        const arg = method.argsByName.get(name);
        if (!arg) throw new TypeError("unknown argument");
        checkArgument(argumentValue, arg);
        numberedArgs.set(arg.id, argumentValue);
      }
      return /* @__PURE__ */ new Map([[1, api.id], [2, method.id], [3, numberedArgs], [4, namedSelectionToIR(branch.selection, method.model)]]);
    });
    return /* @__PURE__ */ new Map([[1, value.op], [2, value.requestId], [3, value.seq], [
      4,
      /* @__PURE__ */ new Map([[1, value.select.format], [2, CONTRACT_BYTES], [3, branches]])
    ]]);
  }
  function namedQueryFromIR(value) {
    checkIRHeader(value);
    const select = value.get(4);
    const branches = select.get(3).map((branch) => {
      const { api, method } = numericMethod(branch);
      const numberedArgs = branch.get(3);
      if (!(numberedArgs instanceof Map) || numberedArgs.size !== method.args.length) throw new TypeError("missing or unsupported argument");
      const namedArgs = {};
      for (const [id, argumentValue] of numberedArgs) {
        const arg = method.argsById.get(id);
        if (!arg) throw new TypeError("unknown argument ID");
        checkArgument(argumentValue, arg);
        namedArgs[arg.name] = argumentValue;
      }
      return { api: api.name, method: method.name, args: namedArgs, selection: selectionFromIR(branch.get(4), method.model) };
    });
    return { op: value.get(1), requestId: value.get(2), seq: value.get(3), select: { format: select.get(1), contract: CONTRACT_BASE64, branches } };
  }
  var MESSAGEPACK_OPTIONS = Object.freeze({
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
  });
  var USER_SELECTION = "id, name, profile { avatar_url, bio, city }";
  var ORDER_SELECTION = `id, status, customer { id, name, user { ${USER_SELECTION} } }, items { id, name, quantity, unit_price { minor, currency } }, total { minor, currency }`;
  var MESSAGE_SELECTION = `id, sender { ${USER_SELECTION} }, text, sent_at_ms`;
  var CONVERSATION_SELECTION = `id, title, participants { user { ${USER_SELECTION} }, joined_at_ms }, new_messages { ${MESSAGE_SELECTION} }`;
  var userSelection = () => ({ id: true, name: true, profile: { avatar_url: true, bio: true, city: true } });
  var orderSelection = () => ({ id: true, status: true, customer: { id: true, name: true, user: userSelection() }, items: { id: true, name: true, quantity: true, unit_price: { minor: true, currency: true } }, total: { minor: true, currency: true } });
  var conversationSelection = () => ({ id: true, title: true, participants: { user: userSelection(), joined_at_ms: true }, new_messages: { id: true, sender: userSelection(), text: true, sent_at_ms: true } });
  function queryValue(requestId, branches) {
    return { op: 1, requestId, seq: 0, select: { format: 1, contract: CONTRACT_BASE64, branches } };
  }
  function sourceValue(requestId, source) {
    return { op: 1, requestId, seq: 0, select: { notation: "lita/0.4", source } };
  }
  function makeFixtures() {
    const small = [], full = [];
    for (let i = 0; i < 64; i++) {
      const requestId = `req-query-${i}`;
      const orderId = `order-${String(i).padStart(6, "0")}`;
      const chatId = `chat-${i}`;
      small.push({
        value: queryValue(requestId, [{ api: "Pizza", method: "order", args: { id: orderId }, selection: { id: true, status: true, customer: { name: true } } }]),
        sourceValue: sourceValue(requestId, `request SmallOrder { order = Pizza.order(id: "${orderId}") { id, status, customer { name } }; }`),
        localAliases: ["order"]
      });
      full.push({
        value: queryValue(requestId, [
          { api: "Pizza", method: "order", args: { id: orderId }, selection: orderSelection() },
          { api: "Pizza", method: "conversation", args: { id: chatId }, selection: conversationSelection() }
        ]),
        sourceValue: sourceValue(requestId, `request Screen { order = Pizza.order(id: "${orderId}") { ${ORDER_SELECTION} }; chat = Pizza.conversation(id: "${chatId}") { ${CONVERSATION_SELECTION} }; }`),
        localAliases: ["order", "chat"]
      });
    }
    return [
      { id: "small_order", description: "One order: id, status, customer.name; 64 argument/request-ID variants", branchCount: 1, entries: small },
      { id: "full_screen", description: "Order and conversation with nested profiles, items and new_messages projection; 64 variants", branchCount: 2, entries: full }
    ];
  }
  function equalValue(a, b) {
    if (Object.is(a, b)) return true;
    if (a instanceof Uint8Array || b instanceof Uint8Array) {
      if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.byteLength !== b.byteLength) return false;
      for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
      return true;
    }
    if (a instanceof Map || b instanceof Map) {
      if (!(a instanceof Map) || !(b instanceof Map) || a.size !== b.size) return false;
      const ae = Array.from(a.entries()), be = Array.from(b.entries());
      return ae.every(([key, value], i) => equalValue(key, be[i][0]) && equalValue(value, be[i][1]));
    }
    if (Array.isArray(a) || Array.isArray(b)) {
      return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => equalValue(value, b[i]));
    }
    if (plainObject(a) && plainObject(b)) {
      const ak = Object.keys(a), bk = Object.keys(b);
      return ak.length === bk.length && ak.every((key, i) => key === bk[i] && equalValue(a[key], b[key]));
    }
    return false;
  }
  function assertNumericKeys(value) {
    if (value instanceof Uint8Array) return;
    if (value instanceof Map) {
      for (const [key, child] of value) {
        if (!Number.isInteger(key) || key < 1) throw new TypeError("binary map key is not a positive integer");
        assertNumericKeys(child);
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(assertNumericKeys);
      return;
    }
    if (value !== null && typeof value === "object") throw new TypeError("named object in binary AST");
  }

  // wasm-fast-core.mjs
  async function makeSuite(wasmBytes) {
    const bytes = Uint8Array.from(wasmBytes);
    const module = await WebAssembly.compile(bytes);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const old = await createCodec(module);
    const fast = await createCodecFast(module);
    const adapter = createQueryAdapter({
      descriptor: CONTRACT_DESCRIPTOR,
      contractBytes: CONTRACT_BYTES,
      contractBase64: CONTRACT_BASE64
    });
    const options = { ...MESSAGEPACK_OPTIONS, copyBuffers: true };
    const packer = new Packr(options);
    const unpacker = new Unpackr(options);
    const codecs = [
      {
        id: "msgpackr",
        encodeMap: (value) => Uint8Array.from(packer.pack(value)),
        encodeMapView: (value) => packer.pack(value),
        decodeMap: (wire) => unpacker.unpack(wire),
        decodeNamed: (wire) => namedQueryFromIR(unpacker.unpack(wire)),
        metadata: {
          implementation: "msgpackr",
          nativeAcceleration: Boolean(isNativeAccelerationEnabled),
          options,
          encodeScope: "prepared numeric Map -> pack -> stable owned Uint8Array copy",
          decodeScope: "wire -> owned numeric Map; copyBuffers:true copies binary leaves",
          namedScope: "wire -> owned numeric Map -> existing contract-driven named AST adapter",
          borrowedScope: "prepared numeric Map -> pack view, synchronously consumed before the next encode; no ownership copy"
        }
      },
      {
        id: "wasm-old",
        encodeMap: (value) => old.encodeMap(value),
        decodeMap: (wire) => old.decodeMap(wire),
        decodeNamed: (wire) => namedQueryFromIR(old.decodeMap(wire)),
        metadata: {
          implementation: "Frozen Lita WASM wrapper, unchanged kernel",
          encodeScope: "prepared numeric Map -> temporary JS tape/source -> arena staging -> WASM build -> stable owned wire copy",
          decodeScope: "wire staging copy -> WASM parse -> owned numeric Map/string/bin materialization from resident tape",
          namedScope: "wire -> owned numeric Map -> existing contract-driven named AST adapter"
        }
      },
      {
        id: "wasm-fast",
        encodeMap: (value) => fast.encodeMap(value),
        encodeMapView: (value) => fast.encodeMapView(value),
        decodeMap: (wire) => fast.decodeMap(wire),
        decodeNamed: (wire) => fast.withParsedTape(wire, adapter.materializeTape),
        metadata: {
          implementation: "Lita direct-arena JS wrapper, unchanged WASM kernel",
          encodeScope: "prepared numeric Map -> direct resident tape/payload with encodeInto -> WASM build -> stable owned wire copy",
          decodeScope: "wire staging copy -> WASM parse -> owned numeric Map/string/bin materialization from resident tape",
          namedScope: "wire staging copy -> WASM parse -> final named AST directly from resident tape, with contract validation",
          borrowedScope: "prepared numeric Map -> direct arena writer -> WASM build -> resident Uint8Array view; synchronously consumed before next arena operation",
          tapeReservationTokens: fast.encodeTapeCapacityTokens,
          tapeReservationBytes: fast.encodeTapeReservationBytes,
          encodeSourceOffset: fast.encodeSourceOffset
        }
      }
    ];
    return {
      codecs,
      fixtures: makeFixtures(),
      old,
      fast,
      module: {
        rawBytes: bytes.byteLength,
        sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(""),
        imports: WebAssembly.Module.imports(module),
        exports: WebAssembly.Module.exports(module),
        memoryInitialBytes: { old: old.memory.buffer.byteLength, fast: fast.memoryBytes },
        pageBytes: 65536,
        fastTapeReservationTokens: fast.encodeTapeCapacityTokens,
        fastTapeReservationBytes: fast.encodeTapeReservationBytes,
        fastEncodeSourceOffset: fast.encodeSourceOffset
      },
      initialization: {
        compilationCount: 1,
        instantiatedCodecs: ["wasm-old", "wasm-fast"],
        excludedFromAllSamples: true,
        reusedInstances: true,
        contractAdapterCreatedBeforeWarmup: true
      }
    };
  }
  function assertEqual(actual, expected, label) {
    if (!equalValue(actual, expected)) throw new Error("Semantic mismatch: " + label);
  }
  function retainBytes(value) {
    if (!(value instanceof Uint8Array)) throw new TypeError("Expected Uint8Array wire");
    return Uint8Array.from(value);
  }
  function newChecks() {
    return {
      passed: true,
      semanticChecks: 0,
      numericTrees: 0,
      retainedOutputs: 0,
      ownershipChecks: 0,
      identicalWires: 0,
      borrowedChecks: 0
    };
  }
  function prepareFixture(fixture, codecs, checks) {
    const entries = fixture.entries;
    const numeric = entries.map((entry) => namedQueryToIR(entry.value));
    for (const value of numeric) {
      assertNumericKeys(value);
      checks.numericTrees += 1;
    }
    const encoded = codecs.map((codec) => entries.map((entry, i) => codec.encodeMap(numeric[i])));
    for (let c = 0; c < codecs.length; c += 1) {
      const codec = codecs[c];
      for (let i = 0; i < entries.length; i += 1) {
        if (!(encoded[c][i] instanceof Uint8Array)) throw new TypeError("Expected owned Uint8Array");
        assertEqual(codec.decodeMap(encoded[c][i]), numeric[i], fixture.id + "/" + codec.id + "/retained/" + i);
        checks.retainedOutputs += 1;
        for (let producer = 0; producer < codecs.length; producer += 1) {
          const wire = encoded[producer][i];
          const decoded = codec.decodeMap(wire);
          assertNumericKeys(decoded);
          assertEqual(decoded, numeric[i], fixture.id + "/" + codec.id + "/map/" + producer + "/" + i);
          assertEqual(codec.decodeNamed(wire), entries[i].value, fixture.id + "/" + codec.id + "/named/" + producer + "/" + i);
          checks.numericTrees += 1;
          checks.semanticChecks += 2;
        }
        if (codec.encodeMapView) {
          const borrowed = codec.encodeMapView(numeric[i]);
          assertEqual(borrowed, encoded[c][i], fixture.id + "/" + codec.id + "/borrowed/" + i);
          checks.borrowedChecks += 1;
        }
      }
      const damagedWire = retainBytes(encoded[c][0]);
      const independentMap = codec.decodeMap(damagedWire);
      const independentNamed = codec.decodeNamed(damagedWire);
      damagedWire.fill(0);
      assertEqual(independentMap, numeric[0], fixture.id + "/" + codec.id + "/owned-bin");
      assertEqual(independentNamed, entries[0].value, fixture.id + "/" + codec.id + "/owned-named");
      checks.ownershipChecks += 2;
      const retainedMap = codec.decodeMap(encoded[c][0]);
      const retainedNamed = codec.decodeNamed(encoded[c][0]);
      const changedIR = new Map(numeric[0]);
      const changedSelect = new Map(changedIR.get(4));
      changedSelect.set(2, Uint8Array.from(changedSelect.get(2), (byte) => byte ^ 255));
      changedIR.set(4, changedSelect);
      codec.decodeMap(codec.encodeMap(changedIR));
      assertEqual(retainedMap, numeric[0], fixture.id + "/" + codec.id + "/owned-after-reuse");
      assertEqual(retainedNamed, entries[0].value, fixture.id + "/" + codec.id + "/named-after-reuse");
      checks.ownershipChecks += 2;
    }
    for (let i = 0; i < entries.length; i += 1) {
      for (let c = 1; c < codecs.length; c += 1) {
        assertEqual(encoded[0][i], encoded[c][i], fixture.id + "/exact-wire/" + codecs[c].id + "/" + i);
        checks.identicalWires += 1;
      }
    }
    return { fixture, entries, numeric, payloads: encoded.map((records) => records.map(retainBytes)) };
  }
  async function selfCheck(wasmBytes) {
    const suite = await makeSuite(wasmBytes);
    const checks = newChecks();
    for (const fixture of suite.fixtures) prepareFixture(fixture, suite.codecs, checks);
    return {
      checks,
      initialization: suite.initialization,
      module: {
        ...suite.module,
        memoryAfterBytes: { old: suite.old.memory.buffer.byteLength, fast: suite.fast.memoryBytes }
      },
      codecs: suite.codecs.map((codec) => ({ id: codec.id, ...codec.metadata }))
    };
  }
  async function exportCrossVectors(wasmBytes) {
    const suite = await makeSuite(wasmBytes);
    return suite.fixtures.flatMap((fixture) => suite.codecs.map((codec) => ({
      fixture: fixture.id,
      producer: codec.id,
      variant: 0,
      bytes: Array.from(codec.encodeMap(namedQueryToIR(fixture.entries[0].value)))
    })));
  }
  async function checkCrossVectors(vectors, wasmBytes) {
    const suite = await makeSuite(wasmBytes);
    const fixtures = new Map(suite.fixtures.map((fixture) => [fixture.id, fixture]));
    return vectors.flatMap((vector) => {
      const entry = fixtures.get(vector.fixture)?.entries[vector.variant];
      if (!entry) throw new Error("Unknown cross-runtime fixture");
      const ir = namedQueryToIR(entry.value);
      const wire = Uint8Array.from(vector.bytes);
      return suite.codecs.map((codec) => {
        const decoded = codec.decodeMap(wire);
        assertNumericKeys(decoded);
        assertEqual(decoded, ir, "cross-map/" + vector.fixture + "/" + codec.id);
        assertEqual(codec.decodeNamed(wire), entry.value, "cross-named/" + vector.fixture + "/" + codec.id);
        return { fixture: vector.fixture, variant: vector.variant, producer: vector.producer, consumer: codec.id, bytes: wire.byteLength, passed: true };
      });
    });
  }

  // wasm-fast-browser.mjs
  var MAX_ITERATIONS = 1048576;
  var observableSink;
  var quantile = (values, fraction) => {
    const sorted = [...values].sort((a, b) => a - b);
    const p = (sorted.length - 1) * fraction;
    const lo = Math.floor(p);
    return sorted[lo] + (sorted[Math.ceil(p)] - sorted[lo]) * (p - lo);
  };
  var round = (value) => Math.round(value * 1e6) / 1e6;
  var iterationsFor = (value, size) => Math.min(
    Math.floor(MAX_ITERATIONS / size) * size,
    Math.max(size, Math.ceil(value / size) * size)
  );
  function observe(value) {
    if (typeof value === "number") return value;
    if (value instanceof Uint8Array) return value.byteLength + value[0] + value[value.byteLength - 1];
    if (value instanceof Map) return value.size + Number(value.get(1) ?? 0);
    if (Array.isArray(value)) return value.length + (value[0]?.byteLength ?? value[0]?.count ?? 0);
    return Number(value?.op ?? value?.count ?? 0);
  }
  function sample(state2, iterations, offset = 0) {
    let checksum = 0;
    let value;
    const started = performance.now();
    for (let i = 0; i < iterations; i += 1) {
      value = state2.invoke((i + offset) % state2.corpusSize);
      checksum = checksum + observe(value) >>> 0;
    }
    const elapsedMs = performance.now() - started;
    observableSink = state2.category === "borrowed" ? checksum : value;
    return { elapsedMs, checksum };
  }
  function calibrate(state2, warmupMs, targetMs) {
    let iterations = state2.corpusSize;
    let elapsed = 0;
    let checksum = 0;
    const rates = [];
    do {
      const measured = sample(state2, iterations);
      elapsed += measured.elapsedMs;
      checksum = checksum + measured.checksum >>> 0;
      if (measured.elapsedMs > 0) rates.push(measured.elapsedMs / iterations);
      iterations = iterationsFor(iterations * Math.min(4, Math.max(0.25, 10 / Math.max(measured.elapsedMs, 1e-3))), state2.corpusSize);
    } while (elapsed < warmupMs || rates.length < 2);
    return { iterations: iterationsFor(targetMs / quantile(rates.slice(-3), 0.5), state2.corpusSize), checksum };
  }
  function state(codec, operation, category, invoke, corpusSize, queriesPerCall, scope) {
    return { codec, operation, category, invoke, corpusSize, queriesPerCall, scope, samplesUs: [], samplesMs: [] };
  }
  function primaryStates(suite, prepared) {
    return suite.codecs.flatMap((codec, index) => {
      const n = prepared.entries.length;
      const wires = prepared.payloads[index];
      return [
        state(
          codec.id,
          "encodeMap",
          "primary",
          (i) => codec.encodeMap(prepared.numeric[i]),
          n,
          1,
          "Same prepared numeric Map -> owned wire bytes; all adapter work and output ownership copy included"
        ),
        state(
          codec.id,
          "decodeMap",
          "primary",
          (i) => codec.decodeMap(wires[i]),
          n,
          1,
          "Wire -> same owned numeric Map, including string/bin/array/map materialization"
        ),
        state(
          codec.id,
          "decodeNamed",
          "primary",
          (i) => codec.decodeNamed(wires[i]),
          n,
          1,
          "Wire -> same owned named AST, including contract validation; fast path reads resident tape directly"
        )
      ];
    });
  }
  function borrowedStates(suite, prepared) {
    const n = prepared.entries.length;
    return suite.codecs.filter((codec) => codec.encodeMapView).map(
      (codec) => state(
        codec.id,
        "encodeMapView",
        "borrowed",
        (i) => codec.encodeMapView(prepared.numeric[i]),
        n,
        1,
        "Prepared numeric Map -> borrowed wire view, synchronously consumed before the next codec call; no owned-output copy"
      )
    );
  }
  async function runWasmFastBenchmarks({
    wasmBytes,
    rounds = 7,
    targetMs = 60,
    warmupMs = 80,
    borrowed = true,
    progress = () => {
    }
  } = {}) {
    if (!Number.isInteger(rounds) || rounds < 2) throw new RangeError("rounds must be >= 2");
    if (!Number.isFinite(targetMs) || targetMs <= 0 || !Number.isFinite(warmupMs) || warmupMs < 0) throw new RangeError("Invalid timing settings");
    const startedAt = (/* @__PURE__ */ new Date()).toISOString();
    const suite = await makeSuite(wasmBytes);
    const checks = newChecks();
    const results = [];
    let checksum = 0;
    for (let fixtureIndex = 0; fixtureIndex < suite.fixtures.length; fixtureIndex += 1) {
      const fixture = suite.fixtures[fixtureIndex];
      await progress({ fixture: fixture.id, stage: "prepare-and-validate" });
      const prepared = prepareFixture(fixture, suite.codecs, checks);
      const states = primaryStates(suite, prepared);
      if (borrowed) states.push(...borrowedStates(suite, prepared));
      await progress({ fixture: fixture.id, stage: "warmup-and-calibration", tasks: states.length });
      for (let i = 0; i < states.length; i += 1) {
        const current = states[(i + fixtureIndex) % states.length];
        const calibration = calibrate(current, warmupMs, targetMs);
        current.iterations = calibration.iterations;
        checksum = checksum + calibration.checksum >>> 0;
      }
      for (let pass = 0; pass < rounds; pass += 1) {
        await progress({ fixture: fixture.id, stage: "measure", round: pass + 1, rounds });
        for (let position3 = 0; position3 < states.length; position3 += 1) {
          const current = states[(position3 + pass + fixtureIndex) % states.length];
          const measured = sample(current, current.iterations, pass % current.corpusSize);
          current.samplesUs.push(measured.elapsedMs * 1e3 / (current.iterations * current.queriesPerCall));
          current.samplesMs.push(measured.elapsedMs);
          checksum = checksum + measured.checksum >>> 0;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const meanBytes = prepared.payloads[0].reduce((sum, wire) => sum + wire.byteLength, 0) / fixture.entries.length;
      for (const current of states) results.push({
        fixture: fixture.id,
        codec: current.codec,
        operation: current.operation,
        category: current.category,
        scope: current.scope,
        queriesPerCall: current.queriesPerCall,
        iterations: current.iterations,
        queriesPerSample: current.iterations * current.queriesPerCall,
        samplesUs: current.samplesUs.map(round),
        samplesMs: current.samplesMs.map(round),
        medianUs: round(quantile(current.samplesUs, 0.5)),
        iqrUs: round(quantile(current.samplesUs, 0.75) - quantile(current.samplesUs, 0.25)),
        minUs: round(Math.min(...current.samplesUs)),
        maxUs: round(Math.max(...current.samplesUs)),
        rawBytesMean: meanBytes,
        variants: fixture.entries.length
      });
      for (let c = 0; c < suite.codecs.length; c += 1) {
        const codec = suite.codecs[c];
        for (let i = 0; i < prepared.entries.length; i += 1) {
          assertEqual(codec.decodeMap(prepared.payloads[c][i]), prepared.numeric[i], fixture.id + "/retained-after/" + codec.id);
          assertEqual(codec.decodeNamed(codec.encodeMap(prepared.numeric[i])), prepared.entries[i].value, fixture.id + "/new-after/" + codec.id);
          checks.semanticChecks += 2;
        }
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
        borrowed,
        maxIterations: MAX_ITERATIONS,
        timer: "performance.now",
        sampleMetric: "microseconds per query averaged inside a timed series, then median/IQR over rounds; not individual-request latency",
        quantileMethod: "linear interpolation at (n - 1) * p",
        orderPolicy: "codec and metric order rotated per round and fixture; Node and browser run sequentially",
        primaryScope: "prepared numeric Map -> owned bytes; bytes -> owned numeric Map or the same named AST; no name-to-ID preparation",
        encodeOwnership: "all primary encoders return stable owned Uint8Array; every required ownership copy is inside timing",
        decodeOwnership: "all primary decoders return Map with independent binary leaves or owned named AST; input mutation and arena reuse verified",
        borrowedScope: "separate msgpackr and wasm-fast encode APIs return short-lived views; checksum consumes bytes synchronously before reuse; no promise of stable bytes",
        validationScope: "same valid query corpus and named AST; decodeNamed includes descriptor/fingerprint validation; bounded WASM parser and general-purpose msgpackr differ on malformed inputs",
        initializationScope: "one compiled WebAssembly.Module, two instances, and precomputed descriptor adapter before warmup; factories never occur inside sample()",
        included: ["per-message traversal", "UTF-8 conversion", "per-message validation", "WASM call", "input staging", "required output copies", "JS result materialization"],
        excluded: ["DSL parsing", "name-to-ID preparation", "complete protocol validation", "WASM compilation/instantiation", "contract loading and adapter table setup", "network", "WebSocket framing", "compression"],
        fixtureDescriptions: suite.fixtures.map(({ id, description, entries }) => ({ id, description, variants: entries.length }))
      },
      module: {
        ...suite.module,
        memoryAfterBytes: { old: suite.old.memory.buffer.byteLength, fast: suite.fast.memoryBytes },
        memoryScope: "linear memory capacity, not JS heap, peak resident set, or allocation throughput"
      },
      initialization: suite.initialization,
      codecs: suite.codecs.map((codec) => ({ id: codec.id, ...codec.metadata })),
      correctness: checks,
      results,
      checksum
    };
  }
  if (typeof document !== "undefined") {
    const status = document.getElementById("status");
    const button = document.getElementById("run");
    const table = document.getElementById("results");
    let latest;
    let active = false;
    let bytesPromise;
    const loadBytes = () => bytesPromise ??= fetch("./lita-codec.wasm").then(async (response) => {
      if (!response.ok) throw new Error("Cannot load WASM: " + response.status);
      return new Uint8Array(await response.arrayBuffer());
    });
    globalThis.LitaWasmFastBench = {
      async run(options = {}) {
        if (active) throw new Error("A benchmark is already running");
        active = true;
        button.disabled = true;
        try {
          const result = await runWasmFastBenchmarks({
            ...options,
            wasmBytes: await loadBytes(),
            progress(message) {
              status.textContent = JSON.stringify(message);
              console.log("WASM_FAST_PROGRESS " + JSON.stringify(message));
            }
          });
          result.environment = {
            userAgent: navigator.userAgent,
            hardwareConcurrency: navigator.hardwareConcurrency,
            crossOriginIsolated: globalThis.crossOriginIsolated,
            language: navigator.language
          };
          latest = result;
          table.replaceChildren();
          for (const row of result.results) {
            const tr = document.createElement("tr");
            for (const value of [row.fixture, row.category, row.codec, row.operation, row.queriesPerCall, row.medianUs.toFixed(3), row.iqrUs.toFixed(3)]) {
              const td = document.createElement("td");
              td.textContent = String(value);
              tr.append(td);
            }
            table.append(tr);
          }
          status.textContent = "Done. Shared-value and buffer-ownership checks passed.";
          return result;
        } finally {
          active = false;
          button.disabled = false;
        }
      },
      async selfCheck(options = {}) {
        return selfCheck(await loadBytes(), options);
      },
      async exportCrossVectors() {
        return exportCrossVectors(await loadBytes());
      },
      async checkCrossVectors(vectors) {
        return checkCrossVectors(vectors, await loadBytes());
      }
    };
    button.addEventListener("click", () => globalThis.LitaWasmFastBench.run().catch((error) => {
      status.textContent = String(error.stack ?? error);
    }));
    document.getElementById("download").addEventListener("click", () => {
      if (!latest) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(latest, null, 2) + "\n"], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "lita-wasm-fast-browser.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1e3);
    });
  }
})();

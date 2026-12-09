"""Bounded numeric-map MessagePack profile, using msgpack for serialization.

The structural preflight does not create a decoded tree. It checks container
budgets, keys before duplicate collapse, float width, and extension framing
before the native decoder allocates its containers.
"""
import math
import struct

import msgpack

from .types import BigInt, Decimal, I64, U64, StreamRef, LitaError

MAX_FRAME_SIZE = 1_048_576
MAX_DEPTH = 64
MAX_VALUES = 100_000


def _bigint_body(value):
    length = (abs(value).bit_length() + 7) // 8
    if length > 4096:
        raise LitaError("BigInt magnitude exceeds 4096 bytes")
    return bytes([int(value < 0)]) + abs(value).to_bytes(length, "big")


def _check_bigint_body(data):
    if not 1 <= len(data) <= 4097 or data[0] not in (0, 1):
        raise LitaError("invalid BigInt extension")
    if len(data) == 1:
        if data[0] != 0:
            raise LitaError("negative BigInt zero")
    elif data[1] == 0:
        raise LitaError("nonminimal BigInt magnitude")


def _check_extension(code, body):
    if code == 1:
        if len(body) != 6 or not int.from_bytes(body[:4], "big") or body[4] > 1 or body[5] > 1:
            raise LitaError("invalid StreamRef extension")
    elif code == 2:
        _check_bigint_body(body)
    elif code == 3:
        if len(body) < 5:
            raise LitaError("invalid Decimal extension")
        _check_bigint_body(body[4:])
    elif code in (4, 5):
        if len(body) != 8:
            raise LitaError("invalid 64-bit extension length")
    else:
        raise LitaError("unknown MessagePack extension")


def _extension(code, body):
    _check_extension(code, body)
    if code == 1:
        return StreamRef(int.from_bytes(body[:4], "big"), body[4], body[5])
    if code == 2:
        value = int.from_bytes(body[1:], "big")
        return BigInt(-value if body[0] else value)
    if code == 3:
        value = int.from_bytes(body[5:], "big")
        return Decimal(int.from_bytes(body[:4], "big", signed=True), -value if body[4] else value)
    if code == 4:
        return I64(int.from_bytes(body, "big", signed=True))
    return U64(int.from_bytes(body, "big"))


class _Scanner:
    __slots__ = ("data", "pos", "count")

    def __init__(self, data):
        self.data = memoryview(data)
        self.pos = 0
        self.count = 0

    def take(self, length):
        if length > len(self.data) - self.pos:
            raise LitaError("truncated MessagePack value")
        start = self.pos
        self.pos += length
        return self.data[start:self.pos]

    def number(self, width, signed=False):
        return int.from_bytes(self.take(width), "big", signed=signed)

    def visit(self, depth=0, key=False):
        if depth > MAX_DEPTH:
            raise LitaError("maximum depth exceeded")
        self.count += 1
        if self.count > MAX_VALUES:
            raise LitaError("maximum value count exceeded")
        tag = self.number(1)
        integer = None
        if tag <= 0x7F:
            integer = tag
        elif tag >= 0xE0:
            integer = tag - 256
        elif tag in (0xCC, 0xCD, 0xCE, 0xCF):
            integer = self.number(1 << (tag - 0xCC))
        elif tag in (0xD0, 0xD1, 0xD2, 0xD3):
            integer = self.number(1 << (tag - 0xD0), signed=True)
        if integer is not None:
            if key and not 1 <= integer <= 0xFFFFFFFF:
                raise LitaError("map key must be positive u32")
            return integer if key else None
        if key:
            raise LitaError("map key must be an integer token")
        if tag in (0xC0, 0xC2, 0xC3):
            return None
        if tag == 0xCB:
            if not math.isfinite(struct.unpack(">d", self.take(8))[0]):
                raise LitaError("nonfinite float64")
            return None
        if tag == 0xCA:
            raise LitaError("float32 is outside the profile")
        if 0xA0 <= tag <= 0xBF:
            length = tag & 31
            self.take(length)
            return None
        if tag in (0xC4, 0xC5, 0xC6, 0xD9, 0xDA, 0xDB):
            base = 0xC4 if tag <= 0xC6 else 0xD9
            length = self.number(1 << (tag - base))
            self.take(length)
            return None
        if 0x90 <= tag <= 0x9F or tag in (0xDC, 0xDD):
            length = tag & 15 if tag <= 0x9F else self.number(2 if tag == 0xDC else 4)
            if length > MAX_VALUES - self.count or length > len(self.data) - self.pos:
                raise LitaError("array length exceeds value/input budget")
            for _ in range(length):
                self.visit(depth + 1)
            return None
        if 0x80 <= tag <= 0x8F or tag in (0xDE, 0xDF):
            length = tag & 15 if tag <= 0x8F else self.number(2 if tag == 0xDE else 4)
            if length * 2 > MAX_VALUES - self.count or length * 2 > len(self.data) - self.pos:
                raise LitaError("map length exceeds value/input budget")
            seen = set()
            for _ in range(length):
                map_key = self.visit(depth + 1, key=True)
                if map_key in seen:
                    raise LitaError("duplicate numeric map key")
                seen.add(map_key)
                self.visit(depth + 1)
            return None
        if 0xD4 <= tag <= 0xD8 or tag in (0xC7, 0xC8, 0xC9):
            length = 1 << (tag - 0xD4) if tag >= 0xD4 else self.number(1 << (tag - 0xC7))
            code = self.number(1, signed=True)
            if length > 4101:
                raise LitaError("extension size exceeds profile")
            _check_extension(code, self.take(length))
            return None
        raise LitaError("unsupported MessagePack token")


def _pairs(values):
    result = {}
    for key, value in values:
        if type(key) is not int or not 1 <= key <= 0xFFFFFFFF or key in result:
            raise LitaError("invalid or duplicate numeric map key")
        result[key] = value
    return result


def decode_value(data):
    """Decode exactly one numeric-map value, with owned immutable binary leaves."""
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise LitaError("expected bytes-like input")
    length = data.nbytes if isinstance(data, memoryview) else len(data)
    if not 1 <= length <= MAX_FRAME_SIZE:
        raise LitaError("encoded value size out of bounds")
    data = bytes(data)
    scanner = _Scanner(data)
    scanner.visit()
    if scanner.pos != len(data):
        raise LitaError("trailing bytes")
    try:
        return msgpack.unpackb(
            data, raw=False, strict_map_key=False, object_pairs_hook=_pairs,
            ext_hook=_extension, unicode_errors="strict", use_list=True,
            max_str_len=MAX_FRAME_SIZE, max_bin_len=MAX_FRAME_SIZE,
            max_array_len=MAX_VALUES, max_map_len=MAX_VALUES // 2, max_ext_len=4101,
        )
    except LitaError:
        raise
    except (ValueError, TypeError, UnicodeError, msgpack.UnpackException) as error:
        raise LitaError(f"invalid MessagePack: {error}") from error


def _prepare(value):
    ancestors = set()
    count = 0
    size = 0

    def visit(item, depth=0, key=False):
        nonlocal count, size
        count += 1
        if count > MAX_VALUES or depth > MAX_DEPTH:
            raise LitaError("value/depth budget exceeded")
        if key and (type(item) is not int or not 1 <= item <= 0xFFFFFFFF):
            raise LitaError("map key must be positive u32")
        if item is None or type(item) is bool:
            size += 1
            result = item
        elif type(item) is int:
            if not -(1 << 63) <= item < 1 << 64:
                raise LitaError("generic integer outside int64/uint64 range; use BigInt")
            size += 1 if -32 <= item <= 127 else 2 if -128 <= item <= 255 else 3 if -32768 <= item <= 65535 else 5 if -(1 << 31) <= item <= 0xFFFFFFFF else 9
            result = item
        elif type(item) is float:
            if not math.isfinite(item):
                raise LitaError("nonfinite float64")
            size += 9
            result = item
        elif type(item) is str:
            if len(item) > MAX_FRAME_SIZE:
                raise LitaError("string exceeds frame budget")
            try:
                length = len(item.encode("utf-8", "strict"))
            except UnicodeError as error:
                raise LitaError("invalid Unicode string") from error
            size += length + (1 if length < 32 else 2 if length <= 255 else 3 if length <= 65535 else 5)
            result = item
        elif isinstance(item, (bytes, bytearray, memoryview)):
            length = item.nbytes if isinstance(item, memoryview) else len(item)
            if length > MAX_FRAME_SIZE:
                raise LitaError("binary value exceeds frame budget")
            size += length + (2 if length <= 255 else 3 if length <= 65535 else 5)
            result = bytes(item)
        elif type(item) in (list, tuple, dict):
            identity = id(item)
            if identity in ancestors:
                raise LitaError("cyclic value")
            ancestors.add(identity)
            size += 1 if len(item) < 16 else 3 if len(item) <= 65535 else 5
            try:
                if type(item) is dict:
                    if len(item) * 2 > MAX_VALUES - count:
                        raise LitaError("map exceeds value budget")
                    if any(type(k) is not int or not 1 <= k <= 0xFFFFFFFF for k in item):
                        raise LitaError("map key must be positive u32")
                    result = {visit(k, depth + 1, True): visit(item[k], depth + 1) for k in sorted(item)}
                else:
                    if len(item) > MAX_VALUES - count:
                        raise LitaError("array exceeds value budget")
                    result = [visit(child, depth + 1) for child in item]
            finally:
                ancestors.remove(identity)
        else:
            if type(item) is StreamRef:
                body = struct.pack(">IBB", item.stream_id, item.mode, item.order)
                code = 1
            elif type(item) is BigInt:
                body = _bigint_body(item.value)
                code = 2
            elif type(item) is Decimal:
                body = struct.pack(">i", item.exponent) + _bigint_body(item.coefficient)
                code = 3
            elif type(item) is I64:
                body = item.value.to_bytes(8, "big", signed=True)
                code = 4
            elif type(item) is U64:
                body = item.value.to_bytes(8, "big")
                code = 5
            else:
                raise LitaError("unsupported Python value")
            _check_extension(code, body)
            length = len(body)
            size += length + (2 if length in (1, 2, 4, 8, 16) else 3 if length <= 255 else 4 if length <= 65535 else 6)
            result = msgpack.ExtType(code, body)
        if size > MAX_FRAME_SIZE:
            raise LitaError("encoded value exceeds frame budget")
        return result

    return visit(value)


def validate_value(value):
    """Validate the Python value model and budgets without returning encoded bytes."""
    _prepare(value)
    return value


def encode_value(value):
    """Encode a supported value through msgpack, returning owned bytes."""
    normalized = _prepare(value)
    try:
        data = msgpack.packb(normalized, use_bin_type=True, use_single_float=False, strict_types=True, unicode_errors="strict")
    except (ValueError, TypeError, OverflowError, UnicodeError) as error:
        raise LitaError(f"cannot encode value: {error}") from error
    if not 1 <= len(data) <= MAX_FRAME_SIZE:
        raise LitaError("encoded value size out of bounds")
    return data

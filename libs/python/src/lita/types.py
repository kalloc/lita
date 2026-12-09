"""Explicit Lita semantic types; ordinary Python ints remain generic integers."""
from dataclasses import dataclass

MAX_BIGINT_BYTES = 4096


class LitaError(ValueError):
    """Invalid wire value, event, framing, or operation transition."""


def _integer(value, low, high, name):
    if type(value) is not int or not low <= value <= high:
        raise LitaError(f"{name} out of range")


def _bigint(value):
    if type(value) is not int or abs(value).bit_length() > MAX_BIGINT_BYTES * 8:
        raise LitaError("BigInt magnitude exceeds 4096 bytes")


@dataclass(frozen=True, slots=True)
class StreamRef:
    stream_id: int
    mode: int = 0
    order: int = 0

    def __post_init__(self):
        _integer(self.stream_id, 1, 0xFFFFFFFF, "stream_id")
        _integer(self.mode, 0, 1, "stream mode")
        _integer(self.order, 0, 1, "stream order")


@dataclass(frozen=True, slots=True)
class BigInt:
    value: int

    def __post_init__(self):
        _bigint(self.value)


@dataclass(frozen=True, slots=True)
class Decimal:
    exponent: int
    coefficient: int

    def __post_init__(self):
        _integer(self.exponent, -(1 << 31), (1 << 31) - 1, "decimal exponent")
        _bigint(self.coefficient)


@dataclass(frozen=True, slots=True)
class I64:
    value: int

    def __post_init__(self):
        _integer(self.value, -(1 << 63), (1 << 63) - 1, "I64")


@dataclass(frozen=True, slots=True)
class U64:
    value: int

    def __post_init__(self):
        _integer(self.value, 0, (1 << 64) - 1, "U64")

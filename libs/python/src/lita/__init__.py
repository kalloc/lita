"""Lita 0.1 MessagePack protocol SDK (profile 0.5 by default)."""
from .types import BigInt, Decimal, I64, U64, StreamRef, LitaError
from .codec import MAX_FRAME_SIZE, MAX_DEPTH, MAX_VALUES, encode_value, decode_value, validate_value
from .events import (
    DEFAULT_PROFILE, prefix, subprotocol, content_type,
    validate_event, encode_event, decode_event, field, branch, query, source_query,
)
from .framing import FrameDecoder, encode_frame, encode_frames, iter_frames
from .session import Operation, OperationTracker

encode = encode_value
decode = decode_value
__version__ = "0.1.0"

__all__ = [
    "BigInt", "Decimal", "I64", "U64", "StreamRef", "LitaError",
    "MAX_FRAME_SIZE", "MAX_DEPTH", "MAX_VALUES", "DEFAULT_PROFILE",
    "encode", "decode", "encode_value", "decode_value", "validate_value",
    "prefix", "subprotocol", "content_type", "validate_event", "encode_event", "decode_event",
    "field", "branch", "query", "source_query", "FrameDecoder", "encode_frame", "encode_frames",
    "iter_frames", "Operation", "OperationTracker",
]

"""Lita 0.2 protocol SDK: sessions use 0.6; legacy codecs default to 0.5."""
from .types import BigInt, Decimal, I64, U64, StreamRef, LitaError
from .codec import MAX_FRAME_SIZE, MAX_DEPTH, MAX_VALUES, encode_value, decode_value, validate_value
from .events import (
    DEFAULT_PROFILE, prefix, subprotocol, content_type,
    validate_event, encode_event, decode_event, field, branch, query, source_query,
)
from .framing import FrameDecoder, encode_frame, encode_frames, iter_frames
from .session import Operation, OperationTracker
from .auth import JWTVerifier, Principal, TrustedKey
from .schema import Descriptor
from .protocol import ProtocolSession
from .json_session import JSONSession, JSONLineDecoder
from .events_v06 import (
    discover, discovered, connect, connected, session_query, session_update,
    auth, authenticated, auth_error, update, input_packet, input_end, ack, nack, variant,
)

encode = encode_value
decode = decode_value
__version__ = "0.2.0"

__all__ = [
    "BigInt", "Decimal", "I64", "U64", "StreamRef", "LitaError",
    "MAX_FRAME_SIZE", "MAX_DEPTH", "MAX_VALUES", "DEFAULT_PROFILE",
    "encode", "decode", "encode_value", "decode_value", "validate_value",
    "prefix", "subprotocol", "content_type", "validate_event", "encode_event", "decode_event",
    "field", "branch", "query", "source_query", "FrameDecoder", "encode_frame", "encode_frames",
    "iter_frames", "Operation", "OperationTracker",
    "Descriptor", "ProtocolSession", "JSONSession", "JSONLineDecoder", "TrustedKey", "Principal", "JWTVerifier",
    "discover", "discovered", "connect", "connected", "session_query", "session_update",
    "auth", "authenticated", "auth_error", "update",
    "input_packet", "input_end", "ack", "nack", "variant",
]

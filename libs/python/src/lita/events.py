"""Numeric event validation and builders; no model-specific execution."""
import re

from .codec import decode_value, encode_value, validate_value
from .types import LitaError, StreamRef

DEFAULT_PROFILE = "0.5"
MAX_SAFE = (1 << 53) - 1
CLIENT_OPS = frozenset((1, 32, 33))
SERVER_OPS = frozenset((16, 17, 18, 19, 20, 21, 22))
_FIELDS = {
    1: ({4}, {5}), 16: ({6, 7}, set()), 17: ({8, 9}, set()),
    18: ({8, 10}, set()), 19: ({11, 12, 9}, {13}),
    20: ({11, 14}, {10}), 21: ({14, 15, 16}, set()),
    22: ({10}, set()), 32: ({11, 18}, set()), 33: ({17}, {11}),
}
_REQUEST_ID = re.compile(r"[A-Za-z0-9._:-]{1,64}\Z", re.ASCII)


def check_profile(profile):
    if profile not in ("0.4", "0.5", "0.6"):
        raise LitaError("unsupported Lita profile")
    return profile


def prefix(profile=DEFAULT_PROFILE):
    return b"LITA\x00" + bytes([int(check_profile(profile)[2]), 1, 0])


def subprotocol(profile=DEFAULT_PROFILE):
    return f"lita.v{check_profile(profile)}.msgpack"


def content_type(profile=DEFAULT_PROFILE):
    return f"application/vnd.lita.stream;version={check_profile(profile)};codec=msgpack"


def _uint(value, high=MAX_SAFE, low=0, name="integer"):
    if type(value) is not int or not low <= value <= high:
        raise LitaError(f"invalid {name}")


def _record(value, required, optional=(), name="record"):
    if type(value) is not dict or not set(required) <= value.keys() or not value.keys() <= set(required) | set(optional):
        raise LitaError(f"unsupported or missing {name} field")


def _error(value):
    _record(value, {1, 2}, {3}, "error")
    if type(value[1]) is not str or not value[1] or type(value[2]) is not str:
        raise LitaError("invalid error code/message")
    if 3 in value and type(value[3]) is not bool:
        raise LitaError("error.retryable must be bool")


def _selection(value, allow_empty=False):
    if type(value) is not list or (not value and not allow_empty):
        raise LitaError("selection must be nonempty array")
    for item in value:
        if type(item) is int:
            _uint(item, 0xFFFFFFFF, 1, "field ID")
        else:
            _record(item, {1, 2}, name="nested selection")
            _uint(item[1], 0xFFFFFFFF, 1, "field ID")
            _selection(item[2])


def _query_select(value, profile, allow_empty=False):
    if profile == "0.4":
        _record(value, {1, 2}, name="source select")
        if value[1] != "lita/0.4" or type(value[2]) is not str or not value[2]:
            raise LitaError("invalid source select")
        return
    _record(value, {1, 2, 3}, name="AST select")
    if type(value[1]) is not int or value[1] != 1:
        raise LitaError("unsupported AST format")
    if not isinstance(value[2], (bytes, bytearray, memoryview)) or len(bytes(value[2])) != 32:
        raise LitaError("contract fingerprint must be 32 bytes")
    if type(value[3]) is not list or not value[3]:
        raise LitaError("query branches must be nonempty array")
    for item in value[3]:
        _record(item, {1, 2, 3, 4}, name="branch")
        _uint(item[1], 0xFFFFFFFF, 1, "API ID")
        _uint(item[2], 0xFFFFFFFF, 1, "method ID")
        if type(item[3]) is not dict:
            raise LitaError("arguments must be numeric map")
        _selection(item[4], allow_empty)


def stream_references(value):
    """Yield every explicit reference, preserving duplicates for validation."""
    if type(value) is StreamRef:
        yield value
    elif type(value) in (list, tuple):
        for item in value:
            yield from stream_references(item)
    elif type(value) is dict:
        for item in value.values():
            yield from stream_references(item)


def validate_event(event, profile=DEFAULT_PROFILE, direction=None):
    """Check one complete event. Lifecycle and application schema are separate."""
    check_profile(profile)
    if profile == "0.6":
        from .events_v06 import validate_event_v06
        return validate_event_v06(event, direction)
    validate_value(event)
    if type(event) is not dict or not {1, 2, 3} <= event.keys():
        raise LitaError("event must be a numeric map with op/requestId/seq")
    op = event[1]
    if type(op) is not int or op not in _FIELDS:
        raise LitaError("unknown event op")
    required, optional = _FIELDS[op]
    _record(event, {1, 2, 3} | required, optional | {255}, "event")
    if type(event[2]) is not str or not _REQUEST_ID.fullmatch(event[2]):
        raise LitaError("invalid requestId")
    _uint(event[3], name="seq")
    if op in (1, 16, 22) and event[3] != 0:
        raise LitaError("query/start/reject require seq0")
    if direction is not None:
        if direction not in ("client", "server"):
            raise LitaError("direction must be client or server")
        if op not in (CLIENT_OPS if direction == "client" else SERVER_OPS):
            raise LitaError("event has wrong direction")
    if 255 in event and type(event[255]) is not dict:
        raise LitaError("meta must be a numeric map")
    for key, value in event.items():
        if not (key == 9 and op in (17, 19)) and any(stream_references(value)):
            raise LitaError("StreamRef is allowed only in result/item data")
    if op == 1:
        _query_select(event[4], profile)
        if 5 in event:
            _record(event[5], set(), {1}, "options")
            if 1 in event[5]:
                _uint(event[5][1], 1, name="flow")
    elif op == 16:
        branches = event[6]
        if type(branches) is not list or not branches:
            raise LitaError("start requires branches")
        for index, value in enumerate(branches, 1):
            if type(value) is not int or value != index:
                raise LitaError("start branches must be [1..N]")
        _uint(event[7], 1, name="flow")
    elif op in (17, 18):
        _uint(event[8], 0xFFFFFFFF, 1, "branch ID")
        if op == 18:
            _error(event[10])
    elif op == 19:
        _uint(event[11], 0xFFFFFFFF, 1, "stream ID")
        _uint(event[12], name="itemSeq")
        if 13 in event:
            _uint(event[13], name="position")
    elif op == 20:
        _uint(event[11], 0xFFFFFFFF, 1, "stream ID")
        _uint(event[14], 2, name="stream status")
        if event[14] == 0:
            if 10 in event:
                raise LitaError("successful stream_end cannot contain error")
        else:
            if 10 not in event:
                raise LitaError("unsuccessful stream_end requires error")
            _error(event[10])
            if (event[10][1] == "CANCELLED") != (event[14] == 2):
                raise LitaError("stream_end status/error mismatch")
    elif op == 21:
        _uint(event[14], 3, name="complete status")
        _uint(event[15], 2, name="complete reason")
        _record(event[16], {1, 2}, name="summary")
        for values in event[16].values():
            _record(values, {1, 2, 3, 4}, name="summary counters")
            for value in values.values():
                _uint(value, name="summary count")
            if values[1] != values[2] + values[3] + values[4]:
                raise LitaError("summary outcomes do not add up")
        roots, streams = event[16][1], event[16][2]
        successes = roots[2] + streams[2]
        failures = roots[3] + streams[3] + roots[4] + streams[4]
        expected = 0 if failures == 0 else 3 if successes else 1
        if event[15] == 2:
            if event[14] != 2:
                raise LitaError("cancelled reason requires cancelled status")
        elif event[14] != expected:
            raise LitaError("complete status does not match outcomes")
    elif op == 22:
        _error(event[10])
    elif op == 32:
        _uint(event[11], 0xFFFFFFFF, 1, "stream ID")
        _uint(event[18], 65535, 1, "credit items")
    elif op == 33:
        _uint(event[17], 1, name="cancel target")
        if event[17] == 0:
            if 11 in event:
                raise LitaError("request cancel forbids stream ID")
        else:
            if 11 not in event:
                raise LitaError("stream cancel requires stream ID")
            _uint(event[11], 0xFFFFFFFF, 1, "stream ID")
    return event


def encode_event(event, profile=DEFAULT_PROFILE, direction=None):
    validate_event(event, profile, direction)
    return encode_value(event)


def decode_event(data, profile=DEFAULT_PROFILE, direction=None):
    return validate_event(decode_value(data), profile, direction)


def field(field_id, children=None):
    value = field_id if children is None else {1: field_id, 2: children}
    validate_value(value)
    _selection([value])
    return value


def branch(api_id, method_id, arguments, selection):
    value = {1: api_id, 2: method_id, 3: arguments, 4: selection}
    validate_value(value)
    _query_select({1: 1, 2: bytes(32), 3: [value]}, "0.5", allow_empty=True)
    if any(stream_references(arguments)):
        raise LitaError("query arguments cannot contain StreamRef")
    return value


def query(request_id, contract_hash, branches, flow=0):
    if not isinstance(contract_hash, (bytes, bytearray, memoryview)):
        raise LitaError("contract_hash must be bytes-like")
    value = {1: 1, 2: request_id, 3: 0, 4: {1: 1, 2: bytes(contract_hash), 3: branches}}
    if flow != 0 or type(flow) is not int:
        value[5] = {1: flow}
    return validate_event(value, "0.5", "client")


def source_query(request_id, source, flow=0):
    value = {1: 1, 2: request_id, 3: 0, 4: {1: "lita/0.4", 2: source}}
    if flow != 0 or type(flow) is not int:
        value[5] = {1: flow}
    return validate_event(value, "0.4", "client")

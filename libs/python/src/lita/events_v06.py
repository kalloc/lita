"""Profile 0.6 control events and duplex update builders."""
from .codec import validate_value
from .events import _REQUEST_ID, _error, _query_select, _record, _uint, stream_references, validate_event
from .types import LitaError

_FIELDS = {1: ({4}, {5}), 2: (set(), {24}), 23: ({19, 24}, set()), 3: ({20}, set()),
           24: ({21}, set()), 25: ({10}, set()), 4: ({4, 22}, {5, 9}),
           5: ({24}, set()), 28: ({24}, set()),
           34: ({23, 9}, set()), 35: ({23}, set()), 26: ({23}, set()), 27: ({23, 10}, set())}
_CLIENT = {1, 2, 3, 4, 5, 34, 35}
_MISSING = object()


def string(value, label):
    if type(value) is not str or not value:
        raise LitaError(f"invalid {label}")


def string_array(value, label):
    if type(value) is not list or any(type(item) is not str or not item for item in value) or len(set(value)) != len(value):
        raise LitaError(f"invalid {label}")


def contract_hash(value):
    if not isinstance(value, (bytes, bytearray, memoryview)) or len(bytes(value)) != 32:
        raise LitaError("contract must be bin32")
    return bytes(value)


def validate_event_v06(event, direction=None):
    validate_value(event)
    if type(event) is not dict or type(event.get(1)) is not int:
        raise LitaError("invalid event")
    op = event[1]
    if op not in _FIELDS:
        return validate_event(event, "0.5", direction)
    required, optional = _FIELDS[op]
    _record(event, {1, 2, 3} | required, optional | {255}, "event")
    if type(event[2]) is not str or not _REQUEST_ID.fullmatch(event[2]):
        raise LitaError("invalid requestId")
    _uint(event[3], name="seq")
    if op in (1, 2, 23, 4, 5, 28) and event[3] != 0:
        raise LitaError("query/update/discovery/connection events require seq0")
    if op in (3, 24, 25) and event[3] != 1:
        raise LitaError("authentication control events require seq1")
    if direction is not None and (direction not in ("client", "server") or (op in _CLIENT) != (direction == "client")):
        raise LitaError("event has wrong direction")
    if 255 in event and type(event[255]) is not dict:
        raise LitaError("meta must be a numeric map")
    if any(stream_references(event)):
        raise LitaError("StreamRef is allowed only in result/item data")
    if 24 in event:
        contract_hash(event[24])
    if op == 23:
        if type(event[19]) is not dict:
            raise LitaError("descriptor must be a numeric map")
    elif op == 3:
        string(event[20], "token")
        if len(event[20]) > 16384 or not event[20].isascii():
            raise LitaError("token exceeds compact JWS bounds")
    elif op == 24:
        _record(event[21], {1, 2, 3}, name="principal")
        string(event[21][1], "subject")
        string_array(event[21][2], "roles")
        _uint(event[21][3], name="expiresAt")
    elif op in (25, 27):
        _error(event[10])
    if op in (1, 4):
        _record(event[4], {1, 3}, {2}, "session AST select")
        # Profile 0.6 pins the contract during negotiation. Reuse the legacy
        # structural validator without inserting the hash into the wire value.
        selected = {2: bytes(32), **event[4]}
        _query_select(selected, "0.5", allow_empty=op == 4)
        if op == 4:
            if len(event[4][3]) != 1:
                raise LitaError("update requires exactly one branch")
            _uint(event[22], 2, name="ackMode")
        if 5 in event:
            _record(event[5], set(), {1}, "options")
            if 1 in event[5]:
                _uint(event[5][1], 1, name="flow")
    if op in (26, 27, 34, 35):
        _uint(event[23], 100000, 1 if op == 34 else 0, "packetId")
    return event


def _event(op, request_id, seq, fields=None):
    return validate_event({1: op, 2: request_id, 3: seq, **(fields or {})}, "0.6")


def discover(request_id="discovery", requested_hash=None):
    return _event(2, request_id, 0, {} if requested_hash is None else {24: contract_hash(requested_hash)})


def discovered(request_id, descriptor):
    from .schema import Descriptor
    model = descriptor if isinstance(descriptor, Descriptor) else Descriptor(descriptor)
    return _event(23, request_id, 0, {19: model.document, 24: model.contract})


def connect(request_id, requested_hash):
    return _event(5, request_id, 0, {24: contract_hash(requested_hash)})


def connected(request_id, accepted_hash):
    return _event(28, request_id, 0, {24: contract_hash(accepted_hash)})


def session_query(request_id, branches, flow=0):
    value = {4: {1: 1, 3: branches}}
    if flow != 0 or type(flow) is not int:
        value[5] = {1: flow}
    return _event(1, request_id, 0, value)


def session_update(request_id, selected_branch, ack_mode=0, data=_MISSING, flow=0):
    value = {4: {1: 1, 3: [selected_branch]}, 22: ack_mode, 5: {1: flow}}
    if data is not _MISSING:
        value[9] = data
    return _event(4, request_id, 0, value)


def auth(request_id, token):
    return _event(3, request_id, 1, {20: token})


def authenticated(request_id, principal):
    value = principal.to_wire() if hasattr(principal, "to_wire") else principal
    return _event(24, request_id, 1, {21: value})


def auth_error(request_id, error):
    return _event(25, request_id, 1, {10: error})


def update(request_id, contract_hash, selected_branch, ack_mode=0, data=_MISSING, flow=0):
    if not isinstance(contract_hash, (bytes, bytearray, memoryview)):
        raise LitaError("contract_hash must be bytes-like")
    value = {4: {1: 1, 2: bytes(contract_hash), 3: [selected_branch]}, 22: ack_mode, 5: {1: flow}}
    if data is not _MISSING:
        value[9] = data
    return _event(4, request_id, 0, value)


def input_packet(request_id, seq, packet_id, data):
    return _event(34, request_id, seq, {23: packet_id, 9: data})


def input_end(request_id, seq, last_packet_id):
    return _event(35, request_id, seq, {23: last_packet_id})


def ack(request_id, seq, packet_id):
    return _event(26, request_id, seq, {23: packet_id})


def nack(request_id, seq, packet_id, error):
    return _event(27, request_id, seq, {23: packet_id, 10: error})


def variant(variant_id, value):
    _uint(variant_id, 0xFFFFFFFF, 1, "variant ID")
    result = {1: variant_id, 2: value}
    validate_value(result)
    return result

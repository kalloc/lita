"""Schema-bound named JSON for profile 0.6; one accepted transition per call."""
import base64
import json
import math
import re
from dataclasses import dataclass, replace

from .codec import decode_value, encode_value
from .events import validate_event
from .protocol import ProtocolSession
from .schema import MAX_SAFE, require
from .types import BigInt, Decimal, I64, U64, LitaError, StreamRef

MAX_JSON_BYTES = 8 * 1024 * 1024
_INTEGER = re.compile(r'(?:0|-?[1-9][0-9]*)\Z', re.ASCII)
_HEX32 = re.compile(r'[0-9a-f]{64}\Z', re.ASCII)
_FLOW = ('transport', 'credit')
_ACK = ('none', 'optional', 'required')
_STREAM_STATUS = ('success', 'error', 'cancelled')
_STATUS = ('success', 'failed', 'cancelled', 'partial')
_REASON = ('finished', 'deadline', 'cancelled')
_TARGET = ('request', 'stream')
_ENVELOPE = dict(enumerate((None, 'op', 'requestId', 'seq', 'select', 'options', 'branches', 'flow',
                           'branchId', 'data', 'error', 'streamId', 'itemSeq', 'position', 'status',
                           'reason', 'summary', 'target', 'items', 'descriptor', 'token', 'principal',
                           'ackMode', 'packetId', 'contract')))
_ENVELOPE.pop(0)
_ENVELOPE[255] = 'meta'


class _Number(str):
    """Keep the original JSON number until its schema context is known."""


def _object(value, required, optional=()):
    require(type(value) is dict and set(required) <= value.keys() <= set(required) | set(optional),
            'missing or unknown JSON object member')


def _text(value):
    require(type(value) is str, 'JSON string required')
    value.encode('utf-8', 'strict')
    return value


def _key(value):
    require(bool(_text(value)), 'empty JSON projection name')
    return value


def _integer(value, low=0, high=MAX_SAFE):
    require(type(value) is _Number and _INTEGER.fullmatch(value) is not None, 'canonical JSON integer required')
    require(len(value) <= 21, 'JSON integer exceeds range')
    result = int(value)
    require(low <= result <= high, 'JSON integer exceeds range')
    return result


def _plain(value):
    if type(value) is _Number:
        return _integer(value, -MAX_SAFE)
    if type(value) is dict:
        return {_text(key): _plain(child) for key, child in value.items()}
    if type(value) is list:
        return [_plain(child) for child in value]
    if type(value) is str:
        return _text(value)
    require(value is None or type(value) is bool, 'invalid JSON value')
    return value


def _enum(value, choices, decode):
    if decode:
        require(type(value) is str and value in choices, 'unknown named JSON enum value')
        return choices.index(value)
    require(type(value) is int and 0 <= value < len(choices), 'invalid native enum value')
    return choices[value]


def _hash(value, decode):
    if decode:
        require(type(value) is str and _HEX32.fullmatch(value) is not None, 'contract requires lowercase hex32')
        return bytes.fromhex(value)
    require(type(value) is bytes and len(value) == 32, 'contract requires bin32')
    return value.hex()


def _int_text(value):
    if abs(value).bit_length() < 12000:
        return str(value)
    digits, magnitude = [], abs(value)
    while magnitude:
        magnitude, part = divmod(magnitude, 1_000_000_000)
        digits.append(part)
    text = str(digits[-1]) + ''.join(f'{part:09d}' for part in reversed(digits[:-1]))
    return '-' + text if value < 0 else text


def _parse_integer_string(value, low=None, high=None):
    require(type(value) is str and len(value) <= 12333 and _INTEGER.fullmatch(value) is not None,
            'canonical decimal string required')
    negative, digits = value.startswith('-'), value.lstrip('-')
    number = 0
    for offset in range(0, len(digits), 9):
        part = digits[offset:offset + 9]
        number = number * 10 ** len(part) + int(part)
    require(number.bit_length() <= 32768, 'integer magnitude exceeds budget')
    number = -number if negative else number
    require((low is None or low <= number) and (high is None or number <= high), 'integer string exceeds range')
    return number


def _preflight(text):
    depth = nodes = index = 0
    while index < len(text):
        char = text[index]
        if char in '{[':
            depth += 1
            nodes += 1
            require(depth <= 128, 'JSON nesting limit exceeded')
        elif char in '}]':
            depth -= 1
        elif char == '"':
            nodes += 1
            index += 1
            while index < len(text):
                if text[index] == '\\':
                    index += 2
                    continue
                if text[index] == '"':
                    break
                index += 1
        elif char not in ' \t\r\n,:':
            nodes += 1
            while index + 1 < len(text) and text[index + 1] not in ' \t\r\n,]}':
                index += 1
        require(nodes <= 200000, 'JSON node limit exceeded')
        index += 1


def _loads(value):
    if type(value) is str:
        data = value.encode('utf-8', 'strict')
    else:
        require(isinstance(value, (bytes, bytearray, memoryview)), 'JSON text or UTF-8 bytes required')
        data = bytes(value)
    require(len(data) <= MAX_JSON_BYTES, 'JSON document exceeds 8 MiB')
    text = data.decode('utf-8', 'strict')
    require(not text.startswith('\ufeff'), 'JSON BOM is forbidden')
    _preflight(text)

    def pairs(items):
        result = {}
        for key, child in items:
            _text(key)
            require(key not in result, 'duplicate JSON member')
            result[key] = child
        return result

    def invalid(_):
        raise LitaError('non-finite JSON number')

    try:
        document = json.loads(text, object_pairs_hook=pairs, parse_int=_Number, parse_float=_Number,
                              parse_constant=invalid)
    except LitaError:
        raise
    except Exception:
        raise LitaError('invalid JSON document') from None
    require(type(document) is dict, 'JSON event must be an object')
    return document


_RECORDS = {
    'descriptor': {1: ('format', None), 2: ('models', '[model]'), 3: ('apis', '[api]'),
                   4: ('roles', '[role]'), 5: ('auth', 'auth'), 6: ('unions', '[union]'), 7: ('enums', '[enum]')},
    'model': {1: ('id', None), 2: ('name', None), 3: ('fields', '[field]')},
    'field': {1: ('id', None), 2: ('name', None), 3: ('type', None)},
    'api': {1: ('id', None), 2: ('name', None), 3: ('methods', '[method]')},
    'method': {1: ('id', None), 2: ('name', None), 3: ('mode', '$method'), 4: ('entity', None),
               5: ('arguments', '[field]'), 6: ('result', None), 7: ('input', None)},
    'role': {1: ('name', None), 2: ('grants', '[grant]')},
    'grant': {1: ('entity', None), 2: ('modes', '$grants')},
    'auth': {1: ('required', None), 2: ('issuer', None), 3: ('audience', None), 4: ('algorithms', None),
             5: ('anonymousRoles', None), 6: ('tokenType', None)},
    'union': {1: ('id', None), 2: ('name', None), 3: ('variants', '[field]')},
    'enum': {1: ('id', None), 2: ('name', None), 3: ('members', '[member]')},
    'member': {1: ('code', None), 2: ('name', None)},
    'error': {1: ('code', None), 2: ('message', None), 3: ('retryable', None)},
    'principal': {1: ('subject', None), 2: ('roles', None), 3: ('expiresAt', None)},
    'summary': {1: ('roots', 'roots'), 2: ('streams', 'streams')},
    'roots': {1: ('total', None), 2: ('succeeded', None), 3: ('failed', None), 4: ('cancelled', None)},
    'streams': {1: ('opened', None), 2: ('succeeded', None), 3: ('failed', None), 4: ('cancelled', None)},
}
_OPTIONAL = {'descriptor': {6, 7}, 'method': {7}, 'error': {3}}


def _fixed(value, kind, decode):
    fields = _RECORDS[kind]
    optional = _OPTIONAL.get(kind, set())
    names = {label: (key, nested) for key, (label, nested) in fields.items()}
    if decode:
        _object(value, {fields[key][0] for key in fields.keys() - optional}, {fields[key][0] for key in optional})
    else:
        require(type(value) is dict and fields.keys() - optional <= value.keys() <= fields.keys(),
                'missing or unknown native record field')
    result = {}
    for key, child in value.items():
        native_key, nested = names[key] if decode else (key, fields[key][1])
        output_key = native_key if decode else fields[native_key][0]
        if nested == '$method':
            child = _enum(child, ('*', 'read', 'update'), decode)
            require(child in (1, 2) if decode else child in ('read', 'update'), 'invalid method mode')
        elif nested == '$grants':
            require(type(child) is list, 'grant modes must be an array')
            child = [_enum(item, ('*', 'read', 'update'), decode) for item in child]
        elif nested and nested.startswith('['):
            require(type(child) is list, 'declarations must be an ordered array')
            child = [_fixed(item, nested[1:-1], decode) for item in child]
        elif nested:
            child = _fixed(child, nested, decode)
        elif decode:
            child = _plain(child)
        result[output_key] = child
    return result


@dataclass
class _Plan:
    type: object
    # Native slot/variant ID -> (JSON output name, source ID, child plan).
    fields: dict | None = None


def _atom(type_):
    while type_.inner is not None:
        type_ = type_.inner
    return type_


class JSONSession:
    """Own one profile 0.6 session and its named request/stream projections."""

    def __init__(self, descriptor=None, keys=(), side='server', clock=None, leeway=0):
        self._session = ProtocolSession(descriptor, keys=keys, side=side, clock=clock, leeway=leeway)
        self._plans = {}
        self._closed = False

    @property
    def state(self): return self._session.state
    @property
    def subject(self): return self._session.subject
    @property
    def roles(self): return tuple(self._session.roles)
    @property
    def active_operations(self): return self._session.active_operations
    @property
    def descriptor(self): return self._session.descriptor
    @property
    def contract(self): return self._session._bound_contract
    @property
    def principal(self): return self._session.principal
    @property
    def pending_principal(self): return self._session.pending_principal

    def _guard(self):
        require(not self._closed and self.state != 'failed', 'JSON session is failed or finished')

    def _fail(self):
        self._session.state = 'failed'
        self._plans.clear()

    def _model(self):
        model = self._session._descriptor
        require(model is not None, 'selected JSON schema is unavailable')
        return model

    def bind_contract(self, control_id, requested_hash, accepted_hash):
        try:
            self._guard()
            return self._session.bind_contract(control_id, requested_hash, accepted_hash)
        except Exception:
            self._fail()
            raise

    def _selection(self, type_, selection, decode):
        atom = _atom(type_)
        if atom.kind in ('scalar', 'enum'):
            require(selection is None, 'scalar selection cannot have children')
            return None, _Plan(type_)
        require(atom.kind in ('model', 'union'), 'invalid projected result type')
        definitions = self._model().types[atom.name][1][3]
        by_id = {field[1]: field for field in definitions}
        by_name = {field[2]: field for field in definitions}
        result = [] if decode else {}
        plans = {}
        if decode:
            require(type(selection) is dict and bool(selection), 'named selection must be a nonempty object')
            for alias in selection: _key(alias)
            entries = sorted(selection.items())
        else:
            require(type(selection) is list and bool(selection), 'native selection must be nonempty')
            entries = enumerate(selection)
        for slot, (key, selected) in enumerate(entries, 1):
            if decode:
                alias = key
                if selected is True:
                    field_name, nested = alias, None
                else:
                    _object(selected, set(), {'field', 'select'})
                    field_name = _key(selected.get('field', alias))
                    nested = selected.get('select')
                    require('select' not in selected or type(nested) is dict, 'nested selection must be an object')
                require(field_name in by_name, 'unknown selected field or variant')
                field = by_name[field_name]
                require(atom.kind != 'union' or alias == field_name, 'union variants cannot be aliased')
            else:
                field_id = selected[1] if type(selected) is dict else selected
                require(type(field_id) is int and field_id in by_id, 'unknown selected field or variant')
                field = by_id[field_id]
                alias = field[2]
                require(alias not in result, 'duplicate native field needs distinct JSON aliases')
                nested = selected[2] if type(selected) is dict else None
            child_type = self._model().parse_type(field[3])
            mapped, plan = self._selection(child_type, nested, decode)
            if decode:
                result.append(field[1] if mapped is None else {1: field[1], 2: mapped})
            else:
                result[alias] = True if mapped is None else {'select': mapped}
            native_key = field[1] if atom.kind == 'union' else slot
            require(native_key not in plans, 'duplicate selected union variant')
            plans[native_key] = (alias, field[1], plan)
        return result, _Plan(type_, plans)

    def _scalar(self, type_, value, decode):
        if type_.kind == 'enum':
            members = self._model().types[type_.name][1][3]
            if decode:
                require(type(value) is str, 'enum member name required')
                found = next((item[1] for item in members if item[2] == value), None)
            else:
                require(type(value) is int, 'native enum code required')
                found = next((item[2] for item in members if item[1] == value), None)
            require(found is not None, 'unknown enum member')
            return found
        require(type_.kind == 'scalar', 'ordinary scalar type required')
        name = type_.name
        if name == 'string': return _text(value)
        if name == 'bool':
            require(type(value) is bool, 'boolean required')
            return value
        if name in ('i32', 'u32'):
            low, high = (-(1 << 31), (1 << 31) - 1) if name == 'i32' else (0, (1 << 32) - 1)
            if decode: return _integer(value, low, high)
            require(type(value) is int and low <= value <= high, 'integer exceeds schema range')
            return value
        if name in ('i64', 'u64', 'bigint'):
            wrapper = {'i64': I64, 'u64': U64, 'bigint': BigInt}[name]
            if decode:
                low, high = {'i64': (-(1 << 63), (1 << 63) - 1), 'u64': (0, (1 << 64) - 1), 'bigint': (None, None)}[name]
                return wrapper(_parse_integer_string(value, low, high))
            require(type(value) is wrapper, 'exact integer wrapper required')
            return _int_text(value.value)
        if name == 'decimal':
            if decode:
                _object(value, {'exponent', 'coefficient'})
                return Decimal(_integer(value['exponent'], -(1 << 31), (1 << 31) - 1),
                               _parse_integer_string(value['coefficient']))
            require(type(value) is Decimal, 'decimal required')
            return {'exponent': value.exponent, 'coefficient': _int_text(value.coefficient)}
        if name == 'bytes':
            if decode:
                _text(value)
                try: result = base64.b64decode(value, validate=True)
                except Exception: raise LitaError('invalid base64 bytes') from None
                require(base64.b64encode(result).decode('ascii') == value, 'noncanonical base64 bytes')
                return result
            require(type(value) is bytes, 'native bytes required')
            return base64.b64encode(value).decode('ascii')
        if name == 'f64':
            if decode:
                require(type(value) is _Number, 'f64 requires a JSON number')
                result = float(value)
            else:
                require(type(value) is float, 'native f64 required')
                result = value
            require(math.isfinite(result), 'non-finite f64')
            return result
        raise LitaError('unsupported named JSON scalar')

    def _value(self, type_, value, decode, plan=None, streams=None, output=False, depth=0):
        require(depth <= 64, 'named value nesting limit')
        if plan is None and output:
            require(value is None, 'suppressed output must be null')
            return None
        if type_.kind == 'nullable':
            return None if value is None else self._value(type_.inner, value, decode,
                replace(plan, type=type_.inner) if plan else None, streams, output, depth + 1)
        if type_.kind == 'list':
            require(type(value) is list, 'JSON/native list required')
            return [self._value(type_.inner, item, decode, replace(plan, type=type_.inner) if plan else None,
                                streams, output, depth + 1) for item in value]
        if type_.kind == 'stream':
            require(output and streams is not None, 'input streams cannot be values')
            if decode:
                _object(value, {'streamId', 'mode', 'order'})
                reference = StreamRef(_integer(value['streamId'], 1, (1 << 32) - 1),
                                      _enum(value['mode'], ('finite', 'open'), True),
                                      _enum(value['order'], ('source', 'readiness'), True))
            else:
                require(type(value) is StreamRef, 'stream reference required')
                reference = value
            require(reference.mode == type_.mode and reference.stream_id not in streams, 'invalid or repeated stream reference')
            streams[reference.stream_id] = replace(plan, type=type_.inner)
            return reference if decode else {'streamId': reference.stream_id,
                    'mode': ('finite', 'open')[reference.mode], 'order': ('source', 'readiness')[reference.order]}
        if type_.kind == 'model':
            if output:
                entries = [(slot, alias, child_plan.type, child_plan) for slot, (alias, _, child_plan) in plan.fields.items()]
            else:
                entries = [(field[1], field[2], self._model().parse_type(field[3]), None)
                           for field in self._model().types[type_.name][1][3]]
            expected = {alias if decode else key for key, alias, _, _ in entries}
            require(type(value) is dict and value.keys() == expected, 'missing or unknown named model member/output slot')
            return {key if decode else alias: self._value(child_type, value[alias if decode else key], decode,
                         child_plan, streams, output, depth + 1) for key, alias, child_type, child_plan in entries}
        if type_.kind == 'union':
            members = self._model().types[type_.name][1][3]
            if decode:
                _object(value, {'variant', 'value'})
                require(type(value['variant']) is str, 'union variant name required')
                member = next((item for item in members if item[2] == value['variant']), None)
                child = value['value']
            else:
                require(type(value) is dict and value.keys() == {1, 2} and type(value[1]) is int, 'native union record required')
                member = next((item for item in members if item[1] == value[1]), None)
                child = value[2]
            require(member is not None, 'unknown union variant')
            if output:
                require(member[1] in plan.fields, 'unselected union variant')
                child_plan = plan.fields[member[1]][2]
            else:
                child_plan = None
            mapped = self._value(self._model().parse_type(member[3]), child, decode, child_plan, streams, output, depth + 1)
            return {1: member[1], 2: mapped} if decode else {'variant': member[2], 'value': mapped}
        return self._scalar(type_, value, decode)

    def _select(self, value, op, decode):
        model = self._model()
        if decode:
            _object(value, {'format', 'branches'}, {'contract'})
            require(_integer(value['format']) == 1, 'unsupported selection format')
            branches = value['branches']
        else:
            branches = value[3]
        require(type(branches) is list and bool(branches), 'branches must be a nonempty array')
        mapped, plans = [], []
        for branch in branches:
            if decode:
                _object(branch, {'api', 'method', 'args', 'select'})
                api_name, method_name = _text(branch['api']), _text(branch['method'])
                api = next((item for item in model.apis.values() if item[2] == api_name), None)
                require(api is not None, 'unknown API name')
                method = next((item for item in api[3] if item[2] == method_name), None)
                args, selection = branch['args'], branch['select']
            else:
                api = model.apis.get(branch[1])
                require(api is not None, 'unknown API ID')
                method = next((item for item in api[3] if item[1] == branch[2]), None)
                args, selection = branch[3], branch[4]
            require(method is not None, 'unknown method')
            expected = {arg[2] if decode else arg[1] for arg in method[5]}
            require(type(args) is dict and args.keys() == expected, 'missing or unknown argument')
            mapped_args = {arg[1] if decode else arg[2]: self._value(model.parse_type(arg[3]), args[arg[2] if decode else arg[1]], decode)
                           for arg in method[5]}
            result_type = model.parse_type(method[6])
            if op == 4 and selection == ({} if decode else []):
                projection, plan = ([] if decode else {}), None
            else:
                projection, plan = self._selection(result_type, selection, decode)
            plans.append({'method': method, 'output': plan})
            mapped.append({1: api[1], 2: method[1], 3: mapped_args, 4: projection} if decode else
                          {'api': api[2], 'method': method[2], 'args': mapped_args, 'select': projection})
        result = {1: 1, 3: mapped} if decode else {'format': 1, 'branches': mapped}
        key = 'contract' if decode else 2
        if key in value: result[2 if decode else 'contract'] = _hash(value[key], decode)
        return result, {'branches': plans, 'streams': {}}

    def _map_event(self, event, decode):
        op = _integer(event.get('op')) if decode else event[1]
        request_id = _text(event.get('requestId')) if decode else event[2]
        fields = dict(_ENVELOPE)
        if op == 35: fields[23] = 'lastPacketId'
        reverse = {name: key for key, name in fields.items()}
        require(type(event) is dict and (event.keys() <= reverse.keys() if decode else event.keys() <= fields.keys()),
                'unknown JSON envelope member')
        pending = None
        selection = None
        if op in (1, 4):
            selection, pending = self._select(event['select' if decode else 4], op, decode)
        context = pending or self._plans.get(request_id)
        result = {}
        for name, value in event.items():
            key = reverse[name] if decode else name
            output_key = key if decode else fields[key]
            if key == 4: value = selection
            elif key == 5:
                if decode:
                    _object(value, set(), {'flow'})
                    value = {1: _enum(value['flow'], _FLOW, True)} if 'flow' in value else {}
                else:
                    value = {'flow': _enum(value[1], _FLOW, False)} if 1 in value else {}
            elif key in (7, 14, 15, 17, 22):
                choices = {7: _FLOW, 14: _STREAM_STATUS if op == 20 else _STATUS,
                           15: _REASON, 17: _TARGET, 22: _ACK}[key]
                value = _enum(value, choices, decode)
            elif key in (10, 16, 19, 21):
                value = _fixed(value, {10: 'error', 16: 'summary', 19: 'descriptor', 21: 'principal'}[key], decode)
            elif key == 24: value = _hash(value, decode)
            elif key == 255:
                require(type(value) is dict and not value, 'nonempty metadata has no named mapping')
            elif key == 9:
                require(context is not None, 'data has no request projection')
                if op in (4, 34):
                    type_ = self._model().parse_type(context['branches'][0]['method'][7])
                    if op == 34:
                        require(type_.kind == 'stream', 'input event requires a stream input')
                        type_ = type_.inner
                    value = self._value(type_, value, decode)
                else:
                    if op == 17:
                        branch_id = _integer(event['branchId'], 1) if decode else event[8]
                        require(1 <= branch_id <= len(context['branches']), 'unknown result branch')
                        plan = context['branches'][branch_id - 1]['output']
                    elif op == 19:
                        stream_id = _integer(event['streamId'], 1) if decode else event[11]
                        require(stream_id in context['streams'], 'unknown stream projection')
                        plan = context['streams'][stream_id]
                    else: raise LitaError('unexpected event data')
                    value = self._value(plan.type if plan else None, value, decode, plan, context['streams'], True)
            elif decode: value = _plain(value)
            result[output_key] = value
        return result, pending

    def _transition(self, direction, event, pending):
        self._session.accept(direction, event)
        if pending is not None: self._plans[event[2]] = pending
        if event[1] in (21, 22): self._plans.pop(event[2], None)

    def encode(self, direction, event):
        try:
            self._guard()
            owned = decode_value(encode_value(event))
            validate_event(owned, '0.6', direction)
            mapped, pending = self._map_event(owned, False)
            data = json.dumps(mapped, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8', 'strict')
            require(len(data) <= MAX_JSON_BYTES, 'JSON document exceeds 8 MiB')
            self._transition(direction, owned, pending)
            return data
        except Exception:
            self._fail()
            raise

    def encode_line(self, direction, event):
        return self.encode(direction, event) + b'\n'

    def decode(self, direction, document):
        try:
            self._guard()
            event, pending = self._map_event(_loads(document), True)
            self._transition(direction, event, pending)
            return event
        except Exception:
            self._fail()
            raise

    def finish(self):
        try:
            self._guard()
            state = self._session.finish()
            self._closed = True
            return state
        except Exception:
            self._fail()
            raise


class JSONLineDecoder:
    """Incremental LF-delimited named JSON; finish closes only this direction."""

    def __init__(self, session, direction):
        require(isinstance(session, JSONSession) and direction in ('client', 'server'), 'JSON session and direction required')
        self._session, self._direction = session, direction
        self._buffer = bytearray()
        self._closed = False

    def feed(self, chunk):
        try:
            require(not self._closed, 'JSON line decoder is finished')
            self._session._guard()
            require(isinstance(chunk, (bytes, bytearray, memoryview)), 'JSON stream chunks must be bytes')
            data = bytes(chunk)
            require(b'\r' not in data, 'raw CR and CRLF are forbidden')
            events, start = [], 0
            while start < len(data):
                newline = data.find(b'\n', start)
                end = len(data) if newline == -1 else newline
                require(len(self._buffer) + end - start <= MAX_JSON_BYTES, 'JSON record exceeds 8 MiB')
                self._buffer.extend(data[start:end])
                if newline == -1: break
                require(bool(self._buffer.strip()), 'empty JSON record')
                events.append(self._session.decode(self._direction, bytes(self._buffer)))
                self._buffer.clear()
                start = newline + 1
            return events
        except Exception:
            self._closed = True
            self._session._fail()
            raise

    def finish(self):
        try:
            require(not self._closed and not self._buffer, 'incomplete or finished JSON line decoder')
            self._session._guard()
            self._closed = True
        except Exception:
            self._closed = True
            self._session._fail()
            raise

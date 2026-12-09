#!/usr/bin/env python3
"""Build deterministic SDK conformance fixtures with the reference msgpack package.

This is a fixture generator, not part of any runtime SDK. The checked-in JSON
is sufficient to run the test launchers; regeneration needs msgpack==1.2.4.
"""
import copy
import json
import struct
import sys
from pathlib import Path
import msgpack

if msgpack.__version__ != '1.2.4':
    raise SystemExit('Fixture regeneration requires msgpack==1.2.4')
if hasattr(sys, 'set_int_max_str_digits'):
    sys.set_int_max_str_digits(20000)  # Test diagnostics cover the 4096-byte bignum limit.
HERE = Path(__file__).resolve().parent
CONTRACT = bytes.fromhex('ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd')


def stream(sid=10, mode=1, order=0):
    return msgpack.ExtType(1, struct.pack('>IBB', sid, mode, order))


def bigbody(value):
    return bytes([int(value < 0)]) + abs(value).to_bytes((abs(value).bit_length() + 7) // 8, 'big')


def bigint(value):
    return msgpack.ExtType(2, bigbody(value))


def decimal(exponent, coefficient):
    return msgpack.ExtType(3, struct.pack('>i', exponent) + bigbody(coefficient))


def tag(value):
    if value is None: return ['null']
    if type(value) is bool: return ['bool', value]
    if type(value) is int: return ['int', str(value)]
    if type(value) is float: return ['float64', struct.pack('>d', value).hex()]
    if type(value) is str: return ['str', value]
    if type(value) is bytes: return ['bin', value.hex()]
    if isinstance(value, msgpack.ExtType):
        code, data = value
        if code == 1: return ['stream', *struct.unpack('>IBB', data)]
        if code in [2, 3]:
            exponent, data = (None, data) if code == 2 else (struct.unpack('>i', data[:4])[0], data[4:])
            magnitude = int.from_bytes(data[1:], 'big') * (-1 if data[0] else 1)
            return ['bigint', str(magnitude)] if code == 2 else ['decimal', exponent, str(magnitude)]
        if code == 4: return ['i64', str(int.from_bytes(data, 'big', signed=True))]
        if code == 5: return ['u64', str(int.from_bytes(data, 'big'))]
        raise ValueError('unknown extension in valid fixture')
    if type(value) is list: return ['array', [tag(child) for child in value]]
    if type(value) is dict: return ['map', [[key, tag(child)] for key, child in sorted(value.items())]]
    raise TypeError(type(value))


def sorted_value(value):
    if type(value) is dict: return {key: sorted_value(child) for key, child in sorted(value.items())}
    if type(value) is list: return [sorted_value(child) for child in value]
    return value


def pack(value):
    return msgpack.packb(sorted_value(value), use_bin_type=True, use_single_float=False, strict_types=True)


values, invalid_wire, commands = [], [], []


def valid(name, value, exact=True):
    values.append({'id': name, 'value': tag(value), 'wire_hex': pack(value).hex(), 'exact_encode': exact})


def command(name, request, ok=True, **expected):
    commands.append({'id': name, 'request': request, 'expect': {'ok': ok, **expected}})


def badwire(name, hex=None, recipe=None):
    invalid_wire.append({'id': name, **({'hex': hex} if hex is not None else {'recipe': recipe})})


def event(op, seq, *, request='req-case', **fields):
    return {1: op, 2: request, 3: seq, **{int(key): value for key, value in fields.items()}}


def query(roots=1, flow=0, profile='0.5'):
    select = {1: 1, 2: CONTRACT, 3: [{1: 1, 2: 1, 3: {1: f'order-{i}'}, 4: [1, 2, {1: 100, 2: [2]}]} for i in range(roots)]}
    if profile == '0.4': select = {1: 'lita/0.4', 2: 'request One { order = Pizza.order(id: "1") { id }; }'}
    return event(1, 0, **{'4': select, '5': {1: flow}})


def start(roots=1, flow=0): return event(16, 0, **{'6': list(range(1, roots + 1)), '7': flow})
def result(seq, branch=1, data=None): return event(17, seq, **{'8': branch, '9': data})
def err(code='BROKEN'): return {1: code, 2: 'Example error', 3: False}
def root_error(seq, branch=1, code='BROKEN'): return event(18, seq, **{'8': branch, '10': err(code)})
def item(seq, sid=10, itemseq=0, data=None): return event(19, seq, **{'11': sid, '12': itemseq, '9': data})
def end(seq, sid=10, status=0, code=None):
    value = event(20, seq, **{'11': sid, '14': status})
    if status: value[10] = err(code or ('CANCELLED' if status == 2 else 'BROKEN'))
    return value
def counts(total=0, success=0, failed=0, cancelled=0): return {1: total, 2: success, 3: failed, 4: cancelled}
def complete(seq, roots=None, streams=None, status=0, reason=0):
    return event(21, seq, **{'14': status, '15': reason, '16': {1: roots or counts(), 2: streams or counts()}})
def cancel(seq=1, sid=None):
    return event(33, seq, **({'17': 0} if sid is None else {'17': 1, '11': sid}))
def credit(seq=1, sid=10, amount=1): return event(32, seq, **{'11': sid, '18': amount})
def c(value): return {'direction': 'client', 'event': tag(value)}
def s(value): return {'direction': 'server', 'event': tag(value)}


for name, value in [('null', None), ('false', False), ('true', True)]: valid(name, value)
for value in [-2**63, -2**53, -(2**53-1), -2**32, -2**31-1, -2**31, -32769, -32768, -129, -128, -33, -32, -1, 0, 1, 127, 128, 255, 256, 65535, 65536, 2**31-1, 2**31, 2**32-1, 2**32, 2**53-1, 2**53, 2**63-1, 2**63, 2**64-1]:
    valid('integer-' + str(value), value, exact=not (2**32 <= value < 2**63))
for bits in ['0000000000000000', '8000000000000000', '3ff0000000000000', '3ff8000000000000', 'bff8000000000000', '0000000000000001', '7fefffffffffffff']:
    valid('float64-' + bits, struct.unpack('>d', bytes.fromhex(bits))[0])
for name, value in [('empty', ''), ('ascii', 'pizza'), ('cyrillic', '\u041f\u0440\u0438\u0432\u0435\u0442'), ('emoji', '🍕🚲'), ('bom', '\ufeffdata'), ('nul', 'a\0b'), ('str31', 'x'*31), ('str32', 'x'*32), ('str255', 'x'*255), ('str256', 'x'*256)]:
    valid('string-' + name, value)
for size in [0, 1, 255, 256]: valid('bin-' + str(size), bytes(i % 256 for i in range(size)))
valid('empty-array', [])
valid('array16', [None] * 16)
valid('empty-map', {})
valid('map16', {i: i for i in range(1, 17)})
valid('numeric-key-gaps', {4294967295: 'max', 100: {2: 'name'}, 1: [1, True, None, b'\x00\xff']})
for value in [-2**63, -1, 0, 1, 2**63-1]: valid('i64-' + str(value), msgpack.ExtType(4, value.to_bytes(8, 'big', signed=True)))
for value in [0, 1, 2**64-1]: valid('u64-' + str(value), msgpack.ExtType(5, value.to_bytes(8, 'big')))
for value in [0, 1, -1, 2**80, -(2**80), 2**(4096*8)-1]: valid('bigint-' + str(abs(value).bit_length()) + ('-negative' if value < 0 else '-positive'), bigint(value))
for exponent, coefficient in [(-2, 12345), (-3, 0), (0, -42), (-2**31, 1), (2**31-1, 1), (-18, 2**80)]: valid(f'decimal-{exponent}-{coefficient}', decimal(exponent, coefficient))
valid('stream-finite', stream(1, 0, 0))
valid('stream-open-ready', stream(4294967295, 1, 1))
deep = None
for _ in range(64): deep = [deep]
valid('depth64', deep)
for filename in ['small_order.bin', 'full_screen.bin']:
    raw = (HERE / 'reference' / filename).read_bytes()
    native = msgpack.unpackb(raw, raw=False, strict_map_key=False)
    values.append({'id': 'existing-benchmark-' + filename, 'value': tag(native), 'wire_hex': raw.hex(), 'exact_encode': True})

for name, raw in [
    ('empty', ''), ('reserved-c1', 'c1'), ('trailing-value', 'c000'), ('truncated-string', 'a261'),
    ('truncated-u64', 'cf00000001'), ('truncated-bin', 'c40201'), ('array32-huge', 'ddffffffff'), ('map32-huge', 'dfffffffff'),
    ('duplicate-fixint', '8201010102'), ('duplicate-other-encoding', '820101cc0102'),
    ('string-key', '81a13101'), ('zero-key', '810001'), ('negative-key', '81ff01'), ('bool-key', '81c301'),
    ('float-key', '81cb3ff000000000000001'), ('u64-key-over-u32', '81cf000000010000000001'),
    ('invalid-utf8', 'a1ff'), ('overlong-utf8', 'a2c080'), ('surrogate-utf8', 'a3eda080'),
    ('float32', 'ca3f800000'), ('nan', 'cb7ff8000000000000'), ('infinity', 'cb7ff0000000000000'), ('negative-infinity', 'cbfff0000000000000'),
    ('unknown-ext', 'd40700'), ('timestamp-ext', 'd4ff00'), ('short-stream', 'd40100'),
    ('zero-stream-id', 'c70601000000000000'), ('stream-mode2', 'c70601000000010200'), ('stream-order2', 'c70601000000010002'),
    ('bigint-empty', 'c70002'), ('bigint-sign2', 'd40202'), ('bigint-negative-zero', 'd40201'), ('bigint-leading-zero', 'd5020000'),
    ('decimal-short', 'd60300000000'), ('i64-short', 'd40400'), ('u64-short', 'd40500'),
]: badwire(name, raw)
badwire('depth65', '91'*65 + 'c0')
badwire('node-budget100001', recipe={'prefix': 'dd000186a0', 'unit': 'c0', 'count': 100000})
badwire('payload-over-1mib', recipe={'prefix': '', 'unit': 'c0', 'count': 1048577})
badwire('bigint-magnitude4097', 'c81002020001' + '00'*4096)
for value in values:
    if value['id'] in ['existing-benchmark-small_order.bin', 'stream-open-ready', 'decimal--2-12345']:
        wire = value['wire_hex']
        for i in range(0, len(wire), 2): badwire(f'truncated-{value["id"]}-{i//2}', wire[:i])

# Valid encodings with nonshortest keys/integers are accepted; duplicate identity remains numeric.
command('nonshortest-key', {'op': 'decode', 'hex': '81cd000101'}, value=tag({1: 1}))
command('nonshortest-value', {'op': 'decode', 'hex': 'd30000000000000001'}, value=tag(1))
command('unsorted-map', {'op': 'decode', 'hex': '8202020101'}, value=tag({1: 1, 2: 2}))

event_values = [
    ('query05', query(), '0.5', 'client'), ('query04', query(profile='0.4'), '0.4', 'client'),
    ('start', start(3), '0.5', 'server'), ('result', result(1, 2, {1: 'user', 2: stream()}), '0.5', 'server'),
    ('root-error', root_error(2), '0.5', 'server'), ('item', item(3, data={1: None, 2: stream(11)}), '0.5', 'server'),
    ('end-success', end(4), '0.5', 'server'), ('end-error', end(4, status=1), '0.5', 'server'),
    ('end-cancelled', end(4, status=2), '0.5', 'server'),
    ('complete', complete(5, counts(3, 3), counts(1, 0, 0, 1), 3), '0.5', 'server'),
    ('reject', event(22, 0, **{'10': err('BAD_QUERY')}), '0.5', 'server'),
    ('credit', credit(amount=65535), '0.5', 'client'), ('cancel-stream', cancel(sid=10), '0.5', 'client'),
    ('cancel-request', cancel(), '0.5', 'client'),
]
for name, value, profile, direction in event_values:
    command('event-encode-' + name, {'op': 'encode_event', 'profile': profile, 'direction': direction, 'value': tag(value)}, hex=pack(value).hex())
    command('event-decode-' + name, {'op': 'decode_event', 'profile': profile, 'direction': direction, 'hex': pack(value).hex()}, value=tag(value))

bad_events = []
def invalid_event(name, value, profile='0.5', direction=None): bad_events.append((name, value, profile, direction))
for rid in ['', 'a'*65, 'bad/id', '\u043d\u0435-ascii', 'bad\n']:
    value = query(); value[2] = rid; invalid_event('request-id-' + str(len(bad_events)), value)
for seq in [-1, 2**53, 1.0, True]:
    value = result(1); value[3] = seq; invalid_event('seq-' + str(len(bad_events)), value)
value = query(); del value[2]; invalid_event('missing-request', value)
value = query(); value[99] = None; invalid_event('unknown-envelope-key', value)
value = query(); value[1] = 99; invalid_event('unknown-op', value)
value = query(); value[4][1] = 2; invalid_event('ast-format', value)
value = query(); value[4][2] = CONTRACT[:-1]; invalid_event('hash31', value)
value = query(); value[4][3] = []; invalid_event('empty-branches', value)
value = query(); value[4][3][0][5] = None; invalid_event('unknown-branch-key', value)
value = query(); value[4][3][0][3] = []; invalid_event('argument-not-map', value)
for selection in [[], [0], [True], [{1: 1, 2: []}], [{1: 0, 2: [1]}]]:
    value = query(); value[4][3][0][4] = selection; invalid_event('selection-' + str(len(bad_events)), value)
value = query(); value[4][3][0][3][2] = stream(); invalid_event('stream-in-args', value)
value = result(1); value[255] = {1: stream()}; invalid_event('stream-in-meta', value)
invalid_event('source-under05', query(profile='0.4'))
invalid_event('ast-under04', query(), '0.4')
invalid_event('server-direction-query', query(), direction='server')
invalid_event('client-direction-result', result(1), direction='client')
for branches in [[], [1, 3], [1, 1], [0]]:
    value = start(); value[6] = branches; invalid_event('start-branches-' + str(len(bad_events)), value)
value = start(); value[7] = 2; invalid_event('unknown-flow', value)
value = end(1, status=1); del value[10]; invalid_event('error-end-no-error', value)
value = end(1); value[10] = err(); invalid_event('success-end-with-error', value)
invalid_event('cancelled-wrong-code', end(1, status=2, code='BROKEN'))
invalid_event('error-cancelled-code', end(1, status=1, code='CANCELLED'))
value = root_error(1); value[10][1] = ''; invalid_event('empty-error-code', value)
value = root_error(1); value[10][3] = 1; invalid_event('non-bool-retryable', value)
value = complete(1, counts(1, 1)); value[16][1][1] = 2; invalid_event('bad-summary-sum', value)
invalid_event('bad-derived-complete-status', complete(1, counts(1, 0, 1), status=0))
invalid_event('cancelled-reason-status-mismatch', complete(1, counts(1, 1), status=0, reason=2))
invalid_event('cancelled-status-reason-mismatch', complete(1, counts(1, 1), status=2, reason=0))
invalid_event('credit-zero', credit(amount=0))
invalid_event('credit-too-large', credit(amount=65536))
value = cancel(); value[11] = 10; invalid_event('request-cancel-with-stream-id', value)
value = cancel(sid=10); del value[11]; invalid_event('stream-cancel-without-id', value)
for name, value, profile, direction in bad_events:
    base = {'profile': profile, **({'direction': direction} if direction else {})}
    command('bad-event-encode-' + name, {'op': 'encode_event', **base, 'value': tag(value)}, ok=False)
    command('bad-event-decode-' + name, {'op': 'decode_event', **base, 'hex': pack(value).hex()}, ok=False)

for name, value in [('integer-over-u64', ['int', str(2**64)]), ('integer-under-i64', ['int', str(-2**63-1)]), ('i64-over', ['i64', str(2**63)]), ('u64-negative', ['u64', '-1']), ('stream-id-zero', ['stream', 0, 0, 0]), ('float-nan', ['float64', '7ff8000000000000']), ('unpaired-surrogate', ['str', '\ud800']), ('map-key-zero', ['map', [[0, ['null']]]]), ('map-key-duplicate', ['map', [[1, ['int', '1']], [1, ['int', '2']]]]), ('bigint-budget', ['bigint', str(2**(4096*8))])]:
    command('bad-encode-' + name, {'op': 'encode', 'value': value}, ok=False)

def framed(events, profile='0.5'):
    return bytes.fromhex('4c49544100050100' if profile == '0.5' else '4c49544100040100') + b''.join(len(pack(e)).to_bytes(4, 'big') + pack(e) for e in events)

response = [start(3), result(1, 2, {1: 'ready-fast'}), result(2, 1, {1: 'ready-later'}), result(3, 3, None), complete(4, counts(3, 3))]
wire = framed(response)
command('frame-encode', {'op': 'frame_encode', 'events': [tag(e) for e in response]}, hex=wire.hex())
command('frame-whole', {'op': 'frames', 'chunks': [wire.hex()]}, events=[tag(e) for e in response])
command('frame-byte-at-a-time', {'op': 'frames', 'chunks': [bytes([byte]).hex() for byte in wire]}, events=[tag(e) for e in response])
for point in [0, 1, 4, 7, 8, 9, 10, 11, 12, 13, len(wire)-1, len(wire)]:
    command('frame-split-' + str(point), {'op': 'frames', 'chunks': [wire[:point].hex(), wire[point:].hex()]}, events=[tag(e) for e in response])
command('frame04', {'op': 'frames', 'profile': '0.4', 'chunks': [framed([query(profile='0.4')], '0.4').hex()]}, events=[tag(query(profile='0.4'))])
command('frame-prefix-only', {'op': 'frames', 'chunks': [wire[:8].hex()]}, events=[])
for name, raw in [('missing-prefix', b''), ('short-prefix', wire[:7]), ('wrong-magic', b'FAIL'+wire[4:8]), ('wrong-profile', bytes.fromhex('4c49544100040100')), ('wrong-codec', bytes.fromhex('4c49544100050200')), ('flags', bytes.fromhex('4c49544100050101')), ('zero-frame', wire[:8]+b'\0'*4), ('oversize-frame', wire[:8]+(1048577).to_bytes(4, 'big')), ('partial-length', wire[:10]), ('partial-body', wire[:-1]), ('multiple-values', wire[:8]+b'\0\0\0\x02\xc0\xc0')]:
    command('bad-frame-' + name, {'op': 'frames', 'chunks': [raw.hex()]}, ok=False)

def session(name, steps, ok=True, state='complete', **options):
    expected = {'state': state} if ok else {}
    descendants = options.pop('active_descendants', None)
    if descendants is not None: expected['active_descendants'] = descendants
    command('session-' + name, {'op': 'session', 'steps': steps, **options}, ok=ok, **expected)

session('independent-roots', [c(query(3)), *map(s, response)])
session('early-second-root', [c(query(3)), s(start(3)), s(result(1, 2, 'ready'))], finish=False, state='active')
session('query04', [c(query(profile='0.4')), s(start()), s(result(1, data='ok')), s(complete(2, counts(1, 1)))], profile='0.4')
session('reject', [c(query()), s(event(22, 0, **{'10': err('BAD_QUERY')}))], state='rejected')
session('expected-contract', [c(query()), s(start()), s(result(1)), s(complete(2, counts(1, 1)))], expected_contract=CONTRACT.hex())
session('wrong-contract', [c(query())], ok=False, expected_contract=('ff'*32), finish=False)
base = [c(query()), s(start()), s(result(1, data=stream(10, 0, 1))), s(item(2, data={1: 'post', 2: stream(11)})), s(end(3))]
session('parent-end-keeps-child', base, finish=False, state='active', descendants_of=10, active_descendants=[11])
session('nested-success', base + [s(item(4, 11, 0, 'hello')), s(end(5, 11)), s(complete(6, counts(1, 1), counts(2, 2)))])
session('cancel-closed-parent-inflight-child', base + [c(cancel(sid=10)), s(item(4, 11, 0, 'in-flight')), s(end(5, 11, 2)), s(complete(6, counts(1, 1), counts(2, 1, 0, 1), 3))])
session('repeated-cancel', base + [c(cancel(1, 10)), c(cancel(2, 10))], finish=False, state='active', descendants_of=10, active_descendants=[11])
session('premature-complete', base + [s(complete(4, counts(1, 1), counts(2, 2)))], ok=False)
session('request-cancel-before-start', [c(query()), c(cancel()), s(start()), s(root_error(1, code='CANCELLED')), s(complete(2, counts(1, 0, 0, 1), status=2, reason=2))])
session('cancel-completion-race', [c(query()), s(start()), s(result(1)), c(cancel()), s(complete(2, counts(1, 1)))])
session('deadline', [c(query()), s(start()), s(root_error(1, code='DEADLINE_EXCEEDED')), s(complete(2, counts(1, 0, 1), status=1, reason=1))])
credit_base = [c(query(flow=1)), s(start(flow=1)), s(result(1, data=stream()))]
session('credit', credit_base + [c(credit(amount=2)), s(item(2)), s(item(3, itemseq=1)), s(end(4)), s(complete(5, counts(1, 1), counts(1, 1)))])
session('credit-missing', credit_base + [s(item(2))], ok=False)
session('credit-exhausted', credit_base + [c(credit()), s(item(2)), s(item(3, itemseq=1))], ok=False)
session('credit-overflow', credit_base + [c(credit(amount=65535)), c(credit(2))], ok=False)
session('credit-unknown', credit_base + [c(credit(sid=99))], ok=False)
session('flow-not-negotiated', [c(query()), s(start(flow=1))], ok=False)
session('credit-in-transport', [c(query()), s(start()), s(result(1, data=stream())), c(credit())], ok=False)
session('unknown-stream-item', [c(query()), s(start()), s(item(1))], ok=False)
session('unknown-cancel', [c(query()), s(start()), c(cancel(sid=99))], ok=False)
session('duplicate-root', [c(query()), s(start()), s(result(1)), s(result(2))], ok=False)
session('unknown-root', [c(query()), s(start()), s(result(1, 2))], ok=False)
session('duplicate-stream-reference', [c(query()), s(start()), s(result(1, data=[stream(), stream()]))], ok=False)
session('too-many-active-streams', [c(query()), s(start()), s(result(1, data=[stream(i) for i in range(1, 4098)]))], ok=False)
session('sequence-gap', [c(query()), s(start()), s(result(2))], ok=False)
session('sequence-repeat', [c(query()), s(start()), s(result(0))], ok=False)
value = result(1); value[2] = 'different'; session('request-mismatch', [c(query()), s(start()), s(value)], ok=False)
session('item-seq-gap', [c(query()), s(start()), s(result(1, data=stream())), s(item(2, itemseq=1))], ok=False)
session('item-after-end', [c(query()), s(start()), s(result(1, data=stream())), s(end(2)), s(item(3))], ok=False)
session('summary-mismatch', [c(query()), s(start()), s(result(1)), s(complete(2, counts(1, 0, 1), status=1))], ok=False)
session('unrequested-cancel-completion', [c(query()), s(start()), s(result(1)), s(complete(2, counts(1, 1), status=2, reason=2))], ok=False)
session('after-complete', [c(query()), s(start()), s(result(1)), s(complete(2, counts(1, 1))), c(cancel())], ok=False)
session('after-reject', [c(query()), s(event(22, 0, **{'10': err()})), s(start())], ok=False)
session('no-query', [s(start())], ok=False)
session('empty-eof', [], ok=False)
session('pending-eof', [c(query())], ok=False)
session('active-eof', [c(query()), s(start()), s(result(1))], ok=False)

data = {'format': 'lita-sdk-conformance/1', 'generator': 'generate_cases.py with msgpack1.2.4', 'values': values, 'invalid_wire': invalid_wire, 'commands': commands}
(HERE / 'cases.json').write_text(json.dumps(data, ensure_ascii=True, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'values': len(values), 'invalid_wire': len(invalid_wire), 'commands': len(commands), 'path': str(HERE / 'cases.json')}))

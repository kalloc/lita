#!/usr/bin/env python3
"""Generate deterministic schema-selection/auth/update fixtures with independent primitives."""
import argparse
import base64
import copy
import hashlib
import hmac
import json
import struct
from pathlib import Path

import msgpack
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
NOW = 2000000000
ISSUER = 'https://pizza.example'
AUDIENCE = 'lita:pizza'
SECRET = bytes(range(32))
ED_SEED = bytes(range(32, 64))
ED_PRIVATE = Ed25519PrivateKey.from_private_bytes(ED_SEED)
ED_PUBLIC = ED_PRIVATE.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
KEYS = [{'kid': 'hmac-fixture', 'alg': 'HS256', 'key': SECRET.hex()},
        {'kid': 'ed25519-fixture', 'alg': 'Ed25519', 'key': ED_PUBLIC.hex()}]


def ordered(value):
    if type(value) is dict:
        return {key: ordered(child) for key, child in sorted(value.items())}
    if type(value) is list:
        return [ordered(child) for child in value]
    return value


def pack(value):
    return msgpack.packb(ordered(value), use_bin_type=True, use_single_float=False, strict_types=True)


def tag(value):
    if value is None: return ['null']
    if type(value) is bool: return ['bool', value]
    if type(value) is int: return ['int', str(value)]
    if type(value) is str: return ['str', value]
    if type(value) is bytes: return ['bin', value.hex()]
    if isinstance(value, msgpack.ExtType):
        code, data = value
        if code == 1: return ['stream', *struct.unpack('>IBB', data)]
        if code == 3:
            exponent = struct.unpack('>i', data[:4])[0]
            coefficient = int.from_bytes(data[5:], 'big') * (-1 if data[4] else 1)
            return ['decimal', exponent, str(coefficient)]
        if code == 4: return ['i64', str(int.from_bytes(data, 'big', signed=True))]
        if code == 5: return ['u64', str(int.from_bytes(data, 'big'))]
        raise ValueError('unsupported fixture extension')
    if type(value) is list: return ['array', [tag(child) for child in value]]
    if type(value) is dict: return ['map', [[key, tag(child)] for key, child in sorted(value.items())]]
    raise TypeError(type(value))


def stream(stream_id=7, mode=1): return msgpack.ExtType(1, struct.pack('>IBB', stream_id, mode, 0))
def i64(value): return msgpack.ExtType(4, value.to_bytes(8, 'big', signed=True))
def u64(value): return msgpack.ExtType(5, value.to_bytes(8, 'big'))
def decimal(exponent, coefficient):
    magnitude = abs(coefficient).to_bytes((abs(coefficient).bit_length() + 7) // 8, 'big')
    return msgpack.ExtType(3, struct.pack('>i', exponent) + bytes([int(coefficient < 0)]) + magnitude)


def descriptor():
    old = json.loads((ROOT / 'libs/contracts/pizza-query.json').read_text())
    models = [{1: index + 1, 2: model['name'], 3: [{1: f['id'], 2: f['name'], 3: f['type']} for f in model['fields']]}
              for index, model in enumerate(old['models'])]
    extra = [
        ('OrderStatusChange', [('id', 'string'), ('status', 'OrderStatus')]),
        ('StockAdjustment', [('ingredient_id', 'string'), ('delta', 'decimal')]),
        ('MessageInput', [('conversation_id', 'string'), ('text', 'string')]),
        ('Receipt', [('id', 'string'), ('accepted', 'bool')]),
    ]
    for name, fields in extra:
        models.append({1: len(models) + 1, 2: name, 3: [{1: i + 1, 2: field, 3: kind} for i, (field, kind) in enumerate(fields)]})
    ids = {model[2]: model[1] for model in models}
    resources = ['Order', 'Order', 'Payment', 'PizzaVariant', 'StockBalance', 'Conversation', 'OrderEvent', 'OrderEvent']
    methods = [{1: m['id'], 2: m['name'], 3: 1, 4: ids[resource],
                5: [{1: a['id'], 2: a['name'], 3: a['type']} for a in m['args']], 6: m['returns']}
               for m, resource in zip(old['apis'][0]['methods'], resources)]
    methods.extend([
        {1: 9, 2: 'lookup', 3: 1, 4: ids['Order'], 5: [{1: 1, 2: 'id', 3: 'string'}], 6: 'OrderLookup'},
        {1: 10, 2: 'set_order_status', 3: 2, 4: ids['Order'], 5: [], 6: 'OrderEvent', 7: 'OrderStatusChange'},
        {1: 11, 2: 'adjust_stock', 3: 2, 4: ids['StockBalance'], 5: [{1: 1, 2: 'kitchen_id', 3: 'string'}],
         6: 'stream<StockBalance,open>', 7: 'stream<StockAdjustment,open>'},
        {1: 12, 2: 'send_messages', 3: 2, 4: ids['Message'], 5: [], 6: 'stream<Message,open>', 7: 'stream<MessageInput,open>'},
        {1: 13, 2: 'record_receipts', 3: 2, 4: ids['Order'], 5: [{1: 1, 2: 'order_id', 3: 'string'}],
         6: 'void', 7: 'stream<Receipt,finite>'},
    ])
    roles = [
        {1: 'guest', 2: [{1: ids['PizzaVariant'], 2: [1]}]},
        {1: 'reader', 2: [{1: 0, 2: [1]}]},
        {1: 'customer', 2: [{1: ids[name], 2: [1]} for name in resources if name != 'StockBalance']
         + [{1: ids[name], 2: [1]} for name in ['Money', 'Profile', 'User', 'Customer', 'OrderItem', 'Message', 'ConversationParticipant']]
         + [{1: ids['Message'], 2: [2]}]},
        {1: 'operator', 2: [{1: 0, 2: [1]}, {1: ids['Order'], 2: [2]}, {1: ids['StockBalance'], 2: [2]}]},
        {1: 'ingest', 2: [{1: ids['Order'], 2: [2]}]},
        {1: 'admin', 2: [{1: 0, 2: [0]}]},
    ]
    # Avoid redundant grants so descriptor policies remain easy to review.
    for role in roles:
        unique = {(grant[1], tuple(grant[2])): grant for grant in role[2]}
        role[2] = list(unique.values())
    return {
        1: 1, 2: models, 3: [{1: 1, 2: 'Pizza', 3: methods}], 4: roles,
        5: {1: False, 2: ISSUER, 3: AUDIENCE, 4: ['Ed25519', 'HS256'], 5: ['guest'], 6: 'lita+jwt'},
        6: [{1: 1, 2: 'OrderLookup', 3: [{1: 1, 2: 'order', 3: 'Order'}, {1: 2, 2: 'payment', 3: 'Payment'}]}],
        7: [{1: i + 1, 2: enum['name'], 3: [{1: code, 2: name} for code, name in enum['values']]}
            for i, enum in enumerate(old['enums'])],
    }


def b64(value): return base64.urlsafe_b64encode(value).rstrip(b'=').decode('ascii')
def json_bytes(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode()
def claims(roles=None, **changes):
    return {'iss': ISSUER, 'aud': AUDIENCE, 'sub': 'user-42', 'iat': NOW - 60,
            'exp': NOW + 3600, 'nbf': NOW - 30, 'roles': ['operator'] if roles is None else roles, **changes}


def token(body=None, alg='HS256', header=None, raw_body=None, raw_header=None):
    header = header or {'alg': alg, 'kid': 'hmac-fixture' if alg == 'HS256' else 'ed25519-fixture', 'typ': 'lita+jwt'}
    message = (b64(json_bytes(header) if raw_header is None else raw_header) + '.'
               + b64(json_bytes(claims() if body is None else body) if raw_body is None else raw_body)).encode()
    signature = hmac.new(SECRET, message, hashlib.sha256).digest() if alg == 'HS256' else ED_PRIVATE.sign(message)
    return message.decode() + '.' + b64(signature)


def event(op, request, seq, **fields): return {1: op, 2: request, 3: seq, **{int(key): value for key, value in fields.items()}}
def step(direction, value, **extra): return {'direction': direction, 'event': value, **extra}
def c(value, **extra): return step('client', value, **extra)
def s(value, **extra): return step('server', value, **extra)
def fingerprint(desc): return hashlib.sha256(pack(desc)).digest()


def discovery(desc, requested=False, request='schema'):
    fields = {'24': fingerprint(desc)} if requested else {}
    return [c(event(2, request, 0, **fields)),
            s(event(23, request, 0, **{'19': desc, '24': fingerprint(desc)}))]


def handshake(desc, roles=None, alg='HS256'):
    steps = [c(event(5, 'control', 0, **{'24': fingerprint(desc)})),
             s(event(28, 'control', 0, **{'24': fingerprint(desc)}))]
    if roles is not None:
        steps += [c(event(3, 'control', 1, **{'20': token(claims(roles), alg)})),
                  s(event(24, 'control', 1, **{'21': {1: 'user-42', 2: roles, 3: NOW + 3600}}))]
    return steps


def call(desc, request, method, args, selection, ack=None, data=None, unary=False, flow=0, with_contract=False):
    selected = {1: 1, 3: [{1: 1, 2: method, 3: args, 4: selection}]}
    if with_contract: selected[2] = fingerprint(desc)
    result = event(1 if ack is None else 4, request, 0, **{'4': selected, '5': {1: flow}})
    if ack is not None: result[22] = ack
    if unary: result[9] = data
    return result


def start(request, flow=0): return event(16, request, 0, **{'6': [1], '7': flow})
def result(request, seq, data): return event(17, request, seq, **{'8': 1, '9': data})
def complete(request, seq, streams=0):
    return event(21, request, seq, **{'14': 0, '15': 0, '16': {1: {1: 1, 2: 1, 3: 0, 4: 0}, 2: {1: streams, 2: streams, 3: 0, 4: 0}}})
def error(code): return {1: code, 2: 'Fixture packet was not applied'}


def build():
    desc = descriptor()
    required = copy.deepcopy(desc); required[5][1] = True; required[5][5] = []
    disabled = copy.deepcopy(desc); disabled[5] = {1: False, 2: '', 3: '', 4: [], 5: ['ingest'], 6: 'lita+jwt'}
    commands, events, examples, example_steps = [], [], {}, {}

    def command(name, request, ok=True, **expect):
        commands.append({'id': name, 'request': request, 'expect': {'ok': ok, **expect}})

    def session(name, steps, schema=desc, roles=None, ok=True, side='server', finish=True, state='ready', active=0, keys=None,
                client_cached=True, binding=None, expected_roles=None):
        request = {'op': 'protocol_session', 'profile': '0.6', 'side': side, 'descriptor': tag(schema),
                   'keys': (KEYS if schema[5][4] else []) if keys is None else keys, 'now': NOW,
                   'steps': [{**entry, 'event': tag(entry['event'])} for entry in steps], 'finish': finish,
                   'client_cached': client_cached}
        if side == 'client' and not client_cached: request.pop('descriptor')
        if binding is not None: request['binding'] = binding
        expect = {'state': state, 'active_operations': active, 'subject': 'user-42' if roles is not None else None,
                  'roles': roles if roles is not None else schema[5][5]} if ok else {}
        if ok and expected_roles is not None: expect['roles'] = expected_roles
        command('session/' + name, request, ok, **expect)
        return request

    def example(name, test_name, steps, **options):
        examples[name] = session(test_name, steps, **options)
        example_steps[name] = steps

    command('descriptor/pizza', {'op': 'descriptor', 'value': tag(desc)}, contract=fingerprint(desc).hex())
    command('descriptor/required', {'op': 'descriptor', 'value': tag(required)}, contract=fingerprint(required).hex())
    command('descriptor/disabled', {'op': 'descriptor', 'value': tag(disabled)}, contract=fingerprint(disabled).hex())
    for label, mutate in [
        ('unknown-type', lambda d: d[2][0][3][0].update({3: 'Unknown'})),
        ('duplicate-field', lambda d: d[2][0][3].append(copy.deepcopy(d[2][0][3][0]))),
        ('decreasing-field-id', lambda d: d[2][0][3].reverse()),
        ('unknown-role', lambda d: d[5].update({5: ['missing']})),
        ('required-anonymous', lambda d: d[5].update({1: True})),
        ('unknown-entity', lambda d: d[4][0][2][0].update({1: 999})),
        ('invalid-mode-wildcard', lambda d: d[4][0][2][0].update({2: [0, 1]})),
        ('unknown-method-mode', lambda d: d[3][0][3][0].update({3: 3})),
        ('unknown-union-member', lambda d: d[6][0][3][0].update({3: 'Missing'})),
        ('duplicate-enum-code', lambda d: d[7][0][3].append(copy.deepcopy(d[7][0][3][0]))),
        ('nullable-stream-input', lambda d: d[3][0][3][10].update({7: 'stream<StockAdjustment,open>?'})),
        ('nested-stream-input', lambda d: d[3][0][3][10].update({7: 'list<stream<StockAdjustment,open>>'})),
        ('stream-in-input-model', lambda d: d[3][0][3][10].update({7: 'Order'})),
    ]:
        changed = copy.deepcopy(desc); mutate(changed)
        command('descriptor/' + label, {'op': 'descriptor', 'value': tag(changed)}, False)

    jwt_config = {'op': 'jwt_verify', 'issuer': ISSUER, 'audience': AUDIENCE, 'keys': KEYS,
                  'roles': [role[1] for role in desc[4]], 'now': NOW}
    jwt_good = [('hs256', token()), ('ed25519', token(alg='Ed25519')),
                ('audience-array', token(claims(aud=['other', AUDIENCE]))), ('no-roles', token(claims([])))]
    for name, encoded in jwt_good:
        command('jwt/' + name, {**jwt_config, 'token': encoded}, subject='user-42',
                roles=[] if name == 'no-roles' else ['operator'], expires_at=NOW + 3600)
    bad_tokens = {
        'signature': token()[:-2] + 'AA',
        'wrong-issuer': token(claims(iss='https://untrusted.example')),
        'wrong-audience': token(claims(aud='other')),
        'expired': token(claims(exp=NOW)),
        'future-nbf': token(claims(nbf=NOW + 1)),
        'future-iat': token(claims(iat=NOW + 1)),
        'expiration-before-issued': token(claims(iat=NOW - 10, exp=NOW - 20)),
        'boolean-time': token(claims(iat=True)),
        'fractional-time': token(claims(exp=NOW + 0.5)),
        'integral-float-time': token(claims(exp=float(NOW + 3600))),
        'exponent-time': token(raw_body=json_bytes(claims()).replace(str(NOW + 3600).encode(), b'2.0000036e9')),
        'negative-zero-time': token(raw_body=json_bytes(claims()).replace(str(NOW - 60).encode(), b'-0')),
        'unpaired-surrogate': token(claims(sub='\ud800')),
        'unknown-role': token(claims(['unknown'])),
        'duplicate-role': token(claims(['operator', 'operator'])),
        'role-string': token(claims(roles='admin')),
        'no-subject': token({key: value for key, value in claims().items() if key != 'sub'}),
        'no-expiration': token({key: value for key, value in claims().items() if key != 'exp'}),
        'unsigned': token(header={'alg': 'none', 'kid': 'hmac-fixture', 'typ': 'lita+jwt'}),
        'wrong-type': token(header={'alg': 'HS256', 'kid': 'hmac-fixture', 'typ': 'JWT'}),
        'unknown-key': token(header={'alg': 'HS256', 'kid': 'unknown', 'typ': 'lita+jwt'}),
        'critical-header': token(header={'alg': 'HS256', 'kid': 'hmac-fixture', 'typ': 'lita+jwt', 'crit': []}),
        'key-url': token(header={'alg': 'HS256', 'kid': 'hmac-fixture', 'typ': 'lita+jwt', 'jku': 'https://untrusted.example'}),
        'algorithm-confusion': token(header={'alg': 'Ed25519', 'kid': 'hmac-fixture', 'typ': 'lita+jwt'}),
        'duplicate-claim': token(raw_body=json_bytes(claims())[:-1] + b',"sub":"other"}'),
        'duplicate-header': token(raw_header=b'{"alg":"HS256","alg":"HS256","kid":"hmac-fixture","typ":"lita+jwt"}'),
        'invalid-utf8': token(raw_body=b'{"sub":"\xff"}'),
        'too-large': 'a' * 16385,
        'padded-base64url': token().split('.')[0] + '=.' + '.'.join(token().split('.')[1:]),
    }
    for name, encoded in bad_tokens.items(): command('jwt/' + name, {**jwt_config, 'token': encoded}, False)
    command('jwt/clock-leeway', {**jwt_config, 'token': token(claims(exp=NOW - 1)), 'leeway': 2},
            subject='user-42', roles=['operator'], expires_at=NOW - 1)
    command('jwt/invalid-leeway', {**jwt_config, 'token': token(), 'leeway': 61}, False)
    command('jwt/short-hmac-key', {**jwt_config, 'token': token(), 'keys': [{'kid': 'hmac-fixture', 'alg': 'HS256', 'key': '01'}]}, False)

    session('anonymous-connect', handshake(desc))
    session('required-connect-pending', handshake(required), schema=required, finish=False, state='negotiated')
    session('required-connect-eof', handshake(required), schema=required, ok=False)
    session('required-auth', handshake(required, ['operator']), schema=required, roles=['operator'])
    session('optional-auth', handshake(desc, ['operator']), roles=['operator'])
    session('ed25519-auth', handshake(desc, ['admin'], 'Ed25519'), roles=['admin'])
    for side in ('server', 'client'):
        late_auth = handshake(desc, ['operator']); late_auth[-1]['now'] = NOW + 3600
        session('expired-at-authentication-ack-' + side, late_auth, roles=['operator'], side=side, ok=False)
        live_auth = handshake(desc, ['operator']); live_auth[-1]['now'] = NOW + 3599
        session('live-at-authentication-ack-' + side, live_auth, roles=['operator'], side=side)
    session('disabled-auth', handshake(disabled), schema=disabled)
    bad = discovery(desc); bad[1]['event'][24] = bytes(32)
    session('wrong-discovery-fingerprint', bad, ok=False)
    bad = discovery(desc); bad[1]['event'][19] = disabled; bad[1]['event'][24] = fingerprint(disabled)
    session('peer-policy-substitution', bad, ok=False)
    bad = handshake(desc, ['operator']); bad[2]['event'][20] = bad_tokens['signature']
    session('invalid-optional-token-no-fallback', bad, roles=['operator'], ok=False)
    bad = handshake(desc, ['operator']); bad[3]['event'][21][2] = ['admin']
    session('principal-escalation', bad, roles=['operator'], ok=False)
    session('auth-disabled-rejects-token', handshake(disabled) + [c(event(3, 'control', 1, **{'20': token()}))], schema=disabled, ok=False)
    session('no-negotiation', [c(call(desc, 'r', 4, {1: 'kitchen-1', 2: 30}, [1]))], ok=False)
    session('required-auth-missing', handshake(required) + [c(call(required, 'r', 4, {1: 'kitchen-1', 2: 30}, [1]))], schema=required, ok=False)

    menu = handshake(desc) + [
        c(call(desc, 'menu', 4, {1: 'kitchen-1', 2: 30}, [1, 2, 4])), s(start('menu')),
        s(result('menu', 1, [{1: 'margherita', 2: 'Margherita', 3: i64(99000)}])), s(complete('menu', 2)),
    ]
    example('anonymous-read', 'anonymous-menu', menu)
    session('anonymous-menu-client', menu, side='client')
    session('anonymous-order-denied', handshake(desc) + [c(call(desc, 'r', 1, {1: 'order-105'}, [1]))], ok=False)
    bad = copy.deepcopy(menu); bad[2]['event'][4][2] = bytes(32)
    session('operation-contract-mismatch', bad, ok=False)
    for label, mutate in [
        ('unknown-method', lambda e: e[4][3][0].update({2: 999})),
        ('unknown-field', lambda e: e[4][3][0].update({4: [999]})),
        ('missing-argument', lambda e: e[4][3][0][3].pop(2)),
        ('unknown-argument', lambda e: e[4][3][0][3].update({99: 'x'})),
        ('argument-type', lambda e: e[4][3][0][3].update({2: 'thirty'})),
    ]:
        bad = copy.deepcopy(menu); mutate(bad[2]['event']); session(label, bad, ok=False)
    bad = copy.deepcopy(menu); bad[4]['event'][9][0].pop(2)
    session('missing-output-slot', bad, ok=False)
    bad = copy.deepcopy(menu); bad[4]['event'][9][0][3] = 99000
    session('output-loses-i64-type', bad, ok=False)
    session('auth-after-data-operation', menu + handshake(desc, ['operator'])[2:], ok=False)
    session('operation-id-reused', menu + menu[2:], ok=False)
    session('control-id-used-for-data', handshake(desc) + [c(call(desc, 'control', 4, {1: 'k', 2: 30}, [1]))], ok=False)

    req = 'stock'
    duplex = handshake(desc, ['operator']) + [
        c(call(desc, req, 11, {1: 'kitchen-1'}, [1, 2, 6], ack=2, flow=1)), s(start(req, 1)),
        s(result(req, 1, stream())), c(event(32, req, 1, **{'11': 7, '18': 2})),
        c(event(34, req, 2, **{'23': 1, '9': {1: 'cheese', 2: decimal(-3, 250)}})),
        s(event(26, req, 2, **{'23': 1})),
        s(event(19, req, 3, **{'11': 7, '12': 0, '9': {1: 'kitchen-1', 2: 'cheese', 3: decimal(-3, 10250)}})),
        c(event(34, req, 3, **{'23': 3, '9': {1: 'cheese', 2: decimal(-3, -50000)}})),
        s(event(27, req, 4, **{'23': 2, '10': error('MISSING')})),
        s(event(27, req, 5, **{'23': 3, '10': error('REJECTED')})),
        c(event(35, req, 4, **{'23': 3})),
        s(event(19, req, 6, **{'11': 7, '12': 1, '9': {1: 'kitchen-1', 2: 'cheese', 3: decimal(-3, 10250)}})),
        s(event(20, req, 7, **{'11': 7, '14': 0})), s(complete(req, 8, 1)),
    ]
    example('duplex-update', 'duplex-required', duplex, roles=['operator'])
    session('duplex-required-client', duplex, roles=['operator'], side='client')
    session('duplex-live', duplex[:-1], roles=['operator'], finish=False, active=1)
    session('duplex-incomplete', duplex[:-1], roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[4]['event'][22] = 0
    session('ack-forbidden', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[4]['event'][1] = 1; bad[4]['event'].pop(22)
    session('read-dispatch-to-update', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[9]['event'][23] = 2
    session('ack-unreceived-packet', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[12]['event'][10] = error('REJECTED')
    session('nack-missing-requires-code', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[13]['event'][23] = 1
    session('duplicate-settlement', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[11]['event'][23] = 1
    session('input-id-reused', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[8]['event'][9][2] = 250
    session('wrong-update-input-type', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[8]['event'][23] = 100001
    session('input-id-limit', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[14]['event'][23] = 2
    session('input-end-before-last-packet', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[14] = c(event(34, req, 4, **{'23': 4, '9': {1: 'cheese', 2: decimal(-3, 1)}}))
    session('complete-before-input-half-close', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[14]['event'][23] = 4
    session('required-unsettled-final-gap', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[8]['now'] = NOW + 3600
    session('expired-before-input', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[8]['now'] = NOW - 120
    session('clock-rollback-before-input', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[15]['now'] = NOW + 3600
    session('expired-before-output', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(duplex); bad[16]['now'] = NOW + 3600
    session('expired-terminal-housekeeping', bad, roles=['operator'])

    unary = handshake(desc, ['operator']) + [
        c(call(desc, 'status', 10, {}, [1, 3, 4], ack=2, data={1: 'order-105', 2: 3}, unary=True)),
        s(start('status')), s(event(26, 'status', 1, **{'23': 0})),
        s(result('status', 2, {1: 'event-1', 2: 'status_changed', 3: 3})), s(complete('status', 3)),
    ]
    example('unary-update', 'unary-required', unary, roles=['operator'])
    bad = copy.deepcopy(unary); bad[4]['event'][9][2] = 999
    session('input-invalid-enum', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(unary); bad[4]['event'].pop(9)
    session('unary-input-required', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(unary); bad[6]['event'][23] = 1
    session('unary-ack-only-zero', bad, roles=['operator'], ok=False)
    for role in ['reader', 'customer']:
        session('role-cannot-update-' + role, handshake(desc, [role]) + unary[4:], roles=[role], ok=False)
    session('wildcard-admin-update', handshake(desc, ['admin']) + unary[4:], roles=['admin'])

    silent = handshake(disabled) + [
        c(call(disabled, 'receipts', 13, {1: 'order-105'}, [], ack=0)), s(start('receipts')),
        s(result('receipts', 1, None)),
        c(event(34, 'receipts', 1, **{'23': 1, '9': {1: 'receipt-1', 2: True}})),
        c(event(34, 'receipts', 2, **{'23': 2, '9': {1: 'receipt-2', 2: False}})),
        c(event(35, 'receipts', 3, **{'23': 2})), s(complete('receipts', 2)),
    ]
    example('silent-update', 'silent-anonymous-update', silent, schema=disabled)
    optional = copy.deepcopy(silent); optional[2]['event'][22] = 1
    session('optional-no-ack-update', optional, schema=disabled)
    bad = copy.deepcopy(silent); bad[4]['event'][9] = {1: 'must-not-leak'}
    session('suppressed-output-rejects-data', bad, schema=disabled, ok=False)
    bad = copy.deepcopy(silent); bad.insert(-1, c(event(34, 'receipts', 4, **{'23': 3, '9': {1: 'late', 2: True}})))
    session('input-after-half-close', bad, schema=disabled, ok=False)
    empty = handshake(disabled) + [
        c(call(disabled, 'empty', 13, {1: 'order-105'}, [], ack=2)), s(start('empty')),
        s(result('empty', 1, None)), c(event(35, 'empty', 1, **{'23': 0})), s(complete('empty', 2)),
    ]
    session('required-empty-input', empty, schema=disabled)
    earlier_output_end = copy.deepcopy(duplex)
    earlier_output_end[14:17] = [earlier_output_end[15], earlier_output_end[16], earlier_output_end[14]]
    session('output-end-before-input-end', earlier_output_end, roles=['operator'])
    bad = copy.deepcopy(unary); bad[4]['event'][9].pop(2)
    session('input-missing-field', bad, roles=['operator'], ok=False)
    bad = copy.deepcopy(unary); bad[4]['event'][9][99] = 'unknown'
    session('input-unknown-field', bad, roles=['operator'], ok=False)
    session('update-grant-does-not-grant-read', handshake(desc, ['ingest']) + unary[4:], roles=['ingest'], ok=False)
    limited = copy.deepcopy(desc); limited[4][0][2] = [{1: 7, 2: [1]}]
    session('nested-model-permission', handshake(limited) + [
        c(call(limited, 'nested', 1, {1: 'order-105'}, [{1: 100, 2: [2]}]))], schema=limited, ok=False)
    nested_ok = handshake(limited) + [
        c(call(limited, 'id-only', 1, {1: 'order-105'}, [1])), s(start('id-only')),
        s(result('id-only', 1, {1: 'order-105'})), s(complete('id-only', 2)),
    ]
    session('unselected-model-needs-no-grant', nested_ok, schema=limited)
    cancelled = handshake(desc, ['operator']) + [
        c(call(desc, 'cancelled', 11, {1: 'k'}, [1], ack=2)), s(start('cancelled')),
        s(result('cancelled', 1, stream())),
        c(event(34, 'cancelled', 1, **{'23': 1, '9': {1: 'cheese', 2: decimal(-3, 10)}})),
        c(event(33, 'cancelled', 2, **{'17': 0})),
        s(event(20, 'cancelled', 2, **{'11': 7, '14': 2, '10': error('CANCELLED')})),
        s(event(21, 'cancelled', 3, **{'14': 3, '15': 0,
          '16': {1: {1: 1, 2: 1, 3: 0, 4: 0}, 2: {1: 1, 2: 0, 3: 0, 4: 1}}})),
    ]
    session('cancel-with-unsettled-input', cancelled, roles=['operator'])
    session('auth-error-from-server', handshake(desc) + [
        c(event(3, 'control', 1, **{'20': token()})),
        s(event(25, 'control', 1, **{'10': error('DENIED')})),
    ], side='client', ok=False)

    union = handshake(desc, ['reader']) + [
        c(call(desc, 'lookup', 9, {1: 'order-105'}, [{1: 1, 2: [1, 2]}, {1: 2, 2: [1, 2]}])),
        s(start('lookup')), s(result('lookup', 1, {1: 1, 2: {1: 'order-105', 2: 2}})), s(complete('lookup', 2)),
    ]
    example('union-read', 'named-union', union, roles=['reader'])
    bad = copy.deepcopy(union); bad[6]['event'][9][1] = 3
    session('unknown-union-variant', bad, roles=['reader'], ok=False)
    bad = copy.deepcopy(union); bad[4]['event'][4][3][0][4] = [{1: 2, 2: [1, 2]}]
    session('unselected-union-variant', bad, roles=['reader'], ok=False)

    history = 'history'
    stream_read = handshake(desc, ['reader']) + [
        c(call(desc, history, 7, {1: 'order-105'}, [1, 2, 3, 4, 5])), s(start(history)),
        s(result(history, 1, stream(9, mode=0))),
        s(event(19, history, 2, **{'11': 9, '12': 0,
          '9': {1: 'event-1', 2: 'order-105', 3: 'status_changed', 4: 1, 5: u64(NOW * 1000)}})),
        s(event(19, history, 3, **{'11': 9, '12': 1,
          '9': {1: 'event-2', 2: 'order-105', 3: 'status_changed', 4: 2, 5: u64(NOW * 1000 + 1000)}})),
        s(event(20, history, 4, **{'11': 9, '14': 0})), s(complete(history, 5, 1)),
    ]
    example('stream-read', 'finite-stream-read', stream_read, roles=['reader'])
    session('finite-stream-read-client', stream_read, roles=['reader'], side='client')

    # Keep seq valid so these failures specifically test the stream lifecycle.
    before_end = copy.deepcopy(stream_read)
    del before_end[9]
    before_end[9]['event'][3] = 4
    after_end = copy.deepcopy(stream_read)
    after_end[8], after_end[9] = after_end[9], after_end[8]
    after_end[8]['event'][3], after_end[9]['event'][3] = 3, 4
    for label, steps in [('complete-before-stream-end', before_end), ('item-after-stream-end', after_end)]:
        for side in ['server', 'client']:
            session('stream-read-' + label + '-' + side, steps, roles=['reader'], side=side, ok=False)

    union_payment = handshake(desc, ['reader']) + [
        c(call(desc, 'lookup-payment', 9, {1: 'order-105'}, [{1: 1, 2: [1, 2]}, {1: 2, 2: [1, 2]}])),
        s(start('lookup-payment')),
        s(result('lookup-payment', 1, {1: 2, 2: {1: 'payment-105', 2: 2}})),
        s(complete('lookup-payment', 2)),
    ]
    example('union-payment-read', 'named-union-payment', union_payment, roles=['reader'])
    session('named-union-payment-client', union_payment, roles=['reader'], side='client')

    # Discovery is a reserved metadata method, independent of connection binding.
    # The client can retrieve a particular content-addressed schema before it
    # explicitly chooses that version for the connection.
    cold = discovery(desc) + menu
    example('discovery-read', 'discovery-then-connect', cold, client_cached=False)
    session('discovery-then-connect-client', cold, side='client', client_cached=False)
    by_hash = discovery(desc, requested=True) + menu
    example('discovery-by-hash', 'discovery-version-then-connect', by_hash, client_cached=False)
    session('discovery-version-then-connect-client', by_hash, side='client', client_cached=False)
    header_binding = {'control_id': 'control', 'requested': fingerprint(desc).hex(),
                      'accepted': fingerprint(desc).hex()}
    example('header-read', 'header-selected-read', menu[2:], binding=header_binding)
    session('header-selected-read-client', menu[2:], side='client', binding=header_binding)

    for side in ['server', 'client']:
        for requested in [False, True]:
            session(f'discovery-only-{requested}-{side}', discovery(desc, requested=requested), side=side,
                    client_cached=False, state='new', expected_roles=[])
        session('discovery-does-not-authorize-' + side, discovery(desc) + menu[2:], side=side,
                client_cached=False, ok=False)
        session('no-schema-negotiation-' + side, menu[2:], side=side, ok=False)
        bad = handshake(desc); bad[0]['event'][24] = bytes(32)
        session('unknown-schema-hash-' + side, bad, side=side, ok=False)
        bad = handshake(desc); bad[1]['event'][24] = bytes(32)
        session('connection-hash-not-echoed-' + side, bad, side=side, ok=False)
        session('connection-ack-required-' + side, handshake(desc)[:1] + menu[2:], side=side, ok=False)
        session('connection-incomplete-' + side, handshake(desc)[:1], side=side, ok=False)
        session('schema-cannot-renegotiate-' + side, menu + handshake(desc), side=side, ok=False)
        session('discovery-response-unsolicited-' + side, discovery(desc)[1:], side=side, ok=False)
        session('discovery-overlap-' + side, discovery(desc)[:1] + discovery(desc, request='schema-2')[:1],
                side=side, ok=False)
        session('discovery-incomplete-' + side, discovery(desc)[:1], side=side, ok=False)
        session('connection-during-discovery-' + side, discovery(desc)[:1] + handshake(desc), side=side, ok=False)
        session('discovery-id-reuse-' + side, discovery(desc) + discovery(desc), side=side, ok=False)
        session('discovery-connection-id-collision-' + side, handshake(desc) + discovery(desc, request='control'),
                side=side, ok=False)
        session('discovery-operation-id-collision-' + side, menu + discovery(desc, request='menu'), side=side, ok=False)
        session('operation-discovery-id-collision-' + side, discovery(desc) + handshake(desc) + [
            c(call(desc, 'schema', 4, {1: 'kitchen-1', 2: 30}, [1]))], side=side, ok=False)
        bad = discovery(desc, requested=True); bad[0]['event'][24] = bytes(32)
        session('discovery-requested-hash-mismatch-' + side, bad, side=side, ok=False)

        # Metadata calls do not interrupt active data or erase authentication.
        interleaved = menu[:4] + discovery(desc, requested=True)[:1] + menu[4:] + discovery(desc, requested=True)[1:]
        session('discovery-during-operation-' + side, interleaved, side=side)
        session('discovery-preserves-auth-' + side, handshake(desc, ['operator']) + discovery(desc) + unary[4:],
                side=side, roles=['operator'])
        session('auth-during-discovery-' + side, handshake(desc) + discovery(desc)[:1] + handshake(desc, ['operator'])[2:],
                side=side, ok=False)
        session('bound-discovery-incomplete-' + side, menu + discovery(desc)[:1], side=side, ok=False)
        session('header-auth-required-' + side, [], schema=required, side=side, finish=False, state='negotiated',
                binding={**header_binding, 'requested': fingerprint(required).hex(), 'accepted': fingerprint(required).hex()})
        session('header-does-not-bypass-auth-' + side, menu[2:], schema=required, side=side, ok=False,
                binding={**header_binding, 'requested': fingerprint(required).hex(), 'accepted': fingerprint(required).hex()})
        session('header-authenticated-' + side, handshake(required, ['operator'])[2:] + unary[4:], schema=required,
                side=side, roles=['operator'],
                binding={**header_binding, 'requested': fingerprint(required).hex(), 'accepted': fingerprint(required).hex()})
        for key in ['requested', 'accepted']:
            session('header-mismatch-' + key + '-' + side, menu[2:], side=side, ok=False,
                    binding={**header_binding, key: bytes(32).hex()})
        session('header-both-unknown-' + side, menu[2:], side=side, ok=False,
                binding={**header_binding, 'requested': bytes(32).hex(), 'accepted': bytes(32).hex()})
        session('header-invalid-control-id-' + side, menu[2:], side=side, ok=False,
                binding={**header_binding, 'control_id': 'invalid id'})
        session('header-short-hash-' + side, menu[2:], side=side, ok=False,
                binding={**header_binding, 'requested': bytes(31).hex()})
        session('header-cannot-renegotiate-' + side, handshake(desc), side=side, ok=False, binding=header_binding)
        explicit = copy.deepcopy(menu); explicit[2]['event'][4][2] = fingerprint(desc)
        session('matching-request-hash-still-accepted-' + side, explicit, side=side)

    session('cached-client-needs-descriptor', menu, side='client', client_cached=False, ok=False)
    session('cached-client-wrong-descriptor', menu, side='client', schema=disabled, ok=False)
    session('header-client-needs-descriptor', menu[2:], side='client', client_cached=False,
            binding=header_binding, ok=False)
    session('cold-client-can-replace-stale-cache', cold, side='client', schema=disabled, expected_roles=['guest'])
    # Another valid descriptor can be inspected without changing the selected
    # schema. The one-schema server rejects that lookup; client metadata parsing
    # is intentionally independent of future registry support on the server.
    inspection = copy.deepcopy(handshake(desc) + discovery(disabled, requested=True) + menu[2:])
    inspection[-4]['event'][4][2] = fingerprint(desc)
    session('client-metadata-does-not-switch-schema', inspection, side='client')
    command('legacy/reject-compact-query', {'op': 'encode_event', 'profile': '0.5', 'direction': 'client',
            'value': tag(call(desc, 'legacy', 4, {1: 'kitchen-1', 2: 30}, [1]))}, False)

    # Use all event kinds from real positive transcripts as exact wire fixtures.
    seen = set()
    for example_name, request in examples.items():
        for index, item in enumerate(request['steps']):
            value = item['event']
            # Keep tagged diagnostics as the source for CLI tests; recover from
            # the matching concrete transcript without implementing a decoder.
            concrete = example_steps[example_name][index]['event']
            wire = pack(concrete).hex()
            if wire in seen: continue
            seen.add(wire)
            events.append({'id': f'{example_name}/{index:02d}', 'direction': item['direction'], 'value': value, 'hex': wire})
    for entry in events:
        for direction in [entry['direction'], 'server' if entry['direction'] == 'client' else 'client']:
            command('event/' + entry['id'] + '/' + direction,
                    {'op': 'decode_event', 'profile': '0.6', 'direction': direction, 'hex': entry['hex']},
                    direction == entry['direction'], **({'value': entry['value']} if direction == entry['direction'] else {}))
    for op, direction in [(2, 'client'), (3, 'client'), (4, 'client'), (5, 'client'), (23, 'server'), (24, 'server'), (25, 'server'),
                          (26, 'server'), (27, 'server'), (28, 'server'), (34, 'client'), (35, 'client')]:
        command(f'legacy/reject-op-{op}', {'op': 'encode_event', 'profile': '0.5', 'direction': direction, 'value': tag(event(op, 'r', 0))}, False)
    for label, value, direction in [
        ('discover-extra-key', event(2, 'r', 0, **{'19': desc}), 'client'),
        ('discover-short-hash', event(2, 'r', 0, **{'24': bytes(31)}), 'client'),
        ('connect-missing-hash', event(5, 'r', 0), 'client'),
        ('connect-short-hash', event(5, 'r', 0, **{'24': bytes(31)}), 'client'),
        ('connect-string-hash', event(5, 'r', 0, **{'24': fingerprint(desc).hex()}), 'client'),
        ('connect-extra-descriptor', event(5, 'r', 0, **{'24': fingerprint(desc), '19': desc}), 'client'),
        ('connected-missing-hash', event(28, 'r', 0), 'server'),
        ('connected-wrong-seq', event(28, 'r', 1, **{'24': fingerprint(desc)}), 'server'),
        ('auth-wrong-seq', event(3, 'r', 0, **{'20': token()}), 'client'),
        ('ack-extra-data', event(26, 'r', 1, **{'23': 1, '9': None}), 'server'),
        ('nack-without-error', event(27, 'r', 1, **{'23': 1}), 'server'),
        ('input-with-streamref', event(34, 'r', 1, **{'23': 1, '9': stream()}), 'client'),
    ]:
        command('event/invalid-' + label, {'op': 'encode_event', 'profile': '0.6', 'direction': direction, 'value': tag(value)}, False)
    return desc, {'format': 'lita-sdk-conformance/0.6', 'now': NOW,
                  'keys': KEYS, 'descriptor': tag(desc), 'contract': fingerprint(desc).hex(),
                  'events': events, 'commands': commands, 'examples': examples}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    desc, corpus = build()
    exported = {'format': 'lita-discovery-descriptor/0.6', 'contract': fingerprint(desc).hex(), 'descriptor': tag(desc)}
    outputs = {HERE / 'v06_cases.json': corpus, ROOT / 'libs/contracts/pizza-session.json': exported}
    for path, value in outputs.items():
        data = (json.dumps(value, ensure_ascii=True, separators=(',', ':')) + '\n').encode()
        if args.check:
            if not path.exists() or path.read_bytes() != data: raise SystemExit(f'Stale generated file: {path}')
        else: path.write_bytes(data)
    print(json.dumps({'checked': args.check, 'events': len(corpus['events']), 'commands': len(corpus['commands']),
                      'examples': len(corpus['examples']), 'contract': corpus['contract']}))


if __name__ == '__main__':
    main()

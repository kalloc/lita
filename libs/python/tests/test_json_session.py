import json
import struct
import unittest

import lita
from lita.interop import dispatch, to_tag
from test_protocol_v06 import KEYS, complete, descriptor, event, token


def document(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def named_query(selection, method='get', args=None):
    return {'op': 1, 'requestId': 'operation', 'seq': 0,
            'select': {'format': 1, 'branches': [{'api': 'Demo', 'method': method,
                       'args': {'id': 'a'} if args is None else args, 'select': selection}]}}


def scalar_descriptor():
    value = descriptor()
    names = ['signed', 'unsigned', 'ratio', 'amount', 'blob', 'small', 'kind']
    types = ['i64', 'u64', 'f64', 'decimal', 'bytes', 'i32', 'State']
    value[2].append({1: 4, 2: 'Scalars', 3: [{1: index, 2: name, 3: type_}
                                          for index, (name, type_) in enumerate(zip(names, types), 1)]})
    value[3][0][3].append({1: 6, 2: 'scalars', 3: 1, 4: 1, 5: [], 6: 'Scalars'})
    value[7] = [{1: 1, 2: 'State', 3: [{1: 7, 2: 'ready'}, {1: 100, 2: 'pending'}]}]
    return value


class JSONSessionTests(unittest.TestCase):
    def ready(self, value=None, side='server', required=False):
        model = lita.Descriptor(value if value is not None else descriptor(required=required))
        session = lita.JSONSession(model, keys=KEYS if side == 'server' else (), side=side, clock=lambda: 100)
        session.bind_contract('control', model.contract, model.contract)
        return session, model

    def start(self, session, selection, method='get', args=None):
        query = session.decode('client', document(named_query(selection, method, args)))
        session.encode('server', event(16, 0, {6: [1], 7: 0}))
        return query

    def test_native_order_and_json_canonical_order_are_independent(self):
        sender, _ = self.ready()
        receiver, _ = self.ready(side='client')
        query = lita.session_query('operation', [lita.branch(1, 1, {1: 'a'}, [100, 1])])
        encoded = sender.encode('client', query)
        named = json.loads(encoded)
        self.assertEqual(list(named['select']['branches'][0]['select']), ['value', 'id'])
        restored = receiver.decode('client', encoded)
        self.assertEqual(restored[4][3][0][4], [1, 100])
        for native in [event(16, 0, {6: [1], 7: 0}), event(17, 1, {8: 1, 9: {1: 9, 2: 'a'}}), complete(2)]:
            raw = sender.encode('server', native)
            decoded = receiver.decode('server', raw)
            if native[1] == 17:
                self.assertEqual(json.loads(raw)['data'], {'value': 9, 'id': 'a'})
                self.assertEqual(decoded[9], {1: 'a', 2: 9})
        self.assertEqual(sender.finish(), 'ready')
        self.assertEqual(receiver.finish(), 'ready')

    def test_aliases_are_remembered_for_both_response_directions(self):
        selected = {'z': {'field': 'value'}, 'again': {'field': 'id'}, 'a': {'field': 'id'}}
        for encode in (True, False):
            session, _ = self.ready()
            query = self.start(session, selected)
            self.assertEqual(query[4][3][0][4], [1, 1, 100])
            native = event(17, 1, {8: 1, 9: {1: 'a', 2: 'b', 3: 17}})
            named = {'op': 17, 'requestId': 'operation', 'seq': 1, 'branchId': 1,
                     'data': {'z': 17, 'again': 'b', 'a': 'a'}}
            if encode:
                self.assertEqual(json.loads(session.encode('server', native)), named)
            else:
                self.assertEqual(session.decode('server', document(named)), native)
            session.encode('server', complete(2))
            session.finish()

    def test_unicode_scalar_order_and_proto_are_ordinary_aliases(self):
        session, _ = self.ready()
        query = self.start(session, {'\U00010000': {'field': 'id'}, '\ue000': {'field': 'value'},
                                     '__proto__': {'field': 'id'}})
        self.assertEqual(query[4][3][0][4], [1, 100, 1])
        raw = session.encode('server', event(17, 1, {8: 1, 9: {1: 'p', 2: 8, 3: 'u'}}))
        self.assertEqual(json.loads(raw)['data'], {'__proto__': 'p', '\ue000': 8, '\U00010000': 'u'})

    def test_ambiguous_native_selection_and_unknown_json_fields_fail(self):
        session, _ = self.ready()
        with self.assertRaises(lita.LitaError):
            session.encode('client', lita.session_query('operation', [lita.branch(1, 1, {1: 'a'}, [1, 1])]))
        self.assertEqual(session.state, 'failed')
        for selection in [{'': {'field': 'id'}}, {'id': {'select': {}}}, {'detail': True},
                          {'unknown': True}, {'id': {'field': 'id', 'extra': True}}, {'id': False}]:
            session, _ = self.ready()
            with self.subTest(selection=selection), self.assertRaises((lita.LitaError, ValueError)):
                session.decode('client', document(named_query(selection)))
            self.assertEqual(session.state, 'failed')

    def test_nested_alias_and_nullable_model(self):
        session, _ = self.ready()
        self.start(session, {'details': {'field': 'detail', 'select': {'caption': {'field': 'label'}}}})
        raw = session.encode('server', event(17, 1, {8: 1, 9: {1: {1: None}}}))
        self.assertEqual(json.loads(raw)['data'], {'details': {'caption': None}})

    def test_union_variants_and_nested_projection(self):
        for selected, value, expected in [
            ({'count': True}, {1: 2, 2: 19}, {'variant': 'count', 'value': 19}),
            ({'item': {'select': {'ident': {'field': 'id'}}}}, {1: 1, 2: {1: 'a'}},
             {'variant': 'item', 'value': {'ident': 'a'}}),
        ]:
            session, _ = self.ready()
            self.start(session, selected, 'lookup', {})
            raw = session.encode('server', event(17, 1, {8: 1, 9: value}))
            self.assertEqual(json.loads(raw)['data'], expected)
        session, _ = self.ready()
        with self.assertRaises(lita.LitaError):
            self.start(session, {'other': {'field': 'count'}}, 'lookup', {})

    def test_exact_scalar_roundtrip_and_negative_zero(self):
        native_values = [lita.I64(-(1 << 63)), lita.U64((1 << 64) - 1), -0.0,
                         lita.Decimal(-3, 250), b'\x00\xff', -2147483648, 7]
        sender, _ = self.ready(scalar_descriptor())
        receiver, _ = self.ready(scalar_descriptor(), side='client')
        query = lita.session_query('operation', [lita.branch(1, 6, {}, list(range(1, 8)))])
        receiver.decode('client', sender.encode('client', query))
        receiver.decode('server', sender.encode('server', event(16, 0, {6: [1], 7: 0})))
        raw = sender.encode('server', event(17, 1, {8: 1, 9: dict(enumerate(native_values, 1))}))
        expected = {'signed': '-9223372036854775808', 'unsigned': '18446744073709551615',
                    'ratio': -0.0, 'amount': {'exponent': -3, 'coefficient': '250'},
                    'blob': 'AP8=', 'small': -2147483648, 'kind': 'ready'}
        self.assertEqual(json.loads(raw)['data'], expected)
        decoded = receiver.decode('server', raw)[9]
        by_name = dict(zip(sorted(expected), decoded.values()))
        self.assertEqual(by_name['unsigned'], lita.U64((1 << 64) - 1))
        self.assertEqual(by_name['amount'], lita.Decimal(-3, 250))
        self.assertEqual(by_name['blob'], b'\x00\xff')
        self.assertEqual(struct.pack('>d', by_name['ratio']), bytes.fromhex('8000000000000000'))

    def test_number_lexemes_depend_on_schema_position(self):
        for text, expected in [('1', 1.0), ('1e0', 1.0), ('-0', -0.0), ('-0.0', -0.0)]:
            session, _ = self.ready(scalar_descriptor())
            self.start(session, {'ratio': True}, 'scalars', {})
            value = session.decode('server', '{"op":17,"requestId":"operation","seq":1,"branchId":1,"data":{"ratio":' + text + '}}')[9][1]
            self.assertIs(type(value), float)
            self.assertEqual(struct.pack('>d', value), struct.pack('>d', expected))
        invalid = [('signed', '1'), ('signed', '"01"'), ('signed', '"-0"'), ('unsigned', '"-1"'),
                   ('small', '1.0'), ('small', '1e0'), ('small', '-0'), ('ratio', '1e999'),
                   ('ratio', '"1.0"'), ('blob', '"AB=="'), ('blob', '"AP8"'),
                   ('amount', '{"exponent":-3.0,"coefficient":"250"}'), ('kind', '7')]
        for name, text in invalid:
            session, _ = self.ready(scalar_descriptor())
            self.start(session, {name: True}, 'scalars', {})
            with self.subTest(name=name, text=text), self.assertRaises(lita.LitaError):
                session.decode('server', '{"op":17,"requestId":"operation","seq":1,"branchId":1,"data":{"' + name + '":' + text + '}}')
            self.assertEqual(session.state, 'failed')

    def test_stream_plan_survives_input_half_close(self):
        session, _ = self.ready(descriptor(anonymous=('writer',)))
        request = {'op': 4, 'requestId': 'operation', 'seq': 0, 'ackMode': 'none',
                   'select': {'format': 1, 'branches': [{'api': 'Demo', 'method': 'put_many', 'args': {},
                               'select': {'ident': {'field': 'id'}}}]}}
        session.decode('client', document(request))
        session.encode('server', event(16, 0, {6: [1], 7: 0}))
        ref = json.loads(session.encode('server', event(17, 1, {8: 1, 9: lita.StreamRef(7, 1, 0)})))
        self.assertEqual(ref['data'], {'streamId': 7, 'mode': 'open', 'order': 'source'})
        decoded = session.decode('client', '{"op":34,"requestId":"operation","seq":1,"packetId":1,"data":{"id":"a","value":3}}')
        self.assertEqual(decoded[9], {1: 'a', 2: 3})
        session.decode('client', '{"op":35,"requestId":"operation","seq":2,"lastPacketId":1}')
        item = json.loads(session.encode('server', event(19, 2, {11: 7, 12: 0, 9: {1: 'a'}})))
        self.assertEqual(item['data'], {'ident': 'a'})
        session.encode('server', event(20, 3, {11: 7, 14: 0}))
        session.encode('server', complete(4, (1, 1, 0, 0)))
        self.assertEqual(session.finish(), 'ready')

    def test_discovery_works_without_client_schema_and_preserves_hash(self):
        model = lita.Descriptor(descriptor())
        server = lita.JSONSession(model, keys=KEYS, clock=lambda: 100)
        client = lita.JSONSession(side='client', clock=lambda: 100)
        server.decode('client', client.encode('client', lita.discover('schema')))
        raw = server.encode('server', lita.discovered('schema', model))
        self.assertIsInstance(json.loads(raw)['descriptor']['models'][0], dict)
        client.decode('server', raw)
        self.assertEqual(client.descriptor.contract, model.contract)
        self.assertEqual(client.finish(), 'new')
        self.assertEqual(server.finish(), 'new')

    def test_connection_and_auth_gate_are_applied_exactly_once(self):
        model = lita.Descriptor(descriptor(required=True, anonymous=()))
        session = lita.JSONSession(model, keys=KEYS, clock=lambda: 100)
        session.encode('client', lita.connect('control', model.contract))
        session.decode('server', document({'op': 28, 'requestId': 'control', 'seq': 0, 'contract': model.contract.hex()}))
        self.assertEqual(session.state, 'negotiated')
        session.encode('client', lita.auth('control', token()))
        self.assertIsNone(session.principal)
        session.encode('server', lita.authenticated('control', session.pending_principal))
        self.assertEqual((session.state, session.subject, session.roles), ('ready', 'user-1', ('writer',)))
        self.assertEqual(session.finish(), 'ready')
        with self.assertRaises(lita.LitaError): session.finish()
        self.assertEqual(session.state, 'failed')
        for bound in (False, True):
            denied = lita.JSONSession(model, keys=KEYS, clock=lambda: 100)
            if bound: denied.bind_contract('control', model.contract, model.contract)
            with self.assertRaises(lita.LitaError): denied.decode('client', document(named_query({'id': True})))
            self.assertEqual(denied.state, 'failed')

    def test_parser_rejects_duplicates_invalid_utf8_and_integer_lexemes(self):
        examples = [b'{"op":2,"op":2,"requestId":"schema","seq":0}',
                    b'{"op":2,"requestId":"schema","seq":0,"\\u0073eq":0}',
                    b'{"op":2,"requestId":"\\ud800","seq":0}', b'\xef\xbb\xbf{}', b'\xff',
                    b'{"op":2,"requestId":"schema","seq":0}{}',
                    b'{"op":2.0,"requestId":"schema","seq":0}',
                    b'{"op":2,"requestId":"schema","seq":-0}',
                    b'{"op":2,"requestId":"schema","seq":0,"1":2}',
                    b'{"op":2,"requestId":"schema","seq":0,"meta":{"extra":1}}',
                    b'{"op":2,"requestId":"schema","seq":NaN}',
                    b'{"op":2,"requestId":"schema","seq":0,"meta":' + b'[' * 129 + b']' * 129 + b'}']
        for raw in examples:
            session = lita.JSONSession(side='client')
            with self.subTest(raw=raw[:90]), self.assertRaises((lita.LitaError, UnicodeError, ValueError)):
                session.decode('client', raw)
            self.assertEqual(session.state, 'failed')
            with self.assertRaises(lita.LitaError): session.encode('client', lita.discover('other'))
            with self.assertRaises(lita.LitaError): session.finish()

    def test_native_serialization_and_mapping_failures_are_sticky(self):
        for event_ in [lita.discover('schema') | {255: {1: 'no-name'}}, {1: 2, 2: 'schema', 3: 0, 255: object()}]:
            session = lita.JSONSession(side='client')
            with self.assertRaises((lita.LitaError, TypeError)): session.encode('client', event_)
            self.assertEqual(session.state, 'failed')
            with self.assertRaises(lita.LitaError): session.finish()

    def test_line_decoder_handles_every_utf8_split_and_directional_finish(self):
        encoder, _ = self.ready()
        query = lita.session_query('operation', [lita.branch(1, 1, {1: 'схема'}, [1])])
        first = encoder.encode_line('client', query)
        responses = [event(16, 0, {6: [1], 7: 0}), event(17, 1, {8: 1, 9: {1: 'схема'}}), complete(2)]
        second = b''.join(encoder.encode_line('server', item) for item in responses)
        for cut in range(len(first) + 1):
            session, _ = self.ready(side='client')
            incoming = lita.JSONLineDecoder(session, 'client')
            events = incoming.feed(first[:cut]) + incoming.feed(first[cut:])
            self.assertEqual(events, [query])
            incoming.finish()
            outgoing = lita.JSONLineDecoder(session, 'server')
            restored = []
            for byte in second: restored.extend(outgoing.feed(bytes([byte])))
            self.assertEqual(restored, responses)
            outgoing.finish()
            self.assertEqual(session.finish(), 'ready')

    def test_line_decoder_errors_poison_logical_session(self):
        for raw in [b'\n', b' \t\n', b'{}\r\n', b'\xff\n', b'{"op":2,"requestId":"s","seq":0}']:
            session = lita.JSONSession(side='client')
            decoder = lita.JSONLineDecoder(session, 'client')
            with self.subTest(raw=raw), self.assertRaises((lita.LitaError, UnicodeError)):
                decoder.feed(raw)
                decoder.finish()
            self.assertEqual(session.state, 'failed')
            with self.assertRaises(lita.LitaError): decoder.feed(b'')

    def test_cli_mixed_named_documents_events_and_chunk_streams(self):
        model = lita.Descriptor(descriptor())
        result = dispatch({'op': 'json_session', 'side': 'client', 'now': 100, 'steps': [
            {'direction': 'client', 'json_chunks': [b'{"op":2,"requestId":"schema","seq":0}\n'.hex()]},
            {'direction': 'server', 'event': to_tag(lita.discovered('schema', model)), 'line': True}]})
        self.assertEqual(result['state'], 'new')
        self.assertEqual(result['steps'][0]['events'], [to_tag(lita.discover('schema'))])
        self.assertTrue(result['steps'][1]['json'].endswith('\n'))


if __name__ == '__main__':
    unittest.main()

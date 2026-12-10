import base64
import hashlib
import hmac
import json
import unittest

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

import lita


SECRET = bytes(range(32))
ED = Ed25519PrivateKey.from_private_bytes(bytes(reversed(range(32))))
KEYS = [lita.TrustedKey("hmac", "HS256", SECRET),
        lita.TrustedKey("ed", "Ed25519", ED.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw))]


def descriptor(required=False, enabled=True, anonymous=("reader",)):
    field = lambda id_, name, type_: {1: id_, 2: name, 3: type_}
    methods = [
        {1: 1, 2: "get", 3: 1, 4: 1, 5: [field(1, "id", "string")], 6: "Item?"},
        {1: 2, 2: "put_many", 3: 2, 4: 1, 5: [], 6: "stream<Item,open>", 7: "stream<Input,finite>"},
        {1: 3, 2: "put", 3: 2, 4: 1, 5: [], 6: "Item", 7: "Input"},
        {1: 4, 2: "ingest", 3: 2, 4: 1, 5: [], 6: "void", 7: "stream<Input,open>"},
        {1: 5, 2: "lookup", 3: 1, 4: 1, 5: [], 6: "Lookup"},
    ]
    return {1: 1, 2: [
        {1: 1, 2: "Item", 3: [field(1, "id", "string"), field(100, "value", "i32"), field(101, "detail", "Detail?")]},
        {1: 2, 2: "Detail", 3: [field(1, "label", "string?")]},
        {1: 3, 2: "Input", 3: [field(1, "id", "string"), field(2, "value", "i32")]},
    ], 3: [{1: 1, 2: "Demo", 3: methods}], 4: [
        {1: "reader", 2: [{1: 0, 2: [1]}]},
        {1: "writer", 2: [{1: 0, 2: [0]}]},
        {1: "ingest", 2: [{1: 1, 2: [2]}]},
    ], 5: {1: required, 2: "issuer" if enabled else "", 3: "lita:test" if enabled else "",
           4: ["HS256", "Ed25519"] if enabled else [], 5: list(anonymous), 6: "lita+jwt"},
        6: [{1: 1, 2: "Lookup", 3: [field(1, "item", "Item"), field(2, "count", "i32")]}]}


def token(roles=("writer",), alg="HS256", claims=None, header=None, raw_claims=None):
    data = {"iss": "issuer", "aud": "lita:test", "sub": "user-1", "iat": 90, "exp": 200, "roles": list(roles)}
    data.update(claims or {})
    protected = {"alg": alg, "kid": "hmac" if alg == "HS256" else "ed", "typ": "lita+jwt"}
    protected.update(header or {})
    encode = lambda value: base64.urlsafe_b64encode(value).rstrip(b"=")
    payload = raw_claims if raw_claims is not None else json.dumps(data, separators=(",", ":")).encode()
    body = encode(json.dumps(protected, separators=(",", ":")).encode()) + b"." + encode(payload)
    signature = hmac.new(SECRET, body, hashlib.sha256).digest() if alg == "HS256" else ED.sign(body)
    return (body + b"." + encode(signature)).decode()


def event(op, seq, fields=None, request_id="operation"):
    return {1: op, 2: request_id, 3: seq, **(fields or {})}


def complete(seq, streams=(0, 0, 0, 0)):
    return event(21, seq, {14: 0, 15: 0, 16: {1: {1: 1, 2: 1, 3: 0, 4: 0}, 2: dict(enumerate(streams, 1))}})


class ProtocolTests(unittest.TestCase):
    def ready(self, roles=None, **options):
        model = lita.Descriptor(descriptor(**options))
        session = lita.ProtocolSession(model, keys=KEYS, clock=lambda: 100)
        session.accept("client", lita.connect("control", model.contract))
        session.accept("server", lita.connected("control", model.contract))
        if roles is not None:
            session.accept("client", lita.auth("control", token(roles)))
            session.accept("server", lita.authenticated("control", lita.Principal("user-1", tuple(roles), 200)))
        return session, model

    def test_profile_and_public_helpers(self):
        self.assertEqual(lita.prefix("0.6"), b"LITA\x00\x06\x01\x00")
        self.assertEqual(lita.subprotocol("0.6"), "lita.v0.6.msgpack")
        with self.assertRaises(lita.LitaError):
            lita.Operation("0.6")
        value = lita.discover("control")
        decoder = lita.FrameDecoder("0.6", "client")
        decoded = []
        for byte in lita.encode_frames([value], "0.6", "client"):
            decoded.extend(decoder.feed(bytes([byte])))
        decoder.finish()
        self.assertEqual(decoded, [value])
        with self.assertRaises(lita.LitaError):
            lita.encode_event(value)

    def test_descriptor_ownership_and_fingerprint(self):
        original = descriptor()
        model = lita.Descriptor(original)
        original[2][0][2] = "Changed"
        exposed = model.document
        exposed[2][0][2] = "AlsoChanged"
        self.assertEqual(model.document[2][0][2], "Item")
        self.assertEqual(model.contract, hashlib.sha256(lita.encode(model.document)).digest())

    def test_negotiation_required_and_ids_cannot_be_reused(self):
        session, model = self.ready()
        query = lita.query("operation", model.contract, [lita.branch(1, 1, {1: "a"}, [1, 100])])
        fresh = lita.ProtocolSession(model, keys=KEYS, clock=lambda: 100)
        with self.assertRaises(lita.LitaError):
            fresh.accept("client", query)
        session.accept("client", query)
        session.accept("server", event(16, 0, {6: [1], 7: 0}))
        session.accept("server", event(17, 1, {8: 1, 9: {1: "a", 2: 3}}))
        session.accept("server", complete(2))
        self.assertEqual(session.active_operations, 0)
        with self.assertRaises(lita.LitaError):
            session.accept("client", query)

    def test_optional_auth_and_explicit_empty_anonymous_permissions(self):
        session, model = self.ready(enabled=False, anonymous=())
        self.assertEqual(session.state, "ready")
        self.assertIsNone(session.subject)
        with self.assertRaises(lita.LitaError):
            session.accept("client", lita.query("operation", model.contract, [lita.branch(1, 1, {1: "a"}, [1])]))
        session, _ = self.ready(enabled=False)
        with self.assertRaises(lita.LitaError):
            session.accept("client", lita.auth("control", token()))

    def test_required_auth_and_verified_principal_match(self):
        session, model = self.ready(required=True, anonymous=())
        self.assertEqual(session.state, "negotiated")
        session.accept("client", lita.auth("control", token()))
        with self.assertRaises(lita.LitaError):
            session.accept("server", lita.authenticated("control", lita.Principal("another", ("writer",), 200)))
        self.assertEqual(session.state, "failed")

    def test_required_ack_gap_and_suppressed_output(self):
        session, model = self.ready(roles=("ingest",))
        session.accept("client", lita.update("operation", model.contract, lita.branch(1, 2, {}, []), ack_mode=2))
        session.accept("server", event(16, 0, {6: [1], 7: 0}))
        session.accept("server", event(17, 1, {8: 1, 9: None}))
        session.accept("client", lita.input_packet("operation", 1, 3, {1: "a", 2: 5}))
        session.accept("server", lita.nack("operation", 2, 1, {1: "MISSING", 2: "packet missing"}))
        session.accept("server", lita.nack("operation", 3, 2, {1: "MISSING", 2: "packet missing"}))
        session.accept("server", lita.ack("operation", 4, 3))
        session.accept("client", lita.input_end("operation", 2, 3))
        session.accept("server", complete(5))
        self.assertEqual(session.finish(), "ready")

    def test_unary_input_is_packet_zero(self):
        session, model = self.ready(roles=("writer",))
        session.accept("client", lita.update("operation", model.contract, lita.branch(1, 3, {}, [1, 100]),
                                             ack_mode=2, data={1: "a", 2: 5}))
        session.accept("server", event(16, 0, {6: [1], 7: 0}))
        session.accept("server", lita.ack("operation", 1, 0))
        session.accept("server", event(17, 2, {8: 1, 9: {1: "a", 2: 5}}))
        session.accept("server", complete(3))
        session.finish()

    def test_input_halfclose_keeps_output_active(self):
        session, model = self.ready(roles=("writer",))
        session.accept("client", lita.update("operation", model.contract, lita.branch(1, 2, {}, [1, 100])))
        session.accept("server", event(16, 0, {6: [1], 7: 0}))
        session.accept("server", event(17, 1, {8: 1, 9: lita.StreamRef(7, 1)}))
        session.accept("client", lita.input_end("operation", 1, 0))
        session.accept("server", event(19, 2, {11: 7, 12: 0, 9: {1: "a", 2: 5}}))
        session.accept("server", event(20, 3, {11: 7, 14: 0}))
        session.accept("server", complete(4, (1, 1, 0, 0)))
        session.finish()

    def test_missing_required_ack_prevents_completion(self):
        session, model = self.ready(roles=("writer",))
        session.accept("client", lita.update("operation", model.contract, lita.branch(1, 3, {}, []),
                                             ack_mode=2, data={1: "a", 2: 5}))
        session.accept("server", event(16, 0, {6: [1], 7: 0}))
        session.accept("server", event(17, 1, {8: 1, 9: None}))
        with self.assertRaises(lita.LitaError):
            session.accept("server", complete(2))

    def test_anonymous_writer_can_have_silent_application_reply(self):
        session, model = self.ready(enabled=False, anonymous=("ingest",))
        session.accept("client", lita.update("operation", model.contract, lita.branch(1, 4, {}, [])))
        session.accept("server", event(16, 0, {6: [1], 7: 0}))
        session.accept("server", event(17, 1, {8: 1, 9: None}))
        session.accept("client", lita.input_packet("operation", 1, 1, {1: "a", 2: 5}))
        session.accept("client", lita.input_end("operation", 2, 1))
        session.accept("server", complete(2))
        session.finish()

    def test_named_union_scalar_variant_and_unknown_variant(self):
        for variant_id in (2, 3):
            session, model = self.ready()
            session.accept("client", lita.query("operation", model.contract, [lita.branch(1, 5, {}, [2])]))
            session.accept("server", event(16, 0, {6: [1], 7: 0}))
            result = event(17, 1, {8: 1, 9: lita.variant(variant_id, 42)})
            if variant_id == 2:
                session.accept("server", result)
                session.accept("server", complete(2))
                session.finish()
            else:
                with self.assertRaises(lita.LitaError):
                    session.accept("server", result)

    def test_active_operation_limit_and_finish(self):
        session, model = self.ready()
        for index in range(64):
            session.accept("client", lita.query(f"op-{index}", model.contract, [lita.branch(1, 1, {1: "a"}, [1])]))
        with self.assertRaises(lita.LitaError):
            session.accept("client", lita.query("overflow", model.contract, [lita.branch(1, 1, {1: "a"}, [1])]))
        with self.assertRaises(lita.LitaError):
            session.finish()

    def test_descriptor_rejects_nested_input_streams_and_missing_fields(self):
        value = descriptor()
        value[2][2][3][1][3] = "stream<Item,open>"
        with self.assertRaises(lita.LitaError):
            lita.Descriptor(value)
        session, model = self.ready(roles=("writer",))
        with self.assertRaises(lita.LitaError):
            session.accept("client", lita.update("operation", model.contract, lita.branch(1, 3, {}, []), data={1: "a"}))


class NegotiationTests(unittest.TestCase):
    def fresh(self, side="server", **options):
        model = lita.Descriptor(descriptor(**options))
        return lita.ProtocolSession(model, keys=KEYS, side=side, clock=lambda: 100), model

    def read(self, request_id="operation"):
        return lita.session_query(request_id, [lita.branch(1, 1, {1: "a"}, [1])])

    def finish_read(self, session):
        session.accept("server", event(16, 0, {6: [1], 7: 0}))
        session.accept("server", event(17, 1, {8: 1, 9: {1: "a"}}))
        session.accept("server", complete(2))

    def test_cold_discovery_then_explicit_connection_on_both_sides(self):
        server, model = self.fresh()
        client = lita.ProtocolSession(side="client", clock=lambda: 100)
        for direction, message in [("client", lita.discover("schema", model.contract)),
                                   ("server", lita.discovered("schema", model))]:
            server.accept(direction, message)
            client.accept(direction, message)
        for session in [client, server]:
            self.assertEqual(session.state, "new")
            self.assertEqual(session.roles, ())
        self.assertEqual(client.descriptor.contract, model.contract)
        for direction, message in [("client", lita.connect("control", model.contract)),
                                   ("server", lita.connected("control", model.contract))]:
            server.accept(direction, message)
            client.accept(direction, message)
        for session in [client, server]:
            session.accept("client", self.read())
            self.finish_read(session)
            self.assertEqual(session.finish(), "ready")

    def test_metadata_only_discovery_can_finish_without_connecting(self):
        server, model = self.fresh()
        client = lita.ProtocolSession(side="client", clock=lambda: 100)
        for session in [server, client]:
            session.accept("client", lita.discover("schema"))
            session.accept("server", lita.discovered("schema", model))
            self.assertEqual(session.finish(), "new")
            self.assertEqual(session.roles, ())
        empty, _ = self.fresh()
        with self.assertRaises(lita.LitaError):
            empty.finish()

    def test_no_application_access_before_connection_acknowledgment(self):
        for phase in ["new", "discovered", "connecting"]:
            with self.subTest(phase=phase):
                session, model = self.fresh()
                if phase == "discovered":
                    session.accept("client", lita.discover("schema"))
                    session.accept("server", lita.discovered("schema", model))
                elif phase == "connecting":
                    session.accept("client", lita.connect("control", model.contract))
                with self.assertRaisesRegex(lita.LitaError, "negotiation"):
                    session.accept("client", self.read())
                self.assertEqual(session.state, "failed")

    def test_cached_descriptor_and_connection_bytes_are_owned(self):
        session, model = self.fresh(side="client")
        digest = model.contract
        model.auth[5].clear()
        model.contract = bytes(32)
        requested = bytearray(digest)
        session.accept("client", {1: 5, 2: "control", 3: 0, 24: memoryview(requested)})
        requested[:] = bytes(32)
        session.accept("server", lita.connected("control", digest))
        exposed = session.descriptor
        exposed.auth[5].clear()
        exposed.contract = bytes(32)
        self.assertEqual(session.descriptor.contract, digest)
        self.assertEqual(session.roles, ("reader",))
        request = self.read()
        session.accept("client", request)
        self.assertNotIn(2, request[4])
        request[4][3][0][4].append(100)
        self.finish_read(session)
        session.finish()

    def test_missing_stale_or_mismatched_cached_contract_is_rejected(self):
        model = lita.Descriptor(descriptor())
        for side in ["client", "server"]:
            with self.subTest(side=side):
                session, _ = self.fresh(side=side)
                with self.assertRaisesRegex(lita.LitaError, "fingerprint"):
                    session.accept("client", lita.connect("control", bytes(32)))
                session, _ = self.fresh(side=side)
                session.accept("client", lita.connect("control", model.contract))
                with self.assertRaisesRegex(lita.LitaError, "fingerprint"):
                    session.accept("server", lita.connected("control", bytes(32)))
        client = lita.ProtocolSession(side="client")
        with self.assertRaisesRegex(lita.LitaError, "local descriptor"):
            client.accept("client", lita.connect("control", model.contract))

    def test_transport_binding_keeps_authentication_gate_and_is_not_reusable(self):
        session, model = self.fresh(required=True, anonymous=())
        self.assertEqual(session.bind_contract("control", model.contract, model.contract), "negotiated")
        session.accept("client", lita.auth("control", token()))
        session.accept("server", lita.authenticated("control", session.pending_principal))
        self.assertEqual(session.state, "ready")
        with self.assertRaises(lita.LitaError):
            session.bind_contract("other", model.contract, model.contract)
        self.assertEqual(session.state, "failed")
        for requested, accepted in [(bytes(32), model.contract), (model.contract, bytes(32)), (32, model.contract)]:
            session, _ = self.fresh()
            with self.assertRaises(lita.LitaError):
                session.bind_contract("control", requested, accepted)
            self.assertEqual(session.state, "failed")

    def test_compact_builders_preserve_legacy_contract_validation(self):
        session, model = self.fresh()
        session.bind_contract("control", model.contract, model.contract)
        request = self.read()
        self.assertNotIn(2, request[4])
        self.assertEqual(lita.decode_event(lita.encode_event(request, "0.6"), "0.6"), request)
        with self.assertRaises(lita.LitaError):
            lita.encode_event(request, "0.5")
        explicit = lita.query("operation", model.contract, request[4][3])
        session.accept("client", explicit)
        self.finish_read(session)
        session.finish()
        bad, _ = self.fresh()
        bad.bind_contract("control", model.contract, model.contract)
        with self.assertRaisesRegex(lita.LitaError, "fingerprint"):
            bad.accept("client", lita.query("operation", bytes(32), request[4][3]))
        update = lita.session_update("write", lita.branch(1, 3, {}, []), data={1: "a", 2: 5})
        self.assertNotIn(2, update[4])
        writer, write_model = self.fresh(enabled=False, anonymous=("writer",))
        writer.bind_contract("control", write_model.contract, write_model.contract)
        writer.accept("client", update)
        self.assertEqual(writer.active_operations, 1)

    def test_post_connection_discovery_keeps_live_operation_and_pinned_policy(self):
        client, model = self.fresh(side="client")
        client.bind_contract("control", model.contract, model.contract)
        client.accept("client", self.read())
        other = lita.Descriptor(descriptor(anonymous=("writer",)))
        client.accept("client", lita.discover("metadata", other.contract))
        self.assertEqual(client.state, "ready")
        self.finish_read(client)
        client.accept("server", lita.discovered("metadata", other))
        self.assertEqual(client.descriptor.contract, model.contract)
        self.assertEqual(client.roles, ("reader",))
        self.assertIsNone(client.principal)
        client.finish()

    def test_discovery_validates_requested_hash_and_server_policy(self):
        for side in ["client", "server"]:
            session, model = self.fresh(side=side)
            session.accept("client", lita.discover("schema", model.contract))
            reply = lita.discovered("schema", model)
            reply[24] = bytes(32)
            with self.assertRaisesRegex(lita.LitaError, "fingerprint"):
                session.accept("server", reply)
        client, model = self.fresh(side="client")
        other = lita.Descriptor(descriptor(anonymous=("writer",)))
        client.accept("client", lita.discover("schema", other.contract))
        with self.assertRaisesRegex(lita.LitaError, "requested contract"):
            client.accept("server", lita.discovered("schema", model))
        server, _ = self.fresh()
        server.accept("client", lita.discover("schema"))
        with self.assertRaisesRegex(lita.LitaError, "configured descriptor"):
            server.accept("server", lita.discovered("schema", other))

    def test_pending_discovery_blocks_auth_binding_and_finish(self):
        for action in ["auth", "connect", "header", "finish"]:
            with self.subTest(action=action):
                session, model = self.fresh()
                if action in ("auth", "finish"):
                    session.bind_contract("control", model.contract, model.contract)
                session.accept("client", lita.discover("schema"))
                with self.assertRaises(lita.LitaError):
                    if action == "auth":
                        session.accept("client", lita.auth("control", token()))
                    elif action == "connect":
                        session.accept("client", lita.connect("control", model.contract))
                    elif action == "header":
                        session.bind_contract("control", model.contract, model.contract)
                    else:
                        session.finish()

    def test_discovery_ids_do_not_overlap_connection_or_data_ids(self):
        for target in ["discovery", "connect", "query"]:
            session, model = self.fresh()
            session.accept("client", lita.discover("schema"))
            session.accept("server", lita.discovered("schema", model))
            if target == "query":
                session.bind_contract("control", model.contract, model.contract)
            with self.assertRaises(lita.LitaError):
                if target == "discovery":
                    session.accept("client", lita.discover("schema"))
                elif target == "connect":
                    session.accept("client", lita.connect("schema", model.contract))
                else:
                    session.accept("client", self.read("schema"))
        session, model = self.fresh()
        session.bind_contract("control", model.contract, model.contract)
        session.accept("client", self.read())
        self.finish_read(session)
        with self.assertRaises(lita.LitaError):
            session.accept("client", lita.discover("operation"))
        session, model = self.fresh()
        session.bind_contract("control", model.contract, model.contract)
        with self.assertRaises(lita.LitaError):
            session.accept("client", lita.discover("control"))

    def test_discovery_invocations_are_bounded_and_only_one_can_be_pending(self):
        session, model = self.fresh()
        for index in range(64):
            session.accept("client", lita.discover(f"schema-{index}"))
            session.accept("server", lita.discovered(f"schema-{index}", model))
        with self.assertRaisesRegex(lita.LitaError, "budget"):
            session.accept("client", lita.discover("overflow"))
        session, _ = self.fresh()
        session.accept("client", lita.discover("schema-1"))
        with self.assertRaises(lita.LitaError):
            session.accept("client", lita.discover("schema-2"))


class JWTTests(unittest.TestCase):
    def verifier(self):
        return lita.JWTVerifier("issuer", "lita:test", KEYS, ("reader", "writer"), clock=lambda: 100)

    def test_real_hmac_and_ed25519_signatures(self):
        for algorithm in ("HS256", "Ed25519"):
            principal = self.verifier().verify(token(alg=algorithm))
            self.assertEqual(principal, lita.Principal("user-1", ("writer",), 200))

    def test_invalid_claims_and_header(self):
        for override in [{"exp": 100}, {"iat": 101}, {"nbf": 101}, {"aud": "elsewhere"},
                         {"iss": "other"}, {"roles": ["unknown"]}, {"iat": True}, {"roles": ["writer", "writer"]}]:
            with self.subTest(claims=override), self.assertRaises(lita.LitaError):
                self.verifier().verify(token(claims=override))
        for override in [{"alg": "none"}, {"typ": "JWT"}, {"jku": "https://untrusted.invalid/keys"}, {"kid": "unknown"}]:
            with self.subTest(header=override), self.assertRaises(lita.LitaError):
                self.verifier().verify(token(header=override))

    def test_duplicate_keys_depth_and_token_not_in_errors(self):
        bad = token(raw_claims=b'{"roles":[],"roles":["writer"]}')
        with self.assertRaises(lita.LitaError) as caught:
            self.verifier().verify(bad)
        self.assertNotIn(bad, str(caught.exception))
        nested = 1
        for _ in range(18):
            nested = [nested]
        with self.assertRaises(lita.LitaError):
            self.verifier().verify(token(claims={"extra": nested}))

    def test_expiry_housekeeping_and_application_output(self):
        now = [100]
        model = lita.Descriptor(descriptor())
        session = lita.ProtocolSession(model, keys=KEYS, clock=lambda: now[0])
        for direction, value in [("client", lita.connect("control", model.contract)), ("server", lita.connected("control", model.contract)),
                                 ("client", lita.auth("control", token())),
                                 ("server", lita.authenticated("control", lita.Principal("user-1", ("writer",), 200)))]:
            session.accept(direction, value)
        session.accept("client", lita.update("operation", model.contract, lita.branch(1, 2, {}, [])))
        session.accept("server", event(16, 0, {6: [1], 7: 0}))
        now[0] = 200
        session.accept("client", lita.input_end("operation", 1, 0))
        session.accept("server", event(17, 1, {8: 1, 9: None}))
        session.accept("server", complete(2))
        with self.assertRaises(lita.LitaError):
            session.accept("client", lita.query("later", model.contract, [lita.branch(1, 1, {1: "a"}, [1])]))


if __name__ == "__main__":
    unittest.main()

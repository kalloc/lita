import math
import struct
import subprocess
import sys
import unittest
from pathlib import Path

import lita
from lita.interop import dispatch, from_tag, to_tag


def request(count=1, flow=0):
    return lita.query("req-test", bytes(range(32)), [lita.branch(1, 1, {1: "order-1"}, [lita.field(1)]) for _ in range(count)], flow)


def event(op, seq, fields=None):
    return {1: op, 2: "req-test", 3: seq, **(fields or {})}


def terminal(seq, roots=(1, 1, 0, 0), streams=(0, 0, 0, 0), status=0, reason=0):
    return event(21, seq, {14: status, 15: reason, 16: {1: dict(enumerate(roots, 1)), 2: dict(enumerate(streams, 1))}})


def active(flow=0, count=1):
    operation = lita.Operation()
    operation.accept("client", request(count, flow))
    operation.accept("server", event(16, 0, {6: list(range(1, count + 1)), 7: flow}))
    return operation


class CodecTests(unittest.TestCase):
    def assertRoundtrip(self, value):
        self.assertEqual(to_tag(lita.decode(lita.encode(value))), to_tag(value))

    def test_scalars_and_numeric_boundaries(self):
        for value in [None, False, True, 0, 1, -1, -32, -33, -128, -129, 127, 128, 255, 256,
                      -32768, -32769, 65535, 65536, -(1 << 31), (1 << 32) - 1, 1 << 32,
                      -(1 << 63), (1 << 63) - 1, (1 << 64) - 1, 0.0, -0.0, 1.0, 1.5, 1e300,
                      "", "\u041f\u0440\u0438\u0432\u0435\u0442 🍕", "\ufeffBOM", "a\x00b", b"", b"\x00\xff", [], {}, [1, None]]:
            with self.subTest(value=repr(value)):
                self.assertRoundtrip(value)

    def test_integer_and_float_types_remain_distinct(self):
        self.assertIs(type(lita.decode(lita.encode(1))), int)
        self.assertIs(type(lita.decode(lita.encode(1.0))), float)
        self.assertEqual(struct.pack(">d", lita.decode(lita.encode(-0.0))).hex(), "8000000000000000")

    def test_extensions(self):
        values = [lita.StreamRef(1), lita.StreamRef(0xFFFFFFFF, 1, 1), lita.BigInt(0), lita.BigInt(-1),
                  lita.BigInt(1 << 100), lita.BigInt(-(1 << 100)), lita.Decimal(-2, 12345),
                  lita.Decimal(10, 0), lita.I64(1), lita.I64(-(1 << 63)), lita.I64((1 << 63) - 1),
                  lita.U64(0), lita.U64((1 << 64) - 1)]
        for value in values:
            with self.subTest(value=value):
                self.assertRoundtrip(value)
                self.assertIs(type(lita.decode(lita.encode(value))), type(value))
        self.assertEqual(lita.encode(lita.StreamRef(10, 0, 1)).hex(), "c706010000000a0001")
        self.assertEqual(lita.encode(lita.BigInt(0)).hex(), "d40200")

    def test_bigint_maximum_without_global_digit_setting(self):
        value = lita.BigInt((1 << (4096 * 8)) - 1)
        self.assertRoundtrip(value)
        self.assertEqual(from_tag(to_tag(value)), value)
        self.assertRoundtrip(lita.Decimal(-(1 << 31), value.value))
        with self.assertRaises(lita.LitaError):
            lita.BigInt(1 << (4096 * 8))

    def test_sorted_maps_and_nonminimal_integer_decode(self):
        wire = lita.encode({100: "hundred", 1: "one", 3: {9: True, 2: None}})
        self.assertEqual(list(lita.decode(wire)), [1, 3, 100])
        self.assertEqual(lita.decode(bytes.fromhex("81cd0001c0")), {1: None})
        self.assertEqual(lita.encode(lita.decode(bytes.fromhex("81cd0001c0"))).hex(), "8101c0")

    def test_owned_bytes_and_input_reuse(self):
        source = bytearray(b"abc")
        first = lita.encode({1: source})
        source[:] = b"def"
        self.assertEqual(lita.decode(first), {1: b"abc"})
        wire = bytearray(first)
        decoded = lita.decode(wire)
        wire[:] = bytes(len(wire))
        lita.encode({1: b"replacement"})
        self.assertEqual(decoded, {1: b"abc"})
        self.assertIs(type(decoded[1]), bytes)

    def test_invalid_python_values(self):
        cycle = []
        cycle.append(cycle)
        values = [{"1": 1}, {0: 1}, {True: 1}, {1.0: 1}, {-1: 1}, {1 << 32: 1},
                  -(1 << 63) - 1, 1 << 64, float("nan"), float("inf"), -float("inf"),
                  "\ud800", object(), {1, 2}, cycle]
        for value in values:
            with self.subTest(kind=type(value).__name__):
                with self.assertRaises(lita.LitaError):
                    lita.encode(value)

    def test_malformed_wire(self):
        hexes = ["", "c1", "c0c0", "8100c0", "81ffc0", "81c3c0", "81a131c0", "81cb3ff0000000000000c0",
                 "8201c0cc01c0", "8201c0d10001c0", "a1ff", "a2c080", "a3eda080", "a4f4908080",
                 "ca3f800000", "cb7ff0000000000000", "cb7ff8000000000000", "c70001", "d40100",
                 "c70601000000000000", "c70601000000010200", "d40201", "d40202", "d5020000",
                 "c7040300000000", "d60400000000", "d70500000000000000", "d47f00", "d4ff00",
                 "ddffffffff", "dfffffffff", "dbffffffff", "c6ffffffff"]
        for text in hexes:
            with self.subTest(hex=text):
                with self.assertRaises(lita.LitaError):
                    lita.decode(bytes.fromhex(text))

    def test_all_truncated_prefixes(self):
        wire = lita.encode({1: "\u041f\u0440\u0438\u0432\u0435\u0442 🍕", 2: [lita.StreamRef(1), lita.Decimal(-2, 12345)], 3: bytes(range(40))})
        for size in range(len(wire)):
            with self.subTest(size=size):
                with self.assertRaises(lita.LitaError):
                    lita.decode(wire[:size])

    def test_depth_and_value_budgets(self):
        value = 0
        for _ in range(64):
            value = [value]
        self.assertRoundtrip(value)
        with self.assertRaises(lita.LitaError):
            lita.encode([value])
        with self.assertRaises(lita.LitaError):
            lita.decode(b"\x91" * 65 + b"\x00")
        self.assertRoundtrip([0] * 99999)
        with self.assertRaises(lita.LitaError):
            lita.encode([0] * 100000)
        with self.assertRaises(lita.LitaError):
            lita.decode(b"\xdd\x00\x01\x86\xa0" + b"\xc0" * 100000)

    def test_frame_size_budget(self):
        payload = b"x" * (lita.MAX_FRAME_SIZE - 5)
        wire = lita.encode(payload)
        self.assertEqual(len(wire), lita.MAX_FRAME_SIZE)
        self.assertEqual(lita.decode(wire), payload)
        with self.assertRaises(lita.LitaError):
            lita.encode(payload + b"x")
        with self.assertRaises(lita.LitaError):
            lita.decode(wire + b"x")


class EventTests(unittest.TestCase):
    def test_query_helpers_and_profiles(self):
        value = request()
        self.assertEqual(lita.decode_event(lita.encode_event(value), direction="client"), value)
        source = lita.source_query("req-test", "request A { x = Pizza.order(id: \"x\") { id }; }")
        self.assertEqual(lita.decode_event(lita.encode_event(source, "0.4"), "0.4"), source)
        with self.assertRaises(lita.LitaError):
            lita.encode_event(source)
        with self.assertRaises(lita.LitaError):
            lita.encode_event(value, "0.4")
        for profile in ["0.3", "0.6", None, 5]:
            with self.assertRaises(lita.LitaError):
                lita.prefix(profile)
        self.assertEqual(lita.prefix().hex(), "4c49544100050100")
        self.assertEqual(lita.subprotocol(), "lita.v0.5.msgpack")
        self.assertIn("version=0.5", lita.content_type())

    def test_explicit_ast_structure(self):
        duplicate = request()
        duplicate[4][3][0][4] = [1, 1, lita.field(100, [2])]
        lita.validate_event(duplicate)
        for value in [True, 0, -1, 1 << 32, {}, {1: 1, 2: []}, {1: 1, 2: [True]}]:
            modified = request()
            modified[4][3][0][4] = [value]
            with self.subTest(value=value):
                with self.assertRaises(lita.LitaError):
                    lita.encode_event(modified)

    def test_unknown_fields_directions_and_ids(self):
        for value in [event(99, 0), {**request(), 100: 1}, {**request(), 2: "bad id"},
                      {**request(), 2: "é"}, {**request(), 3: True}, {**request(), 3: 1},
                      event(16, 0, {6: [1, 3], 7: 0}), event(16, 0, {6: [True], 7: 0})]:
            with self.subTest(value=value):
                with self.assertRaises(lita.LitaError):
                    lita.encode_event(value)
        with self.assertRaises(lita.LitaError):
            lita.encode_event(request(), direction="server")

    def test_stream_references_have_only_data_placement(self):
        lita.validate_event(event(17, 1, {8: 1, 9: {1: lita.StreamRef(1)}}))
        for value in [{**request(), 255: {1: lita.StreamRef(1)}},
                      event(17, 1, {8: 1, 9: None, 255: {1: lita.StreamRef(1)}})]:
            with self.assertRaises(lita.LitaError):
                lita.validate_event(value)
        q = request()
        q[4][3][0][3][1] = lita.StreamRef(1)
        with self.assertRaises(lita.LitaError):
            lita.validate_event(q)

    def test_end_and_complete_validation(self):
        lita.validate_event(event(20, 1, {11: 1, 14: 0}))
        lita.validate_event(event(20, 1, {11: 1, 14: 2, 10: {1: "CANCELLED", 2: ""}}))
        for value in [event(20, 1, {11: 1, 14: 0, 10: {1: "ERR", 2: ""}}),
                      event(20, 1, {11: 1, 14: 2}),
                      event(20, 1, {11: 1, 14: 1, 10: {1: "CANCELLED", 2: ""}}),
                      terminal(2, roots=(2, 1, 0, 0)), terminal(2, status=3),
                      terminal(2, status=2), terminal(2, reason=2)]:
            with self.subTest(value=value):
                with self.assertRaises(lita.LitaError):
                    lita.validate_event(value)


class FramingTests(unittest.TestCase):
    def test_every_split_and_single_bytes(self):
        events = [request(), event(16, 0, {6: [1], 7: 0}), event(17, 1, {8: 1, 9: "ready"}), terminal(2)]
        wire = lita.encode_frames(events)
        for split in range(len(wire) + 1):
            decoder = lita.FrameDecoder()
            actual = decoder.feed(wire[:split]) + decoder.feed(wire[split:])
            decoder.finish()
            self.assertEqual(actual, events)
        decoder = lita.FrameDecoder()
        actual = []
        for byte in wire:
            actual.extend(decoder.feed(bytes([byte])))
        decoder.finish()
        self.assertEqual(actual, events)

    def test_immediate_delivery_of_ready_frame(self):
        first, second = request(), event(16, 0, {6: [1], 7: 0})
        decoder = lita.FrameDecoder()
        self.assertEqual(decoder.feed(lita.prefix() + lita.encode_frame(first)), [first])
        tail = lita.encode_frame(second)
        self.assertEqual(decoder.feed(tail[:-1]), [])
        self.assertEqual(decoder.feed(tail[-1:]), [second])
        decoder.finish()

    def test_prefix_only_and_closed_decoder(self):
        decoder = lita.FrameDecoder()
        self.assertEqual(decoder.feed(lita.prefix()), [])
        decoder.finish()
        with self.assertRaises(lita.LitaError):
            decoder.feed(b"")
        with self.assertRaises(lita.LitaError):
            decoder.finish()

    def test_incomplete_and_invalid_lengths(self):
        wire = lita.encode_frames([request()])
        for end in [0, 1, 7, 9, 11, 12, len(wire) - 1]:
            decoder = lita.FrameDecoder()
            decoder.feed(wire[:end])
            with self.assertRaises(lita.LitaError):
                decoder.finish()
            with self.assertRaises(lita.LitaError):
                decoder.feed(wire[end:])
        for data in [lita.prefix("0.4"), b"NOPE\x00\x05\x01\x00", lita.prefix() + bytes(4),
                     lita.prefix() + struct.pack(">I", lita.MAX_FRAME_SIZE + 1)]:
            decoder = lita.FrameDecoder()
            with self.assertRaises(lita.LitaError):
                decoder.feed(data)
            with self.assertRaises(lita.LitaError):
                decoder.feed(wire)


class OperationTests(unittest.TestCase):
    def test_independent_roots_finish_in_reverse_order(self):
        operation = active(count=2)
        operation.accept("server", event(17, 1, {8: 2, 9: "fast"}))
        self.assertEqual(operation.state, "active")
        operation.accept("server", event(17, 2, {8: 1, 9: "slow"}))
        operation.accept("server", terminal(3, roots=(2, 2, 0, 0)))
        self.assertEqual(operation.finish(), "complete")

    def test_nested_stream_outlives_parent_and_cancel_is_intent(self):
        operation = active()
        operation.accept("server", event(17, 1, {8: 1, 9: lita.StreamRef(10)}))
        operation.accept("server", event(19, 2, {11: 10, 12: 0, 9: {1: lita.StreamRef(11, 1, 0)}}))
        operation.accept("server", event(20, 3, {11: 10, 14: 0}))
        self.assertEqual(operation.active_descendants(10), [11])
        operation.accept("client", event(33, 1, {17: 1, 11: 10}))
        operation.accept("client", event(33, 2, {17: 1, 11: 10}))
        self.assertEqual(operation.active_descendants(10), [11])
        operation.accept("server", event(19, 4, {11: 11, 12: 0, 9: "in flight"}))
        operation.accept("server", event(20, 5, {11: 11, 14: 2, 10: {1: "CANCELLED", 2: "done"}}))
        operation.accept("server", terminal(6, streams=(2, 1, 0, 1), status=3))
        self.assertEqual(operation.finish(), "complete")

    def test_complete_rejects_live_child(self):
        operation = active()
        operation.accept("server", event(17, 1, {8: 1, 9: lita.StreamRef(10)}))
        operation.accept("server", event(19, 2, {11: 10, 12: 0, 9: lita.StreamRef(11)}))
        operation.accept("server", event(20, 3, {11: 10, 14: 0}))
        with self.assertRaises(lita.LitaError):
            operation.accept("server", terminal(4, streams=(1, 1, 0, 0)))
        with self.assertRaises(lita.LitaError):
            operation.accept("server", event(20, 4, {11: 11, 14: 0}))

    def test_credit_accounting(self):
        operation = active(flow=1)
        operation.accept("server", event(17, 1, {8: 1, 9: lita.StreamRef(1)}))
        operation.accept("client", event(32, 1, {11: 1, 18: 2}))
        operation.accept("server", event(19, 2, {11: 1, 12: 0, 9: "one"}))
        operation.accept("server", event(19, 3, {11: 1, 12: 1, 9: "two"}))
        operation.accept("server", event(20, 4, {11: 1, 14: 0}))
        operation.accept("server", terminal(5, streams=(1, 1, 0, 0)))
        operation.finish()
        operation = active(flow=1)
        operation.accept("server", event(17, 1, {8: 1, 9: lita.StreamRef(1)}))
        with self.assertRaises(lita.LitaError):
            operation.accept("server", event(19, 2, {11: 1, 12: 0, 9: None}))
        operation = active(flow=1)
        operation.accept("server", event(17, 1, {8: 1, 9: lita.StreamRef(1)}))
        operation.accept("client", event(32, 1, {11: 1, 18: 65535}))
        with self.assertRaises(lita.LitaError):
            operation.accept("client", event(32, 2, {11: 1, 18: 1}))

    def test_new_child_has_zero_credit(self):
        operation = active(flow=1)
        operation.accept("server", event(17, 1, {8: 1, 9: lita.StreamRef(1)}))
        operation.accept("client", event(32, 1, {11: 1, 18: 2}))
        operation.accept("server", event(19, 2, {11: 1, 12: 0, 9: lita.StreamRef(2)}))
        with self.assertRaises(lita.LitaError):
            operation.accept("server", event(19, 3, {11: 2, 12: 0, 9: None}))

    def test_cancel_request_before_start_and_completion_race(self):
        for cancelled in [False, True]:
            operation = lita.Operation()
            operation.accept("client", request())
            operation.accept("client", event(33, 1, {17: 0}))
            operation.accept("server", event(16, 0, {6: [1], 7: 0}))
            operation.accept("server", event(17, 1, {8: 1, 9: "ready"}))
            operation.accept("server", terminal(2, status=2 if cancelled else 0, reason=2 if cancelled else 0))
            operation.finish()
        operation = active()
        operation.accept("server", event(17, 1, {8: 1, 9: None}))
        with self.assertRaises(lita.LitaError):
            operation.accept("server", terminal(2, status=2, reason=2))

    def test_reject_is_terminal_and_eof_requires_terminal(self):
        operation = lita.Operation()
        operation.accept("client", request())
        operation.accept("server", event(22, 0, {10: {1: "DENIED", 2: "no"}}))
        self.assertEqual(operation.finish(), "rejected")
        with self.assertRaises(lita.LitaError):
            operation.accept("server", event(16, 0, {6: [1], 7: 0}))
        operation = active()
        operation.accept("server", event(17, 1, {8: 1, 9: None}))
        with self.assertRaises(lita.LitaError):
            operation.finish()

    def test_request_id_sequences_and_summary(self):
        for invalid in [event(17, 2, {8: 1, 9: None}), {**event(17, 1, {8: 1, 9: None}), 2: "other"},
                        event(17, 1, {8: 2, 9: None}), event(19, 1, {11: 1, 12: 0, 9: None})]:
            with self.assertRaises(lita.LitaError):
                active().accept("server", invalid)
        operation = active()
        operation.accept("server", event(17, 1, {8: 1, 9: None}))
        with self.assertRaises(lita.LitaError):
            operation.accept("server", terminal(2, roots=(2, 2, 0, 0)))

    def test_duplicate_streams_end_rules_and_budget(self):
        for value in [[lita.StreamRef(1), lita.StreamRef(1)], [lita.StreamRef(index) for index in range(1, 4098)]]:
            with self.assertRaises(lita.LitaError):
                active().accept("server", event(17, 1, {8: 1, 9: value}))
        operation = active()
        operation.accept("server", event(17, 1, {8: 1, 9: lita.StreamRef(1)}))
        operation.accept("server", event(20, 2, {11: 1, 14: 0}))
        with self.assertRaises(lita.LitaError):
            operation.accept("server", event(19, 3, {11: 1, 12: 0, 9: None}))

    def test_contract_flow_and_branch_count(self):
        expected = bytearray(range(32))
        operation = lita.Operation(expected_contract=expected)
        expected[0] = 255
        operation.accept("client", request())
        with self.assertRaises(lita.LitaError):
            lita.Operation(expected_contract=expected).accept("client", request())
        for start in [event(16, 0, {6: [1, 2], 7: 0}), event(16, 0, {6: [1], 7: 1})]:
            operation = lita.Operation()
            operation.accept("client", request())
            with self.assertRaises(lita.LitaError):
                operation.accept("server", start)


class InteropTests(unittest.TestCase):
    def test_tag_identity_and_normalization(self):
        tags = [["int", "18446744073709551615"], ["float64", "8000000000000000"],
                ["bigint", "1"], ["i64", "1"], ["u64", "1"], ["decimal", -2, "12345"], ["stream", 1, 1, 0]]
        for tag in tags:
            response = dispatch({"op": "encode", "value": tag})
            self.assertEqual(dispatch({"op": "decode", "hex": response["hex"]})["value"], tag)

    def test_cli_continues_after_error(self):
        root = Path(__file__).resolve().parents[1]
        bootstrap = f"import sys; sys.path.insert(0, {str(root / 'src')!r}); from lita.interop import main; main()"
        completed = subprocess.run([sys.executable, "-c", bootstrap], input='{"op":"decode","hex":"c1"}\n{"op":"encode","value":["int","42"]}\n', text=True, capture_output=True, check=True)
        lines = completed.stdout.splitlines()
        self.assertEqual(len(lines), 2)
        self.assertIn('"ok":false', lines[0])
        self.assertEqual(lines[1], '{"ok":true,"hex":"2a"}')


if __name__ == "__main__":
    unittest.main()

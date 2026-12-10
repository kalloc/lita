"""NDJSON test adapter. Tagged JSON is not the application wire format."""
import json
import math
import re
import struct
import sys

from . import (
    BigInt, Decimal, I64, U64, StreamRef, LitaError,
    encode_value, decode_value, encode_event, decode_event, encode_frames,
    FrameDecoder, Operation,
    Descriptor, JWTVerifier, ProtocolSession, JSONSession, JSONLineDecoder, TrustedKey,
)

_DECIMAL = re.compile(r"(?:0|-?[1-9][0-9]*)\Z", re.ASCII)
_HEX = re.compile(r"(?:[0-9a-f]{2})*\Z", re.ASCII)


def _decimal(value):
    if type(value) is not str or len(value) > 12333 or not _DECIMAL.fullmatch(value):
        raise LitaError("noncanonical or oversized decimal integer")
    negative = value.startswith("-")
    digits = value[1:] if negative else value
    # Avoid changing Python's process-global int-to-decimal digit guard.
    number = 0
    for start in range(0, len(digits), 9):
        piece = digits[start:start + 9]
        number = number * (10 ** len(piece)) + int(piece)
    return -number if negative else number


def _decimal_string(value):
    if abs(value).bit_length() < 12000:
        return str(value)
    number = abs(value)
    chunks = []
    while number:
        number, remainder = divmod(number, 1_000_000_000)
        chunks.append(remainder)
    text = str(chunks[-1]) + "".join(f"{part:09d}" for part in reversed(chunks[:-1]))
    return "-" + text if value < 0 else text


def _hex(value):
    if type(value) is not str or not _HEX.fullmatch(value):
        raise LitaError("expected lowercase hex bytes")
    return bytes.fromhex(value)


def from_tag(value):
    if type(value) is not list or not value or type(value[0]) is not str:
        raise LitaError("expected tagged test value")
    tag = value[0]
    arity = {"null": 1, "bool": 2, "int": 2, "float64": 2, "str": 2, "bin": 2,
             "array": 2, "map": 2, "stream": 4, "bigint": 2, "decimal": 3, "i64": 2, "u64": 2}
    if tag not in arity or len(value) != arity[tag]:
        raise LitaError("unknown test tag or wrong arity")
    if tag == "null":
        return None
    if tag == "bool":
        if type(value[1]) is not bool:
            raise LitaError("bool tag requires bool")
        return value[1]
    if tag == "int":
        result = _decimal(value[1])
        if not -(1 << 63) <= result < (1 << 64):
            raise LitaError("generic integer outside native64 range")
        return result
    if tag == "float64":
        data = _hex(value[1])
        if len(data) != 8:
            raise LitaError("float64 requires 8 bytes")
        result = struct.unpack(">d", data)[0]
        if not math.isfinite(result):
            raise LitaError("nonfinite float64")
        return result
    if tag == "str":
        if type(value[1]) is not str:
            raise LitaError("str tag requires string")
        return value[1]
    if tag == "bin":
        return _hex(value[1])
    if tag == "array":
        if type(value[1]) is not list:
            raise LitaError("array tag requires array")
        return [from_tag(item) for item in value[1]]
    if tag == "map":
        if type(value[1]) is not list:
            raise LitaError("map tag requires array of pairs")
        result = {}
        for pair in value[1]:
            if type(pair) is not list or len(pair) != 2:
                raise LitaError("invalid map pair")
            key = pair[0]
            if type(key) is not int or not 1 <= key <= 0xFFFFFFFF or key in result:
                raise LitaError("invalid or duplicate map key")
            result[key] = from_tag(pair[1])
        return result
    if tag == "stream":
        return StreamRef(*value[1:])
    if tag == "decimal":
        return Decimal(value[1], _decimal(value[2]))
    return {"bigint": BigInt, "i64": I64, "u64": U64}[tag](_decimal(value[1]))


def to_tag(value):
    if value is None:
        return ["null"]
    if type(value) is bool:
        return ["bool", value]
    if type(value) is int:
        return ["int", _decimal_string(value)]
    if type(value) is float:
        return ["float64", struct.pack(">d", value).hex()]
    if type(value) is str:
        return ["str", value]
    if isinstance(value, (bytes, bytearray, memoryview)):
        return ["bin", bytes(value).hex()]
    if type(value) in (list, tuple):
        return ["array", [to_tag(item) for item in value]]
    if type(value) is dict:
        return ["map", [[key, to_tag(value[key])] for key in sorted(value)]]
    if type(value) is StreamRef:
        return ["stream", value.stream_id, value.mode, value.order]
    if type(value) is Decimal:
        return ["decimal", value.exponent, _decimal_string(value.coefficient)]
    for cls, tag in [(BigInt, "bigint"), (I64, "i64"), (U64, "u64")]:
        if type(value) is cls:
            return [tag, _decimal_string(value.value)]
    raise LitaError("unsupported diagnostic value")


def dispatch(command):
    op = command.get("op")
    profile = command.get("profile", "0.5")
    direction = command.get("direction")
    if op in ("protocol_session", "json_session", "jwt_verify", "descriptor"):
        if op == "descriptor":
            descriptor = Descriptor(from_tag(command["value"]))
            return {"ok": True, "contract": descriptor.contract.hex()}
        keys = [TrustedKey(item["kid"], item["alg"], _hex(item["key"])) for item in command.get("keys", [])]
        if op == "jwt_verify":
            verifier = JWTVerifier(command["issuer"], command["audience"], keys,
                                   command["roles"], leeway=command.get("leeway", 0))
            principal = verifier.verify(command["token"], command["now"])
            return {"ok": True, "subject": principal.subject, "roles": list(principal.roles), "expires_at": principal.expires_at}
        if command.get("profile", "0.6") != "0.6":
            raise LitaError("protocol/json_session requires profile 0.6")
        now = [command["now"]]
        session_class = JSONSession if op == "json_session" else ProtocolSession
        session = session_class(from_tag(command["descriptor"]) if "descriptor" in command else None,
                                keys=keys, side=command.get("side", "server"), clock=lambda: now[0],
                                leeway=command.get("leeway", 0))
        if "binding" in command:
            binding = command["binding"]
            session.bind_contract(binding["control_id"], _hex(binding["requested"]), _hex(binding["accepted"]))
        results, decoders = [], {}
        for step in command["steps"]:
            if "now" in step:
                now[0] = step["now"]
            if op != "json_session":
                session.accept(step["direction"], from_tag(step["event"]))
                continue
            actions = set(step) & {"event", "json", "json_chunks"}
            if len(actions) != 1:
                raise LitaError("JSON step requires exactly one event, json, or json_chunks")
            step_direction = step["direction"]
            if "event" in actions:
                if type(step.get("line", False)) is not bool:
                    raise LitaError("line flag must be a boolean")
                encode = session.encode_line if step.get("line", False) else session.encode
                results.append({"json": encode(step_direction, from_tag(step["event"])).decode("utf-8")})
            elif "json" in actions:
                if type(step["json"]) is not str:
                    raise LitaError("json document must be text")
                results.append({"event": to_tag(session.decode(step_direction, step["json"]))})
            else:
                if type(step["json_chunks"]) is not list:
                    raise LitaError("json_chunks must be an array")
                decoder = decoders.setdefault(step_direction, JSONLineDecoder(session, step_direction))
                events = []
                for chunk in step["json_chunks"]:
                    events.extend(decoder.feed(_hex(chunk)))
                results.append({"events": [to_tag(event) for event in events]})
        if command.get("finish", True):
            for decoder in decoders.values():
                decoder.finish()
            session.finish()
        return {"ok": True, "state": session.state, "active_operations": session.active_operations,
                "subject": session.subject, "roles": list(session.roles),
                **({"steps": results} if op == "json_session" else {})}
    if op == "encode":
        return {"ok": True, "hex": encode_value(from_tag(command["value"])).hex()}
    if op == "decode":
        return {"ok": True, "value": to_tag(decode_value(_hex(command["hex"])))}
    if op == "encode_event":
        return {"ok": True, "hex": encode_event(from_tag(command["value"]), profile, direction).hex()}
    if op == "decode_event":
        return {"ok": True, "value": to_tag(decode_event(_hex(command["hex"]), profile, direction))}
    if op == "frame_encode":
        return {"ok": True, "hex": encode_frames([from_tag(value) for value in command["events"]], profile).hex()}
    if op == "frames":
        decoder = FrameDecoder(profile)
        events = []
        for chunk in command["chunks"]:
            events.extend(decoder.feed(_hex(chunk)))
        if command.get("finish", True):
            decoder.finish()
        return {"ok": True, "events": [to_tag(event) for event in events]}
    if op == "session":
        operation = Operation(profile, _hex(command["expected_contract"]) if "expected_contract" in command else None)
        for step in command["steps"]:
            operation.accept(step["direction"], from_tag(step["event"]))
        if command.get("finish", True):
            operation.finish()
        result = {"ok": True, "state": operation.state}
        if "descendants_of" in command:
            result["active_descendants"] = operation.active_descendants(command["descendants_of"])
        return result
    raise LitaError("unknown interop command")


def main():
    for line in sys.stdin:
        try:
            command = json.loads(line)
            result = dispatch(command)
        except Exception as error:
            result = {"ok": False, "error": str(error) or type(error).__name__}
        print(json.dumps(result, ensure_ascii=True, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()

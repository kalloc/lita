"""Numeric discovery descriptors, permissions, and typed projection binding."""
import hashlib
import math
from dataclasses import dataclass, replace

from .codec import decode_value, encode_value
from .types import BigInt, Decimal, I64, U64, LitaError, StreamRef

MAX_SAFE = (1 << 53) - 1
SCALARS = {"bool", "string", "bytes", "i32", "u32", "i64", "u64", "f64", "bigint", "decimal"}


def require(condition, message):
    if not condition:
        raise LitaError(message)


def record(value, required, optional=()):
    require(type(value) is dict and set(required) <= value.keys() <= set(required) | set(optional), "invalid descriptor record")


def uint(value, maximum=0xFFFFFFFF, minimum=1):
    require(type(value) is int and minimum <= value <= maximum, "invalid descriptor integer")


def name(value):
    require(type(value) is str and bool(value), "invalid descriptor name")


def array(value):
    require(type(value) is list, "descriptor array required")
    return value


def unique_strings(value):
    array(value)
    for item in value:
        name(item)
    require(len(set(value)) == len(value), "duplicate descriptor name")


@dataclass(frozen=True, slots=True)
class Type:
    kind: str
    name: str = ""
    inner: object = None
    mode: int = 0


@dataclass(slots=True)
class Plan:
    type: Type
    fields: dict | None = None
    variants: dict | None = None


class Descriptor:
    """Owned validated discovery metadata. Permissions default to deny."""

    def __init__(self, value):
        self._wire = encode_value(value)
        self._document = decode_value(self._wire)
        self.contract = hashlib.sha256(self._wire).digest()
        doc = self._document
        record(doc, {1, 2, 3, 4, 5}, {6, 7})
        require(type(doc[1]) is int and doc[1] == 1, "unsupported descriptor format")
        self.models = self._named(array(doc[2]), {1, 2, 3})
        self.apis = self._named(array(doc[3]), {1, 2, 3})
        self.unions = self._named(array(doc.get(6, [])), {1, 2, 3})
        self.enums = self._named(array(doc.get(7, [])), {1, 2, 3})
        self.types = {}
        for kind, entries in [("model", self.models), ("union", self.unions), ("enum", self.enums)]:
            for entry in entries.values():
                require(entry[2] not in self.types and entry[2] not in SCALARS | {"void"}, "duplicate or reserved type name")
                self.types[entry[2]] = (kind, entry)
        for model in self.models.values():
            fields = self._named(array(model[3]), {1, 2, 3})
            require(list(fields) == sorted(fields), "model field IDs must increase")
            for field in fields.values():
                self._nonvoid(self.parse_type(field[3]))
        for union in self.unions.values():
            variants = self._named(array(union[3]), {1, 2, 3})
            require(bool(variants), "union requires variants")
            require(list(variants) == sorted(variants), "union variant IDs must increase")
            for variant in variants.values():
                self._nonvoid(self.parse_type(variant[3]))
        for enum in self.enums.values():
            require(bool(self._named(array(enum[3]), {1, 2})), "enum requires members")
        for api in self.apis.values():
            methods = self._named(array(api[3]), {1, 2, 3, 4, 5, 6}, {7})
            for method in methods.values():
                require(type(method[3]) is int and method[3] in (1, 2), "invalid method mode")
                uint(method[4])
                require(method[4] in self.models, "unknown method entity")
                require((7 in method) == (method[3] == 2), "update requires input type; read forbids it")
                for arg in self._named(array(method[5]), {1, 2, 3}).values():
                    argument_type = self.parse_type(arg[3])
                    self._nonvoid(argument_type)
                    require(not self._contains_stream(argument_type), "arguments cannot contain streams")
                result = self.parse_type(method[6])
                if result.kind == "void":
                    require(method[3] == 2, "void is only an update result")
                else:
                    self._nonvoid(result)
                if 7 in method:
                    input_type = self.parse_type(method[7])
                    self._nonvoid(input_type)
                    packet_type = input_type.inner if input_type.kind == "stream" else input_type
                    require(not self._contains_stream(packet_type), "input permits only one top-level stream")
        self.roles = {}
        for role in array(doc[4]):
            record(role, {1, 2})
            name(role[1])
            require(role[1] not in self.roles, "duplicate role")
            grants = []
            for grant in array(role[2]):
                record(grant, {1, 2})
                uint(grant[1], minimum=0)
                require(grant[1] == 0 or grant[1] in self.models, "unknown grant entity")
                modes = array(grant[2])
                require(bool(modes) and all(type(mode) is int and mode in (0, 1, 2) for mode in modes), "invalid grant modes")
                require(len(set(modes)) == len(modes) and (0 not in modes or modes == [0]), "invalid wildcard modes")
                grants.append((grant[1], tuple(modes)))
            self.roles[role[1]] = tuple(grants)
        auth = doc[5]
        record(auth, {1, 2, 3, 4, 5, 6})
        require(type(auth[1]) is bool, "auth.required must be bool")
        require(type(auth[2]) is str and type(auth[3]) is str, "invalid issuer/audience")
        unique_strings(auth[4])
        require(set(auth[4]) <= {"HS256", "Ed25519"}, "unsupported JWT algorithm")
        unique_strings(auth[5])
        require(set(auth[5]) <= self.roles.keys(), "unknown anonymous role")
        require(auth[6] == "lita+jwt", "invalid token type")
        require(not auth[1] or not auth[5], "required auth forbids anonymous roles")
        if auth[4]:
            require(bool(auth[2]) and bool(auth[3]), "enabled auth requires issuer/audience")
        else:
            require(not auth[1] and auth[2] == "" and auth[3] == "", "disabled auth metadata mismatch")
        self.auth = decode_value(encode_value(auth))

    @property
    def document(self):
        return decode_value(self._wire)

    @staticmethod
    def _named(entries, required, optional=()):
        output, names = {}, set()
        for entry in entries:
            record(entry, required, optional)
            uint(entry[1])
            name(entry[2])
            require(entry[1] not in output and entry[2] not in names, "duplicate ID or name")
            output[entry[1]] = entry
            names.add(entry[2])
        return output

    def parse_type(self, value, depth=0):
        require(type(value) is str and bool(value) and depth <= 32, "invalid type expression")
        value = value.strip()
        if value.endswith("?"):
            return Type("nullable", inner=self.parse_type(value[:-1], depth + 1))
        if value.startswith("list<") and value.endswith(">"):
            return Type("list", inner=self.parse_type(value[5:-1], depth + 1))
        if value.startswith("stream<") and value.endswith(">"):
            inner, separator, mode = value[7:-1].rpartition(",")
            require(separator and mode.strip() in ("finite", "open"), "invalid stream type")
            return Type("stream", inner=self.parse_type(inner, depth + 1), mode=int(mode.strip() == "open"))
        if value in SCALARS or value == "void":
            return Type("void" if value == "void" else "scalar", value)
        require(value in self.types, "unknown type reference")
        return Type(self.types[value][0], value)

    @staticmethod
    def _nonvoid(type_):
        while type_.inner is not None:
            type_ = type_.inner
        require(type_.kind != "void", "void is forbidden here")

    def _contains_stream(self, type_, seen=None):
        if type_.kind == "stream":
            return True
        if type_.inner is not None:
            return self._contains_stream(type_.inner, seen)
        if type_.kind not in ("model", "union"):
            return False
        seen = set() if seen is None else seen
        if type_.name in seen:
            return False
        return any(self._contains_stream(self.parse_type(field[3]), seen | {type_.name})
                   for field in self.types[type_.name][1][3])

    def permitted(self, roles, entity, mode):
        return any(target in (0, entity) and (0 in modes or mode in modes)
                   for role in roles for target, modes in self.roles.get(role, ()))

    def _require_permission(self, roles, entity, mode):
        require(self.permitted(roles, entity, mode), "permission denied for entity/mode")

    def projection(self, type_, selection, roles, depth=0):
        require(depth <= 64, "projection nesting limit")
        atom = type_
        while atom.inner is not None:
            atom = atom.inner
        if atom.kind in ("scalar", "enum"):
            require(selection is None, "scalar/enum cannot have child selection")
            return Plan(type_)
        require(type(selection) is list and bool(selection), "model/union requires selection")
        entry = self.types[atom.name][1]
        fields = {field[1]: field for field in entry[3]}
        if atom.kind == "model":
            self._require_permission(roles, entry[1], 1)
        require(atom.kind in ("model", "union"), "invalid selected result type")
        result = {}
        for index, selected in enumerate(selection, 1):
            field_id = selected[1] if type(selected) is dict else selected
            require(field_id in fields, "unknown selected field/variant")
            field = fields[field_id]
            nested = selected[2] if type(selected) is dict else None
            key = index if atom.kind == "model" else field_id
            require(key not in result, "duplicate selected union variant")
            result[key] = self.projection(self.parse_type(field[3]), nested, roles, depth + 1)
        return Plan(type_, fields=result if atom.kind == "model" else None, variants=result if atom.kind == "union" else None)

    def bind(self, event, roles):
        require(bytes(event[4][2]) == self.contract, "contract fingerprint mismatch")
        require(set(roles) <= self.roles.keys(), "unknown principal role")
        output = []
        for selected in event[4][3]:
            api = self.apis.get(selected[1])
            require(api is not None, "unknown API ID")
            methods = {method[1]: method for method in api[3]}
            method = methods.get(selected[2])
            require(method is not None, "unknown method ID")
            mode = 1 if event[1] == 1 else 2
            require(method[3] == mode, "operation does not match method mode")
            self._require_permission(roles, method[4], mode)
            arguments = {arg[1]: arg for arg in method[5]}
            require(type(selected[3]) is dict and set(selected[3]) == set(arguments), "missing or unknown argument")
            for key, value in selected[3].items():
                self.validate_input(value, self.parse_type(arguments[key][3]))
            result_type = self.parse_type(method[6])
            if mode == 2 and selected[4] == []:
                plan = None
            else:
                require(result_type.kind != "void", "void requires empty result selection")
                plan = self.projection(result_type, selected[4], roles)
            input_type = self.parse_type(method[7]) if mode == 2 else None
            output.append((method, plan, input_type))
        return output

    def validate_input(self, value, type_, depth=0):
        require(depth <= 64, "input nesting limit")
        if type_.kind == "nullable":
            if value is not None:
                self.validate_input(value, type_.inner, depth + 1)
        elif type_.kind == "list":
            require(type(value) in (list, tuple), "input list required")
            for child in value:
                self.validate_input(child, type_.inner, depth + 1)
        elif type_.kind == "model":
            fields = {field[1]: field for field in self.types[type_.name][1][3]}
            require(type(value) is dict and set(value) == set(fields), "missing or unknown input field")
            for key, child in value.items():
                self.validate_input(child, self.parse_type(fields[key][3]), depth + 1)
        elif type_.kind == "union":
            record(value, {1, 2})
            uint(value[1])
            variants = {variant[1]: variant for variant in self.types[type_.name][1][3]}
            require(value[1] in variants, "unknown input variant")
            self.validate_input(value[2], self.parse_type(variants[value[1]][3]), depth + 1)
        else:
            self._scalar(value, type_)

    def _scalar(self, value, type_):
        if type_.kind == "enum":
            require(type(value) is int and value in {member[1] for member in self.types[type_.name][1][3]}, "invalid enum value")
            return
        require(type_.kind == "scalar", "stream/void is not an ordinary input value")
        name_ = type_.name
        valid = {"bool": type(value) is bool, "string": type(value) is str,
                 "bytes": isinstance(value, (bytes, bytearray, memoryview)),
                 "i32": type(value) is int and -(1 << 31) <= value < (1 << 31),
                 "u32": type(value) is int and 0 <= value < (1 << 32),
                 "i64": type(value) is I64, "u64": type(value) is U64,
                 "f64": type(value) is float and math.isfinite(value), "bigint": type(value) is BigInt,
                 "decimal": type(value) is Decimal}[name_]
        require(valid, "application scalar type mismatch")

    def validate_output(self, value, plan, depth=0):
        require(depth <= 64, "output nesting limit")
        if plan is None:
            require(value is None, "suppressed output must be null")
            return []
        type_ = plan.type
        if type_.kind == "nullable":
            return [] if value is None else self.validate_output(value, replace(plan, type=type_.inner), depth + 1)
        if type_.kind == "stream":
            require(type(value) is StreamRef and value.mode == type_.mode, "output stream reference/mode mismatch")
            return [(value.stream_id, replace(plan, type=type_.inner))]
        if type_.kind == "list":
            require(type(value) in (list, tuple), "output list required")
            return [binding for child in value for binding in self.validate_output(child, replace(plan, type=type_.inner), depth + 1)]
        if type_.kind == "model":
            require(type(value) is dict and set(value) == set(plan.fields), "missing or unknown output slot")
            return [binding for slot, child in value.items() for binding in self.validate_output(child, plan.fields[slot], depth + 1)]
        if type_.kind == "union":
            record(value, {1, 2})
            uint(value[1])
            require(value[1] in plan.variants, "unknown or unselected output variant")
            return self.validate_output(value[2], plan.variants[value[1]], depth + 1)
        self._scalar(value, type_)
        return []

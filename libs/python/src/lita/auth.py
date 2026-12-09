"""Bounded compact-JWS JWT verification using explicitly trusted keys."""
import base64
import hashlib
import hmac
import json
import re
import time
from dataclasses import dataclass, field

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from .schema import MAX_SAFE, name, require, uint
from .types import LitaError

_B64 = re.compile(r"[A-Za-z0-9_-]+\Z", re.ASCII)


def _b64(value):
    require(_B64.fullmatch(value) is not None, "invalid compact JWS encoding")
    try:
        decoded = base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
    except Exception:
        raise LitaError("invalid compact JWS encoding") from None
    require(base64.urlsafe_b64encode(decoded).rstrip(b"=").decode() == value, "noncanonical compact JWS encoding")
    return decoded


def _json(data):
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, "duplicate JWT JSON key")
            result[key] = value
        return result

    def invalid_constant(_):
        raise LitaError("invalid JWT JSON number")

    def bounded(value, depth=0):
        require(depth <= 16, "JWT JSON nesting limit")
        if type(value) is dict:
            for key, item in value.items():
                key.encode("utf-8", "strict")
                bounded(item, depth + 1)
        elif type(value) is list:
            for item in value:
                bounded(item, depth + 1)
        elif type(value) is str:
            value.encode("utf-8", "strict")

    try:
        result = json.loads(data.decode("utf-8", "strict"), object_pairs_hook=pairs, parse_constant=invalid_constant,
                            parse_int=lambda text: -0.0 if text == "-0" else int(text))
        bounded(result)
    except LitaError:
        raise
    except Exception:
        raise LitaError("invalid JWT JSON") from None
    require(type(result) is dict, "JWT JSON object required")
    return result


@dataclass(frozen=True, slots=True)
class TrustedKey:
    kid: str
    alg: str
    key: bytes

    def __post_init__(self):
        name(self.kid)
        require(self.alg in ("HS256", "Ed25519"), "unsupported JWT algorithm")
        require(isinstance(self.key, (bytes, bytearray, memoryview)), "trusted key must be bytes")
        object.__setattr__(self, "key", bytes(self.key))
        require(len(self.key) >= 32 if self.alg == "HS256" else len(self.key) == 32, "invalid trusted key length")


@dataclass(frozen=True, slots=True)
class Principal:
    subject: str
    roles: tuple
    expires_at: int
    issued_at: int | None = field(default=None, compare=False, repr=False)
    not_before: int | None = field(default=None, compare=False, repr=False)

    def __post_init__(self):
        name(self.subject)
        require(type(self.roles) in (tuple, list) and all(type(role) is str and role for role in self.roles), "invalid principal roles")
        require(len(self.roles) == len(set(self.roles)), "duplicate principal role")
        object.__setattr__(self, "roles", tuple(self.roles))
        uint(self.expires_at, MAX_SAFE, 0)
        for value in (self.issued_at, self.not_before):
            if value is not None:
                uint(value, MAX_SAFE, 0)

    def to_wire(self):
        return {1: self.subject, 2: list(self.roles), 3: self.expires_at}


class JWTVerifier:
    """Verify signatures and claims; tokens never choose or fetch trusted keys."""

    def __init__(self, issuer, audience, keys, roles=(), leeway=0, clock=None):
        name(issuer)
        name(audience)
        uint(leeway, 60, 0)
        self.issuer, self.audience = issuer, audience
        self.roles = frozenset(roles)
        require(all(type(role) is str and role for role in self.roles), "invalid known role")
        self.leeway = leeway
        self.clock = clock or (lambda: int(time.time()))
        self.keys = {}
        for item in keys:
            key = item if isinstance(item, TrustedKey) else TrustedKey(**item)
            require(key.kid not in self.keys, "duplicate trusted key ID")
            self.keys[key.kid] = key
        require(bool(self.keys), "trusted JWT keys required")

    def verify(self, token, now=None):
        require(type(token) is str and 0 < len(token) <= 16384 and token.isascii(), "invalid compact JWT")
        parts = token.split(".")
        require(len(parts) == 3, "compact JWS requires three segments")
        header_bytes, claim_bytes, signature = map(_b64, parts)
        header = _json(header_bytes)
        require(set(header) == {"alg", "kid", "typ"}, "unsupported JWT protected header")
        require(header["typ"] == "lita+jwt" and type(header["kid"]) is str and header["kid"], "invalid JWT type/key ID")
        key = self.keys.get(header["kid"])
        require(key is not None and type(header["alg"]) is str and header["alg"] == key.alg, "untrusted JWT key/algorithm")
        message = (parts[0] + "." + parts[1]).encode("ascii")
        if key.alg == "HS256":
            require(hmac.compare_digest(signature, hmac.new(key.key, message, hashlib.sha256).digest()), "invalid JWT signature")
        else:
            require(len(signature) == 64, "invalid JWT signature")
            try:
                Ed25519PublicKey.from_public_bytes(key.key).verify(signature, message)
            except (InvalidSignature, ValueError):
                raise LitaError("invalid JWT signature") from None
        claims = _json(claim_bytes)
        require({"iss", "aud", "sub", "iat", "exp", "roles"} <= claims.keys(), "missing required JWT claim")
        require(claims["iss"] == self.issuer, "JWT issuer mismatch")
        audience = claims["aud"]
        if type(audience) is str:
            require(audience == self.audience, "JWT audience mismatch")
        else:
            require(type(audience) is list and audience and all(type(value) is str and value for value in audience)
                    and self.audience in audience, "JWT audience mismatch")
        name(claims["sub"])
        roles = claims["roles"]
        require(type(roles) is list and all(type(role) is str and role for role in roles), "invalid JWT roles")
        require(len(roles) == len(set(roles)) and set(roles) <= self.roles, "duplicate or unknown JWT role")
        now = self.clock() if now is None else now
        uint(now, MAX_SAFE, 0)
        for claim in ("iat", "exp"):
            uint(claims[claim], MAX_SAFE, 0)
        require(claims["exp"] > claims["iat"], "invalid JWT lifetime")
        require(claims["iat"] <= now + self.leeway and now < claims["exp"] + self.leeway, "JWT expired or issued in the future")
        if "nbf" in claims:
            uint(claims["nbf"], MAX_SAFE, 0)
            require(claims["nbf"] <= now + self.leeway and claims["nbf"] < claims["exp"], "JWT not yet valid")
        return Principal(claims["sub"], tuple(roles), claims["exp"], claims["iat"], claims.get("nbf"))

"""Incremental byte-channel framing; WebSocket uses encode_event directly."""
import struct

from .codec import MAX_FRAME_SIZE
from .events import DEFAULT_PROFILE, check_profile, decode_event, encode_event, prefix
from .types import LitaError


def encode_frame(event, profile=DEFAULT_PROFILE, direction=None):
    payload = encode_event(event, profile, direction)
    return struct.pack(">I", len(payload)) + payload


def iter_frames(events, profile=DEFAULT_PROFILE, direction=None):
    """Yield a prefix and one owned frame for each event as it becomes ready."""
    yield prefix(profile)
    for event in events:
        yield encode_frame(event, profile, direction)


def encode_frames(events, profile=DEFAULT_PROFILE, direction=None):
    return b"".join(iter_frames(events, profile, direction))


class FrameDecoder:
    """At most one unfinished frame is buffered. Failure poisons this decoder."""

    def __init__(self, profile=DEFAULT_PROFILE, direction=None):
        self.profile = check_profile(profile)
        if direction not in (None, "client", "server"):
            raise LitaError("direction must be client or server")
        self.direction = direction
        self._phase = "prefix"
        self._needed = 8
        self._buffer = bytearray()
        self._closed = False
        self._failed = False

    @property
    def buffered_bytes(self):
        return len(self._buffer)

    def feed(self, chunk):
        if self._closed or self._failed:
            raise LitaError("frame decoder is closed")
        try:
            if not isinstance(chunk, (bytes, bytearray, memoryview)):
                raise LitaError("chunk must be bytes-like")
            source = memoryview(chunk).cast("B")
            cursor = 0
            events = []
            while cursor < len(source):
                take = min(self._needed - len(self._buffer), len(source) - cursor)
                self._buffer.extend(source[cursor:cursor + take])
                cursor += take
                if len(self._buffer) != self._needed:
                    continue
                if self._phase == "prefix":
                    if self._buffer != prefix(self.profile):
                        raise LitaError("unsupported or mismatched Lita prefix")
                    self._phase, self._needed = "header", 4
                elif self._phase == "header":
                    length = int.from_bytes(self._buffer, "big")
                    if not 1 <= length <= MAX_FRAME_SIZE:
                        raise LitaError("frame length out of bounds")
                    self._phase, self._needed = "body", length
                else:
                    events.append(decode_event(self._buffer, self.profile, self.direction))
                    self._phase, self._needed = "header", 4
                self._buffer.clear()
            return events
        except Exception:
            self._failed = True
            self._buffer.clear()
            raise

    def finish(self):
        if self._closed or self._failed:
            raise LitaError("frame decoder is closed")
        self._closed = True
        if self._phase != "header" or self._buffer:
            self._buffer.clear()
            self._failed = True
            raise LitaError("incomplete prefix or frame at EOF")

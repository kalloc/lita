"""One operation's lifecycle and flow-control accounting, without network I/O."""
from dataclasses import dataclass

from .events import DEFAULT_PROFILE, check_profile, stream_references, validate_event
from .types import LitaError


@dataclass(slots=True)
class _Stream:
    parent: int | None
    root: int
    next_item: int = 0
    credit: int = 0
    status: int | None = None


class Operation:
    """Sequential, fail-closed tracker. Cancellation records intent, not closure."""

    def __init__(self, profile=DEFAULT_PROFILE, expected_contract=None):
        self.profile = check_profile(profile)
        if self.profile == "0.6":
            raise LitaError("profile 0.6 requires ProtocolSession negotiation and authorization")
        if expected_contract is not None:
            if not isinstance(expected_contract, (bytes, bytearray, memoryview)) or len(bytes(expected_contract)) != 32:
                raise LitaError("expected_contract must contain 32 bytes")
            expected_contract = bytes(expected_contract)
        self.expected_contract = expected_contract
        self.state = "new"
        self.request_id = None
        self._next_seq = {"client": 0, "server": 0}
        self._flow = 0
        self._branch_count = None
        self._roots = {}
        self._streams = {}
        self._children = {}
        self._active_count = 0
        self.request_cancelled = False
        self._failed = False

    def _references(self, value, parent, root):
        refs = list(stream_references(value))
        ids = [ref.stream_id for ref in refs]
        if len(set(ids)) != len(ids) or any(stream_id in self._streams for stream_id in ids):
            raise LitaError("stream ID was already declared")
        if self._active_count + len(ids) > 4096 or len(self._streams) + len(ids) > 100_000:
            raise LitaError("stream budget exceeded")
        for stream_id in ids:
            self._streams[stream_id] = _Stream(parent, root)
            if parent is not None:
                self._children.setdefault(parent, []).append(stream_id)
        self._active_count += len(ids)

    def _active(self, stream_id):
        stream = self._streams.get(stream_id)
        if stream is None or stream.status is not None:
            raise LitaError("stream is unknown or already ended")
        return stream

    def summary(self):
        roots = {1: len(self._roots), 2: 0, 3: 0, 4: 0}
        streams = {1: len(self._streams), 2: 0, 3: 0, 4: 0}
        for status in self._roots.values():
            if status is not None:
                roots[status + 2] += 1
        for stream in self._streams.values():
            if stream.status is not None:
                streams[stream.status + 2] += 1
        return {1: roots, 2: streams}

    def active_descendants(self, stream_id):
        if self._failed:
            raise LitaError("operation failed")
        if type(stream_id) is not int or stream_id not in self._streams:
            raise LitaError("unknown stream ID")
        found = []
        pending = [stream_id]
        while pending:
            candidate = pending.pop()
            if self._streams[candidate].status is None:
                found.append(candidate)
            pending.extend(self._children.get(candidate, ()))
        return sorted(found)

    def accept(self, direction, event):
        if self._failed:
            raise LitaError("operation failed")
        try:
            self._accept(direction, event)
            return self.state
        except Exception:
            self._failed = True
            raise

    def _accept(self, direction, event):
        if direction not in ("client", "server"):
            raise LitaError("direction must be client or server")
        if self.state in ("complete", "rejected"):
            raise LitaError("operation is already terminal")
        validate_event(event, self.profile, direction)
        if event[3] != self._next_seq[direction]:
            raise LitaError("unexpected seq")
        op = event[1]
        if self.state == "new":
            if direction != "client" or op != 1:
                raise LitaError("first event must be client query")
            if self.profile == "0.5":
                if self.expected_contract is not None and bytes(event[4][2]) != self.expected_contract:
                    raise LitaError("contract fingerprint mismatch")
                self._branch_count = len(event[4][3])
            self.request_id = event[2]
            self._flow = event.get(5, {}).get(1, 0)
            self.state = "pending"
        else:
            if event[2] != self.request_id:
                raise LitaError("requestId does not match operation")
            if direction == "client":
                if op == 33:
                    if event[17] == 0:
                        self.request_cancelled = True
                    elif event[11] not in self._streams:
                        raise LitaError("cannot cancel unknown stream")
                elif op == 32:
                    if self.state != "active" or self._flow != 1:
                        raise LitaError("credit was not negotiated")
                    stream = self._active(event[11])
                    if stream.credit + event[18] > 65535:
                        raise LitaError("outstanding credit exceeded")
                    stream.credit += event[18]
                else:
                    raise LitaError("query cannot be repeated")
            elif self.state == "pending":
                if op == 22:
                    self.state = "rejected"
                elif op == 16:
                    if event[7] != self._flow or (self._branch_count is not None and len(event[6]) != self._branch_count):
                        raise LitaError("start flow/branches do not match query")
                    self._roots = dict.fromkeys(event[6])
                    self.state = "active"
                else:
                    raise LitaError("first server event must be start or reject")
            else:
                if op in (17, 18):
                    branch = event[8]
                    if branch not in self._roots or self._roots[branch] is not None:
                        raise LitaError("root is unknown or already resolved")
                    if op == 17:
                        self._references(event[9], None, branch)
                        self._roots[branch] = 0
                    else:
                        self._roots[branch] = 2 if event[10][1] == "CANCELLED" else 1
                elif op == 19:
                    stream = self._active(event[11])
                    if event[12] != stream.next_item:
                        raise LitaError("unexpected itemSeq")
                    if self._flow == 1 and stream.credit == 0:
                        raise LitaError("stream_item without credit")
                    self._references(event[9], event[11], stream.root)
                    if self._flow == 1:
                        stream.credit -= 1
                    stream.next_item += 1
                elif op == 20:
                    stream = self._active(event[11])
                    stream.status = event[14]
                    self._active_count -= 1
                elif op == 21:
                    if any(status is None for status in self._roots.values()) or self._active_count:
                        raise LitaError("complete before all outcomes")
                    if event[16] != self.summary():
                        raise LitaError("summary does not match observed outcomes")
                    if event[15] == 2 and not self.request_cancelled:
                        raise LitaError("cancelled complete without request cancellation")
                    self.state = "complete"
                else:
                    raise LitaError("unexpected server event")
        self._next_seq[direction] += 1

    def finish(self):
        if self._failed:
            raise LitaError("operation failed")
        if self.state not in ("complete", "rejected"):
            self._failed = True
            raise LitaError("incomplete operation at EOF")
        return self.state


OperationTracker = Operation

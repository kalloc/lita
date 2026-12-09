"""Transport-neutral discovery/authentication gate and duplex operation tracking."""
import copy
import time

from .auth import JWTVerifier, Principal, TrustedKey
from .events import validate_event
from .schema import Descriptor, MAX_SAFE, require, uint
from .session import Operation
from .types import LitaError


class _BoundOperation:
    def __init__(self, descriptor, event, roles, reserve):
        self.descriptor = descriptor
        self.bindings = descriptor.bind(event, roles)
        self.update = event[1] == 4
        self.suppressed = self.update and self.bindings[0][1] is None
        self.ack_mode = event[22] if self.update else 0
        self.stream_input = self.update and self.bindings[0][2].kind == "stream"
        self.input_closed = not self.stream_input
        self.last_packet = 0
        self.received, self.settled = set(), set()
        self.stream_plans = {}
        self.reserve = reserve
        self.tracked = 0
        self.legacy = Operation("0.5", descriptor.contract)
        if self.update:
            if self.stream_input:
                require(9 not in event, "stream update forbids initial input data")
            else:
                require(9 in event, "unary update requires input data")
                descriptor.validate_input(event[9], self.bindings[0][2])
                self._track(0)
                self.received.add(0)
            normalized = copy.deepcopy(event)
            normalized[1] = 1
            normalized.pop(9, None)
            normalized.pop(22)
            if self.suppressed:
                normalized[4][3][0][4] = [1]
            self.legacy.accept("client", normalized)
        else:
            self.legacy.accept("client", event)

    @property
    def state(self):
        return self.legacy.state

    def _track(self, packet):
        if packet not in self.received and packet not in self.settled:
            self.reserve(1)
            self.tracked += 1

    def accept(self, direction, event):
        op = event[1]
        if op in (26, 27, 34, 35):
            require(self.update and self.state == "active", "input/ack requires active update")
            require(event[2] == self.legacy.request_id, "request ID mismatch")
            require(event[3] == self.legacy._next_seq[direction], "unexpected seq")
            packet = event[23]
            if op == 34:
                require(self.stream_input and not self.input_closed, "input lane is closed")
                require(packet > self.last_packet, "input packet IDs must increase")
                self.descriptor.validate_input(event[9], self.bindings[0][2].inner)
                self._track(packet)
                self.received.add(packet)
                self.last_packet = packet
            elif op == 35:
                require(self.stream_input and not self.input_closed, "input lane is closed")
                require(packet >= self.last_packet, "lastPacketId precedes received packets")
                self.input_closed = True
                self.last_packet = packet
            else:
                require(self.ack_mode != 0, "ack/nack is disabled")
                require(packet not in self.settled, "packet already acknowledged")
                if op == 27 and event[10][1] == "MISSING":
                    require(self.stream_input and packet not in self.received and 1 <= packet <= self.last_packet,
                            "MISSING must reference an unreceived packet in an observed gap")
                else:
                    require(packet in self.received, "ack/nack requires a received packet")
                self._track(packet)
                self.settled.add(packet)
            self.legacy._next_seq[direction] += 1
            return
        if op == 21 and self.update and not self.legacy.request_cancelled:
            require(self.input_closed, "complete before input_end")
            required = self.last_packet if self.stream_input else 1
            require(self.ack_mode != 2 or len(self.settled) == required, "complete before required packet acknowledgments")
        stream_bindings = []
        if op == 17:
            branch = event[8]
            require(1 <= branch <= len(self.bindings), "unknown branch")
            stream_bindings = self.descriptor.validate_output(event[9], self.bindings[branch - 1][1])
        elif op == 19:
            require(event[11] in self.stream_plans, "unknown stream projection")
            stream_bindings = self.descriptor.validate_output(event[9], self.stream_plans[event[11]])
        self.legacy.accept(direction, event)
        for stream_id, plan in stream_bindings:
            self.stream_plans[stream_id] = plan


class ProtocolSession:
    """Sequential fail-closed profile 0.6 session; call handlers only after accept."""

    def __init__(self, descriptor=None, keys=(), side="server", clock=None, leeway=0):
        require(side in ("server", "client"), "session side must be server or client")
        uint(leeway, 60, 0)
        self.side = side
        self.clock = clock or (lambda: int(time.time()))
        self.leeway = leeway
        self.descriptor = descriptor if isinstance(descriptor, Descriptor) else Descriptor(descriptor) if descriptor is not None else None
        require(side == "client" or self.descriptor is not None, "server session requires a descriptor")
        self.verifier = None
        if side == "server" and self.descriptor.auth[4]:
            trusted = [item if isinstance(item, TrustedKey) else TrustedKey(**item) for item in keys]
            algorithms = set(self.descriptor.auth[4])
            require(algorithms <= {key.alg for key in trusted}, "missing configured JWT verifier")
            self.verifier = JWTVerifier(self.descriptor.auth[2], self.descriptor.auth[3],
                                        [key for key in trusted if key.alg in algorithms], self.descriptor.roles,
                                        leeway=leeway, clock=self.clock)
        self.state = "new"
        self.control_id = None
        self._control_next = {"client": 0, "server": 0}
        self._auth_attempted = False
        self._pending_principal = None
        self.principal = None
        self.roles = ()
        self._operations = {}
        self._ids = set()
        self._tracked_packets = 0
        self._finished = False

    @property
    def active_operations(self):
        return len(self._operations)

    @property
    def subject(self):
        return self.principal.subject if self.principal else None

    @property
    def pending_principal(self):
        """Server-verified principal to place in the authenticated response."""
        return self._pending_principal

    def _reserve(self, count):
        require(self._tracked_packets + count <= 100000, "session input packet budget exceeded")
        self._tracked_packets += count

    def _valid_time(self, principal=None):
        principal = self.principal if principal is None else principal
        if principal is not None:
            now = self.clock()
            uint(now, MAX_SAFE, 0)
            require(now < principal.expires_at + self.leeway, "JWT expired")
            if principal.issued_at is not None:
                require(principal.issued_at <= now + self.leeway, "JWT issued in the future")
            if principal.not_before is not None:
                require(principal.not_before <= now + self.leeway, "JWT not yet valid")

    def _control(self, direction, event):
        op = event[1]
        require(event[3] == self._control_next[direction], "unexpected control seq")
        if op == 2:
            require(self.state == "new", "discovery must be first and cannot repeat")
            self.control_id = event[2]
            self.state = "discovering"
        else:
            require(event[2] == self.control_id, "control request ID mismatch")
            if op == 23:
                require(self.state == "discovering", "unexpected discovered event")
                descriptor = Descriptor(event[19])
                require(bytes(event[24]) == descriptor.contract, "discovery contract fingerprint mismatch")
                if self.descriptor is not None:
                    require(descriptor.contract == self.descriptor.contract, "peer descriptor disagrees with configured descriptor")
                if self.side == "client":
                    self.descriptor = descriptor
                self.roles = tuple(self.descriptor.auth[5])
                self.state = "discovered" if self.descriptor.auth[1] else "ready"
            elif op == 3:
                require(self.state in ("ready", "discovered") and not self._auth_attempted and not self._ids,
                        "auth is allowed once before any data operation")
                require(bool(self.descriptor.auth[4]), "authorization is disabled")
                self._auth_attempted = True
                if self.side == "server":
                    self._pending_principal = self.verifier.verify(event[20])
                self.state = "authenticating"
            elif op == 24:
                require(self.state == "authenticating", "unexpected authenticated event")
                principal = Principal(event[21][1], tuple(event[21][2]), event[21][3])
                require(set(principal.roles) <= self.descriptor.roles.keys(), "unknown authenticated role")
                if self.side == "server":
                    require(principal == self._pending_principal, "principal disagrees with verified JWT")
                principal = self._pending_principal if self.side == "server" else principal
                self._valid_time(principal)
                self.principal = principal
                self.roles = principal.roles
                self.state = "ready"
            else:
                require(self.state == "authenticating", "unexpected auth_error")
                raise LitaError("authentication rejected")
        self._control_next[direction] += 1

    def accept(self, direction, event):
        require(self.state != "failed" and not self._finished, "session is failed or finished")
        try:
            require(direction in ("client", "server"), "invalid direction")
            validate_event(event, "0.6", direction)
            if event[1] in (2, 23, 3, 24, 25):
                self._control(direction, event)
                return self.state
            require(self.state == "ready", "discovery/authorization is required before operations")
            request_id, op = event[2], event[1]
            require(request_id != self.control_id, "control ID cannot be a data operation ID")
            if op in (1, 4):
                self._valid_time()
                require(request_id not in self._ids, "operation ID cannot be reused")
                require(len(self._ids) < 4096 and len(self._operations) < 64, "session operation budget exceeded")
                operation = _BoundOperation(self.descriptor, event, self.roles, self._reserve)
                self._ids.add(request_id)
                self._operations[request_id] = operation
            else:
                operation = self._operations.get(request_id)
                require(operation is not None, "unknown or completed operation")
                if op == 34 or op == 19 or (op == 17 and not operation.suppressed):
                    self._valid_time()
                operation.accept(direction, event)
                if operation.state in ("complete", "rejected"):
                    self._reserve(-operation.tracked)
                    del self._operations[request_id]
            return self.state
        except Exception:
            self.state = "failed"
            raise

    def finish(self):
        if self._finished or self.state != "ready" or self._operations:
            self.state = "failed"
            raise LitaError("incomplete protocol session at EOF")
        self._finished = True
        return self.state

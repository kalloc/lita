import { Codec, Op } from './protocol.mjs';
import { Descriptor } from './descriptor.mjs';
import { JwtVerifier } from './auth.mjs';
import { LIMITS, MAX_SAFE, fail, integer } from './types.mjs';

const sameBytes = (a, b) => a.length === b.length && a.every((byte, index) => byte === b[index]);
const ensure = (condition, message) => { if (!condition) fail('session', message); };
const terminal = state => state === 'complete' || state === 'rejected';

class SessionOperation {
  constructor(event, plans, session) {
    this.session = session; this.plans = plans; this.requestId = event.get(2);
    this.state = 'pending'; this.next = { client: 1, server: 0 }; this.flow = event.get(5)?.get(1) ?? 0;
    this.updating = event.get(1) === Op.UPDATE; this.ackMode = this.updating ? event.get(22) : 0;
    this.streamInput = this.updating && plans[0].method.input.kind === 'stream';
    this.inputClosed = !this.streamInput; this.lastPacketId = 0; this.largestPacketId = 0;
    this.packets = new Map(); this.cancelRequested = false; this.roots = new Map(); this.streams = new Map(); this.activeStreams = 0;
    if (this.updating && !this.streamInput) this.packet(0).received = true;
  }
  packet(id) {
    if (!this.packets.has(id)) { this.session.reservePacket(); this.packets.set(id, { received: false, settled: false }); }
    return this.packets.get(id);
  }
  stream(id) { const stream = this.streams.get(id); ensure(stream?.active, 'unknown or closed output stream'); return stream; }
  register(value, plan, parent, root) {
    this.session.descriptor.validateOutput(plan, value, (ref, itemPlan) => {
      ensure(!this.streams.has(ref.streamId), 'stream ID was already declared');
      ensure(this.activeStreams < LIMITS.maxStreams && this.streams.size < 100000, 'stream budget exceeded');
      this.streams.set(ref.streamId, { active: true, parent, root, plan: itemPlan, nextItem: 0, credit: 0, status: null }); this.activeStreams++;
    });
  }
  summary() {
    const count = (total, statuses) => {
      const out = new Map([[1, total], [2, 0], [3, 0], [4, 0]]);
      for (const status of statuses) if (status !== null) out.set(status + 2, out.get(status + 2) + 1);
      return out;
    };
    return new Map([[1, count(this.roots.size, this.roots.values())], [2, count(this.streams.size, [...this.streams.values()].map(stream => stream.status))]]);
  }
  activeDescendants(id) {
    ensure(this.streams.has(id), 'unknown stream'); const selected = new Set([id]);
    for (const [child, stream] of this.streams) if (selected.has(stream.parent)) selected.add(child);
    return [...selected].filter(child => this.streams.get(child).active).sort((a, b) => a - b);
  }
  accept(direction, event) {
    const op = event.get(1);
    ensure(event.get(3) === this.next[direction] && event.get(3) <= MAX_SAFE, 'unexpected operation sequence');
    if (direction === 'client') {
      if (op === Op.CANCEL) {
        if (event.get(17) === 0) this.cancelRequested = true;
        else ensure(this.streams.has(event.get(11)), 'cancel references an unknown stream');
      } else {
        ensure(this.state === 'active', 'client input requires an active operation');
        if (op === Op.CREDIT) {
          ensure(this.flow === 1, 'credit requires output credit flow'); const stream = this.stream(event.get(11));
          ensure(stream.credit + event.get(18) <= 65535, 'output credit exceeds limit'); stream.credit += event.get(18);
        } else if (op === Op.INPUT) {
          ensure(this.streamInput && !this.inputClosed, 'input side is not open'); const id = event.get(23);
          ensure(id > this.largestPacketId, 'input packet IDs must strictly increase');
          this.session.descriptor.validateFull(this.plans[0].method.input.inner, event.get(9));
          this.packet(id).received = true; this.largestPacketId = id;
        } else if (op === Op.INPUT_END) {
          ensure(this.streamInput && !this.inputClosed, 'input side is not open');
          ensure(event.get(23) >= this.largestPacketId, 'lastPacketId precedes received packets');
          this.lastPacketId = event.get(23); this.inputClosed = true;
        } else fail('session', 'unexpected client operation event');
      }
    } else if (this.state === 'pending') {
      if (op === Op.REJECT) this.state = 'rejected';
      else {
        ensure(op === Op.START, 'first server event must be start or reject');
        ensure(event.get(7) === this.flow && event.get(6).length === this.plans.length, 'start does not match the request');
        for (const id of event.get(6)) this.roots.set(id, null); this.state = 'active';
      }
    } else {
      switch (op) {
        case Op.RESULT: case Op.ERROR: {
          const id = event.get(8); ensure(this.roots.has(id) && this.roots.get(id) === null, 'unknown or already resolved branch');
          if (op === Op.RESULT) {
            const plan = this.plans[id - 1];
            if (plan.suppressed) ensure(event.get(9) === null, 'empty update selection only permits a null root result');
            else this.register(event.get(9), plan.output, null, id);
            this.roots.set(id, 0);
          } else this.roots.set(id, event.get(10).get(1) === 'CANCELLED' ? 2 : 1);
          break;
        }
        case Op.STREAM_ITEM: {
          const stream = this.stream(event.get(11));
          ensure(event.get(12) === stream.nextItem, 'unexpected output item sequence');
          ensure(this.flow !== 1 || stream.credit > 0, 'output item has no credit');
          this.register(event.get(9), stream.plan, event.get(11), stream.root);
          stream.nextItem++; if (this.flow === 1) stream.credit--; break;
        }
        case Op.STREAM_END: {
          const stream = this.stream(event.get(11)); stream.status = event.get(14); stream.active = false; this.activeStreams--; break;
        }
        case Op.ACK: case Op.NACK: {
          ensure(this.updating && this.ackMode !== 0, 'acknowledgments are disabled');
          const id = event.get(23), packet = this.packets.get(id);
          ensure(!packet?.settled, 'packet already has an acknowledgment');
          if (op === Op.NACK && event.get(10).get(1) === 'MISSING') {
            const upper = this.inputClosed ? this.lastPacketId : this.largestPacketId;
            ensure(this.streamInput && id > 0 && id <= upper && !packet?.received, 'MISSING must refer to an unreceived packet in the observed range');
          } else ensure(packet?.received, 'acknowledgment refers to an unreceived packet');
          this.packet(id).settled = true; break;
        }
        case Op.COMPLETE: {
          ensure(![...this.roots.values()].some(status => status === null) && this.activeStreams === 0, 'complete precedes output termination');
          if (this.updating && !this.cancelRequested) {
            ensure(this.inputClosed, 'complete precedes input_end');
            if (this.ackMode === 2) {
              const start = this.streamInput ? 1 : 0, end = this.streamInput ? this.lastPacketId : 0;
              for (let id = start; id <= end; id++) ensure(this.packets.get(id)?.settled, 'complete precedes required packet acknowledgment');
            }
          }
          const supplied = event.get(16), actual = this.summary();
          for (const group of [1, 2]) for (const key of [1, 2, 3, 4]) ensure(actual.get(group).get(key) === supplied.get(group).get(key), 'complete summary disagrees with observed outcomes');
          ensure(event.get(15) !== 2 || this.cancelRequested, 'request cancellation was not observed');
          this.state = 'complete'; break;
        }
        default: fail('session', 'unexpected server operation event');
      }
    }
    this.next[direction]++; return this.state;
  }
}

/** Transport-neutral schema negotiation/auth gate and profile 0.6 tracker. */
export class ProtocolSession {
  #queue = Promise.resolve(); #operations = new Map(); #used = new Set(); #verifier;
  #controlId; #contract; #authAttempted = false; #dataStarted = false; #pendingPrincipal = null; #principal = null;
  #connectionHash; #pendingDiscovery = null; #discoveryIds = new Set();
  #roles = []; #now; #packetCount = 0; #descriptor; #state = 'new'; #finished = false;
  constructor({ profile = '0.6', side = 'server', descriptor, keys = [], now = () => Math.floor(Date.now() / 1000), leeway = 0 } = {}) {
    ensure(profile === '0.6', 'ProtocolSession requires profile 0.6');
    ensure(side === 'server' || side === 'client', 'session side must be server or client'); this.side = side;
    ensure(typeof now === 'function', 'session clock must be a function'); this.#now = now;
    this.leeway = integer(leeway, 0, 60, 'JWT leeway'); this.codec = new Codec({ profile: '0.6' });
    if (descriptor !== undefined) this.#descriptor = descriptor instanceof Descriptor ? new Descriptor(descriptor.value) : new Descriptor(descriptor);
    ensure(side !== 'server' || this.#descriptor, 'server sessions require a configured descriptor');
    if (side === 'server' && this.#descriptor.auth.algorithms.length) {
      this.#verifier = new JwtVerifier({ ...this.#descriptor.auth, keys, roles: this.#descriptor.roleNames, leeway });
      ensure(this.#descriptor.auth.algorithms.every(algorithm => this.#verifier.algorithms.includes(algorithm)) &&
        this.#verifier.algorithms.every(algorithm => this.#descriptor.auth.algorithms.includes(algorithm)), 'trusted key algorithms do not match the configured schema');
    }
  }
  get state() { return this.#state; }
  get descriptor() { return this.#descriptor; }
  get principal() { return this.#principal ?? this.#pendingPrincipal; }
  get subject() { return this.#principal?.subject ?? null; }
  get roles() { return [...this.#roles]; }
  get activeOperations() { return this.#operations.size; }
  get contract() { return this.#contract && Uint8Array.from(this.#contract); }
  reservePacket() { ensure(this.#packetCount < 100000, 'session input packet budget exceeded'); this.#packetCount++; }
  validNow(principal = this.#principal) {
    const now = this.#now(); integer(now, 0, MAX_SAFE, 'current time');
    if (principal) {
      if (this.#verifier) this.#verifier.validAt(principal, now);
      else ensure(now < principal.expiresAt + this.leeway, 'authenticated session has expired');
    }
    return now;
  }
  accept(direction, event) {
    // Own the input before awaiting crypto or earlier queued events.
    let bytes, snapshotError;
    try { bytes = this.codec.encode(event); } catch (error) { snapshotError = error; }
    const pending = this.#queue.then(async () => {
      ensure(this.#state !== 'failed', 'session has failed');
      ensure(!this.#finished, 'session is finished');
      if (snapshotError) throw snapshotError;
      const owned = this.codec.decodeEvent(bytes, direction);
      ensure(direction === 'client' || direction === 'server', 'invalid event direction');
      return this.#accept(direction, owned);
    }).catch(error => { this.#state = 'failed'; throw error; });
    this.#queue = pending.catch(() => {}); return pending;
  }
  bindContract(controlId, requestedHash, acceptedHash) {
    // Transport headers record a completed negotiation. Own both values before
    // awaiting the queue, then apply both halves as one queued transaction.
    let requestBytes, responseBytes, snapshotError;
    try {
      requestBytes = this.codec.encode(new Map([[1, Op.CONNECT], [2, controlId], [3, 0], [24, requestedHash]]));
      responseBytes = this.codec.encode(new Map([[1, Op.CONNECTED], [2, controlId], [3, 0], [24, acceptedHash]]));
    } catch (error) { snapshotError = error; }
    const pending = this.#queue.then(async () => {
      ensure(this.#state !== 'failed', 'session has failed');
      ensure(!this.#finished, 'session is finished');
      if (snapshotError) throw snapshotError;
      const request = this.codec.decodeEvent(requestBytes, 'client');
      const response = this.codec.decodeEvent(responseBytes, 'server');
      await this.#accept('client', request);
      return this.#accept('server', response);
    }).catch(error => { this.#state = 'failed'; throw error; });
    this.#queue = pending.catch(() => {}); return pending;
  }
  async #validateContract(requested) {
    ensure(this.#descriptor, 'schema negotiation requires a local descriptor');
    const fingerprint = await this.#descriptor.fingerprint();
    ensure(sameBytes(fingerprint, requested), 'requested schema differs from the local descriptor');
    return fingerprint;
  }
  async #accept(direction, event) {
    const op = event.get(1), id = event.get(2);
    if (op === Op.DISCOVER) {
      ensure(['new', 'negotiated', 'ready'].includes(this.#state) && !this.#pendingDiscovery, 'discovery is not allowed now');
      ensure(id !== this.#controlId && !this.#used.has(id) && !this.#discoveryIds.has(id), 'discovery ID was already used');
      ensure(this.#discoveryIds.size < 64, 'session discovery budget exceeded');
      this.#discoveryIds.add(id); this.#pendingDiscovery = { id, requested: event.get(24) };
      if (this.#state === 'new') this.#state = 'discovering';
      if (this.side === 'server' && event.has(24)) await this.#validateContract(event.get(24));
      return this.#state;
    }
    if (op === Op.DISCOVERED) {
      ensure(this.#pendingDiscovery?.id === id, 'unexpected discovery response');
      const discovered = new Descriptor(event.get(19)), fingerprint = await discovered.fingerprint();
      ensure(sameBytes(fingerprint, event.get(24)), 'discovery fingerprint mismatch');
      if (this.#pendingDiscovery.requested) ensure(sameBytes(this.#pendingDiscovery.requested, fingerprint), 'discovery differs from the requested schema');
      if (this.side === 'server') ensure(sameBytes(await this.#descriptor.fingerprint(), fingerprint), 'discovery differs from configured descriptor');
      if (this.side === 'client' && !this.#contract) this.#descriptor = discovered;
      this.#pendingDiscovery = null;
      if (!this.#contract) this.#state = 'new';
      return this.#state;
    }
    if (op === Op.CONNECT) {
      ensure(this.#state === 'new' && !this.#pendingDiscovery, 'connection negotiation is not allowed now');
      ensure(!this.#discoveryIds.has(id) && !this.#used.has(id), 'connection control ID was already used');
      this.#controlId = id; this.#connectionHash = event.get(24); this.#state = 'connecting';
      await this.#validateContract(this.#connectionHash);
      return this.#state;
    }
    if (op === Op.CONNECTED) {
      ensure(this.#state === 'connecting' && id === this.#controlId, 'unexpected connection response');
      ensure(sameBytes(this.#connectionHash, event.get(24)), 'accepted schema differs from the requested schema');
      this.#contract = await this.#validateContract(event.get(24));
      this.#connectionHash = undefined;
      this.#roles = [...this.#descriptor.auth.anonymousRoles];
      this.#state = this.#descriptor.auth.required ? 'negotiated' : 'ready';
      return this.#state;
    }
    if ([Op.AUTH, Op.AUTHENTICATED, Op.AUTH_ERROR].includes(op)) {
      ensure(id === this.#controlId, 'authentication must use the connection control ID');
      if (op === Op.AUTH) {
        ensure((this.#state === 'negotiated' || this.#state === 'ready') && !this.#pendingDiscovery && !this.#authAttempted && !this.#dataStarted, 'authentication is not allowed now');
        ensure(this.#descriptor.auth.algorithms.length > 0, 'authorization is disabled'); this.#authAttempted = true; this.#state = 'authenticating';
        if (this.side === 'server') this.#pendingPrincipal = await this.#verifier.verify(event.get(20), this.#now());
      } else {
        ensure(this.#state === 'authenticating', 'unexpected authentication response');
        if (op === Op.AUTH_ERROR) fail('auth', 'authentication rejected');
        const raw = event.get(21), principal = { subject: raw.get(1), roles: [...raw.get(2)], expiresAt: raw.get(3) };
        this.#descriptor.requireRoles(principal.roles);
        if (this.side === 'server') {
          ensure(principal.subject === this.#pendingPrincipal.subject && principal.expiresAt === this.#pendingPrincipal.expiresAt &&
            JSON.stringify(principal.roles) === JSON.stringify(this.#pendingPrincipal.roles), 'principal differs from the verified JWT');
          this.validNow(this.#pendingPrincipal);
          this.#principal = this.#pendingPrincipal;
        } else {
          this.validNow(principal);
          this.#principal = Object.freeze({ ...principal, roles: Object.freeze(principal.roles) });
        }
        this.#pendingPrincipal = null; this.#roles = [...principal.roles]; this.#state = 'ready';
      }
      return this.#state;
    }
    ensure(this.#state === 'ready', 'data operations require completed schema negotiation and configured authorization');
    ensure(id !== this.#controlId && !this.#discoveryIds.has(id), 'control or discovery ID cannot identify a data operation');
    if (op === Op.QUERY || op === Op.UPDATE) {
      this.validNow(); ensure(!this.#used.has(id), 'operation IDs cannot be reused');
      ensure(this.#used.size < 4096 && this.#operations.size < 64, 'session operation budget exceeded');
      if (event.get(4).has(2)) ensure(sameBytes(event.get(4).get(2), this.#contract), 'operation contract fingerprint mismatch');
      const plans = this.#descriptor.bind(event, this.#roles), operation = new SessionOperation(event, plans, this);
      this.#operations.set(id, operation); this.#used.add(id); this.#dataStarted = true;
    } else {
      const operation = this.#operations.get(id); ensure(operation, 'unknown or already completed operation');
      const nullControl = op === Op.RESULT && operation.updating && operation.plans[0].suppressed && event.get(9) === null;
      if (op === Op.INPUT || op === Op.STREAM_ITEM || (op === Op.RESULT && !nullControl)) this.validNow();
      operation.accept(direction, event);
      if (terminal(operation.state)) { this.#operations.delete(id); this.#packetCount -= operation.packets.size; }
    }
    return this.#state;
  }
  summary(requestId) {
    const operation = this.#operations.get(requestId); ensure(operation, 'unknown active operation'); return operation.summary();
  }
  activeDescendants(requestId, streamId) {
    const operation = this.#operations.get(requestId); ensure(operation, 'unknown active operation'); return operation.activeDescendants(streamId);
  }
  finish() {
    // EOF is a queued operation too: earlier accepts must finish, and later
    // accepts/header bindings must observe the closed session.
    const pending = this.#queue.then(() => {
      ensure(this.#state !== 'failed', 'session has failed');
      ensure(!this.#finished, 'session is already finished');
      const metadataOnly = this.#state === 'new' && this.#discoveryIds.size > 0;
      if ((!metadataOnly && this.#state !== 'ready') || this.#operations.size !== 0 || this.#pendingDiscovery) {
        fail('incomplete', 'session ended before schema negotiation, authentication, discovery or operations completed');
      }
      this.#finished = true;
      return this.#state;
    }).catch(error => { this.#state = 'failed'; throw error; });
    this.#queue = pending.catch(() => {}); return pending;
  }
}

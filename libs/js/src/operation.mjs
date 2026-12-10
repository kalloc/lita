import { Codec, references } from './protocol.mjs';
import { MAX_SAFE, LIMITS, integer, fail } from './types.mjs';

export class Operation {
  constructor({ profile = '0.5', expectedContract } = {}) {
    if (profile === '0.6') fail('profile', 'profile 0.6 requires ProtocolSession schema negotiation and authorization');
    this.codec = new Codec({ profile });
    if (expectedContract !== undefined && (!(expectedContract instanceof Uint8Array) || expectedContract.length !== 32)) fail('event', 'expectedContract must be bin32');
    this.expectedContract = expectedContract === undefined ? undefined : Uint8Array.from(expectedContract);
    this.state = 'new'; this.next = { client: 0, server: 0 }; this.requestId = undefined;
    this.roots = new Map(); this.streams = new Map(); this.activeStreams = 0; this.cancelRequested = false;
  }
  accept(direction, event) {
    try { return this.#accept(direction, event); }
    catch (error) { this.state = 'failed'; throw error; }
  }
  #accept(direction, event) {
    if (['complete', 'rejected', 'failed'].includes(this.state)) fail('state', 'operation is terminal or failed');
    this.codec.validateEvent(event, direction);
    const op = event.get(1), seq = event.get(3);
    if (direction !== 'client' && direction !== 'server') fail('direction', 'direction must be client or server');
    if (seq !== this.next[direction] || seq > MAX_SAFE) fail('sequence', 'unexpected operation sequence');
    if (this.state === 'new') {
      if (direction !== 'client' || op !== 1) fail('state', 'first event must be a client query');
      this.requestId = event.get(2); this.flow = event.get(5)?.get(1) ?? 0;
      if (this.codec.profile === '0.5') {
        const selected = event.get(4); this.branchCount = selected.get(3).length;
        if (this.expectedContract && this.expectedContract.some((byte, i) => byte !== selected.get(2)[i])) fail('contract', 'contract fingerprint mismatch');
      }
      this.state = 'pending'; this.next.client++; return this.state;
    }
    if (event.get(2) !== this.requestId) fail('state', 'request ID changed within operation');
    if (direction === 'client') {
      if (op === 1) fail('state', 'query already received');
      if (op === 33) {
        if (event.get(17) === 0) this.cancelRequested = true;
        else if (!this.streams.has(event.get(11))) fail('state', 'cancel references unknown stream');
      } else {
        if (this.state !== 'active' || this.flow !== 1) fail('state', 'credit requires active credit-mode operation');
        const stream = this.#stream(event.get(11));
        if (stream.credit + event.get(18) > 65535) fail('credit', 'outstanding credit exceeds 65535');
        stream.credit += event.get(18);
      }
    } else if (this.state === 'pending') {
      if (op === 22) this.state = 'rejected';
      else if (op === 16) {
        if (event.get(7) !== this.flow) fail('state', 'server flow does not match query');
        if (this.branchCount !== undefined && event.get(6).length !== this.branchCount) fail('state', 'start branch count does not match query');
        for (const id of event.get(6)) this.roots.set(id, null);
        this.state = 'active';
      } else fail('state', 'first server event must be start or reject');
    } else {
      switch (op) {
        case 17: case 18: {
          const root = event.get(8);
          if (!this.roots.has(root) || this.roots.get(root) !== null) fail('state', 'unknown or already resolved root');
          if (op === 17) { this.#register(event.get(9), null, root); this.roots.set(root, 0); }
          else this.roots.set(root, event.get(10).get(1) === 'CANCELLED' ? 2 : 1);
          break;
        }
        case 19: {
          const stream = this.#stream(event.get(11));
          if (event.get(12) !== stream.nextItem) fail('sequence', 'unexpected stream item sequence');
          if (this.flow === 1 && stream.credit < 1) fail('credit', 'stream item has no credit');
          this.#register(event.get(9), event.get(11), stream.root);
          stream.nextItem++; if (this.flow === 1) stream.credit--; break;
        }
        case 20: { const stream = this.#stream(event.get(11)); stream.status = event.get(14); stream.active = false; this.activeStreams--; break; }
        case 21: {
          if ([...this.roots.values()].some(value => value === null) || this.activeStreams) fail('state', 'complete arrived before roots and streams terminated');
          const actual = this.summary(), supplied = event.get(16);
          for (const group of [1, 2]) for (const key of [1, 2, 3, 4]) if (actual.get(group).get(key) !== supplied.get(group).get(key)) fail('state', 'complete summary disagrees with observed events');
          if (event.get(15) === 2 && !this.cancelRequested) fail('state', 'request cancellation was not observed');
          this.state = 'complete'; break;
        }
        default: fail('state', 'server event invalid in active operation');
      }
    }
    this.next[direction]++; return this.state;
  }
  #stream(id) { const stream = this.streams.get(id); if (!stream || !stream.active) fail('state', 'unknown or closed stream'); return stream; }
  #register(data, parent, root) {
    const refs = references(data), ids = new Set();
    if (this.activeStreams + refs.length > LIMITS.maxStreams || this.streams.size + refs.length > 100000) fail('limit', 'stream budget exceeded');
    for (const ref of refs) { if (ids.has(ref.streamId) || this.streams.has(ref.streamId)) fail('state', 'stream ID was already declared'); ids.add(ref.streamId); }
    for (const ref of refs) this.streams.set(ref.streamId, { active: true, parent, root, nextItem: 0, credit: 0, status: null, mode: ref.mode, order: ref.order });
    this.activeStreams += refs.length;
  }
  activeDescendants(id) {
    if (this.state === 'failed') fail('state', 'operation failed');
    integer(id, 1, 0xffffffff, 'stream ID');
    if (!this.streams.has(id)) fail('state', 'unknown stream');
    const included = new Set([id]);
    // IDs need not be monotonic. Iterate declaration order: each parent was
    // necessarily declared before its child, so one pass reaches all children.
    for (const [childId, stream] of this.streams) if (included.has(stream.parent)) included.add(childId);
    return [...included].filter(childId => this.streams.get(childId).active).sort((a, b) => a - b);
  }
  summary() {
    const count = (total, statuses) => { const out = new Map([[1, total], [2, 0], [3, 0], [4, 0]]); for (const status of statuses) if (status !== null) out.set(status + 2, out.get(status + 2) + 1); return out; };
    return new Map([[1, count(this.roots.size, this.roots.values())], [2, count(this.streams.size, [...this.streams.values()].map(stream => stream.status))]]);
  }
  finish() {
    if (this.state !== 'complete' && this.state !== 'rejected') { this.state = 'failed'; fail('incomplete', 'operation ended without complete or reject'); }
    return this.state;
  }
}
export const OperationTracker = Operation;

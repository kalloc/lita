import { Codec } from './protocol.mjs';
import { ProtocolSession } from './protocol-session.mjs';
import { Descriptor } from './descriptor.mjs';
import { fail } from './types.mjs';
import { MAX_JSON_BYTES, ownJSON, parseJSON, stringifyJSON } from './json-format.mjs';
import { JSONMapping } from './json-mapping.mjs';

const check = (condition, message) => { if (!condition) fail('json', message); };
const internals = new WeakMap();

/** Bidirectional named JSON codec owning one profile 0.6 logical session. */
export class JSONSession {
  #session; #mapping; #codec = new Codec({ profile: '0.6' });
  #queue = Promise.resolve(); #failed = false; #finished = false;
  constructor(options = {}) {
    this.#session = new ProtocolSession(options); this.#mapping = new JSONMapping(this.#session);
    internals.set(this, { enqueue: (work, error) => this.#enqueue(work, error), decode: (direction, bytes) => this.#decode(direction, bytes) });
  }
  get state() { return this.#failed ? 'failed' : this.#session.state; }
  get descriptor() { return this.#session.descriptor && new Descriptor(this.#session.descriptor.value); }
  get principal() { return this.#session.principal; }
  get subject() { return this.#session.subject; }
  get roles() { return this.#session.roles; }
  get activeOperations() { return this.#session.activeOperations; }
  get contract() { return this.#session.contract; }
  #enqueue(work, snapshotError) {
    const pending = this.#queue.then(async () => {
      check(!this.#failed, 'JSON session has failed'); check(!this.#finished, 'JSON session is finished');
      if (snapshotError) throw snapshotError;
      return work();
    }).catch(error => { this.#failed = true; throw error; });
    this.#queue = pending.catch(() => {}); return pending;
  }
  #encode(direction, event, line) {
    let bytes, snapshotError;
    try { bytes = this.#codec.encode(event); } catch (error) { snapshotError = error; }
    return this.#enqueue(async () => {
      const owned = this.#codec.decodeEvent(bytes, direction);
      const { output, context } = this.#mapping.convert(owned, true);
      const json = stringifyJSON(output);
      await this.#session.accept(direction, owned); this.#mapping.commit(owned, context);
      if (!line) return json;
      const result = new Uint8Array(json.length + 1); result.set(json); result[json.length] = 10; return result;
    }, snapshotError);
  }
  encodeEvent(direction, event) { return this.#encode(direction, event, false); }
  encodeLine(direction, event) { return this.#encode(direction, event, true); }
  async #decode(direction, bytes) {
    const { output: event, context } = this.#mapping.convert(parseJSON(bytes), false);
    this.#codec.validateEvent(event, direction);
    await this.#session.accept(direction, event); this.#mapping.commit(event, context); return event;
  }
  decodeEvent(direction, input) {
    let bytes, snapshotError;
    try { bytes = ownJSON(input); } catch (error) { snapshotError = error; }
    return this.#enqueue(() => this.#decode(direction, bytes), snapshotError);
  }
  bindContract(controlId, requested, accepted) {
    let first, second, snapshotError;
    try {
      check(requested instanceof Uint8Array && accepted instanceof Uint8Array, 'header contracts must be byte arrays');
      check(requested.length === 32 && accepted.length === 32, 'header contracts must be bin32');
      first = Uint8Array.from(requested); second = Uint8Array.from(accepted);
    } catch (error) { snapshotError = error; }
    return this.#enqueue(() => this.#session.bindContract(controlId, first, second), snapshotError);
  }
  finish() {
    return this.#enqueue(async () => { const state = await this.#session.finish(); this.#finished = true; return state; });
  }
}

/** Incremental LF-delimited UTF-8 records for one side of a JSONSession. */
export class JSONLineDecoder {
  #internal; #direction; #buffer = new Uint8Array(0); #length = 0; #failed = false; #finished = false;
  constructor(session, direction) {
    check(internals.has(session), 'JSONLineDecoder requires a JSONSession');
    check(direction === 'client' || direction === 'server', 'invalid JSON line direction');
    this.#internal = internals.get(session); this.#direction = direction;
  }
  #append(bytes) {
    const needed = this.#length + bytes.length;
    check(needed <= MAX_JSON_BYTES, 'JSON line exceeds 8 MiB');
    if (needed > this.#buffer.length) {
      const capacity = Math.min(MAX_JSON_BYTES, Math.max(4096, this.#buffer.length * 2, needed));
      const grown = new Uint8Array(capacity); grown.set(this.#buffer.subarray(0, this.#length)); this.#buffer = grown;
    }
    this.#buffer.set(bytes, this.#length); this.#length = needed;
  }
  feed(input) {
    let bytes, snapshotError;
    try { check(input instanceof Uint8Array, 'JSON chunks must be byte arrays'); bytes = Uint8Array.from(input); }
    catch (error) { snapshotError = error; }
    // Queue the entire feed immediately on the logical session. A following
    // finish or opposite-direction message cannot overtake its complete lines.
    return this.#internal.enqueue(async () => {
      try {
        check(!this.#failed && !this.#finished, 'JSON line decoder is closed');
        const events = []; let start = 0;
        for (let index = 0; index < bytes.length; index++) {
          check(bytes[index] !== 13, 'raw CR/CRLF is not permitted in NDJSON');
          if (bytes[index] !== 10) continue;
          this.#append(bytes.subarray(start, index));
          check(this.#length > 0, 'empty JSON line');
          const record = this.#buffer.subarray(0, this.#length); this.#length = 0;
          // The session queue keeps this view stable until decoding finishes;
          // only then can another line reuse the bounded contiguous buffer.
          events.push(await this.#internal.decode(this.#direction, record)); start = index + 1;
        }
        this.#append(bytes.subarray(start)); return events;
      } catch (error) { this.#failed = true; throw error; }
    }, snapshotError);
  }
  finish() {
    return this.#internal.enqueue(() => {
      try {
        check(!this.#failed && !this.#finished, 'JSON line decoder is closed');
        check(this.#length === 0, 'NDJSON ended without its final LF'); this.#finished = true;
      } catch (error) { this.#failed = true; throw error; }
    });
  }
}

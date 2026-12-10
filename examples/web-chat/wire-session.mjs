import { Codec, JSONSession, ProtocolSession } from '@lita/protocol';
import { SUBPROTOCOLS } from './contract.mjs';

const textDecoder = new TextDecoder('utf-8', { fatal: true });

/** A WebSocket message is one event, with no extra byte-stream framing. */
export class WireSession {
  #encoding; #session; #codec;
  #queue = Promise.resolve(); #failed = false; #finished = false;

  constructor({ encoding = 'json', ...options } = {}) {
    if (!Object.hasOwn(SUBPROTOCOLS, encoding)) throw new Error('Choose JSON or MessagePack.');
    this.#encoding = encoding;
    this.#session = encoding === 'json' ? new JSONSession(options) : new ProtocolSession(options);
    if (encoding === 'msgpack') this.#codec = new Codec({ profile: '0.6' });
  }
  get state() { return this.#failed ? 'failed' : this.#session.state; }
  get principal() { return this.#session.principal; }
  get subject() { return this.#session.subject; }

  #enqueue(work, snapshotError) {
    const pending = this.#queue.then(async () => {
      if (this.#failed || this.#finished) throw new Error('The wire session is closed.');
      if (snapshotError) throw snapshotError;
      return work();
    }).catch(error => { this.#failed = true; throw error; });
    this.#queue = pending.catch(() => {}); return pending;
  }

  encodeEvent(direction, event) {
    if (this.#encoding === 'json')
      return this.#session.encodeEvent(direction, event).then(bytes => textDecoder.decode(bytes));
    // Own the exact event bytes before entering the asynchronous session gate.
    let bytes, snapshotError;
    try { bytes = Uint8Array.from(this.#codec.encodeEvent(event, direction)); }
    catch (error) { snapshotError = error; }
    return this.#enqueue(async () => {
      await this.#session.accept(direction, this.#codec.decodeEvent(bytes, direction));
      return bytes;
    }, snapshotError);
  }

  decodeEvent(direction, payload) {
    if (this.#encoding === 'json') return this.#session.decodeEvent(direction, payload);
    let bytes, snapshotError;
    try {
      if (!(payload instanceof Uint8Array)) throw new Error('Expected a MessagePack byte array.');
      bytes = Uint8Array.from(payload);
    } catch (error) { snapshotError = error; }
    return this.#enqueue(async () => {
      const event = this.#codec.decodeEvent(bytes, direction);
      await this.#session.accept(direction, event);
      return event;
    }, snapshotError);
  }

  finish() {
    if (this.#encoding === 'json') return this.#session.finish();
    return this.#enqueue(async () => { await this.#session.finish(); this.#finished = true; });
  }
}

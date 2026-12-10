import { Op, auth, branch, connect, input, inputEnd, sessionQuery, sessionUpdate, updateBranch } from '@lita/protocol';
import { SUBPROTOCOLS, chatDescriptor, map, messageSelection, normalizeName, normalizeRoom,
  profileSelection, readMessage, readProfile, validateProfile, validateText } from './contract.mjs';
import { WireSession } from './wire-session.mjs';

const noop = () => {};
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  // Transport failure may precede the caller reaching its await.
  promise.catch(noop);
  return { promise, resolve, reject };
};

/** One browser/Node client, one authenticated session, one duplex chat. */
export class ChatClient {
  #baseURL; #callbacks; #state = 'idle'; #socket; #session; #abort;
  #incoming = Promise.resolve(); #outgoing = Promise.resolve();
  #join; #end; #leavePromise; #joinTimer; #endTimer;
  #pending = new Map(); #profileCounter = 0; #inputSeq = 1; #packetId = 0;
  #name; #room; #demoReplies; #encoding; #expiresAt; #token; #profile;
  #finished = false; #error = null;

  constructor({ baseURL = globalThis.location?.origin, onStatus = noop,
    onMessage = noop, onProfile = noop, onError = noop } = {}) {
    this.#baseURL = baseURL;
    this.#callbacks = { onStatus, onMessage, onProfile, onError };
  }
  get state() { return this.#state; }
  #status(state, message = '') {
    this.#state = state; this.#callbacks.onStatus({ state, message });
  }
  #fail(error) {
    if (this.#error || this.#finished) return;
    this.#error = error instanceof Error ? error : new Error(String(error));
    clearTimeout(this.#joinTimer); clearTimeout(this.#endTimer);
    this.#abort?.abort(); this.#token = undefined;
    this.#join?.reject(this.#error); this.#end?.reject(this.#error);
    for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(this.#error); }
    this.#pending.clear();
    this.#status('error', this.#error.message);
    this.#socket?.close();
    this.#callbacks.onError(this.#error);
  }
  #send(makeEvent) {
    const operation = this.#outgoing.then(async () => {
      if (this.#error) throw this.#error;
      if (this.#socket?.readyState !== WebSocket.OPEN) throw new Error('The chat connection is closed.');
      if (this.#socket.bufferedAmount > 1024 * 1024) throw new Error('The connection is too slow. Join again when it recovers.');
      const event = typeof makeEvent === 'function' ? makeEvent() : makeEvent;
      // WireSession performs the session transition exactly once per event.
      this.#socket.send(await this.#session.encodeEvent('client', event));
    });
    this.#outgoing = operation.catch(error => this.#fail(error));
    return operation;
  }

  async join({ name, room = 'lobby', demoReplies = true, encoding = 'json' }) {
    if (this.#state !== 'idle') throw new Error('Create a new ChatClient for each session.');
    this.#name = normalizeName(name); this.#room = normalizeRoom(room);
    if (!Object.hasOwn(SUBPROTOCOLS, encoding)) throw new Error('Choose JSON or MessagePack.');
    this.#encoding = encoding;
    if (typeof demoReplies !== 'boolean') throw new Error('Invalid demo reply setting.');
    this.#demoReplies = demoReplies;
    this.#join = deferred(); this.#abort = new AbortController();
    this.#joinTimer = setTimeout(() => this.#fail(new Error('Connecting took too long. Try joining again.')), 10000);
    this.#status('connecting');
    try {
      const response = await fetch(new URL('/api/token', this.#baseURL), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: this.#name }), signal: this.#abort.signal,
      });
      const credential = await response.json();
      if (!response.ok) throw new Error(credential.error || 'Could not sign in.');
      this.#name = credential.name; this.#expiresAt = credential.expiresAt; this.#token = credential.token;
      this.#session = new WireSession({ side: 'client', descriptor: chatDescriptor, encoding });
      const url = new URL('/lita', this.#baseURL); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = this.#socket = new WebSocket(url, SUBPROTOCOLS[encoding]);
      socket.binaryType = 'arraybuffer';
      socket.addEventListener('message', event => {
        this.#incoming = this.#incoming.then(async () => {
          if (this.#error) return;
          const binary = event.data instanceof ArrayBuffer;
          if (encoding === 'msgpack' ? !binary : typeof event.data !== 'string')
            throw new Error(`The server sent a frame that does not match ${encoding}.`);
          const native = await this.#session.decodeEvent('server', binary ? new Uint8Array(event.data) : event.data);
          await this.#receive(native);
        }).catch(error => this.#fail(error));
      });
      socket.addEventListener('error', () => this.#fail(new Error('The chat connection failed.')));
      socket.addEventListener('close', event => {
        // A close event can arrive while the final COMPLETE is still decoding.
        void this.#incoming.then(() => {
          if (!this.#finished && !this.#error)
            this.#fail(new Error(event.code === 4001 ? 'Session expired. Join again.' : 'The connection ended before the chat completed.'));
        });
      });
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', () => reject(new Error('Could not open the chat connection.')), { once: true });
        socket.addEventListener('close', () => reject(new Error('The chat connection closed.')), { once: true });
      });
      if (socket.protocol !== SUBPROTOCOLS[encoding]) throw new Error('The server did not select the requested Lita protocol.');
      await this.#send(connect('control', await chatDescriptor.fingerprint()));
      return await this.#join.promise;
    } catch (error) { this.#fail(error); throw this.#error ?? error; }
  }

  #profileRequest(update) {
    const id = `profile-${++this.#profileCounter}`, pending = deferred();
    pending.timer = setTimeout(() => this.#fail(new Error('The profile request timed out.')), 8000);
    this.#pending.set(id, pending);
    const request = update === undefined
      ? sessionQuery(id, [branch(2, 1, map([]), profileSelection())])
      : sessionUpdate(id, [updateBranch(2, 2, map([]), profileSelection())], {
        ackMode: 0, data: map([[1, update.avatar], [2, update.bio], [3, update.location]]),
      });
    void this.#send(request).catch(error => pending.reject(error));
    return pending.promise;
  }

  async #receive(event) {
    const op = event.get(1), id = event.get(2);
    if (op === Op.CONNECTED) {
      this.#status('authenticating');
      await this.#send(auth('control', this.#token)); this.#token = undefined;
      return;
    }
    if (op === Op.AUTHENTICATED) {
      this.#status('joining');
      // Awaiting a response inside this incoming queue would block that response.
      void this.#profileRequest().then(() => this.#send(sessionUpdate('chat', [
        updateBranch(1, 1, map([[1, this.#room], [2, this.#demoReplies]]), messageSelection()),
      ], { flow: 0, ackMode: 0 }))).catch(error => this.#fail(error));
      return;
    }
    const pending = this.#pending.get(id);
    if (pending) {
      if (op === Op.RESULT) pending.result = readProfile(event.get(9));
      if (op === Op.REJECT || op === Op.ERROR) {
        pending.error = new Error(event.get(10).get(2));
        if (op === Op.REJECT) {
          clearTimeout(pending.timer); this.#pending.delete(id); pending.reject(pending.error);
        }
      }
      if (op === Op.COMPLETE) {
        clearTimeout(pending.timer); this.#pending.delete(id);
        if (pending.error || event.get(14) !== 0 || !pending.result)
          pending.reject(pending.error ?? new Error('The profile request did not complete.'));
        else {
          this.#profile = pending.result; this.#callbacks.onProfile({ ...this.#profile });
          pending.resolve({ ...this.#profile });
        }
      }
      return;
    }
    if (op === Op.AUTH_ERROR || op === Op.REJECT || op === Op.ERROR)
      throw new Error(event.get(10)?.get(2) ?? 'The server rejected the request.');
    if (id !== 'chat') throw new Error('Unexpected server operation.');
    if (op === Op.START || op === Op.STREAM_END) return;
    if (op === Op.RESULT) {
      clearTimeout(this.#joinTimer); this.#status('ready');
      this.#join.resolve({ name: this.#name, room: this.#room, encoding: this.#encoding,
        expiresAt: this.#expiresAt, profile: { ...this.#profile } });
      return;
    }
    if (op === Op.STREAM_ITEM) { this.#callbacks.onMessage(readMessage(event.get(9))); return; }
    if (op === Op.COMPLETE) {
      if (event.get(14) !== 0) throw new Error('The chat did not complete successfully.');
      await this.#session.finish(); this.#finished = true;
      clearTimeout(this.#endTimer); this.#status('closed'); this.#end?.resolve();
      this.#socket.close(1000, 'Chat complete.'); return;
    }
    throw new Error('Unexpected chat event.');
  }

  async send(text) {
    if (this.#state !== 'ready') throw new Error('Join a room before sending a message.');
    const value = validateText(text);
    await this.#send(() => input('chat', this.#inputSeq++, ++this.#packetId, map([[1, value]])));
    // This means queued to the socket, not a delivery or durability ACK.
  }
  updateProfile(value) {
    if (this.#state !== 'ready') return Promise.reject(new Error('Join a room before editing your profile.'));
    return this.#profileRequest(validateProfile(value));
  }
  leave() {
    if (this.#leavePromise) return this.#leavePromise;
    this.#leavePromise = this.#leave(); return this.#leavePromise;
  }
  async #leave() {
    if (this.#finished || this.#error || this.#state === 'idle') {
      this.#socket?.close(); if (!this.#error) this.#status('closed'); return;
    }
    if (this.#state !== 'ready') {
      this.#fail(new Error('Joining was cancelled.')); return;
    }
    this.#status('closing'); this.#end = deferred();
    this.#endTimer = setTimeout(() => this.#fail(new Error('The chat did not finish before the connection closed.')), 8000);
    // Complete any already submitted profile call before finishing the session.
    await Promise.all([...this.#pending.values()].map(pending => pending.promise.catch(noop)));
    await this.#send(() => inputEnd('chat', this.#inputSeq++, this.#packetId));
    await this.#end.promise;
  }
}

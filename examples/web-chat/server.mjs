import { createServer } from 'node:http';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { WebSocketServer, WebSocket } from 'ws';
import { Op, StreamRef, authenticated, connected, discovered } from '@lita/protocol';
import { AUDIENCE, ISSUER, SUBPROTOCOLS, chatDescriptor, map, messageValue, profileValue,
  project, normalizeName, normalizeRoom, validateProfile, validateText } from './contract.mjs';
import { WireSession } from './wire-session.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const MAX_WIRE_BYTES = 64 * 1024, MAX_BUFFERED_BYTES = 1024 * 1024;
const counts = (total, succeeded, failed = 0, cancelled = 0) => map([[1, total], [2, succeeded], [3, failed], [4, cancelled]]);
const summary = (streams = 0, cancelled = false) => map([[1, counts(1, 1)],
  [2, cancelled ? counts(streams, 0, 0, streams) : counts(streams, streams)]]);
const event = (op, id, seq, entries = []) => map([[1, op], [2, id], [3, seq], ...entries]);
const fault = (code, message) => map([[1, code], [2, message]]);
const encoder = new TextDecoder('utf-8', { fatal: true });
const botProfile = Object.freeze({ name: 'Lita Bot', avatar: '', bio: 'A local, deterministic demo responder.', location: 'This server' });

function safeAvatar(value) {
  if (!value) return;
  const [header, encoded] = value.split(',');
  const bytes = Buffer.from(encoded, 'base64');
  const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (bytes.toString('base64') !== encoded ||
      !(header === 'data:image/png;base64' && png || header === 'data:image/jpeg;base64' && jpeg || header === 'data:image/webp;base64' && webp))
    throw new Error('The avatar must contain a valid PNG, JPEG or WebP image.');
}

/** Start a self-contained in-memory example. No external service or API key. */
export async function createChatServer({ port = 0, host = '127.0.0.1', tokenTtlSeconds = 3600,
  demoDelayMs = 450, maxProfiles = 256, maxConnections = 64 } = {}) {
  if (!Number.isInteger(tokenTtlSeconds) || tokenTtlSeconds < 1 || tokenTtlSeconds > 86400) throw new Error('Invalid token lifetime');
  if (!Number.isFinite(demoDelayMs) || demoDelayMs < 0 || demoDelayMs > 5000) throw new Error('Invalid demo delay');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keyId = randomUUID(), publicBytes = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const keys = [{ kid: keyId, alg: 'Ed25519', key: publicBytes }];
  const hash = await chatDescriptor.fingerprint();
  const profiles = new Map(), rooms = new Map(), connections = new Set();
  let stopping = false, closePromise;
  const bundle = await build({ absWorkingDir: ROOT, entryPoints: ['client.mjs'], bundle: true,
    platform: 'browser', format: 'esm', target: 'es2022', write: false, legalComments: 'inline' });
  const assets = new Map([
    ['/', ['text/html; charset=utf-8', await readFile(new URL('./public/index.html', import.meta.url))]],
    ['/styles.css', ['text/css; charset=utf-8', await readFile(new URL('./public/styles.css', import.meta.url))]],
    ['/app.mjs', ['text/javascript; charset=utf-8', await readFile(new URL('./public/app.mjs', import.meta.url))]],
    ['/client.js', ['text/javascript; charset=utf-8', bundle.outputFiles[0].contents]],
  ]);

  function sameOrigin(request) {
    if (!request.headers.origin) return true; // Non-browser clients still need a signed token.
    try { return new URL(request.headers.origin).host === request.headers.host; } catch { return false; }
  }
  function json(response, status, value) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(value));
  }
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      if (!sameOrigin(request)) return json(response, 403, { error: 'Use the same origin as the chat.' });
      if (request.method === 'POST' && request.url === '/api/token') {
        if ((request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() !== 'application/json')
          return json(response, 415, { error: 'Use application/json.' });
        const parts = []; let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 4096) { json(response, 413, { error: 'Login request is too large.' }); return; }
          parts.push(chunk);
        }
        const body = JSON.parse(encoder.decode(Buffer.concat(parts)));
        if (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'name'))
          return json(response, 400, { error: 'Provide only a display name.' });
        const name = normalizeName(body.name);
        if (!profiles.has(name)) {
          if (profiles.size >= maxProfiles) return json(response, 429, { error: 'The demo profile limit has been reached. Restart the server to clear it.' });
          profiles.set(name, { name, avatar: '', bio: '', location: '' });
        }
        const now = Math.floor(Date.now() / 1000), expiresAt = now + tokenTtlSeconds;
        const header = Buffer.from(JSON.stringify({ alg: 'Ed25519', kid: keyId, typ: 'lita+jwt' })).toString('base64url');
        const claims = Buffer.from(JSON.stringify({ iss: ISSUER, aud: AUDIENCE, sub: name, iat: now,
          exp: expiresAt, roles: ['member'] })).toString('base64url');
        const unsigned = `${header}.${claims}`, signature = sign(null, Buffer.from(unsigned), privateKey).toString('base64url');
        return json(response, 200, { token: `${unsigned}.${signature}`, name, expiresAt });
      }
      if (request.method === 'GET' && request.url === '/health') return json(response, 200, { ok: true });
      if (request.method === 'GET' && assets.has(pathname)) {
        const [type, content] = assets.get(pathname); response.writeHead(200, { 'Content-Type': type }); response.end(content); return;
      }
      json(response, 404, { error: 'Not found.' });
    } catch (error) {
      if (!response.headersSent) json(response, 400, { error: error instanceof SyntaxError ? 'Invalid JSON.' : error.message });
      else response.end();
    }
  });
  server.requestTimeout = 10000; server.headersTimeout = 10000;
  const supportedProtocols = new Set(Object.values(SUBPROTOCOLS));
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_WIRE_BYTES, perMessageDeflate: false,
    handleProtocols: protocols => [...protocols].find(protocol => supportedProtocols.has(protocol)) ?? false });
  server.on('upgrade', (request, socket, head) => {
    if (stopping || connections.size >= maxConnections || request.url !== '/lita' || !sameOrigin(request) ||
        !(request.headers['sec-websocket-protocol'] ?? '').split(',').some(protocol => supportedProtocols.has(protocol.trim()))) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return;
    }
    sockets.handleUpgrade(request, socket, head, ws => sockets.emit('connection', ws));
  });

  function detach(ctx) {
    if (ctx.chat) rooms.get(ctx.chat.room)?.clients.delete(ctx);
    clearTimeout(ctx.handshakeTimer); clearTimeout(ctx.expiryTimer);
    for (const timer of ctx.botTimers) clearTimeout(timer);
    ctx.botTimers.clear();
  }
  function fail(ctx, code = 1008, reason = 'Invalid chat request.') {
    if (ctx.ended) return;
    ctx.ended = true; detach(ctx);
    if (ctx.socket.readyState === WebSocket.OPEN) ctx.socket.close(code, Buffer.from(reason).subarray(0, 100).toString());
    else ctx.socket.terminate();
  }
  function queue(ctx, work) {
    if (ctx.ended || ctx.finished) return Promise.resolve();
    if (++ctx.pending > 64) { ctx.pending--; fail(ctx, 1008, 'Too many queued messages.'); return Promise.resolve(); }
    const operation = ctx.queue.then(async () => { if (!ctx.ended && !ctx.finished) await work(); });
    ctx.queue = operation.catch(() => fail(ctx)).finally(() => { ctx.pending--; });
    return ctx.queue;
  }
  async function send(ctx, native) {
    if (ctx.ended || ctx.socket.readyState !== WebSocket.OPEN) throw new Error('Connection closed');
    if (ctx.socket.bufferedAmount > MAX_BUFFERED_BYTES) throw new Error('Slow consumer');
    const payload = await ctx.session.encodeEvent('server', native);
    await new Promise((resolve, reject) => ctx.socket.send(payload, error => error ? reject(error) : resolve()));
  }
  async function reject(ctx, id, message) {
    await send(ctx, event(Op.REJECT, id, 0, [[10, fault('INVALID_REQUEST', message)]]));
  }
  async function emitMessage(ctx, message) {
    const chat = ctx.chat;
    if (!chat || chat.finished) return;
    await send(ctx, event(Op.STREAM_ITEM, chat.id, chat.seq++, [[11, 1], [12, chat.item++],
      [9, project(messageValue(message), chat.selection)]]));
  }
  async function finishChat(ctx, cancelled = false) {
    const chat = ctx.chat;
    if (!chat || chat.finished) return;
    chat.finished = true; rooms.get(chat.room)?.clients.delete(ctx);
    for (const timer of ctx.botTimers) clearTimeout(timer);
    ctx.botTimers.clear();
    await send(ctx, event(Op.STREAM_END, chat.id, chat.seq++, [[11, 1], [14, cancelled ? 2 : 0],
      ...(cancelled ? [[10, fault('CANCELLED', 'Chat closed.')]] : [])]));
    await send(ctx, event(Op.COMPLETE, chat.id, chat.seq++, [[14, cancelled ? 2 : 0], [15, cancelled ? 2 : 0], [16, summary(1, cancelled)]]));
    await ctx.session.finish(); ctx.finished = true; detach(ctx); ctx.socket.close(1000, 'Chat complete.');
  }
  function makeMessage(sender, text, kind = 'message') {
    return { id: randomUUID(), sender, text, timestamp: Date.now(), kind,
      profile: { ...(kind === 'bot' ? botProfile : profiles.get(sender)) } };
  }
  function scheduleBot(ctx, text) {
    const chat = ctx.chat; chat.pendingBots++;
    const timer = setTimeout(() => {
      ctx.botTimers.delete(timer);
      void queue(ctx, async () => {
        const preview = [...text].slice(0, 180).join('');
        await emitMessage(ctx, makeMessage('Lita Bot', `You said: “${preview}”\nThis is a local demo reply. Open another tab to chat with someone else.`, 'bot'));
        chat.pendingBots--;
        if (chat.closing && chat.pendingBots === 0) await finishChat(ctx);
      });
    }, demoDelayMs);
    ctx.botTimers.add(timer);
  }
  async function profileOperation(ctx, request, branch) {
    const id = request.get(2), selection = branch.get(4);
    if (!selection.length) return reject(ctx, id, 'Select profile fields.');
    if (branch.get(2) === 2) {
      if (request.get(22) !== 0) return reject(ctx, id, 'This demo disables acknowledgments.');
      try {
        const value = request.get(9);
        const update = validateProfile({ avatar: value.get(1), bio: value.get(2), location: value.get(3) });
        safeAvatar(update.avatar);
        profiles.set(ctx.session.subject, { name: ctx.session.subject, ...update });
      } catch (error) { return reject(ctx, id, error.message); }
    }
    await send(ctx, event(Op.START, id, 0, [[6, [1]], [7, request.get(5)?.get(1) ?? 0]]));
    await send(ctx, event(Op.RESULT, id, 1, [[8, 1], [9, project(profileValue(profiles.get(ctx.session.subject)), selection)]]));
    await send(ctx, event(Op.COMPLETE, id, 2, [[14, 0], [15, 0], [16, summary()]]));
  }
  async function dispatch(ctx, request) {
    const op = request.get(1), id = request.get(2);
    if (op === Op.DISCOVER) return send(ctx, await discovered(id, chatDescriptor));
    if (op === Op.CONNECT) return send(ctx, connected(id, hash));
    if (op === Op.AUTH) {
      if (!profiles.has(ctx.session.principal.subject)) throw new Error('Unknown profile');
      await send(ctx, authenticated(id, ctx.session.principal));
      clearTimeout(ctx.handshakeTimer);
      ctx.expiryTimer = setTimeout(() => fail(ctx, 4001, 'Session expired. Join again.'),
        Math.max(0, ctx.session.principal.expiresAt * 1000 - Date.now()));
      return;
    }
    if (op === Op.QUERY || op === Op.UPDATE) {
      const branches = request.get(4).get(3);
      if (branches.length !== 1) return reject(ctx, id, 'Use one operation at a time.');
      const branch = branches[0];
      if (branch.get(1) === 2) return profileOperation(ctx, request, branch);
      if (ctx.chat) return reject(ctx, id, 'A chat stream is already open.');
      if (request.get(22) !== 0 || (request.get(5)?.get(1) ?? 0) !== 0) return reject(ctx, id, 'Use transport flow and no acknowledgments.');
      if (!branch.get(4).length) return reject(ctx, id, 'Select message fields.');
      let roomName;
      try { roomName = normalizeRoom(branch.get(3).get(1)); } catch (error) { return reject(ctx, id, error.message); }
      if (!rooms.has(roomName)) {
        if (rooms.size >= 32) return reject(ctx, id, 'The demo room limit has been reached.');
        rooms.set(roomName, { clients: new Set(), history: [] });
      }
      const room = rooms.get(roomName), history = [...room.history];
      ctx.chat = { id, room: roomName, selection: branch.get(4), seq: 2, item: 0,
        demoReplies: branch.get(3).get(2), pendingBots: 0, closing: false, finished: false };
      room.clients.add(ctx);
      await send(ctx, event(Op.START, id, 0, [[6, [1]], [7, 0]]));
      await send(ctx, event(Op.RESULT, id, 1, [[8, 1], [9, new StreamRef(1, 1, 0)]]));
      for (const message of history) await emitMessage(ctx, message);
      return;
    }
    const chat = ctx.chat;
    if (!chat || id !== chat.id) throw new Error('Unknown chat');
    if (op === Op.INPUT) {
      const text = validateText(request.get(9).get(1));
      const message = makeMessage(ctx.session.subject, text), room = rooms.get(chat.room);
      room.history.push(message); if (room.history.length > 50) room.history.shift();
      // Deliver the accepted input to its sender before a queued input_end can
      // complete that operation. Other connections retain their own queues.
      await emitMessage(ctx, message);
      for (const target of room.clients) if (target !== ctx)
        void queue(target, () => !target.chat.closing && emitMessage(target, message));
      if (chat.demoReplies) scheduleBot(ctx, text);
      return;
    }
    if (op === Op.INPUT_END) {
      chat.closing = true; rooms.get(chat.room)?.clients.delete(ctx);
      if (!chat.pendingBots) await finishChat(ctx);
      return;
    }
    if (op === Op.CANCEL) {
      // The demo exposes a single root stream: cancel the whole operation.
      if (request.get(17) !== 0) throw new Error('Cancel the request to leave the chat');
      return finishChat(ctx, true);
    }
    throw new Error('Unsupported chat event');
  }
  sockets.on('connection', socket => {
    const encoding = socket.protocol === SUBPROTOCOLS.msgpack ? 'msgpack' : 'json';
    const ctx = { socket, session: new WireSession({ side: 'server', descriptor: chatDescriptor, keys, encoding }),
      queue: Promise.resolve(), pending: 0, ended: false, finished: false, chat: null, botTimers: new Set() };
    connections.add(ctx);
    ctx.handshakeTimer = setTimeout(() => fail(ctx, 1008, 'Sign in before starting the chat.'), 10000);
    socket.on('message', (raw, binary) => {
      if (binary !== (encoding === 'msgpack')) { fail(ctx, 1003, 'Message type does not match the selected encoding.'); return; }
      void queue(ctx, async () => dispatch(ctx, await ctx.session.decodeEvent('client', raw)));
    });
    socket.on('error', () => fail(ctx));
    socket.on('close', () => {
      ctx.ended = true; detach(ctx); connections.delete(ctx);
      if (!ctx.finished) void ctx.queue.then(() => ctx.session.finish()).catch(() => {}); // Abrupt EOF remains incomplete.
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  const address = server.address(), visibleHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  return {
    url: `http://${visibleHost.includes(':') ? `[${visibleHost}]` : visibleHost}:${address.port}`,
    close() {
      if (closePromise) return closePromise;
      stopping = true;
      closePromise = (async () => {
        for (const ctx of [...connections]) { ctx.ended = true; detach(ctx); }
        for (const socket of sockets.clients) socket.terminate();
        await new Promise(resolve => sockets.close(resolve));
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      })();
      return closePromise;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const app = await createChatServer({ port: Number(process.env.PORT ?? 3000), host: process.env.HOST ?? '127.0.0.1' });
  console.log(`Lita web chat: ${app.url}\nOpen two tabs with different names, or enable demo replies.`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close().then(() => process.exit(0)));
}

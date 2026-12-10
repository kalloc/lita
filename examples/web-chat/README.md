# Lita web chat

A runnable browser application using the JavaScript Lita SDK over real WebSockets.
Choose JSON or binary MessagePack at login, enter a display name to receive a
signed token, and send and receive room messages through one duplex operation.
Profiles have an avatar, name, bio, and location. Both profile reads and edits
also use Lita.

## Run

From the repository root, with Node.js 22 or newer:

```sh
cd examples/web-chat
npm ci
npm start
```

Open **http://localhost:3000**. Select **JSON** or **MessagePack (binary)** in the
login form. Open a second tab with a different name in the same room to chat
between users; participants can use different encodings. The **Open another tab**
link preserves the room.
The optional **Demo replies** setting enables a local deterministic responder
for that participant; no external service or API key is needed.

Click **Edit profile** to choose an initials avatar or upload a PNG, JPEG, or WebP
photo, and edit your bio and location. The browser crops uploads to a 96 × 96 JPEG.
Click a message author's name or avatar to view their profile.

`PORT` defaults to `3000`; `HOST` defaults to `127.0.0.1`. `npm run dev` watches
the server's imported modules. Restart after editing `public/` or `client.mjs`,
which are loaded and bundled at startup. Use HTTPS when hosting outside localhost:
the browser SDK uses Web Crypto, and the token belongs to that connection's
trusted origin.

## Protocol flow

| Step | Exchange | Purpose |
| --- | --- | --- |
| Login | HTTP `POST /api/token` with `{ "name": "Alice" }` | Issue an Ed25519-signed `lita+jwt` with the name as `sub` and the `member` role |
| Connect | WebSocket `/lita`, selected JSON or MessagePack subprotocol; `connect` / `connected` | Agree on the bundled descriptor's content hash once |
| Authorize | `auth` / `authenticated` | Verify the token on the server and bind the subject to the session |
| Read profile | `Profile.me` query | Load the signed-in user's name, avatar, bio, and location |
| Join | `Chat.join` update | Open `stream<ChatInput,open>` input and `stream<ChatMessage,open>` output |
| Send | `input` records | Stream user-written messages into the existing update |
| Receive | `stream_item` records | Receive accepted own messages, room messages, and optional private demo replies |
| Edit profile | `Profile.save` unary update on the same connection | Save avatar, bio, and location, then return the selected profile |
| Leave | `input_end`, then `stream_end` and `complete` | Close input, drain pending demo replies, and finish the operation and session |

The browser already has the descriptor, so it skips discovery. The server still
implements the predefined `discover` method: without a hash it returns the
current descriptor; a supplied hash must match this example's one supported
schema. Application calls do not repeat the schema or its hash.

### Choose the encoding at login

| Choice | WebSocket subprotocol | Application messages |
| --- | --- | --- |
| JSON (default) | `lita.v0.6.json` | Text messages containing named JSON objects |
| MessagePack (binary) | `lita.v0.6.msgpack` | Binary messages containing numeric-key MessagePack events |

The choice applies to both directions for the entire connection, including
schema negotiation, authentication, chat input/output, and profile calls.
Switch user to reconnect with another encoding. Both encodings share the same
descriptor, authorization, handlers, and room state. Each WebSocket message
contains one event; WebSocket supplies the boundary, so MessagePack events do
not include the byte-stream LITA prefix or a separate length header.

The HTTP token bootstrap accepts a JSON display name for both choices. The
subsequent Lita session uses the selected encoding. Programmatic clients pass
`encoding: 'json'` or `encoding: 'msgpack'` to `ChatClient.join()`.

Every update uses **`ackMode: "none"`**. There are no ACK or NACK records.
`send()` finishing means the frame was queued to the socket. The UI displays
messages when they arrive in the server stream; it does not claim delivery,
read status, or durable storage. An interrupted connection is incomplete, and
the client does not automatically replay uncertain sends.

The server derives authorship from the verified JWT subject. `ChatInput` has
only `text`; a client cannot override the sender in a packet. The server assigns
the resulting message ID. The protocol envelope still carries its operation ID,
event sequence, and input packet sequence; no extra client ID is needed.
`Profile.save` cannot change the name or select another user's profile.

### Actual named JSON shapes

After connection and authorization, the chat update looks like this:

```json
{
  "op": 4,
  "requestId": "chat",
  "seq": 0,
  "ackMode": "none",
  "options": { "flow": "transport" },
  "select": {
    "format": 1,
    "branches": [{
      "api": "Chat",
      "method": "join",
      "args": { "room": "lobby", "demoReplies": false },
      "select": {
        "id": true,
        "sender": true,
        "text": true,
        "timestamp": true,
        "kind": true,
        "profile": {
          "select": { "name": true, "avatar": true, "bio": true, "location": true }
        }
      }
    }]
  }
}
```

Once the server returns the output stream reference, send packets on that same
request. `seq` and `packetId` increase for each subsequent input:

```json
{
  "op": 34,
  "requestId": "chat",
  "seq": 1,
  "packetId": 1,
  "data": { "text": "Hello!" }
}
```

In JSON, message output is an ordinary object with a nested profile. `timestamp`
is a decimal string because the schema declares `u64`; in MessagePack it retains
its native unsigned integer representation. The application converts its
millisecond value to a JavaScript number after SDK validation. `JSONSession`
resolves names, aliases, and local slots for JSON. MessagePack carries numeric
keys directly. The server projects output through each participant's accepted
selection plan in both modes.

## Files

| File | Responsibility |
| --- | --- |
| [contract.mjs](contract.mjs) | Descriptor, model conversions, projection, and application limits |
| [server.mjs](server.mjs) | HTTP token issuer, WebSocket adapter, room handlers, profile storage, and local responder |
| [client.mjs](client.mjs) | Browser/Node `ChatClient`, handshake, profile calls, duplex input/output, and graceful shutdown |
| [wire-session.mjs](wire-session.mjs) | JSON/MessagePack WebSocket payloads with one serialized session transition per event |
| [public/app.mjs](public/app.mjs) | UI, message rendering, avatar resizing, and profile dialogs |
| [test/integration.test.mjs](test/integration.test.mjs) | Real JSON/MessagePack socket tests with independent SDK validation |
| [test/browser.mjs](test/browser.mjs) | Real Chromium tests and desktop/mobile screenshots |

The server bundles the browser SDK with esbuild at startup. The local
`@lita/protocol` dependency is copied from `../../libs/js` by `npm ci`; no separate
SDK install or published npm package is required. After editing SDK source,
rerun `npm ci` in this directory to refresh the copy.

## Verify

```sh
npm test
npm run test:browser
```

On Linux the browser test uses the Chromium binary bundled in the development
dependencies. On macOS or Windows, install Playwright's browser once:

```sh
npx playwright install chromium
npm run test:browser
```

`LITA_CHROMIUM_EXECUTABLE` can select an existing compatible Chromium binary.
Browser reports and screenshots are written to ignored `test-results/`.
The tests inspect actual text and binary socket messages, exercise mixed-encoding
participants and profile reads/edits, reject a mismatched message type, and check
the absence of both ACK and NACK. They verify terminal events rather than
treating a WebSocket close as successful operation completion.

## Demo boundaries

This example deliberately issues a token from a chosen display name. **Names
are not verified accounts**: anyone choosing the same name receives access to
that demo profile. The signed token demonstrates authorization and prevents
packet-level identity substitution; it does not establish ownership of a name.

Profiles, room history, and the signing key are kept in process memory. Restarting
clears them and invalidates earlier tokens. Tokens last one hour by default;
expiry closes an active connection and asks the user to join again. Each room
retains its last 50 human messages. Bot replies are private and are not retained.
Message records carry a profile snapshot taken when sent; updated profiles appear
on subsequent messages.

The demo bounds profiles to 256, rooms to 32, simultaneous connections to 64,
message text to 2,000 characters, bio to 160, location to 60, and avatar data URLs
to 32,768 characters. It accepts only PNG/JPEG/WebP avatar data, checks canonical
base64 and image signatures, renders user text as text, and uses no remote image
URLs. These are example handlers and a small transport adapter; the generic
executor, database integration, and adapter generator remain separate work.

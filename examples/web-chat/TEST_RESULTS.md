# Web chat verification

Verified on 2026-12-10 with Node.js **24.22.3**, npm **11.21.3**, and Chromium
**158.0.8127.0**. The browser test uses Playwright **1.65.2** and the bundled
`@sparticuz/chromium` **158.0.1** binary on Linux.

| Command | Result | Recorded duration |
| --- | --- | --- |
| `npm test` | 13 integration tests passed | 4.854 seconds |
| `npm run test:browser` | 9 grouped end-to-end checks passed; zero page errors | 7.962 seconds |

Integration coverage uses actual HTTP and WebSocket connections, an independent
validating Lita `JSONSession` for JSON, and `Codec` plus `ProtocolSession` for
MessagePack. It covers mixed-encoding room messages and profile updates, correct
text/binary message types, rejection of mismatched message types, signed
identities, room isolation, cached and discovered schemas, optional demo replies,
profile reads/edits and validation, sender/profile substitution attempts,
missing/invalid/expired tokens, active token expiry, wrong input sequences,
immediate input half-close, pending reply drainage, and the public `ChatClient`.
It checks terminal protocol events and the absence of both ACK and NACK.
Inputs contain only text, authorship comes from the authenticated session, and
both participants receive the same server-assigned message ID. Missing-auth and
invalid-signature checks run in both encodings.

Browser coverage uses a JSON participant and MessagePack participants, including
a 390-pixel mobile viewport. Captured binary payloads are independently decoded
as numeric MessagePack events, and every observed frame matches the selected
encoding in both directions. The selector and connected-format label are checked.
It verifies Enter/button sending, shared room links, literal rendering of
HTML/script-looking text, a real PNG upload converted to JPEG, profile data
visible to another participant, message wrapping, profile dialog layout, and
graceful exit through `input_end`, `stream_end`, and `complete`.

`test-results/browser.json` and desktop/mobile/profile screenshots are generated
by the browser command and intentionally ignored by Git. Durations above are
test-run observations, not performance benchmarks. These checks cover this
example; they do not claim new runs of the unchanged Go/Python SDK suites.

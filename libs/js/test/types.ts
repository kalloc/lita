import { Codec, StreamRef, Float64, I64, U64, BigInteger, Decimal, query, branch, field, FrameDecoder, FrameEncoder, Operation, Value, Event, Descriptor, ProtocolSession, JSONSession, JSONLineDecoder, discover, discovered, connect, connected, sessionQuery, sessionUpdate, auth, authenticated, update, updateBranch, input, inputEnd, ack, nack, variant, verifyJWT, Principal, ProtocolState } from '@lita/protocol';
const codec = new Codec({ profile: '0.5' });
const q: Event = query('types', new Uint8Array(32), [branch(1, 1, new Map<number, Value>([[1, 'id']]), [field(1), field(2, [field(1)])])]);
const wire: Uint8Array = codec.encodeEvent(q, 'client');
const decoded: Event = codec.decodeEvent(wire);
const values: Value[] = [new StreamRef(1, 1, 0), new Float64(1), new I64(-1n), new U64(1n), new BigInteger(1n << 100n), new Decimal(-2, 123n)];
codec.decode(codec.encode(values));
const frames = new FrameDecoder(); const encoder = new FrameEncoder(); frames.feed(encoder.encode(q)); frames.finish();
const operation = new Operation({ expectedContract: new Uint8Array(32) }); operation.accept('client', decoded);
// @ts-expect-error string map keys are outside the protocol
codec.encode(new Map([['wrong', 1]]));
// @ts-expect-error direction has only two legal values
codec.encodeEvent(q, 'both');

const schema = new Descriptor(new Map<number, Value>());
const session = new ProtocolSession({ side: 'server', descriptor: schema, keys: [{ kid: 'key-1', alg: 'Ed25519', key: new Uint8Array(32) }] });
const accepted: Promise<string> = session.accept('client', discover('schema'));
const discoveredEvent: Promise<Event> = discovered('schema', schema);
discover('schema-version', new Uint8Array(32));
const connectEvent: Event = connect('control', new Uint8Array(32));
const connectedEvent: Event = connected('control', new Uint8Array(32));
const binding: Promise<ProtocolState> = session.bindContract('control', new Uint8Array(32), new Uint8Array(32));
const compactRead: Event = sessionQuery('read', [branch(1, 1, new Map<number, Value>([[1, 'order-105']]), [1])]);
const compactChange: Event = sessionUpdate('change', [updateBranch(1, 10, new Map())], { ackMode: 2, data: null });
const suppliedAuth: Event = auth('control', 'compact-jws');
const principal: Principal = { subject: 'user-1', roles: ['operator'], expiresAt: 2000000000 };
authenticated('control', principal);
const change: Event = update('change', new Uint8Array(32), [updateBranch(1, 10, new Map())], { ackMode: 2 });
input('change', 1, 1, new Map([[1, 'value']])); inputEnd('change', 2, 1); ack('change', 2, 1); nack('change', 3, 2, 'MISSING', 'Packet was not received');
codec.encode(variant(7, 'variant-value'));
const verified: Promise<Principal> = verifyJWT('jwt', { issuer: 'issuer', audience: 'audience', roles: ['operator'], keys: [{ kid: 'k', alg: 'HS256', key: new Uint8Array(32) }], now: 1 });
// @ts-expect-error profile 0.6 requires the session negotiation/auth gate
new Operation({ profile: '0.6' });
// @ts-expect-error unsupported JWT algorithm
verifyJWT('jwt', { issuer: 'issuer', audience: 'audience', roles: [], keys: [{ kid: 'k', alg: 'none', key: new Uint8Array() }] });
// @ts-expect-error acknowledgment mode is a closed enumeration
update('change', new Uint8Array(32), [], { ackMode: 3 });
// @ts-expect-error both sides of header negotiation must be provided
session.bindContract('control', new Uint8Array(32));
// @ts-expect-error schema hash must be bytes, not an unchecked header string
connect('control', 'schema-hash');
// @ts-expect-error acknowledgment mode is a closed enumeration for compact updates too
sessionUpdate('change', [], { ackMode: 3 });

const jsonSession = new JSONSession({ side: 'client', descriptor: schema });
const jsonEncoded: Promise<Uint8Array> = jsonSession.encodeEvent('client', connectEvent);
const jsonDecoded: Promise<Event> = jsonSession.decodeEvent('server', '{"op":28}');
const jsonLine: Promise<Uint8Array> = jsonSession.encodeLine('client', compactRead);
const jsonBinding: Promise<ProtocolState> = jsonSession.bindContract('control', new Uint8Array(32), new Uint8Array(32));
const jsonLines = new JSONLineDecoder(jsonSession, 'server');
const jsonEvents: Promise<Event[]> = jsonLines.feed(new Uint8Array());
const jsonEOF: Promise<void> = jsonLines.finish();
const jsonFinished: Promise<'new' | 'ready'> = jsonSession.finish();
// @ts-expect-error JSONSession accepts text or bytes, not unchecked objects
jsonSession.decodeEvent('server', { op: 28 });
// @ts-expect-error named JSON shares the profile 0.6 session contract only
new JSONSession({ side: 'client', profile: '0.5' });
// @ts-expect-error line framing accepts byte chunks only
jsonLines.feed('line');
// @ts-expect-error the wrapped numeric session is not publicly mutable
jsonSession.accept('server', connectedEvent);

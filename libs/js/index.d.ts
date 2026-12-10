export type Profile = '0.4' | '0.5' | '0.6';
export type Direction = 'client' | 'server';
export type Value = null | boolean | number | bigint | string | Uint8Array | Value[] | Map<number, Value> | StreamRef | I64 | U64 | BigInteger | Decimal | Float64;
export type Event = Map<number, Value>;
export type Selection = (number | Map<number, Value>)[];
export interface CodecOptions { profile?: Profile; maxBytes?: number; maxDepth?: number; maxValues?: number; }
export interface FrameOptions extends CodecOptions { direction?: Direction; }
export class LitaError extends Error { readonly code: string; constructor(code: string, message: string); }
export const LIMITS: Readonly<{ maxBytes: number; maxDepth: number; maxValues: number; maxStreams: number }>;
/** Defaults: mode=0 (finite), order=0 (source order). Use mode=1 for an open stream. */
export class StreamRef { readonly streamId: number; readonly mode: number; readonly order: number; constructor(streamId: number, mode?: 0 | 1, order?: 0 | 1); }
export class I64 { readonly value: bigint; constructor(value: number | bigint); }
export class U64 { readonly value: bigint; constructor(value: number | bigint); }
export class BigInteger { readonly value: bigint; constructor(value: number | bigint); }
export class Decimal { readonly exponent: number; readonly coefficient: bigint; constructor(exponent: number, coefficient: number | bigint); }
export class Float64 { readonly value: number; constructor(value: number); }
export const Op: Readonly<{ QUERY: 1; DISCOVER: 2; AUTH: 3; UPDATE: 4; CONNECT: 5; START: 16; RESULT: 17; ERROR: 18; STREAM_ITEM: 19; STREAM_END: 20; COMPLETE: 21; REJECT: 22; DISCOVERED: 23; AUTHENTICATED: 24; AUTH_ERROR: 25; ACK: 26; NACK: 27; CONNECTED: 28; CREDIT: 32; CANCEL: 33; INPUT: 34; INPUT_END: 35 }>;
export function profileInfo(profile?: Profile): Readonly<{ profile: Profile; prefix: Uint8Array; subprotocol: string; mediaType: string }>;
export class Codec {
  readonly profile: Profile;
  readonly info: ReturnType<typeof profileInfo>;
  constructor(options?: CodecOptions);
  encode(value: Value): Uint8Array;
  decode(bytes: Uint8Array): Value;
  validateEvent(event: Event, direction?: Direction): Event;
  encodeEvent(event: Event, direction?: Direction): Uint8Array;
  decodeEvent(bytes: Uint8Array, direction?: Direction): Event;
}
export function encode(value: Value): Uint8Array;
export function decode(bytes: Uint8Array): Value;
export function validateEvent(event: Event, direction?: Direction): Event;
export function encodeEvent(event: Event, direction?: Direction): Uint8Array;
export function decodeEvent(bytes: Uint8Array, direction?: Direction): Event;
export function field(id: number, children?: Selection): number | Map<number, Value>;
export function branch(api: number, method: number, args: Map<number, Value>, selection: Selection): Map<number, Value>;
export function query(requestId: string, contractHash: Uint8Array, branches: Map<number, Value>[], options?: { flow?: 0 | 1 }): Event;
export function sourceQuery(requestId: string, source: string, options?: { flow?: 0 | 1 }): Event;
export class FrameEncoder { constructor(options?: CodecOptions); encode(event: Event, direction?: Direction): Uint8Array; }
export class FrameDecoder { constructor(options?: FrameOptions); feed(chunk: Uint8Array): Event[]; finish(): void; }
export function encodeFrames(events: Iterable<Event>, options?: FrameOptions): Uint8Array;
export type OperationState = 'new' | 'pending' | 'active' | 'complete' | 'rejected' | 'failed';
export class Operation {
  readonly state: OperationState;
  constructor(options?: { profile?: '0.4' | '0.5'; expectedContract?: Uint8Array });
  accept(direction: Direction, event: Event): OperationState;
  activeDescendants(streamId: number): number[];
  summary(): Map<number, Value>;
  finish(): OperationState;
}
export { Operation as OperationTracker };
export type TaggedValue = unknown[];
export function fromTagged(value: TaggedValue): Value;
export function toTagged(value: Value): TaggedValue;
export function fromHex(value: string): Uint8Array;
export function toHex(value: Uint8Array): string;

export type JWTAlgorithm = 'HS256' | 'Ed25519';
export interface TrustedKey { readonly kid: string; readonly alg: JWTAlgorithm; readonly key: Uint8Array; }
export interface Principal { readonly subject: string; readonly roles: readonly string[]; readonly expiresAt: number; readonly issuedAt?: number; readonly notBefore?: number; }
export interface JWTOptions { issuer: string; audience: string; keys: readonly TrustedKey[]; roles: readonly string[]; leeway?: number; }
export class JwtVerifier {
  readonly leeway: number;
  readonly algorithms: JWTAlgorithm[];
  constructor(options: JWTOptions);
  verify(token: string, now?: number): Promise<Principal>;
  validAt(principal: Principal, now: number): void;
}
export function verifyJWT(token: string, options: JWTOptions & { now?: number }): Promise<Principal>;
export class Descriptor {
  readonly value: Map<number, Value>;
  readonly roleNames: string[];
  readonly auth: Readonly<{ required: boolean; issuer: string; audience: string; algorithms: readonly JWTAlgorithm[]; anonymousRoles: readonly string[]; tokenType: 'lita+jwt' }>;
  constructor(value: Map<number, Value>);
  fingerprint(): Promise<Uint8Array>;
  requireRoles(roles: readonly string[]): void;
  authorize(roles: readonly string[], entity: number, mode: 1 | 2): void;
}
export function variant(id: number, value: Value): Map<number, Value>;
export function discover(id: string, contractHash?: Uint8Array): Event;
export function discovered(id: string, descriptor: Descriptor | Map<number, Value>): Promise<Event>;
export function connect(id: string, contractHash: Uint8Array): Event;
export function connected(id: string, contractHash: Uint8Array): Event;
/** Profile 0.6 query using the schema already selected by ProtocolSession. */
export function sessionQuery(requestId: string, branches: Map<number, Value>[], options?: { flow?: 0 | 1 }): Event;
/** Profile 0.6 update using the schema already selected by ProtocolSession. */
export function sessionUpdate(requestId: string, branches: Map<number, Value>[], options?: { flow?: 0 | 1; ackMode?: 0 | 1 | 2; data?: Value }): Event;
export function auth(id: string, token: string): Event;
export function authenticated(id: string, principal: Principal): Event;
export function updateBranch(api: number, method: number, args: Map<number, Value>, selection?: Selection): Map<number, Value>;
export function update(requestId: string, contractHash: Uint8Array, branches: Map<number, Value>[], options?: { flow?: 0 | 1; ackMode?: 0 | 1 | 2; data?: Value }): Event;
export function input(id: string, seq: number, packetId: number, data: Value): Event;
export function inputEnd(id: string, seq: number, lastPacketId: number): Event;
export function ack(id: string, seq: number, packetId: number): Event;
export function nack(id: string, seq: number, packetId: number, code: string, message: string, retryable?: boolean): Event;
export type ProtocolState = 'new' | 'discovering' | 'connecting' | 'negotiated' | 'authenticating' | 'ready' | 'failed';
export type ProtocolSessionOptions = {
  profile?: '0.6'; keys?: readonly TrustedKey[]; now?: () => number; leeway?: number;
} & ({ side?: 'server'; descriptor: Descriptor | Map<number, Value> } | { side: 'client'; descriptor?: Descriptor | Map<number, Value> });
export class ProtocolSession {
  readonly state: ProtocolState;
  readonly side: Direction;
  readonly codec: Codec;
  readonly descriptor: Descriptor | undefined;
  readonly contract: Uint8Array | undefined;
  /** After server auth acceptance, exposes the verified pending principal for constructing authenticated. */
  readonly principal: Principal | null;
  readonly subject: string | null;
  readonly roles: string[];
  readonly activeOperations: number;
  constructor(options: ProtocolSessionOptions);
  accept(direction: Direction, event: Event): Promise<ProtocolState>;
  /** Record a completed transport-header negotiation; neither hash grants authorization. */
  bindContract(controlId: string, requestedHash: Uint8Array, acceptedHash: Uint8Array): Promise<ProtocolState>;
  summary(requestId: string): Map<number, Value>;
  activeDescendants(requestId: string, streamId: number): number[];
  finish(): Promise<'new' | 'ready'>;
}

/** Named JSON codec owning the numeric session; each encode/decode accepts one transition. */
export class JSONSession {
  readonly state: ProtocolState;
  readonly descriptor: Descriptor | undefined;
  readonly contract: Uint8Array | undefined;
  readonly principal: Principal | null;
  readonly subject: string | null;
  readonly roles: string[];
  readonly activeOperations: number;
  constructor(options: ProtocolSessionOptions);
  encodeEvent(direction: Direction, event: Event): Promise<Uint8Array>;
  decodeEvent(direction: Direction, bytesOrText: Uint8Array | string): Promise<Event>;
  encodeLine(direction: Direction, event: Event): Promise<Uint8Array>;
  bindContract(controlId: string, requestedHash: Uint8Array, acceptedHash: Uint8Array): Promise<ProtocolState>;
  finish(): Promise<'new' | 'ready'>;
}
/** One direction's strict LF-delimited UTF-8 framing; finish the session separately. */
export class JSONLineDecoder {
  constructor(session: JSONSession, direction: Direction);
  feed(chunk: Uint8Array): Promise<Event[]>;
  finish(): Promise<void>;
}

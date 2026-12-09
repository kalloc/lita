export type Profile = '0.4' | '0.5';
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
export const Op: Readonly<{ QUERY: 1; START: 16; RESULT: 17; ERROR: 18; STREAM_ITEM: 19; STREAM_END: 20; COMPLETE: 21; REJECT: 22; CREDIT: 32; CANCEL: 33 }>;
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
  constructor(options?: { profile?: Profile; expectedContract?: Uint8Array });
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

import { Codec, StreamRef, Float64, I64, U64, BigInteger, Decimal, query, branch, field, FrameDecoder, FrameEncoder, Operation, Value, Event } from '@lita/protocol';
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

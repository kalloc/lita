#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { Codec, Descriptor, JwtVerifier, ProtocolSession, JSONSession, JSONLineDecoder, FrameDecoder, encodeFrames, Operation, fromTagged, toTagged, fromHex, toHex } from '../src/index.mjs';

async function execute(command) {
  const options = { profile: command.profile ?? '0.5' }, codec = new Codec(options);
  switch (command.op) {
    case 'descriptor': {
      const descriptor = new Descriptor(fromTagged(command.value));
      return { ok: true, contract: toHex(await descriptor.fingerprint()) };
    }
    case 'jwt_verify': {
      const verifier = new JwtVerifier({ issuer: command.issuer, audience: command.audience, roles: command.roles,
        leeway: command.leeway ?? 0, keys: command.keys.map(key => ({ ...key, key: fromHex(key.key) })) });
      const principal = await verifier.verify(command.token, command.now);
      return { ok: true, subject: principal.subject, roles: [...principal.roles], expires_at: principal.expiresAt };
    }
    case 'protocol_session': {
      let now = command.now ?? Math.floor(Date.now() / 1000);
      const session = new ProtocolSession({ profile: command.profile ?? '0.6', side: command.side ?? 'server',
        descriptor: command.descriptor === undefined ? undefined : fromTagged(command.descriptor),
        keys: (command.keys ?? []).map(key => ({ ...key, key: fromHex(key.key) })), now: () => now, leeway: command.leeway ?? 0 });
      if (command.binding) await session.bindContract(command.binding.control_id, fromHex(command.binding.requested), fromHex(command.binding.accepted));
      for (const step of command.steps) { if (step.now !== undefined) now = step.now; await session.accept(step.direction, fromTagged(step.event)); }
      if (command.finish ?? true) await session.finish();
      return { ok: true, state: session.state, active_operations: session.activeOperations, subject: session.subject, roles: session.roles };
    }
    case 'json_session': {
      let now = command.now ?? Math.floor(Date.now() / 1000);
      const session = new JSONSession({ profile: command.profile ?? '0.6', side: command.side ?? 'server',
        descriptor: command.descriptor === undefined ? undefined : fromTagged(command.descriptor),
        keys: (command.keys ?? []).map(key => ({ ...key, key: fromHex(key.key) })), now: () => now, leeway: command.leeway ?? 0 });
      const decoders = new Map(), steps = [], utf8 = new TextDecoder();
      if (command.binding) await session.bindContract(command.binding.control_id, fromHex(command.binding.requested), fromHex(command.binding.accepted));
      for (const step of command.steps) {
        if (step.now !== undefined) now = step.now;
        if (['event', 'json', 'json_chunks'].filter(key => Object.hasOwn(step, key)).length !== 1) throw new Error('JSON step requires exactly one input');
        if (Object.hasOwn(step, 'event')) steps.push({ json: utf8.decode(await session[step.line ? 'encodeLine' : 'encodeEvent'](step.direction, fromTagged(step.event))) });
        else if (Object.hasOwn(step, 'json')) steps.push({ event: toTagged(await session.decodeEvent(step.direction, step.json)) });
        else {
          if (!decoders.has(step.direction)) decoders.set(step.direction, new JSONLineDecoder(session, step.direction));
          const events = [];
          for (const chunk of step.json_chunks) events.push(...await decoders.get(step.direction).feed(fromHex(chunk)));
          steps.push({ events: events.map(toTagged) });
        }
      }
      if (command.finish ?? true) { for (const decoder of decoders.values()) await decoder.finish(); await session.finish(); }
      return { ok: true, steps, state: session.state, active_operations: session.activeOperations, subject: session.subject, roles: session.roles };
    }
    case 'encode': return { ok: true, hex: toHex(codec.encode(fromTagged(command.value))) };
    case 'decode': return { ok: true, value: toTagged(codec.decode(fromHex(command.hex))) };
    case 'encode_event': return { ok: true, hex: toHex(codec.encodeEvent(fromTagged(command.value), command.direction)) };
    case 'decode_event': return { ok: true, value: toTagged(codec.decodeEvent(fromHex(command.hex), command.direction)) };
    case 'frame_encode': return { ok: true, hex: toHex(encodeFrames(command.events.map(value => fromTagged(value)), options)) };
    case 'frames': {
      const decoder = new FrameDecoder(options), events = [];
      for (const chunk of command.chunks) events.push(...decoder.feed(fromHex(chunk)));
      if (command.finish ?? true) decoder.finish();
      return { ok: true, events: events.map(toTagged) };
    }
    case 'session': {
      const operation = new Operation({ ...options, expectedContract: command.expected_contract === undefined ? undefined : fromHex(command.expected_contract) });
      for (const step of command.steps) operation.accept(step.direction, fromTagged(step.event));
      if (command.finish ?? true) operation.finish();
      const result = { ok: true, state: operation.state };
      if (command.descendants_of !== undefined) result.active_descendants = operation.activeDescendants(command.descendants_of);
      return result;
    }
    default: throw new Error('unknown command operation');
  }
}
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let response;
  try { response = await execute(JSON.parse(line)); }
  catch (error) { response = { ok: false, error: String(error.message || error) }; }
  process.stdout.write(JSON.stringify(response) + '\n');
}

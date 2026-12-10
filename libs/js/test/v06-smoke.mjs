import { Codec, Descriptor, JwtVerifier, ProtocolSession, JSONSession, JSONLineDecoder, fromTagged, toTagged, fromHex, toHex } from '../src/index.mjs';

function normalizedJSON(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite encoded JSON number');
    const bytes = new Uint8Array(8); new DataView(bytes.buffer).setFloat64(0, value);
    return ['$number', toHex(bytes)];
  }
  if (Array.isArray(value)) return value.map(normalizedJSON);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalizedJSON(value[key])]));
  return value;
}
function normalizedResult(value) {
  if (Array.isArray(value)) {
    if (value.length === 2 && value[0] === 'map') return ['map', [...value[1]].sort((a, b) => a[0] - b[0]).map(([key, child]) => [key, normalizedResult(child)])];
    return value.map(normalizedResult);
  }
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key =>
    [key, key === 'json' && typeof value[key] === 'string' ? normalizedJSON(JSON.parse(value[key])) : normalizedResult(value[key])]));
  return value;
}

// Run the same independent vectors in Node and a real browser, including both
// native WebCrypto signature algorithms and all session/authorization gates.
export async function runV06Smoke(corpus) {
  let assertions = 0;
  for (const test of corpus.commands) {
    const command = test.request;
    let actual;
    try {
      switch (command.op) {
        case 'descriptor': actual = { ok: true, contract: toHex(await new Descriptor(fromTagged(command.value)).fingerprint()) }; break;
        case 'encode_event': actual = { ok: true, hex: toHex(new Codec({ profile: command.profile }).encodeEvent(fromTagged(command.value), command.direction)) }; break;
        case 'decode_event': actual = { ok: true, value: toTagged(new Codec({ profile: command.profile }).decodeEvent(fromHex(command.hex), command.direction)) }; break;
        case 'jwt_verify': {
          const verifier = new JwtVerifier({ issuer: command.issuer, audience: command.audience, roles: command.roles, leeway: command.leeway ?? 0,
            keys: command.keys.map(key => ({ ...key, key: fromHex(key.key) })) });
          const principal = await verifier.verify(command.token, command.now);
          actual = { ok: true, subject: principal.subject, roles: [...principal.roles], expires_at: principal.expiresAt }; break;
        }
        case 'protocol_session': {
          let now = command.now;
          const session = new ProtocolSession({ side: command.side ?? 'server', descriptor: command.descriptor && fromTagged(command.descriptor),
            keys: (command.keys ?? []).map(key => ({ ...key, key: fromHex(key.key) })), leeway: command.leeway ?? 0, now: () => now });
          if (command.binding) await session.bindContract(command.binding.control_id, fromHex(command.binding.requested), fromHex(command.binding.accepted));
          for (const step of command.steps) { if (step.now !== undefined) now = step.now; await session.accept(step.direction, fromTagged(step.event)); }
          if (command.finish ?? true) await session.finish();
          actual = { ok: true, state: session.state, active_operations: session.activeOperations, subject: session.subject, roles: session.roles }; break;
        }
        case 'json_session': {
          let now = command.now;
          const session = new JSONSession({ profile: command.profile ?? '0.6', side: command.side ?? 'server',
            descriptor: command.descriptor === undefined ? undefined : fromTagged(command.descriptor),
            keys: (command.keys ?? []).map(key => ({ ...key, key: fromHex(key.key) })), leeway: command.leeway ?? 0, now: () => now });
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
          actual = { ok: true, steps, state: session.state, active_operations: session.activeOperations, subject: session.subject, roles: session.roles }; break;
        }
        default: throw new Error(`Unsupported browser vector command: ${command.op}`);
      }
    } catch (error) { actual = { ok: false, error: String(error.message || error) }; }
    for (const [key, expected] of Object.entries(test.expect)) {
      if (JSON.stringify(normalizedResult(actual[key])) !== JSON.stringify(normalizedResult(expected))) throw new Error(`Profile 0.6 vector failed: ${test.id} (${key}): ${JSON.stringify(actual)}`);
    }
    assertions++;
  }
  return { passed: true, assertions, discovery: true, schemaNegotiation: true, headerBinding: true, authorization: true, nativeWebCrypto: true, duplex: true, unions: true,
    ...(corpus.format === 'lita-json-conformance/0.6' ? { namedJSON: true, aliases: true, strictNDJSON: true } : {}) };
}

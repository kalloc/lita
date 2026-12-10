import { Descriptor, U64, field } from '@lita/protocol';

export const SUBPROTOCOL = 'lita.v0.6.json';
export const ISSUER = 'lita:web-chat';
export const AUDIENCE = 'lita:web-chat';
export const LIMITS = Object.freeze({ name: 32, text: 2000, avatar: 32768, bio: 160, location: 60 });
export const map = entries => new Map(entries);
const member = (id, name, type) => map([[1, id], [2, name], [3, type]]);
const model = (id, name, fields) => map([[1, id], [2, name], [3, fields]]);
const method = (id, name, mode, entity, args, result, input) => map([
  [1, id], [2, name], [3, mode], [4, entity], [5, args], [6, result],
  ...(input ? [[7, input]] : []),
]);

export const chatDescriptor = new Descriptor(map([
  [1, 1],
  [2, [
    model(1, 'ChatMessage', [member(1, 'id', 'string'), member(2, 'sender', 'string'),
      member(3, 'text', 'string'), member(4, 'timestamp', 'u64'), member(5, 'kind', 'MessageKind'),
      member(6, 'clientId', 'string'), member(7, 'profile', 'Profile')]),
    model(2, 'ChatInput', [member(1, 'text', 'string'), member(2, 'clientId', 'string')]),
    model(3, 'Profile', [member(1, 'name', 'string'), member(2, 'avatar', 'string'),
      member(3, 'bio', 'string'), member(4, 'location', 'string')]),
    model(4, 'ProfileUpdate', [member(1, 'avatar', 'string'), member(2, 'bio', 'string'), member(3, 'location', 'string')]),
  ]],
  [3, [
    map([[1, 1], [2, 'Chat'], [3, [method(1, 'join', 2, 1,
      [member(1, 'room', 'string'), member(2, 'demoReplies', 'bool')],
      'stream<ChatMessage,open>', 'stream<ChatInput,open>')]]]),
    map([[1, 2], [2, 'Profile'], [3, [
      method(1, 'me', 1, 3, [], 'Profile'),
      method(2, 'save', 2, 3, [], 'Profile', 'ProfileUpdate'),
    ]]]),
  ]],
  [4, [map([[1, 'member'], [2, [map([[1, 1], [2, [1, 2]]]), map([[1, 3], [2, [1, 2]]])]]])]],
  [5, map([[1, true], [2, ISSUER], [3, AUDIENCE], [4, ['Ed25519']], [5, []], [6, 'lita+jwt']])],
  [7, [map([[1, 1], [2, 'MessageKind'], [3, [
    map([[1, 1], [2, 'message']]), map([[1, 2], [2, 'bot']]), map([[1, 3], [2, 'notice']]),
  ]]])]],
]));

export const profileSelection = () => [1, 2, 3, 4];
export const messageSelection = () => [1, 2, 3, 4, 5, 6, field(7, profileSelection())];
export const profileValue = profile => map([[1, profile.name], [2, profile.avatar], [3, profile.bio], [4, profile.location]]);
export const messageValue = message => map([[1, message.id], [2, message.sender], [3, message.text],
  [4, new U64(BigInt(message.timestamp))], [5, { message: 1, bot: 2, notice: 3 }[message.kind]],
  [6, message.clientId], [7, profileValue(message.profile)]]);

// The server's decoded JSON projection can use a different local slot order
// from the native client request. Always project through the accepted plan.
export function project(value, selection) {
  return map(selection.map((selected, index) => {
    const id = selected instanceof Map ? selected.get(1) : selected;
    const child = selected instanceof Map ? selected.get(2) : undefined;
    return [index + 1, child ? project(value.get(id), child) : value.get(id)];
  }));
}
export const readProfile = value => ({ name: value.get(1), avatar: value.get(2), bio: value.get(3), location: value.get(4) });
export const readMessage = value => ({ id: value.get(1), sender: value.get(2), text: value.get(3),
  timestamp: Number(value.get(4).value), kind: { 1: 'message', 2: 'bot', 3: 'notice' }[value.get(5)],
  clientId: value.get(6), profile: readProfile(value.get(7)) });

export function normalizeName(value) {
  if (typeof value !== 'string') throw new Error('Enter a display name.');
  const name = value.trim().normalize('NFC');
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,31}$/u.test(name))
    throw new Error('Use 1–32 letters, numbers, spaces, dots, underscores or hyphens.');
  return name;
}
export function normalizeRoom(value = 'lobby') {
  if (typeof value !== 'string') throw new Error('Enter a room name.');
  const room = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(room)) throw new Error('Room names use 1–32 letters, numbers, underscores or hyphens.');
  return room;
}
export function validateText(value) {
  if (typeof value !== 'string' || !value.trim() || [...value].length > LIMITS.text)
    throw new Error(`Messages must contain 1–${LIMITS.text} characters.`);
  return value.trim();
}
export function validateProfile(value) {
  for (const key of ['avatar', 'bio', 'location']) if (typeof value?.[key] !== 'string') throw new Error('Invalid profile.');
  if (value.avatar.length > LIMITS.avatar || [...value.bio].length > LIMITS.bio || [...value.location].length > LIMITS.location)
    throw new Error('Profile data is too long.');
  if (value.avatar) {
    const match = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})(?![\s\S])/.exec(value.avatar);
    if (!match) throw new Error('Use a PNG, JPEG or WebP avatar.');
    try { if (btoa(atob(match[1])) !== match[1]) throw new Error('Noncanonical base64'); }
    catch { throw new Error('Use a PNG, JPEG or WebP avatar.'); }
  }
  return { avatar: value.avatar, bio: value.bio.trim(), location: value.location.trim() };
}

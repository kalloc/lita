import { ChatClient } from '/client.js';

const $ = id => document.getElementById(id);
const ui = Object.fromEntries([
  'joinView', 'chatView', 'joinForm', 'joinFields', 'name', 'room', 'encoding', 'demoReplies', 'join', 'joinStatus', 'joinError',
  'roomTitle', 'connectionStatus', 'connectionLabel', 'connectionEncoding', 'leave', 'ownProfileOpen', 'ownAvatar', 'ownName', 'ownBio', 'ownLocation',
  'profileEdit', 'demoNote', 'demoBadge', 'openRoomLink', 'messages', 'messageList', 'emptyState', 'composerForm', 'composer',
  'send', 'chatError', 'newMessages', 'profileEditor', 'profileEditClose', 'profileForm', 'profileAvatarPreview', 'profileAvatar',
  'resetAvatar', 'avatarColors', 'profileEditName', 'profileBio', 'bioCount', 'profileLocation', 'profileError', 'profileStatus',
  'profileSave', 'profileViewer', 'profileViewClose', 'profileViewAvatar', 'profileViewName', 'profileViewBio',
  'profileViewLocation', 'profileViewEdit',
].map(id => [id, $(id)]));

const statusLabels = {
  idle: 'Not connected', connecting: 'Connecting…', authenticating: 'Signing in…', joining: 'Joining your room…',
  ready: 'Connected', closing: 'Leaving…', closed: 'Disconnected', error: 'Connection interrupted',
};
const colors = ['#d7ddc6', '#f3a286', '#b9cddd', '#d4c3df', '#e5d3aa', '#c6d6be'];
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const profiles = new Map(), messages = [], seenIds = new Set();
let client = null, identity = null, ownProfile = null, pendingName = '', connectionState = 'idle';
let generation = 0, joining = false, sending = false, leaving = false, pendingAvatar = '';
let resizingAvatar = false, savingProfile = false, avatarRevision = 0, viewerName = null;

function showError(element, error, fallback) {
  element.textContent = typeof error?.message === 'string' && error.message.trim() ? error.message : fallback;
  element.hidden = false;
}
function clearError(element) { element.textContent = ''; element.hidden = true; }
function initials(name) {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [Array.from(words[0])[0], Array.from(words.at(-1))[0]] : Array.from(words[0] ?? '?').slice(0, 2);
  return letters.join('').toLocaleUpperCase();
}
function avatarColor(name) {
  let hash = 0; for (const char of String(name)) hash = ((hash * 31) + char.codePointAt(0)) >>> 0;
  return colors[hash % colors.length];
}
function allowedAvatar(value) {
  return typeof value === 'string' && value.length <= 32768 && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}(?![\s\S])/.test(value);
}
function profileValue(profile, fallbackName = '') {
  return { name: typeof profile?.name === 'string' ? profile.name : fallbackName,
    avatar: allowedAvatar(profile?.avatar) ? profile.avatar : '',
    bio: typeof profile?.bio === 'string' ? profile.bio : '',
    location: typeof profile?.location === 'string' ? profile.location : '' };
}
function renderAvatar(element, profile) {
  element.replaceChildren(); element.style.setProperty('--avatar-color', avatarColor(profile.name));
  if (allowedAvatar(profile.avatar)) {
    const image = document.createElement('img'); image.src = profile.avatar; image.alt = ''; image.decoding = 'async';
    image.addEventListener('error', () => renderAvatar(element, { ...profile, avatar: '' }), { once: true });
    element.append(image);
  } else element.textContent = initials(profile.name);
}
function rememberProfile(value, fallbackName) {
  const profile = profileValue(value, fallbackName); if (!profile.name) return profile;
  profiles.set(profile.name, profile);
  for (const avatar of ui.messageList.querySelectorAll('[data-profile-avatar]')) {
    if (avatar.dataset.profileAvatar === profile.name) renderAvatar(avatar, profile);
  }
  if (viewerName === profile.name && ui.profileViewer.open) renderProfileViewer(profile);
  return profile;
}
function renderOwnProfile() {
  if (!ownProfile) return;
  renderAvatar(ui.ownAvatar, ownProfile); ui.ownName.textContent = ownProfile.name;
  ui.ownBio.textContent = ownProfile.bio || 'A few words can start a conversation.';
  ui.ownBio.classList.toggle('is-empty', !ownProfile.bio);
  ui.ownLocation.textContent = ownProfile.location; ui.ownLocation.hidden = !ownProfile.location;
}
function receiveProfile(value) {
  const profile = rememberProfile(value, identity?.name ?? pendingName);
  if (profile.name === (identity?.name ?? pendingName)) { ownProfile = profile; renderOwnProfile(); }
}
function updateControls() {
  const ready = Boolean(identity && client && connectionState === 'ready' && !leaving);
  ui.composer.disabled = !ready;
  ui.send.disabled = !ready || sending || !ui.composer.value.trim();
  ui.send.setAttribute('aria-busy', String(sending));
  ui.leave.disabled = leaving;
  ui.profileEdit.disabled = !ready || savingProfile;
  ui.profileViewEdit.disabled = !ready || savingProfile;
  ui.profileSave.disabled = !ready || savingProfile || resizingAvatar;
  ui.profileSave.setAttribute('aria-busy', String(savingProfile));
  for (const control of [ui.profileBio, ui.profileLocation, ui.profileAvatar, ui.resetAvatar, ...ui.avatarColors.querySelectorAll('button')]) control.disabled = savingProfile;
}
function statusChanged({ state, message }) {
  connectionState = state;
  ui.connectionStatus.dataset.state = state; ui.connectionLabel.textContent = statusLabels[state] ?? state;
  if (joining) ui.joinStatus.textContent = statusLabels[state] ?? message ?? '';
  if (identity && (state === 'closed' || state === 'error') && !leaving) {
    showError(ui.chatError, null, message || 'The connection has closed. Your draft is still here. Switch user to join again.');
  }
  updateControls();
}
function scrollToLatest() { ui.messages.scrollTop = ui.messages.scrollHeight; ui.newMessages.hidden = true; }
function nearLatest() { return ui.messages.scrollHeight - ui.messages.scrollTop - ui.messages.clientHeight < 90; }
function messageProfile(message) {
  return profiles.get(message.sender) ?? profileValue(message.profile, message.sender);
}
function renderMessage(message) {
  if (message.kind === 'notice') {
    const notice = document.createElement('p'); notice.className = 'system-message'; notice.textContent = message.text;
    ui.messageList.append(notice); return;
  }
  const own = message.kind === 'message' && message.sender === identity?.name;
  const article = document.createElement('article'); article.className = `message${own ? ' own' : ''}${message.kind === 'bot' ? ' bot' : ''}`;
  article.dataset.messageId = String(message.id ?? '');
  const avatarButton = document.createElement('button'); avatarButton.type = 'button'; avatarButton.className = 'avatar-button';
  avatarButton.setAttribute('aria-label', `View ${message.sender}’s profile`);
  const avatar = document.createElement('span'); avatar.className = 'avatar'; avatar.setAttribute('aria-hidden', 'true');
  avatar.dataset.profileAvatar = message.sender; renderAvatar(avatar, messageProfile(message)); avatarButton.append(avatar);
  avatarButton.addEventListener('click', () => openProfile(messageProfile(message)));
  const content = document.createElement('div'); content.className = 'message-content';
  const meta = document.createElement('div'); meta.className = 'message-meta';
  const sender = document.createElement('button'); sender.type = 'button'; sender.className = 'message-sender';
  sender.dataset.testid = 'message-sender'; sender.textContent = own ? 'You' : message.sender;
  sender.setAttribute('aria-label', `View ${message.sender}’s profile`);
  sender.addEventListener('click', () => openProfile(messageProfile(message))); meta.append(sender);
  if (message.kind === 'bot') { const badge = document.createElement('span'); badge.className = 'bot-label'; badge.textContent = 'DEMO'; meta.append(badge); }
  const date = new Date(message.timestamp);
  if (Number.isFinite(date.getTime())) {
    const time = document.createElement('time'); time.dateTime = date.toISOString(); time.textContent = timeFormat.format(date); meta.append(time);
  }
  const bubble = document.createElement('p'); bubble.className = 'message-bubble'; bubble.textContent = message.text;
  content.append(meta, bubble); article.append(avatarButton, content); ui.messageList.append(article);
}
function receiveMessage(message) {
  if (message.id !== undefined && seenIds.has(message.id)) return;
  if (message.id !== undefined) seenIds.add(message.id);
  if (message.profile) rememberProfile(message.profile, message.sender);
  messages.push(message);
  if (!identity) return;
  const scroll = nearLatest() || (message.kind === 'message' && message.sender === identity.name);
  ui.emptyState.hidden = true; renderMessage(message);
  if (scroll) requestAnimationFrame(scrollToLatest); else ui.newMessages.hidden = false;
}
function showChat() {
  clearError(ui.joinError);
  ui.roomTitle.textContent = `# ${identity.room}`;
  ui.connectionEncoding.textContent = identity.encoding === 'msgpack' ? 'MessagePack' : 'JSON';
  ui.connectionEncoding.title = identity.encoding === 'msgpack' ? 'MessagePack binary encoding' : 'JSON text encoding';
  ui.openRoomLink.href = `/?room=${encodeURIComponent(identity.room)}`;
  ui.demoBadge.hidden = !ui.demoReplies.checked;
  ui.demoNote.textContent = ui.demoReplies.checked
    ? 'Demo replies are local canned messages. Open another tab to chat as someone else.'
    : 'Demo replies are off. Open another tab and join this room as someone else.';
  ui.messageList.replaceChildren(); for (const message of messages) renderMessage(message);
  ui.emptyState.hidden = messages.length > 0;
  renderOwnProfile(); ui.joinView.hidden = true; ui.chatView.hidden = false; document.body.classList.add('is-chat');
  document.title = `#${identity.room} — Lita chat`; updateControls();
  requestAnimationFrame(() => { scrollToLatest(); if (!ui.composer.disabled) ui.composer.focus(); });
}
function resetConversation() {
  messages.length = 0; seenIds.clear(); profiles.clear(); ui.messageList.replaceChildren();
  ownProfile = null; identity = null; pendingName = ''; sending = false; viewerName = null;
  savingProfile = false; resizingAvatar = false; pendingAvatar = ''; avatarRevision++;
  ui.composer.value = ''; resizeComposer(); ui.emptyState.hidden = false; ui.newMessages.hidden = true;
  clearError(ui.chatError);
}

ui.joinForm.addEventListener('submit', async event => {
  event.preventDefault(); if (joining) return;
  const name = ui.name.value.trim(), room = ui.room.value.trim() || 'lobby', encoding = ui.encoding.value;
  clearError(ui.joinError);
  if (!name) { showError(ui.joinError, null, 'Choose a display name to enter the room.'); ui.name.focus(); return; }
  joining = true; ui.joinFields.disabled = true; ui.join.setAttribute('aria-busy', 'true');
  resetConversation(); pendingName = name; const current = ++generation;
  client = new ChatClient({
    onStatus: status => { if (current === generation) statusChanged(status); },
    onMessage: message => { if (current === generation) receiveMessage(message); },
    onProfile: profile => { if (current === generation) receiveProfile(profile); },
    onError: error => {
      if (current !== generation || leaving) return;
      showError(identity ? ui.chatError : ui.joinError, error, 'Something interrupted the connection. Please try joining again.');
    },
  });
  try {
    const joined = await client.join({ name, room, demoReplies: ui.demoReplies.checked, encoding });
    if (current !== generation) return;
    identity = { name: joined.name, room: joined.room, encoding };
    ownProfile = rememberProfile(joined.profile ?? profiles.get(joined.name), joined.name);
    ui.name.value = joined.name; ui.room.value = joined.room; showChat();
  } catch (error) {
    if (current !== generation) return;
    showError(ui.joinError, error, 'We couldn’t enter that room. Please try again.');
    const failed = client; client = null; generation++;
    try { await failed?.leave(); } catch { /* The failed connection is already being discarded. */ }
    statusChanged({ state: 'idle' });
  } finally {
    joining = false; ui.joinFields.disabled = false; ui.join.setAttribute('aria-busy', 'false'); ui.joinStatus.textContent = ''; updateControls();
  }
});

ui.leave.addEventListener('click', async () => {
  if (leaving || !client) return;
  leaving = true; statusChanged({ state: 'closing' });
  if (ui.profileEditor.open) ui.profileEditor.close(); if (ui.profileViewer.open) ui.profileViewer.close();
  try { await client.leave(); }
  catch (error) { showError(ui.joinError, error, 'The previous connection has ended. You can enter again.'); }
  finally {
    generation++; client = null; leaving = false; resetConversation(); statusChanged({ state: 'idle' });
    ui.chatView.hidden = true; ui.joinView.hidden = false; document.body.classList.remove('is-chat');
    document.title = 'Lita — Room for a conversation'; ui.name.focus(); ui.name.select();
  }
});

function resizeComposer() {
  ui.composer.style.height = 'auto';
  ui.composer.style.height = `${Math.min(ui.composer.scrollHeight, 145)}px`;
}
ui.composer.addEventListener('input', () => { resizeComposer(); updateControls(); });
ui.composer.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!ui.send.disabled) ui.composerForm.requestSubmit(); }
});
ui.composerForm.addEventListener('submit', async event => {
  event.preventDefault(); if (ui.send.disabled || !client) return;
  const draft = ui.composer.value, text = draft.trim(), current = generation;
  if (!text) return;
  sending = true; clearError(ui.chatError); updateControls();
  try {
    await client.send(text);
    if (current === generation && ui.composer.value === draft) { ui.composer.value = ''; resizeComposer(); }
  } catch (error) { if (current === generation) showError(ui.chatError, error, 'We couldn’t send that message. Your draft is still here.'); }
  finally { if (current === generation) { sending = false; updateControls(); if (!ui.composer.disabled) ui.composer.focus(); } }
});
ui.messages.addEventListener('scroll', () => { if (nearLatest()) ui.newMessages.hidden = true; }, { passive: true });
ui.newMessages.addEventListener('click', scrollToLatest);

function renderProfileViewer(profile) {
  renderAvatar(ui.profileViewAvatar, profile); ui.profileViewName.textContent = profile.name;
  ui.profileViewBio.textContent = profile.bio || 'A little mystery. No bio yet.';
  ui.profileViewLocation.textContent = profile.location; ui.profileViewLocation.hidden = !profile.location;
  ui.profileViewEdit.hidden = profile.name !== identity?.name;
}
function openProfile(profile) {
  viewerName = profile.name; renderProfileViewer(profile);
  if (!ui.profileViewer.open) ui.profileViewer.showModal();
}
function previewAvatar(color = null) {
  renderAvatar(ui.profileAvatarPreview, { ...ownProfile, avatar: pendingAvatar });
  for (const button of ui.avatarColors.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.color === color));
}
function openProfileEditor() {
  if (!ownProfile || !client || connectionState !== 'ready' || savingProfile) return;
  if (ui.profileViewer.open) ui.profileViewer.close();
  avatarRevision++; pendingAvatar = ownProfile.avatar; resizingAvatar = false; savingProfile = false;
  ui.profileAvatar.value = ''; ui.profileEditName.textContent = ownProfile.name;
  ui.profileBio.value = ownProfile.bio; ui.profileLocation.value = ownProfile.location;
  ui.bioCount.textContent = `${ui.profileBio.value.length} / 160`;
  ui.profileStatus.textContent = ''; clearError(ui.profileError); previewAvatar(); updateControls();
  ui.profileEditor.showModal(); ui.profileBio.focus();
}
ui.ownProfileOpen.addEventListener('click', () => { if (ownProfile) openProfile(ownProfile); });
ui.profileEdit.addEventListener('click', openProfileEditor);
ui.profileViewEdit.addEventListener('click', openProfileEditor);
ui.profileEditClose.addEventListener('click', () => ui.profileEditor.close());
ui.profileViewClose.addEventListener('click', () => ui.profileViewer.close());
ui.profileViewer.addEventListener('close', () => { viewerName = null; });
for (const dialog of [ui.profileEditor, ui.profileViewer]) {
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
}
ui.profileBio.addEventListener('input', () => { ui.bioCount.textContent = `${ui.profileBio.value.length} / 160`; });
ui.resetAvatar.addEventListener('click', () => {
  avatarRevision++; pendingAvatar = ''; resizingAvatar = false; ui.profileAvatar.value = '';
  ui.profileStatus.textContent = ''; clearError(ui.profileError); previewAvatar(); updateControls();
});
ui.avatarColors.addEventListener('click', event => {
  const button = event.target.closest('button[data-color]'); if (!button || !ownProfile) return;
  avatarRevision++; resizingAvatar = false; const canvas = document.createElement('canvas'); canvas.width = canvas.height = 96;
  const context = canvas.getContext('2d'); context.fillStyle = button.dataset.color; context.fillRect(0, 0, 96, 96);
  context.fillStyle = '#30362b'; context.font = '650 34px system-ui, sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
  context.fillText(initials(ownProfile.name), 48, 50); pendingAvatar = canvas.toDataURL('image/png');
  ui.profileAvatar.value = ''; ui.profileStatus.textContent = ''; clearError(ui.profileError); previewAvatar(button.dataset.color); updateControls();
});

async function smallAvatar(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG, or WebP image.');
  if (file.size > 8 * 1024 * 1024) throw new Error('Choose an image smaller than 8 MB.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('That image couldn’t be opened. Try another PNG, JPEG, or WebP file.'); }
  try {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 96;
    const context = canvas.getContext('2d'), side = Math.min(bitmap.width, bitmap.height);
    context.fillStyle = '#f6f3eb'; context.fillRect(0, 0, 96, 96);
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 96, 96);
    let data = canvas.toDataURL('image/jpeg', .82);
    if (data.length > 32768) data = canvas.toDataURL('image/jpeg', .55);
    if (data.length > 32768) throw new Error('That image is still too large. Try a simpler photo.');
    return data;
  } finally { bitmap.close(); }
}
ui.profileAvatar.addEventListener('change', async () => {
  const file = ui.profileAvatar.files?.[0]; if (!file) return;
  const revision = ++avatarRevision; resizingAvatar = true; clearError(ui.profileError);
  ui.profileStatus.textContent = 'Getting your photo ready…'; updateControls();
  try {
    const avatar = await smallAvatar(file); if (revision !== avatarRevision) return;
    pendingAvatar = avatar; previewAvatar(); ui.profileStatus.textContent = 'Your photo is ready to save.';
  } catch (error) { if (revision === avatarRevision) { showError(ui.profileError, error, 'We couldn’t prepare that photo.'); ui.profileStatus.textContent = ''; } }
  finally { if (revision === avatarRevision) { resizingAvatar = false; updateControls(); } }
});
ui.profileForm.addEventListener('submit', async event => {
  event.preventDefault(); if (ui.profileSave.disabled || !client) return;
  const current = generation; savingProfile = true; clearError(ui.profileError); ui.profileStatus.textContent = 'Saving your profile…'; updateControls();
  try {
    const saved = await client.updateProfile({ avatar: pendingAvatar, bio: ui.profileBio.value.trim(), location: ui.profileLocation.value.trim() });
    if (current !== generation) return;
    ownProfile = rememberProfile(saved, identity.name); renderOwnProfile(); ui.profileEditor.close();
  } catch (error) { if (current === generation) showError(ui.profileError, error, 'Your profile couldn’t be saved. Please try again.'); }
  finally { if (current === generation) { savingProfile = false; ui.profileStatus.textContent = ''; updateControls(); } }
});

const requestedRoom = new URLSearchParams(location.search).get('room');
if (requestedRoom) ui.room.value = requestedRoom.slice(0, ui.room.maxLength);
updateControls();

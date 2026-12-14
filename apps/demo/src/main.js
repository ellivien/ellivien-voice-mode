import { createInputLevelMeter, inspectInputRoute } from '../../../packages/audio-check/src/audio-check.js';
import { createDictation, mergeDictationText } from '../../../packages/dictation/src/dictation.js';
import { mountVoiceOrb } from '../../../packages/orb-ui/src/orb-ui.js';
import { createBufferedReadAloud } from '../../../packages/read-aloud/src/read-aloud.js';
import { createRecoveryStore } from '../../../packages/recovery/src/recovery-store.js';
import { createSttFixes } from '../../../packages/stt-fixes/src/stt-fixes.js';
import { createTtsPronunciations } from '../../../packages/tts-pronunciations/src/tts-pronunciations.js';
import { createVoiceMode } from '../../../packages/voice-mode/src/voice-mode.js';
import { mountCompanionName } from './companion-name.js';
import { mountComposerDictation } from './composer-dictation.js';
import { createJsonStoragePersistence, createMemoryRecoveryBackend } from './demo-fixture.js';
import { createDemoProviders } from './demo-providers.js';
import { mountDemoPresence } from './presence.js';
import { mountReadAloudPlayer } from './read-aloud-player.js';
import { mountSettings, playTone } from './voice-settings.js';

const byId = (id) => document.getElementById(id);
const sheet = byId('voice-sheet');
const draft = byId('draft');
const messages = byId('messages');
const roomName = document.querySelector('.current-room');
const mute = byId('voice-muted');
const primary = () => sheet.querySelector('.ellivien-orb-button');
const sheetOpen = () => !sheet.hidden;
const fixedSample = 'Hello. Can you hear me?';
let toastTimer;
function notify(message) {
  clearTimeout(toastTimer);
  byId('toast').textContent = message;
  toastTimer = setTimeout(() => { byId('toast').textContent = ''; }, 6000);
}

let configuration = {};
try {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error();
  configuration = await response.json();
} catch {
  notify('Provider settings could not be loaded. Using the offline demo.');
}
function persistence(key) {
  try { return createJsonStoragePersistence('ellivien-demo-' + key); } catch { return undefined; }
}
const sttFixes = createSttFixes({ persistence: persistence('stt-fixes') });
const ttsPronunciations = createTtsPronunciations({ persistence: persistence('tts-pronunciations') });
await Promise.allSettled([sttFixes.load(), ttsPronunciations.load()]);

let store;
try {
  store = createRecoveryStore();
  await store.purgeExpired();
} catch {
  store = createRecoveryStore({ backend: createMemoryRecoveryBackend() });
  notify('Browser storage is unavailable. Recovery lasts until this page closes.');
}

const adapters = createDemoProviders({
  config: configuration,
  getPronunciationItems: (text) => ttsPronunciations.providerItems(text),
  getTranscript: () => fixedSample,
});
let textRequest;
let errorHint = '';
let sheetVersion = 0;
function appendMessage(role, message, { source } = {}) {
  const row = document.createElement('article');
  row.className = 'message ' + role;
  row.setAttribute('aria-label', role === 'user' ? 'You' : roomName.textContent);
  row.textContent = message;
  if (source === 'voice') {
    const badge = document.createElement('span');
    badge.className = 'voice-mode-badge';
    badge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><rect x="3.5" y="9.5" width="2.4" height="5" rx="1.2"/><rect x="7.7" y="6.5" width="2.4" height="11" rx="1.2"/><rect x="11.9" y="8.2" width="2.4" height="7.6" rx="1.2"/><rect x="16.1" y="7.2" width="2.4" height="9.6" rx="1.2"/><rect x="20.3" y="10.2" width="2.2" height="3.6" rx="1.1"/></svg><span>voice</span>';
    row.append(document.createElement('br'), badge);
  }
  if (role === 'assistant') chatPlayer.addMessage(row, message);
  messages.append(row);
  row.scrollIntoView({ block: 'nearest' });
}

function renderComposer() {
  const send = byId('send');
  const hasText = Boolean(draft.value.trim());
  send.querySelector('.send-text').hidden = !hasText;
  send.querySelector('.send-voice').hidden = hasText;
  send.dataset.mode = hasText ? 'text' : 'voice';
  send.title = hasText ? 'Send message' : 'Open voice mode';
  send.setAttribute('aria-label', send.title);
  send.disabled = Boolean(textRequest) || composerDictation.active;
  composerDictation.refresh();
}
const dictation = createDictation({
  capture: adapters.capture, providers: [adapters.stt], recoveryStore: store,
  getDraft: () => '',
  commitDraft() {},
  applyFixes: (text) => sttFixes.apply(text),
});
const readAloudOptions = {
  providers: [adapters.tts], createPlayer: adapters.createPlayer,
  prepareText: (text) => ttsPronunciations.apply(text),
};
const readAloud = createBufferedReadAloud(readAloudOptions);
const chatPlayer = mountReadAloudPlayer({
  bar: byId('read-aloud-player'), options: readAloudOptions, notify,
  pronunciationRevision: () => ttsPronunciations.snapshot.revision,
  canRead: () => !sheetOpen() && !composerDictation.active,
  onActiveChange: renderComposer,
  preparePlayback: adapters.preparePlayback,
  avatarUrl: configuration.readAloudAvatarUrl || '',
  assistantName: () => roomName.textContent,
});
const voice = createVoiceMode({
  dictation, readAloud,
  host: {
    sendTurn(input, context) {
      appendMessage('user', input.text, { source: input.source });
      const turn = adapters.host.sendTurn(input, context);
      return { ...turn, completed: turn.completed.then((reply) => {
        context.signal.throwIfAborted();
        appendMessage('assistant', reply.text, { source: input.source });
        return reply;
      }) };
    },
  },
});

const composerDictation = mountComposerDictation({
  button: byId('dictate'), draft, capture: adapters.capture, provider: adapters.stt,
  recoveryStore: store, applyFixes: text => sttFixes.apply(text), simulated: !configuration.stt,
  canStart: () => !sheetOpen() && !document.hidden && !byId('settings').open &&
    !textRequest && !mute.checked && !chatPlayer.active &&
    ['idle', 'error'].includes(voice.snapshot.state),
  onChange: renderComposer, notify, describeError,
});
const observers = new Set();
let hardwareMuted = false;
function snapshot() {
  let state = voice.snapshot.state;
  if ((mute.checked || hardwareMuted) && ['idle', 'listening'].includes(state)) state = 'muted';
  return {
    state, canReplay: readAloud.snapshot.replayAvailable, hardwareMuted, errorHint,
  };
}
function repaint() {
  const view = snapshot();
  const phase = voice.snapshot.state;
  sheet.dataset.state = view.state;
  for (const render of observers) render(view);
  byId('voice-diagnostics').hidden = phase !== 'listening';
}
function describeError(error) {
  if (error.name === 'NotAllowedError') return 'Microphone access was denied. Allow it in your browser and try again.';
  if (error.name === 'NotFoundError') return 'No microphone found. Connect a microphone and try again.';
  if (error.name === 'NotReadableError') return 'The microphone is busy. Check the input device and try again.';
  if (error.kind === 'stt') return 'Transcription failed. Retry the recording in Voice settings → Recovery.';
  if (error.kind === 'tts') return 'Speech is unavailable. Close Voice Mode to read the reply.';
  return error.message || 'The voice turn could not finish. Please try again.';
}
async function guarded(task) {
  try { return await task(); } catch (error) {
    if (error.name !== 'AbortError') {
      errorHint = describeError(error);
      repaint();
      notify(errorHint);
    }
  }
}

async function start({ signal } = {}) {
  signal?.throwIfAborted();
  errorHint = '';
  if (hardwareMuted) return notify('Your microphone is muted by the device.');
  if (mute.checked) { mute.checked = false; updateMute(); }
  if (voice.snapshot.state === 'listening') return;
  if (voice.snapshot.state === 'error') voice.resetError();
  const version = sheetVersion;
  const records = await store.list();
  signal?.throwIfAborted();
  if (version !== sheetVersion || !sheetOpen()) return;
  if (records.length) {
    await closeSheet();
    notify('Retry or discard the recovered voice message before recording.');
    byId('menu').click();
    return;
  }
  if (sheetOpen() && voice.snapshot.state === 'idle') {
    try {
      await voice.start({ attachments: [], language: configuration.speechLanguage || 'en-GB' });
    } catch (error) {
      if (version === sheetVersion) throw error;
    }
  }
}
function finish() { return guarded(() => voice.finish()); }
function finishFromTap() {
  // The second orb tap is the trusted iPhone gesture. Prepare the output
  // before transcription and model work introduce an asynchronous gap.
  void adapters.preparePlayback?.();
  return finish();
}
const facade = {
  get snapshot() { return snapshot(); },
  subscribe(fn) { observers.add(fn); return () => observers.delete(fn); },
  start: () => guarded(start), finish: finishFromTap,
  pause: voice.pause, resume: voice.resume,
  playReady: () => guarded(voice.playReady), replay: () => guarded(voice.replay),
  resetError: () => { errorHint = ''; voice.resetError(); },
  stopSpeaking() { void closeSheet(); },
};
const orb = mountVoiceOrb({ container: byId('voice-orb'), voiceMode: facade, assistantName: roomName.textContent });
mountDemoPresence();

function renderCompanionName(name) {
  roomName.textContent = name;
  messages.setAttribute('aria-label', 'Conversation with ' + name);
  for (const row of messages.querySelectorAll('.assistant')) row.setAttribute('aria-label', name);
  draft.setAttribute('aria-label', 'Message ' + name);
  draft.placeholder = 'Message ' + name + '...';
  sheet.querySelector('.presence-figure').setAttribute('aria-label', 'Move or resize ' + name + ' Presence');
  const initial = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name).containing(0).segment
    : Array.from(name)[0];
  sheet.querySelector('.presence-fallback').textContent = initial.toLocaleUpperCase();
  orb.setAssistantName(name);
  if (sheetOpen()) touch();
}

let meter;
let observedStream;
let deviceEvents;
function releaseMeter() {
  deviceEvents?.abort();
  deviceEvents = null;
  if (meter) void meter.stop().catch(() => {});
  meter = observedStream = null;
  hardwareMuted = false;
  byId('mic-meter').style.width = '0%';
  byId('mic-meter').parentElement.setAttribute('aria-valuenow', '0');
}

async function monitorInput() {
  const stream = adapters.capture.stream;
  if (!stream || stream === observedStream) return;
  releaseMeter();
  observedStream = stream;
  deviceEvents = new AbortController();
  const track = stream.getAudioTracks()[0];
  const options = { signal: deviceEvents.signal };
  const onMute = () => { hardwareMuted = track.muted; repaint(); };
  track.enabled = !mute.checked;
  track.addEventListener('mute', onMute, options);
  track.addEventListener('unmute', onMute, options);
  track.addEventListener('ended', () => {
    void voice.cancel();
    notify('Microphone disconnected. Connect a microphone and try again.');
  }, options);
  onMute();
  try {
    meter = createInputLevelMeter({ stream, onLevel: ({ percent }) => {
      byId('mic-meter').style.width = percent + '%';
      byId('mic-meter').parentElement.setAttribute('aria-valuenow', String(Math.round(percent)));
    } });
    meter.start();
  } catch { /* A meter is optional when Web Audio is unavailable. */ }
  byId('route-label').textContent = track.label || 'Microphone';
  byId('route-badge').textContent = 'Input';
  byId('route-detail').textContent = 'Speak now to test microphone level';
  try {
    const route = await inspectInputRoute(stream);
    if (observedStream !== stream) return;
    byId('route-label').textContent = route.input.label;
    byId('route-badge').textContent = route.wirelessHint === 'likely' ? 'Connected' : 'Input';
  } catch { /* Labels can be restricted by device privacy settings. */ }
}
function updateMute() {
  for (const track of adapters.capture.stream?.getAudioTracks() ?? []) track.enabled = !mute.checked;
  repaint();
}
mute.addEventListener('change', updateMute);

let idleTimer;
let idleSince = Date.now();
function touch() {
  clearTimeout(idleTimer);
  idleSince = Date.now();
  if (sheetOpen()) idleTimer = setTimeout(checkIdle, 600_000);
}
function checkIdle() {
  if (sheetOpen() && !byId('companion-name-dialog').open &&
      Date.now() - idleSince >= 600_000 && voice.snapshot.state === 'idle') void closeSheet();
}
voice.subscribe((event) => {
  if (event.state === 'listening') void monitorInput();
  else if (observedStream) releaseMeter();
  if (event.state === 'ready') {
    void playTone().catch(() => {});
    navigator.vibrate?.(80);
  }
  repaint();
  checkIdle();
});

const recoveredDrafts = new Set();
function updateRecoveryBanner() {
  byId('recovery-banner').hidden = recoveredDrafts.size === 0;
  byId('recovery-message').textContent = 'Recovered voice message ready. Review it in the composer, then tap Send.';
}
function restoreDraft(record) {
  if (!recoveredDrafts.has(record.id) && !draft.value.includes(record.transcript)) {
    draft.value = mergeDictationText({ draft: draft.value, transcript: record.transcript, mode: 'append' });
  }
  recoveredDrafts.add(record.id);
  renderComposer();
  updateRecoveryBanner();
}
byId('review-backup').addEventListener('click', () => byId('menu').click());
const audioCheck = mountSettings({
  store, sttFixes, ttsPronunciations,
  async retry(record) {
    const text = record.transcript || sttFixes.apply(record.recording?.simulatedTranscript ??
      await adapters.stt.run({ recording: record.recording, language: record.language }, {}));
    if (!text.trim()) throw new Error('No speech detected. The backup is still available.');
    const recovered = { ...record, transcript: text };
    await store.save(recovered);
    restoreDraft(recovered);
    byId('settings').close();
    draft.focus();
    notify('Recovered to your draft.');
  },
  onRecoveryChange({ phase, items }) {
    if (phase !== 'ready') return;
    for (const id of recoveredDrafts) {
      if (!items.some((item) => item.id === id)) recoveredDrafts.delete(id);
    }
    updateRecoveryBanner();
  },
});
async function closeSheet() {
  sheetVersion++;
  sheet.hidden = true;
  byId('chat').inert = false;
  clearTimeout(idleTimer);
  await voice.cancel();
  releaseMeter();
  renderComposer();
  if (!sheetOpen()) byId('send').focus({ preventScroll: true });
}
function openSheet({ initial = false } = {}) {
  chatPlayer.stop();
  void composerDictation.cancel();
  sheetVersion++;
  sheet.hidden = false;
  byId('chat').inert = true;
  renderComposer();
  touch();
  repaint();
  (initial ? sheet : primary())?.focus({ preventScroll: true });
}
byId('voice-close').addEventListener('click', () => { void guarded(closeSheet); });
sheet.addEventListener('pointerdown', touch);
sheet.addEventListener('keydown', (event) => {
  if (byId('companion-name-dialog').open) return;
  touch();
  if (event.key === 'Escape') { event.preventDefault(); void guarded(closeSheet); }
  if (event.key.toLowerCase() === 'm' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.repeat) {
    mute.checked = !mute.checked;
    updateMute();
  }
  if (event.key !== 'Tab') return;
  const buttons = [...sheet.querySelectorAll('button:enabled')].filter((button) => button.getClientRects().length);
  const end = event.shiftKey ? buttons[0] : buttons.at(-1);
  if (document.activeElement === end || !buttons.includes(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
  }
});
draft.addEventListener('input', renderComposer);
draft.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    byId('composer').requestSubmit();
  }
});
byId('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  if (composerDictation.active || textRequest) return;
  const text = draft.value.trim();
  if (!text) {
    openSheet();
    if (!mute.checked) void guarded(start);
    return;
  }
  void guarded(async () => {
    textRequest = new AbortController();
    renderComposer();
    try {
      const restoredIds = [...recoveredDrafts];
      const turn = adapters.host.sendTurn({ id: crypto.randomUUID(), text, attachments: [] },
        { signal: textRequest.signal, emit() {} });
      const response = await turn.completed;
      appendMessage('user', text);
      appendMessage('assistant', response.text);
      if (draft.value.trim() === text) draft.value = '';
      for (const id of restoredIds) {
        await store.remove(id);
        recoveredDrafts.delete(id);
      }
      updateRecoveryBanner();
    } finally { textRequest = null; renderComposer(); }
  });
});
byId('menu').addEventListener('click', () => { void composerDictation.cancel(); });
byId('settings').addEventListener('close', renderComposer);
let captureDeadline;
dictation.subscribe((event) => {
  clearTimeout(captureDeadline);
  if (event.phase === 'listening') {
    captureDeadline = setTimeout(() => {
      if (dictation.snapshot.phase !== 'listening') return;
      void finish();
    }, 600_000);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) void composerDictation.cancel();
  renderComposer();
  repaint();
});
window.addEventListener('pagehide', () => {
  chatPlayer.stop();
  clearTimeout(idleTimer);
  clearTimeout(toastTimer);
  clearTimeout(captureDeadline);
  sheetVersion++;
  void composerDictation.cancel();
  textRequest?.abort();
  void voice.cancel();
  void dictation.cancel();
  void audioCheck.stop();
  releaseMeter();
});
renderComposer();
const backups = await store.list();
if (backups.length) {
  await closeSheet();
  for (const record of backups) if (record.transcript) restoreDraft(record);
  if (backups.some((record) => !record.transcript)) {
    notify('A saved voice recording is waiting for recovery.');
    byId('menu').click();
  } else {
    draft.focus();
  }
} else {
  openSheet({ initial: true });
}
mountCompanionName({ onChange: renderCompanionName });

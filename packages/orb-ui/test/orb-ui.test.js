import test from 'node:test';
import assert from 'node:assert/strict';
import { mountVoiceOrb, voiceOrbView } from '../src/orb-ui.js';

test('each state has a status and only actionable states enable the orb', () => {
  const actions = {
    idle: 'start', preparing: null, listening: 'finish', transcribing: null,
    thinking: null, replying: null, speaking: 'stopSpeaking', paused: 'stopSpeaking',
    ready: 'play', recovering: null, error: 'resetError', muted: 'start',
    interrupted: 'start',
  };
  for (const [state, action] of Object.entries(actions)) {
    const view = voiceOrbView(state);
    assert.equal(view.state, state);
    assert.equal(view.action, action);
    assert.equal(view.disabled, !action);
    assert.ok(view.status);
  }
});

test('reserve an empty hint for idle and busy phases and show the tap-to-talk instruction', () => {
  for (const state of ['idle', 'thinking', 'transcribing', 'preparing', 'replying', 'ready']) {
    assert.equal(voiceOrbView(state).hint, '');
  }
  assert.equal(voiceOrbView('listening').hint, 'Tap to stop and send');
  assert.match(voiceOrbView('listening').hint, /stop and send/i);
  assert.equal(voiceOrbView('idle').status, 'Tap to talk');
  const muted = voiceOrbView('muted', {}, { hardwareMuted: true });
  assert.equal(muted.disabled, true);
  assert.match(muted.hint, /on your device/);
  assert.equal(voiceOrbView('speaking', {}, { assistantName: 'Aster' }).status, 'Aster is speaking');
});

test('host overrides preserve input actions and keep actionable error details', () => {
  const view = voiceOrbView('listening', { listening: 'Aster is listening…' });
  assert.equal(view.status, 'Aster is listening…');
  assert.equal(view.action, 'finish');
  assert.equal(voiceOrbView('error', {}, { errorHint: 'Allow microphone access.' }).hint, 'Allow microphone access.');
});

function mountTestOrb() {
  // Record native button events without opening a browser or any audio device.
  class Control extends EventTarget {
    dataset = {};
    attributes = new Map();
    setAttribute(key, value) { this.attributes.set(key, value); }
  }
  const root = new Control();
  const controls = new Map();
  root.querySelector = (selector) => {
    assert.ok(root.innerHTML.includes(selector.slice(1)));
    if (!controls.has(selector)) controls.set(selector, new Control());
    return controls.get(selector);
  };
  const calls = [];
  let notify;
  const snapshot = { state: 'idle', canReplay: false };
  const surface = { snapshot, subscribe(fn) { notify = fn; return () => { notify = null; }; } };
  for (const method of ['start', 'finish', 'stopSpeaking', 'pause', 'resume', 'replay', 'playReady']) {
    surface[method] = () => calls.push(method);
  }
  let mounted = false;
  root.remove = () => { mounted = false; };
  const view = mountVoiceOrb({
    container: { append() { mounted = true; } },
    voiceMode: surface,
    document: { createElement() { return root; } },
  });
  return {
    view, calls,
    primary: controls.get('.ellivien-orb-button'),
    status: controls.get('.ellivien-orb-status'),
    secondary: controls.get('.ellivien-orb-replay'),
    update(state, canReplay = false) {
      Object.assign(snapshot, { state, canReplay });
      notify({ state });
    },
    get mounted() { return mounted; },
    get subscribed() { return Boolean(notify); },
  };
}

test('mounted sheet keeps interrupt on the orb and pause, resume and replay on the secondary control', async () => {
  const orb = mountTestOrb();
  const { primary, secondary, calls } = orb;
  let canReplay = false;
  for (const [state, expectedPrimary, expectedSecondary] of [
    ['idle', 'start', null], ['listening', 'finish', null],
    ['thinking', null, null], ['speaking', 'stopSpeaking', 'pause'],
    ['paused', 'stopSpeaking', 'resume'], ['ready', 'playReady', 'playReady'],
    ['idle', 'start', 'replay'],
  ]) {
    canReplay ||= state === 'speaking';
    orb.update(state, canReplay);
    assert.equal(primary.disabled, !expectedPrimary);
    assert.equal(secondary.hidden, !expectedSecondary);
    if (expectedPrimary) {
      primary.dispatchEvent(new Event('click'));
      await Promise.resolve();
      assert.equal(calls.pop(), expectedPrimary);
    }
    if (expectedSecondary) {
      secondary.dispatchEvent(new Event('click'));
      await Promise.resolve();
      assert.equal(calls.pop(), expectedSecondary);
    }
  }
  orb.view.destroy();
  assert.equal(orb.mounted, false);
  assert.equal(orb.subscribed, false);
});

test('renaming the mounted orb updates the current announcement and subsequent playback controls', () => {
  const orb = mountTestOrb();
  const name = 'Echo <&>';
  orb.update('listening');
  orb.view.setAssistantName(name);
  assert.equal(orb.status.textContent, name + ' is listening...');
  assert.equal(orb.primary.attributes.get('aria-label'), orb.status.textContent);
  assert.equal(orb.primary.dataset.action, 'finish');
  orb.update('replying');
  assert.equal(orb.status.textContent, name + ' is replying');
  orb.update('ready');
  assert.equal(orb.secondary.textContent, 'Play ' + name);
  assert.equal(orb.primary.attributes.get('aria-label'), 'Play ' + name);
  orb.update('interrupted', true);
  orb.view.setAssistantName('Fern');
  assert.equal(orb.secondary.textContent, 'Replay Fern');
  assert.equal(orb.secondary.dataset.action, 'replay');
  orb.view.destroy();
});

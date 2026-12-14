// The sheet uses the same five-bar mark until recording begins.
const WAVE = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><rect x="3.5" y="9.5" width="2.4" height="5" rx="1.2"/><rect x="7.7" y="6.5" width="2.4" height="11" rx="1.2"/><rect x="11.9" y="8.2" width="2.4" height="7.6" rx="1.2"/><rect x="16.1" y="7.2" width="2.4" height="9.6" rx="1.2"/><rect x="20.3" y="10.2" width="2.2" height="3.6" rx="1.1"/></svg>';
const SQUARE = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><rect x="8" y="8" width="8" height="8" rx="1.8"/></svg>';
let nextHintId = 0;

export function voiceOrbView(state, labels = {}, { assistantName = 'Assistant', errorHint, hardwareMuted } = {}) {
  // Some phases deliberately reserve a line gap but have no visible hint.
  const views = {
    idle: ['Tap to talk', labels.startHint, 'start'],
    preparing: ['Warming up...', labels.waitHint],
    listening: [`${assistantName} is listening...`, labels.finishHint ?? 'Tap to stop and send', 'finish'],
    transcribing: ['Transcribing...', labels.waitHint],
    thinking: [`${assistantName} is thinking...`, labels.waitHint],
    replying: [`${assistantName} is replying`, labels.waitHint],
    speaking: [`${assistantName} is speaking`, 'Tap the orb to stop', 'stopSpeaking'],
    paused: [`${assistantName} paused`, 'Resume when you are ready', 'stopSpeaking'],
    ready: [`Play ${assistantName}`, labels.playHint, 'play'],
    muted: hardwareMuted
      ? ['Microphone muted', 'Unmute the microphone on your device.']
      : ['Microphone muted', 'Tap to unmute', 'start'],
    interrupted: ['Tap to talk', '', 'start'],
    recovering: ['Recovering...', labels.waitHint],
    error: ['Voice Mode needs attention', errorHint || labels.errorHint || 'Tap to try again', 'resetError'],
  };
  if (!Object.hasOwn(views, state)) throw new TypeError(`Unknown Voice Mode state: ${String(state)}`);
  const [status, hint = '', action = null] = views[state];
  return Object.freeze({ state, status: labels[state] ?? status, hint, action, disabled: !action });
}

export function mountVoiceOrb({ container, voiceMode, labels, assistantName = 'Assistant', document = globalThis.document } = {}) {
  if (typeof container?.append !== 'function') throw new TypeError('A DOM container is required.');
  if (typeof voiceMode?.subscribe !== 'function') throw new TypeError('voiceMode must expose subscribe.');

  const root = document.createElement('section');
  const hintId = `ellivien-orb-hint-${++nextHintId}`;
  root.className = 'ellivien-voice-orb';
  root.setAttribute('aria-label', 'Voice Mode');
  root.innerHTML = `
    <button class="ellivien-orb-button" type="button" aria-describedby="${hintId}">${WAVE}</button>
    <p class="ellivien-orb-status" role="status"></p>
    <p class="ellivien-orb-hint" id="${hintId}"></p>
    <button class="ellivien-orb-replay" type="button" hidden></button>
  `;
  const primary = root.querySelector('.ellivien-orb-button');
  const status = root.querySelector('.ellivien-orb-status');
  const hint = root.querySelector('.ellivien-orb-hint');
  const replay = root.querySelector('.ellivien-orb-replay');
  const invoke = (action) => {
    if (!action) return;
    const method = action === 'play' ? 'playReady' : action;
    // Engine failures are presented via lifecycle events.
    void Promise.resolve().then(() => voiceMode[method]?.()).catch(() => {});
  };

  function render(state = voiceMode.snapshot.state) {
    const view = voiceOrbView(state, labels, { ...voiceMode.snapshot, assistantName });
    if ((root.dataset.state === 'listening') !== (state === 'listening')) {
      primary.innerHTML = state === 'listening' ? SQUARE : WAVE;
    }
    root.dataset.state = state;
    primary.disabled = view.disabled;
    primary.dataset.action = view.action ?? '';
    const actionLabels = { stopSpeaking: 'Stop speaking' };
    primary.setAttribute('aria-label', actionLabels[view.action] ?? view.status);
    primary.setAttribute('aria-busy', String(view.disabled));
    status.textContent = view.status;
    hint.textContent = view.hint;
    const controls = {
      speaking: ['pause', 'Pause'],
      paused: ['resume', 'Resume'],
      ready: ['playReady', 'Play'],
    };
    const canReplay = voiceMode.snapshot.canReplay && ['idle', 'interrupted'].includes(state);
    const control = controls[state] ?? (canReplay ? ['replay', 'Replay'] : null);
    replay.hidden = !control;
    if (control) {
      replay.dataset.action = control[0];
      replay.textContent = `${control[1]} ${assistantName}`;
    }
  }
  primary.addEventListener('click', () => invoke(primary.dataset.action));
  replay.addEventListener('click', () => invoke(replay.dataset.action));
  const unsubscribe = voiceMode.subscribe(() => render());
  render();
  container.append(root);
  return Object.freeze({
    element: root,
    render,
    setAssistantName(name) {
      if (typeof name !== 'string' || !name.trim()) throw new TypeError('A companion name is required.');
      assistantName = name.trim();
      render();
    },
    destroy() { unsubscribe(); root.remove(); },
  });
}

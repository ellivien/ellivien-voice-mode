const READ_ALOUD_LABELS = Object.freeze({
  idle: 'Ready to read aloud',
  preparing: 'Preparing speech…',
  speaking: 'Reading aloud…',
  paused: 'Read Aloud paused',
  ready: 'Speech is ready to play',
  error: 'Read Aloud needs attention',
  speak: 'Read aloud',
  retry: 'Try Read Aloud again',
  pause: 'Pause',
  resume: 'Resume',
  play: 'Play',
  replay: 'Replay',
  stop: 'Stop',
});

const DICTATION_LABELS = Object.freeze({
  idle: 'Dictation ready',
  preparing: 'Opening microphone…',
  listening: 'Listening…',
  transcribing: 'Transcribing…',
  error: 'Dictation needs attention',
  start: 'Start dictation',
  finish: 'Finish dictation',
  cancel: 'Cancel dictation',
});

function labels(defaults, overrides) {
  return Object.freeze({ ...defaults, ...(overrides ?? {}) });
}

function controlView({ status, action, actionLabel, disabled = false, stop = false, replay = false }) {
  return Object.freeze({ status, action, actionLabel, disabled, stop, replay });
}

export function readAloudControlsView(snapshot, overrides) {
  const copy = labels(READ_ALOUD_LABELS, overrides);
  const phase = snapshot?.phase ?? 'idle';
  const replayAvailable = snapshot?.replayAvailable === true;
  const views = {
    idle: controlView({
      status: copy.idle,
      action: 'speak',
      actionLabel: copy.speak,
      replay: replayAvailable,
    }),
    preparing: controlView({
      status: copy.preparing,
      action: null,
      actionLabel: copy.preparing,
      disabled: true,
      stop: true,
    }),
    speaking: controlView({
      status: copy.speaking,
      action: 'pause',
      actionLabel: copy.pause,
      stop: true,
    }),
    paused: controlView({
      status: copy.paused,
      action: 'resume',
      actionLabel: copy.resume,
      stop: true,
    }),
    ready: controlView({
      status: copy.ready,
      action: 'replay',
      actionLabel: copy.play,
      stop: true,
    }),
    error: controlView({
      status: copy.error,
      action: 'speak',
      actionLabel: copy.retry,
      replay: replayAvailable,
    }),
  };
  if (!views[phase]) throw new TypeError(`Unknown Read Aloud phase: ${String(phase)}`);
  return Object.freeze({ phase, ...views[phase], labels: copy });
}

export function dictationControlsView(snapshot, overrides) {
  const copy = labels(DICTATION_LABELS, overrides);
  const phase = snapshot?.phase ?? 'idle';
  const views = {
    idle: controlView({ status: copy.idle, action: 'start', actionLabel: copy.start }),
    preparing: controlView({
      status: copy.preparing,
      action: null,
      actionLabel: copy.preparing,
      disabled: true,
      stop: true,
    }),
    listening: controlView({
      status: copy.listening,
      action: 'finish',
      actionLabel: copy.finish,
      stop: true,
    }),
    transcribing: controlView({
      status: copy.transcribing,
      action: null,
      actionLabel: copy.transcribing,
      disabled: true,
      stop: true,
    }),
    error: controlView({
      status: snapshot?.recoverable ? `${copy.error}. A recording is available to recover.` : copy.error,
      action: snapshot?.recoverable ? null : 'start',
      actionLabel: snapshot?.recoverable ? copy.error : copy.start,
      disabled: snapshot?.recoverable === true,
    }),
  };
  if (!views[phase]) throw new TypeError(`Unknown Dictation phase: ${String(phase)}`);
  return Object.freeze({ phase, ...views[phase], labels: copy });
}

function requireContainer(container) {
  if (!container || typeof container.append !== 'function') {
    throw new TypeError('A DOM container is required.');
  }
}

function makeControls(document, className, ariaLabel) {
  if (typeof document?.createElement !== 'function') throw new TypeError('A document is required.');
  const root = document.createElement('div');
  root.className = className;
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', ariaLabel);
  const status = document.createElement('span');
  status.className = `${className}__status`;
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  const primary = document.createElement('button');
  primary.type = 'button';
  primary.className = `${className}__primary`;
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.className = `${className}__stop`;
  const secondary = document.createElement('button');
  secondary.type = 'button';
  secondary.className = `${className}__secondary`;
  root.append(status, primary, stop, secondary);
  return { root, status, primary, stop, secondary };
}

function run(task) {
  void Promise.resolve().then(task).catch(() => {
    // The engine publishes an error phase; the control must not leak a promise rejection.
  });
}

export function mountReadAloudControls({
  container,
  readAloud,
  getMessage,
  labels: labelOverrides,
  document = globalThis.document,
} = {}) {
  requireContainer(container);
  for (const method of ['speak', 'pause', 'resume', 'stop', 'replay', 'subscribe']) {
    if (typeof readAloud?.[method] !== 'function') {
      throw new TypeError(`readAloud requires a ${method} function.`);
    }
  }
  if (typeof getMessage !== 'function') throw new TypeError('getMessage must be a function.');
  const elements = makeControls(document, 'ellivien-read-aloud-controls', 'Read Aloud');

  const render = () => {
    const view = readAloudControlsView(readAloud.snapshot, labelOverrides);
    elements.root.dataset.phase = view.phase;
    elements.status.textContent = view.status;
    elements.primary.textContent = view.actionLabel;
    elements.primary.dataset.action = view.action ?? '';
    elements.primary.disabled = view.disabled;
    elements.primary.setAttribute('aria-busy', String(view.disabled));
    elements.stop.textContent = view.labels.stop;
    elements.stop.hidden = !view.stop;
    elements.secondary.textContent = view.labels.replay;
    elements.secondary.hidden = !view.replay;
  };

  elements.primary.addEventListener('click', () => {
    const action = elements.primary.dataset.action;
    if (action === 'pause') readAloud.pause();
    else if (action === 'resume') readAloud.resume();
    else if (action === 'replay') run(() => readAloud.replay());
    else if (action === 'speak') run(async () => {
      const message = await getMessage();
      return readAloud.speak(message);
    });
  });
  elements.stop.addEventListener('click', () => readAloud.stop());
  elements.secondary.addEventListener('click', () => run(() => readAloud.replay()));
  const unsubscribe = readAloud.subscribe(render);
  render();
  container.append(elements.root);

  return Object.freeze({
    element: elements.root,
    render,
    destroy() { unsubscribe(); elements.root.remove(); },
  });
}

export function mountDictationControls({
  container,
  dictation,
  getStartOptions = () => ({}),
  labels: labelOverrides,
  document = globalThis.document,
} = {}) {
  requireContainer(container);
  for (const method of ['start', 'finish', 'cancel', 'subscribe']) {
    if (typeof dictation?.[method] !== 'function') {
      throw new TypeError(`dictation requires a ${method} function.`);
    }
  }
  if (typeof getStartOptions !== 'function') throw new TypeError('getStartOptions must be a function.');
  const elements = makeControls(document, 'ellivien-dictation-controls', 'Dictation');

  const render = () => {
    const view = dictationControlsView(dictation.snapshot, labelOverrides);
    elements.root.dataset.phase = view.phase;
    elements.status.textContent = view.status;
    elements.primary.textContent = view.actionLabel;
    elements.primary.dataset.action = view.action ?? '';
    elements.primary.disabled = view.disabled;
    elements.primary.setAttribute('aria-busy', String(view.disabled));
    elements.stop.textContent = view.labels.cancel;
    elements.stop.hidden = !view.stop;
    elements.secondary.hidden = true;
  };
  elements.primary.addEventListener('click', () => {
    const action = elements.primary.dataset.action;
    if (action === 'start') run(async () => dictation.start(await getStartOptions()));
    else if (action === 'finish') run(() => dictation.finish());
  });
  elements.stop.addEventListener('click', () => run(() => dictation.cancel()));
  const unsubscribe = dictation.subscribe(render);
  render();
  container.append(elements.root);

  return Object.freeze({
    element: elements.root,
    render,
    destroy() { unsubscribe(); elements.root.remove(); },
  });
}

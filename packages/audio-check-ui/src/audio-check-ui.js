function stopTracks(stream) {
  for (const track of stream?.getTracks?.() ?? []) track.stop();
}

export function createAudioCheckController({
  openInput,
  inspectInput,
  createMeter,
  getOutputCapability = () => ({ selectable: false, verified: false }),
  playTestSound,
  onChange,
} = {}) {
  for (const [name, value] of Object.entries({
    openInput, inspectInput, createMeter, getOutputCapability, playTestSound,
  })) {
    if (typeof value !== 'function') throw new TypeError(`${name} must be a function.`);
  }
  if (onChange !== undefined && typeof onChange !== 'function') {
    throw new TypeError('onChange must be a function when supplied.');
  }

  let phase = 'idle';
  let generation = 0;
  let stream = null;
  let meter = null;
  let route = null;
  let level = 0;
  let outputCapability = Object.freeze({ selectable: false, verified: false });
  let heardTestSound = null;
  let lastError = null;
  const observers = new Set(onChange ? [onChange] : []);
  const snapshot = () => Object.freeze({
    phase,
    input: route?.input ?? null,
    wirelessHint: route?.wirelessHint ?? 'none',
    level,
    output: Object.freeze({
      selectable: outputCapability.selectable === true,
      browserVerified: outputCapability.verified === true,
      heardTestSound,
    }),
    lastError,
  });
  const emit = () => {
    const value = snapshot();
    for (const observer of observers) {
      try { observer(value); } catch { /* Observers cannot interrupt diagnostics. */ }
    }
    return value;
  };
  const set = (nextPhase, error = null) => {
    phase = nextPhase;
    lastError = error;
    return emit();
  };

  const close = async () => {
    let cleanupError;
    try {
      await meter?.stop?.();
    } catch (error) {
      cleanupError = error;
    } finally {
      stopTracks(stream);
      meter = null;
      stream = null;
    }
    if (cleanupError) throw cleanupError;
  };

  return Object.freeze({
    get snapshot() { return snapshot(); },

    subscribe(observer) {
      if (typeof observer !== 'function') throw new TypeError('observer must be a function.');
      observers.add(observer);
      return () => observers.delete(observer);
    },

    async start() {
      if (!['idle', 'error'].includes(phase)) throw new Error('Audio Check is already active.');
      const operation = ++generation;
      set('checking');
      try {
        const opened = await openInput();
        if (operation !== generation) {
          stopTracks(opened);
          return snapshot();
        }
        stream = opened;
        const inspected = await inspectInput(opened);
        if (operation !== generation) return snapshot();
        route = inspected;
        outputCapability = Object.freeze({ ...getOutputCapability() });
        meter = createMeter({
          stream,
          onLevel: ({ percent }) => {
            level = Math.max(0, Math.min(100, Number(percent) || 0));
            emit();
          },
        });
        await meter.start();
        if (operation !== generation) return snapshot();
        return set('ready');
      } catch (error) {
        if (operation !== generation) return snapshot();
        try { await close(); } catch { /* Preserve the original diagnostic failure. */ }
        set('error', 'input-check-failed');
        throw error;
      }
    },

    async testOutput() {
      if (phase !== 'ready') throw new Error('Audio Check is not ready.');
      const operation = generation;
      set('testing-output');
      try {
        await playTestSound();
        if (operation !== generation) return snapshot();
        heardTestSound = null;
        return set('awaiting-confirmation');
      } catch (error) {
        if (operation !== generation) return snapshot();
        set('error', 'output-test-failed');
        throw error;
      }
    },

    confirmOutput(heard) {
      if (phase !== 'awaiting-confirmation' || typeof heard !== 'boolean') return false;
      heardTestSound = heard;
      set('ready');
      return true;
    },

    async stop() {
      generation++;
      const wasActive = stream !== null || phase !== 'idle';
      try {
        await close();
      } finally {
        route = null;
        level = 0;
        heardTestSound = null;
        outputCapability = Object.freeze({ selectable: false, verified: false });
        set('idle');
      }
      return wasActive;
    },
  });
}

export function audioCheckView(snapshot) {
  const input = snapshot?.input?.label ?? 'Microphone';
  const statuses = {
    idle: 'Audio Check is ready to start.',
    checking: 'Checking microphone input…',
    ready: snapshot?.output?.heardTestSound === true
      ? `Input: ${input}. You confirmed that you heard the test sound.`
      : snapshot?.output?.heardTestSound === false
        ? `Input: ${input}. You did not hear the test sound.`
        : `Input: ${input}. Output has not been confirmed.`,
    'testing-output': 'Playing the test sound…',
    'awaiting-confirmation': 'Did you hear the test sound?',
    error: 'Audio Check needs attention.',
  };
  if (!statuses[snapshot?.phase]) throw new TypeError(`Unknown Audio Check phase: ${String(snapshot?.phase)}`);
  const wireless = snapshot.wirelessHint === 'likely'
    ? 'The input name looks wireless; this does not prove the active speaker route.'
    : '';
  return Object.freeze({
    status: statuses[snapshot.phase],
    wireless,
    level: snapshot.level,
    busy: ['checking', 'testing-output'].includes(snapshot.phase),
    canStart: ['idle', 'error'].includes(snapshot.phase),
    canTest: snapshot.phase === 'ready',
    confirm: snapshot.phase === 'awaiting-confirmation',
  });
}

function run(task) {
  void Promise.resolve().then(task).catch(() => {});
}

export function mountAudioCheck({ container, controller, document = globalThis.document } = {}) {
  if (!container || typeof container.append !== 'function') throw new TypeError('A DOM container is required.');
  for (const method of ['start', 'stop', 'testOutput', 'confirmOutput', 'subscribe']) {
    if (typeof controller?.[method] !== 'function') throw new TypeError(`controller requires ${method}.`);
  }
  const root = document.createElement('section');
  root.className = 'ellivien-audio-check';
  root.setAttribute('aria-label', 'Audio Check');
  const status = document.createElement('p');
  status.setAttribute('aria-live', 'polite');
  const wireless = document.createElement('p');
  const meter = document.createElement('progress');
  meter.max = 100;
  meter.setAttribute('aria-label', 'Microphone input level');
  const start = document.createElement('button');
  start.type = 'button';
  start.textContent = 'Check microphone';
  const testOutput = document.createElement('button');
  testOutput.type = 'button';
  testOutput.textContent = 'Play test sound';
  const yes = document.createElement('button');
  yes.type = 'button';
  yes.textContent = 'Yes, I heard it';
  const no = document.createElement('button');
  no.type = 'button';
  no.textContent = 'No, I did not';
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.textContent = 'Close Audio Check';
  root.append(status, wireless, meter, start, testOutput, yes, no, stop);

  const render = () => {
    const view = audioCheckView(controller.snapshot);
    status.textContent = view.status;
    wireless.textContent = view.wireless;
    wireless.hidden = !view.wireless;
    meter.value = view.level;
    start.hidden = !view.canStart;
    start.disabled = view.busy;
    testOutput.hidden = !view.canTest;
    yes.hidden = !view.confirm;
    no.hidden = !view.confirm;
    stop.hidden = controller.snapshot.phase === 'idle';
    root.setAttribute('aria-busy', String(view.busy));
  };
  start.addEventListener('click', () => run(() => controller.start()));
  testOutput.addEventListener('click', () => run(() => controller.testOutput()));
  yes.addEventListener('click', () => controller.confirmOutput(true));
  no.addEventListener('click', () => controller.confirmOutput(false));
  stop.addEventListener('click', () => run(() => controller.stop()));
  const unsubscribe = controller.subscribe(render);
  render();
  container.append(root);
  return Object.freeze({ element: root, render, destroy() { unsubscribe(); run(() => controller.stop()); root.remove(); } });
}

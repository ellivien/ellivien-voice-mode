const WIRELESS_LABEL = /airpods|bluetooth|hands-free|wireless/i;

export async function inspectInputRoute(stream, {
  mediaDevices = globalThis.navigator?.mediaDevices,
} = {}) {
  const track = stream?.getAudioTracks?.()[0];
  if (!track) throw new TypeError('An active audio stream is required.');
  const settings = track.getSettings?.() ?? {};
  const devices = typeof mediaDevices?.enumerateDevices === 'function'
    ? await mediaDevices.enumerateDevices()
    : [];
  const inputs = devices.filter(({ kind }) => kind === 'audioinput');
  const matched = inputs.find(({ deviceId }) =>
    settings.deviceId && deviceId === settings.deviceId,
  );
  const label = matched?.label || track.label || 'Microphone';

  return Object.freeze({
    input: Object.freeze({
      deviceId: settings.deviceId || matched?.deviceId || null,
      label,
      observed: Boolean(settings.deviceId && matched),
    }),
    wirelessHint: WIRELESS_LABEL.test(label) ? 'likely' : 'none',
    output: Object.freeze({
      verified: false,
      reason: 'Input selection does not prove the active speaker route.',
    }),
  });
}

export function outputSelectionCapability({
  mediaElementPrototype = globalThis.HTMLMediaElement?.prototype,
} = {}) {
  return Object.freeze({
    selectable: typeof mediaElementPrototype?.setSinkId === 'function',
    verified: false,
  });
}

export function createInputLevelMeter({
  stream,
  AudioContextClass = globalThis.AudioContext ?? globalThis.webkitAudioContext,
  requestFrame = globalThis.requestAnimationFrame,
  cancelFrame = globalThis.cancelAnimationFrame,
  onLevel,
  fftSize = 1024,
} = {}) {
  if (!stream || typeof AudioContextClass !== 'function') {
    throw new TypeError('A stream and AudioContext are required.');
  }
  if (typeof requestFrame !== 'function' || typeof cancelFrame !== 'function') {
    throw new TypeError('Animation-frame functions are required.');
  }
  if (typeof onLevel !== 'function') throw new TypeError('onLevel must be a function.');

  let context;
  let frame;
  let running = false;

  return Object.freeze({
    start() {
      if (running) return false;
      running = true;
      context = new AudioContextClass();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = fftSize;
      source.connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);

      const measure = () => {
        if (!running) return;
        analyser.getByteTimeDomainData(samples);
        let squares = 0;
        for (const sample of samples) {
          const normalised = (sample - 128) / 128;
          squares += normalised * normalised;
        }
        const rms = Math.sqrt(squares / samples.length);
        onLevel(Object.freeze({ rms, percent: Math.min(100, rms * 300) }));
        frame = requestFrame(measure);
      };
      measure();
      return true;
    },

    async stop() {
      if (!running) return false;
      running = false;
      if (frame !== undefined) cancelFrame(frame);
      await context?.close?.();
      context = undefined;
      frame = undefined;
      return true;
    },
  });
}

export async function playAudioCheckSound({ createPlayer, sound } = {}) {
  if (typeof createPlayer !== 'function') throw new TypeError('createPlayer is required.');
  const player = createPlayer(sound);
  await player.play();
  return Object.freeze({
    played: true,
    outputVerified: false,
    confirmationRequired: true,
  });
}

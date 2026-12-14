const DEFAULT_MIME_TYPES = Object.freeze([
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/ogg;codecs=opus',
]);

function defaultMimeTypes() {
  const device = globalThis.navigator;
  const isAppleMobile = /iPad|iPhone|iPod/.test(device?.userAgent ?? '') ||
    (device?.platform === 'MacIntel' && device.maxTouchPoints > 1);
  if (isAppleMobile) {
    return ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', ...DEFAULT_MIME_TYPES.filter(type => !type.startsWith('audio/mp4'))];
  }
  return DEFAULT_MIME_TYPES;
}

export function preferredRecordingMimeType(
  MediaRecorderClass = globalThis.MediaRecorder,
  candidates = defaultMimeTypes(),
) {
  if (typeof MediaRecorderClass?.isTypeSupported !== 'function') return '';
  return candidates.find((type) => MediaRecorderClass.isTypeSupported(type)) ?? '';
}

function stopTracks(stream) {
  for (const track of stream?.getTracks?.() ?? []) track.stop();
}

function abortError(reason = 'Microphone capture was cancelled.') {
  if (reason instanceof Error) return reason;
  const error = new Error(String(reason));
  error.name = 'AbortError';
  return error;
}

export function createMediaRecorderCapture({
  mediaDevices = globalThis.navigator?.mediaDevices,
  MediaRecorderClass = globalThis.MediaRecorder,
  BlobClass = globalThis.Blob,
  constraints = {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  },
  mimeTypes = defaultMimeTypes(),
} = {}) {
  if (typeof mediaDevices?.getUserMedia !== 'function') {
    throw new TypeError('Browser microphone capture is unavailable.');
  }
  if (typeof MediaRecorderClass !== 'function' || typeof BlobClass !== 'function') {
    throw new TypeError('MediaRecorder and Blob are required.');
  }

  let session = null;

  function releaseStream(current) {
    stopTracks(current.stream);
    current.stream = null;
  }

  return Object.freeze({
    get active() { return Boolean(session?.stream); },
    get stream() { return session?.stream ?? null; },

    async start({ signal } = {}) {
      if (session) throw new Error('Microphone capture is already active.');
      if (signal?.aborted) throw abortError(signal.reason);

      // Reserve the slot while the user is choosing a microphone. A late
      // permission grant must never replace a more recent recording.
      const current = { chunks: [], stream: null, recorder: null };
      session = current;
      try {
        current.stream = await mediaDevices.getUserMedia(constraints);
        if (session !== current || signal?.aborted) throw abortError(signal?.reason);
        const type = preferredRecordingMimeType(MediaRecorderClass, mimeTypes);
        const recorder = type
          ? new MediaRecorderClass(current.stream, { mimeType: type })
          : new MediaRecorderClass(current.stream);
        current.recorder = recorder;
        current.stopped = new Promise(resolve => { current.markStopped = resolve; });
        recorder.addEventListener('dataavailable', event => {
          if (session === current && event.data?.size) current.chunks.push(event.data);
        });
        recorder.addEventListener('stop', () => {
          releaseStream(current);
          current.markStopped();
        }, { once: true });
        recorder.addEventListener('error', event => {
          current.error = event.error ?? new Error('Microphone recording failed.');
          releaseStream(current);
          current.markStopped();
        }, { once: true });
        recorder.start(250);
      } catch (error) {
        releaseStream(current);
        if (session === current) session = null;
        throw error;
      }
    },

    async finish() {
      const current = session;
      if (!current?.recorder) throw new Error('Microphone capture is not active.');
      try {
        if (current.recorder.state !== 'inactive' && !current.error) current.recorder.stop();
        await current.stopped;
        if (session !== current) throw abortError();
        if (current.error) throw current.error;
        const type = current.recorder.mimeType || current.chunks[0]?.type || 'audio/webm';
        return new BlobClass(current.chunks, { type });
      } finally {
        releaseStream(current);
        if (session === current) session = null;
      }
    },

    async cancel() {
      const current = session;
      if (!current) return false;
      session = null;
      current.chunks.length = 0;
      try {
        if (current.recorder && current.recorder.state !== 'inactive') current.recorder.stop();
      } finally {
        releaseStream(current);
        current.markStopped?.();
      }
      return true;
    },
  });
}

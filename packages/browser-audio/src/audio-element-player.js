function abortError(reason = 'Audio playback was stopped.') {
  if (reason instanceof Error) return reason;
  const error = new Error(String(reason));
  error.name = 'AbortError';
  return error;
}

function audioSource(value, BlobClass, URLApi) {
  if (typeof value === 'string') return { source: value, revoke: () => {} };
  const blob = value instanceof BlobClass
    ? value
    : new BlobClass([value], { type: 'audio/mpeg' });
  const source = URLApi.createObjectURL(blob);
  return { source, revoke: () => URLApi.revokeObjectURL(source) };
}

export function createAudioElementPlayer(
  audio,
  {
    AudioClass = globalThis.Audio,
    BlobClass = globalThis.Blob,
    URLApi = globalThis.URL,
    onPlayback,
  } = {},
) {
  if (typeof AudioClass !== 'function' || typeof BlobClass !== 'function') {
    throw new TypeError('Audio and Blob browser APIs are required.');
  }
  if (typeof URLApi?.createObjectURL !== 'function') {
    throw new TypeError('URL.createObjectURL is required for audio playback.');
  }

  const { source, revoke } = audioSource(audio, BlobClass, URLApi);
  const element = new AudioClass(source);
  let released = false;
  let pending = null;
  let requestedPause = false;
  let devicePaused = false;
  const playing = () => {
    if (!pending || element.ended || element.paused === true) return;
    if (requestedPause && element.paused !== false) return;
    const resumed = requestedPause || devicePaused;
    requestedPause = devicePaused = false;
    onPlayback?.(resumed ? 'resumed' : 'playing');
  };
  const waiting = () => {
    if (pending && !requestedPause && !devicePaused && !element.ended) onPlayback?.('waiting');
  };
  const paused = () => {
    if (!pending || requestedPause || devicePaused || element.ended || element.paused === false) return;
    devicePaused = true;
    onPlayback?.('paused');
  };

  const release = () => {
    if (released) return;
    released = true;
    element.removeEventListener('playing', playing);
    element.removeEventListener('waiting', waiting);
    element.removeEventListener('pause', paused);
    revoke();
  };

  const settle = (method, value) => {
    if (!pending) return;
    const current = pending;
    pending = null;
    element.removeEventListener('ended', current.ended);
    element.removeEventListener('error', current.failed);
    current.removeAbort?.();
    release();
    current[method](value);
  };

  return Object.freeze({
    get currentTime() { return element.currentTime; },
    play({ signal } = {}) {
      if (pending) throw new Error('Audio playback is already active.');
      if (signal?.aborted) {
        release();
        return Promise.reject(abortError(signal.reason));
      }

      return new Promise((resolve, reject) => {
        const ended = () => settle('resolve');
        const failed = () => settle('reject', new Error('Audio playback failed.'));
        let removeAbort;
        if (signal) {
          const cancelled = () => {
            requestedPause = true;
            element.pause();
            settle('reject', abortError(signal.reason));
          };
          signal.addEventListener('abort', cancelled, { once: true });
          removeAbort = () => signal.removeEventListener('abort', cancelled);
        }
        pending = { resolve, reject, ended, failed, removeAbort };
        if (onPlayback) {
          element.addEventListener('playing', playing);
          element.addEventListener('waiting', waiting);
          element.addEventListener('pause', paused);
        }
        element.addEventListener('ended', ended, { once: true });
        element.addEventListener('error', failed, { once: true });
        Promise.resolve(element.play()).catch((error) => settle('reject', error));
      });
    },

    pause() {
      if (devicePaused || requestedPause) return;
      requestedPause = true;
      element.pause();
    },

    resume() {
      requestedPause = devicePaused = false;
      if (element.paused === false) return;
      const resumed = element.play();
      // Route a rejected resume through the same completion promise as play,
      // so the voice sheet can offer its user-gesture fallback again.
      Promise.resolve(resumed).catch(error => settle('reject', error));
      return resumed;
    },

    stop() {
      requestedPause = true;
      element.pause();
      try {
        element.currentTime = 0;
      } catch {
        // Some streaming elements do not expose a writable currentTime yet.
      }
      if (pending) settle('reject', abortError());
      else release();
    },
  });
}

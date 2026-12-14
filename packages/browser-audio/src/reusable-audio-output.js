import { createAudioElementPlayer } from './audio-element-player.js';

// A real element is prepared from the same user gesture that starts or ends
// capture. Safari grants later media playback per element, so the prepared
// element must also play the companion reply. This local WAV contains no
// provider audio and makes no network request.
const SILENCE = 'data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export function createReusableAudioOutput({
  AudioClass = globalThis.Audio,
  BlobClass = globalThis.Blob,
  URLApi = globalThis.URL,
} = {}) {
  let element;
  let current;
  let generation = 0;

  const output = () => {
    if (!element) {
      element = new AudioClass();
      element.preload = 'auto';
      element.playsInline = true;
    }
    return element;
  };

  function preparePlayback() {
    if (current) return Promise.resolve(false);
    const version = ++generation;
    try {
      const audio = output();
      audio.src = SILENCE;
      const started = audio.play();
      return Promise.resolve(started).then(() => {
        if (version === generation && !current) audio.pause();
        return true;
      }, () => false);
    } catch {
      return Promise.resolve(false);
    }
  }

  function createPlayer(audio, options = {}) {
    ++generation;
    current?.stop();
    const shared = output();
    function ExistingAudio(source) {
      shared.src = source;
      return shared;
    }
    const player = createAudioElementPlayer(audio, {
      ...options, AudioClass: ExistingAudio, BlobClass, URLApi,
    });
    let wrapper;
    const done = () => { if (current === wrapper) current = undefined; };
    wrapper = Object.freeze({
      get currentTime() { return player.currentTime; },
      play(options) { return player.play(options).finally(done); },
      pause: () => player.pause(),
      resume: () => player.resume(),
      stop() {
        try { player.stop(); } finally { done(); }
      },
    });
    current = wrapper;
    return wrapper;
  }

  function stop() {
    ++generation;
    current?.stop();
    element?.pause();
  }

  return Object.freeze({ preparePlayback, createPlayer, stop });
}

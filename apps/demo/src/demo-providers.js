import { createServerSttProvider, createServerTtsProvider } from '../../../packages/providers/src/providers.js';
import { createMediaRecorderCapture } from '../../../packages/browser-audio/src/media-recorder-capture.js';
import { createReusableAudioOutput } from '../../../packages/browser-audio/src/reusable-audio-output.js';
import { createNeutralDemoHost, createSimulatedCapture, createSpeechSynthesisPlayer } from './demo-fixture.js';

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

// Some systems have no installed local voice. Keep the offline demo playable
// with the same chunk timing and transport controls, without using a cloud voice.
export function createTimedPlayer(duration, onPlayback) {
  let timer;
  let remaining = duration;
  let started;
  let finish;
  const pause = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    remaining = Math.max(0, remaining - (performance.now() - started));
  };
  const resume = () => {
    if (timer || !finish) return;
    started = performance.now();
    timer = setTimeout(() => finish(), remaining);
    onPlayback?.('simulated');
  };
  const stop = () => finish?.(new DOMException('Stopped', 'AbortError'));
  return {
    play({ signal } = {}) {
      return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        finish = (error) => {
          pause();
          finish = null;
          signal?.removeEventListener('abort', stop);
          if (error) reject(error);
          else resolve();
        };
        signal?.addEventListener('abort', stop, { once: true });
        resume();
      });
    },
    stop, pause, resume,
  };
}

export function createDemoProviders({ config, getTranscript, getPronunciationItems = () => [] }) {
  const speechLanguage = config.speechLanguage || 'en-GB';
  const reusableOutput = config.tts ? createReusableAudioOutput() : null;
  const simulated = createSimulatedCapture({ getTranscript });
  let microphone;
  const tapCapture = !config.stt ? simulated : {
    get stream() { return microphone?.stream; },
    start(options) {
      microphone ??= createMediaRecorderCapture();
      return microphone.start(options);
    },
    finish: () => microphone.finish(),
    cancel: () => microphone?.cancel(),
  };

  const tapStt = config.stt ? createServerSttProvider({ endpoint: '/api/stt' }) : {
    id: 'simulated-input',
    async run({ recording }, { signal }) {
      await delay(420, signal);
      if (typeof recording?.simulatedTranscript !== 'string') {
        throw new Error('Configure the original STT provider to recover this recording.');
      }
      return recording.simulatedTranscript;
    },
  };
  const stt = {
    id: 'demo-transcription',
    run(input, context) {
      return tapStt.run({ ...input, language: input.language === 'auto' ? speechLanguage : input.language }, context);
    },
  };
  const tts = config.tts ? createServerTtsProvider({
    endpoint: '/api/tts',
    buildBody({ text }) {
      const pronunciationItems = getPronunciationItems(text);
      return pronunciationItems.length ? { text, pronunciationItems } : { text };
    },
  }) : {
    id: 'device-playback',
    async run({ text }, { signal }) {
      await delay(320, signal);
      return text;
    },
  };
  const host = config.model ? {
    sendTurn(input, { signal, emit }) {
      emit({ type: 'response-started' });
      const completed = fetch('/api/model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: input.text }),
        signal,
      }).then(async (response) => {
        if (!response.ok) throw new Error('The response provider is unavailable.');
        const result = await response.json();
        if (typeof result.text !== 'string' || !result.text.trim()) throw new Error('The response was empty.');
        return { id: 'reply-' + input.id, text: result.text };
      });
      return { completed };
    },
  } : createNeutralDemoHost({ delayMs: 960 });

  function createPlayer(audio, { onPlayback } = {}) {
    if (config.tts) return reusableOutput.createPlayer(audio, { onPlayback });
    const voices = globalThis.speechSynthesis?.getVoices() ?? [];
    const local = voices.filter((voice) => voice.localService);
    const voice = local.find(({ lang }) => /^en\b/i.test(lang)) ?? local[0];
    if (voice) return createSpeechSynthesisPlayer(audio, { voice, onPlayback });
    return createTimedPlayer(Math.min(15_000, Math.max(3500, audio.length * 70)), onPlayback);
  }
  return {
    capture: tapCapture, stt, tts, host, createPlayer,
    preparePlayback: () => reusableOutput?.preparePlayback() ?? Promise.resolve(false),
  };
}

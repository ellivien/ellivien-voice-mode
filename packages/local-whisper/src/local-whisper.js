const DEFAULT_CHUNK_SAMPLES = 480_000;

function abortError(reason = 'Local transcription was cancelled.') {
  if (reason instanceof Error) return reason;
  const error = new Error(String(reason));
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal.reason);
}

export function createLocalWhisperRuntime({
  loadTransformers = () => import('@xenova/transformers'),
  model = 'Xenova/whisper-tiny',
  pipelineTask = 'automatic-speech-recognition',
  allowRemoteModels = true,
  allowLocalModels = false,
  chunkSamples = DEFAULT_CHUNK_SAMPLES,
  AudioContextClass = globalThis.AudioContext ?? globalThis.webkitAudioContext,
} = {}) {
  if (typeof loadTransformers !== 'function') {
    throw new TypeError('loadTransformers must be a function.');
  }
  if (typeof AudioContextClass !== 'function') {
    throw new TypeError('AudioContext is unavailable.');
  }
  if (!Number.isInteger(chunkSamples) || chunkSamples < 1) {
    throw new TypeError('chunkSamples must be a positive integer.');
  }

  let transcriberPromise = null;

  const load = async () => {
    if (!transcriberPromise) {
      transcriberPromise = (async () => {
        const module = await loadTransformers();
        if (typeof module?.pipeline !== 'function') {
          throw new TypeError('The Transformers module does not export pipeline.');
        }
        if (module.env) {
          module.env.allowRemoteModels = allowRemoteModels;
          module.env.allowLocalModels = allowLocalModels;
        }
        return module.pipeline(pipelineTask, model);
      })().catch((error) => {
        transcriberPromise = null;
        throw error;
      });
    }
    return transcriberPromise;
  };

  return Object.freeze({
    get model() {
      return model;
    },

    load,

    async transcribe(recording, { signal, language = 'auto' } = {}) {
      if (!recording || typeof recording.arrayBuffer !== 'function') {
        throw new TypeError('Local Whisper requires a Blob-like recording.');
      }
      throwIfAborted(signal);
      const [encoded, transcriber] = await Promise.all([
        recording.arrayBuffer(),
        load(),
      ]);
      throwIfAborted(signal);

      const context = new AudioContextClass({ sampleRate: 16_000 });
      try {
        const audioBuffer = await context.decodeAudioData(encoded.slice(0));
        const samples = audioBuffer.getChannelData(0);
        const passages = [];
        for (let offset = 0; offset < samples.length; offset += chunkSamples) {
          throwIfAborted(signal);
          const chunk = samples.slice(offset, Math.min(offset + chunkSamples, samples.length));
          const transcriptionOptions = { task: 'transcribe' };
          if (language && language !== 'auto') transcriptionOptions.language = language;
          const result = await transcriber(chunk, transcriptionOptions);
          throwIfAborted(signal);
          const text = String(result?.text ?? '').trim();
          if (text) passages.push(text);
        }
        return passages.join(' ').trim();
      } finally {
        await context.close().catch(() => {});
      }
    },

    reset() {
      transcriberPromise = null;
    },
  });
}

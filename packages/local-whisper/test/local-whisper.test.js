import test from 'node:test';
import assert from 'node:assert/strict';

import { createLocalWhisperRuntime } from '../src/local-whisper.js';

function audioContext(samples, state) {
  return class {
    constructor(options) {
      state.sampleRate = options.sampleRate;
    }
    async decodeAudioData() {
      return { getChannelData: () => samples };
    }
    async close() {
      state.closed += 1;
    }
  };
}

test('loads one local model and transcribes decoded chunks in order', async () => {
  let moduleLoads = 0;
  let pipelineLoads = 0;
  const chunks = [];
  const options = [];
  const state = { closed: 0, sampleRate: 0 };
  const env = {};
  const runtime = createLocalWhisperRuntime({
    chunkSamples: 3,
    AudioContextClass: audioContext(new Float32Array([1, 2, 3, 4, 5, 6, 7]), state),
    loadTransformers: async () => {
      moduleLoads += 1;
      return {
        env,
        pipeline: async (task, model) => {
          pipelineLoads += 1;
          assert.equal(task, 'automatic-speech-recognition');
          assert.equal(model, 'Xenova/whisper-tiny');
          return async (chunk, transcriptionOptions) => {
            chunks.push([...chunk]);
            options.push(transcriptionOptions);
            return { text: ` passage-${chunks.length} ` };
          };
        },
      };
    },
  });

  const recording = new Blob(['encoded']);
  assert.equal(await runtime.transcribe(recording), 'passage-1 passage-2 passage-3');
  assert.equal(await runtime.transcribe(recording, { language: 'de' }), 'passage-4 passage-5 passage-6');
  assert.equal(moduleLoads, 1);
  assert.equal(pipelineLoads, 1);
  assert.equal(state.sampleRate, 16_000);
  assert.equal(state.closed, 2);
  assert.deepEqual(chunks[0], [1, 2, 3]);
  assert.deepEqual(chunks[2], [7]);
  assert.deepEqual(options[0], { task: 'transcribe' });
  assert.deepEqual(options[3], { task: 'transcribe', language: 'de' });
  assert.equal(env.allowRemoteModels, true);
  assert.equal(env.allowLocalModels, false);
});

test('failed model initialisation can be retried', async () => {
  let attempts = 0;
  const state = { closed: 0 };
  const runtime = createLocalWhisperRuntime({
    AudioContextClass: audioContext(new Float32Array([1]), state),
    loadTransformers: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('download interrupted');
      return { pipeline: async () => async () => ({ text: 'Recovered' }) };
    },
  });

  await assert.rejects(runtime.load(), /download interrupted/);
  assert.equal(await runtime.transcribe(new Blob(['audio'])), 'Recovered');
  assert.equal(attempts, 2);
});

test('cancellation stops between chunks and still closes AudioContext', async () => {
  const controller = new AbortController();
  let chunks = 0;
  const state = { closed: 0 };
  const runtime = createLocalWhisperRuntime({
    chunkSamples: 2,
    AudioContextClass: audioContext(new Float32Array([1, 2, 3, 4]), state),
    loadTransformers: async () => ({
      pipeline: async () => async () => {
        chunks += 1;
        controller.abort(new DOMException('Stopped', 'AbortError'));
        return { text: 'first' };
      },
    }),
  });

  await assert.rejects(
    runtime.transcribe(new Blob(['audio']), { signal: controller.signal }),
    (error) => error.name === 'AbortError',
  );
  assert.equal(chunks, 1);
  assert.equal(state.closed, 1);
});

test('reset allows a deliberate model reload', async () => {
  let loads = 0;
  const state = { closed: 0 };
  const runtime = createLocalWhisperRuntime({
    AudioContextClass: audioContext(new Float32Array([1]), state),
    loadTransformers: async () => {
      loads += 1;
      return { pipeline: async () => async () => ({ text: 'ok' }) };
    },
  });
  await runtime.load();
  runtime.reset();
  await runtime.load();
  assert.equal(loads, 2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';

import {
  createMemoryRecoveryBackend,
  createJsonStoragePersistence,
  createBufferedSpeechSynthesisPlayer,
  createNeutralDemoHost,
  createSimulatedCapture,
  createSpeechSynthesisPlayer,
} from '../src/demo-fixture.js';

test('memory recovery backend implements the public storage contract', async () => {
  const backend = createMemoryRecoveryBackend();
  await backend.put({ id: 'one' });
  assert.deepEqual(await backend.get('one'), { id: 'one' });
  assert.deepEqual(await backend.getAll(), [{ id: 'one' }]);
  await backend.delete('one');
  assert.equal(await backend.get('one'), undefined);
});

test('JSON storage persistence round-trips versioned text controls', async () => {
  const values = new Map();
  const persistence = createJsonStoragePersistence('rules', {
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  });
  const snapshot = { version: 1, entries: [{ from: 'heard', to: 'correct' }] };
  await persistence.save(snapshot);
  assert.deepEqual(await persistence.load(), snapshot);
});

test('simulated capture is explicit and ordered', async () => {
  const capture = createSimulatedCapture({ getTranscript: () => 'Typed speech simulation' });
  await assert.rejects(capture.finish(), /not active/);
  await capture.start();
  assert.deepEqual(await capture.finish(), { simulatedTranscript: 'Typed speech simulation' });
});

test('neutral host preserves attachments and returns one synthetic response', async () => {
  let shown;
  const host = createNeutralDemoHost({ onResponse: (response) => { shown = response; }, delayMs: 0 });
  const turn = host.sendTurn(
    { id: 'turn-1', text: 'Hello', attachments: [{ id: 'image' }] },
    { signal: new AbortController().signal, emit: () => {} },
  );
  const response = await turn.completed;
  assert.equal(response, shown);
  assert.match(response.text, /I heard “Hello”/);
  assert.match(response.text, /1 prepared photo attachment/);
});

test('speech synthesis player keeps pause, resume and stop separate', async () => {
  const log = [];
  let utterance;
  class Utterance { constructor(text) { this.text = text; utterance = this; } }
  const player = createSpeechSynthesisPlayer('Hello', {
    UtteranceClass: Utterance,
    speechSynthesis: {
      speak: (value) => log.push(['speak', value.text]),
      pause: () => log.push(['pause']),
      resume: () => log.push(['resume']),
      cancel: () => log.push(['cancel']),
    },
  });
  const playing = player.play();
  player.pause();
  player.resume();
  utterance.onend();
  await playing;
  assert.deepEqual(log, [['speak', 'Hello'], ['pause'], ['resume']]);
});

test('speech synthesis stop rejects active playback as cancellation', async () => {
  class Utterance { constructor() {} }
  const player = createSpeechSynthesisPlayer('Hello', {
    UtteranceClass: Utterance,
    speechSynthesis: { speak: () => {}, pause: () => {}, resume: () => {}, cancel: () => {} },
  });
  const playing = player.play();
  player.stop();
  await assert.rejects(playing, (error) => error.name === 'AbortError');
});

test('buffered speech chunks a long response and reports ordered progress', async () => {
  const played = [];
  const events = [];
  const player = createBufferedSpeechSynthesisPlayer(
    'First sentence is deliberately long. Second sentence is also deliberately long.',
    {
      chunkOptions: { minChars: 10, maxChars: 45 },
      onEvent: (event) => events.push(event),
      createPlayer: (chunk) => ({
        play: async () => played.push(chunk),
        pause: () => {},
        resume: () => {},
        stop: () => {},
      }),
    },
  );
  const result = await player.play();
  assert.equal(result.chunks, 2);
  assert.deepEqual(played, [
    'First sentence is deliberately long.',
    'Second sentence is also deliberately long.',
  ]);
  assert.deepEqual(
    events.filter(({ phase }) => phase === 'playing').map(({ index }) => index),
    [0, 1],
  );
});

test('voice sheet opens above the conversation and loads only local modules', async () => {
  const demoRoot = new URL('../', import.meta.url);
  await Promise.all([
    access(new URL('demo.css', demoRoot)),
    access(new URL('src/main.js', demoRoot)),
    access(new URL('server.mjs', demoRoot)),
  ]);
  const html = await readFile(new URL('index.html', demoRoot), 'utf8');
  assert.match(html, /id="voice-sheet" role="dialog" aria-modal="true"/);
  assert.match(html, /id="chat"[^>]+inert/);
  assert.match(html, /id="voice-orb"/);
  assert.match(html, /id="voice-close"/);
  assert.match(html, /src="\.\/src\/main\.js"/);

  const seen = new Set();
  const verifyModuleGraph = async (moduleUrl) => {
    if (seen.has(moduleUrl.href)) return;
    seen.add(moduleUrl.href);
    const source = await readFile(moduleUrl, 'utf8');
    for (const match of source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      if (!match[1].startsWith('.')) continue;
      const dependency = new URL(match[1], moduleUrl);
      await access(dependency);
      await verifyModuleGraph(dependency);
    }
  };
  await verifyModuleGraph(new URL('src/main.js', demoRoot));
  assert.ok(seen.size > 10, 'the check must traverse the composed demo modules');

  const css = await readFile(new URL('demo.css', demoRoot), 'utf8');
  const orbImport = css.match(/@import\s+"([^"]+)"/);
  assert.ok(orbImport, 'demo CSS must import the shared orb styles');
  await access(new URL(orbImport[1], new URL('demo.css', demoRoot)));
});

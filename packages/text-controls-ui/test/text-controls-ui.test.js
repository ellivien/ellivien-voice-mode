import test from 'node:test';
import assert from 'node:assert/strict';

import { createTextControlEditor } from '../src/text-controls-ui.js';

function controller(entries = []) {
  let current = entries;
  return {
    get snapshot() { return { entries: current }; },
    async replace(next) {
      current = next
        .map((entry) => ({ ...entry }))
        .filter((entry) => Object.values(entry).some(Boolean));
      return { entries: current };
    },
  };
}

test('STT editor keeps a working copy until an atomic save', async () => {
  const fixes = controller([{ from: 'jay son', to: 'JSON', caseSensitive: false }]);
  const editor = createTextControlEditor({ kind: 'stt', controller: fixes });
  editor.update(0, 'to', 'JSON file');
  editor.add();
  editor.update(1, 'from', 'queue');
  editor.update(1, 'to', 'Q');
  assert.equal(fixes.snapshot.entries.length, 1);
  await editor.save();
  assert.deepEqual(fixes.snapshot.entries.map(({ from, to }) => ({ from, to })), [
    { from: 'jay son', to: 'JSON file' },
    { from: 'queue', to: 'Q' },
  ]);
});

test('TTS editor uses pronunciation field names and can remove rules', async () => {
  const pronunciations = controller([{ match: 'SQL', speakAs: 'sequel', caseSensitive: false }]);
  const editor = createTextControlEditor({ kind: 'tts', controller: pronunciations });
  assert.equal(editor.config.sourceKey, 'match');
  assert.equal(editor.config.targetKey, 'speakAs');
  assert.equal(editor.remove(0), true);
  await editor.save();
  assert.deepEqual(pronunciations.snapshot.entries, []);
});

test('failed persistence does not claim the working copy is active', async () => {
  const editor = createTextControlEditor({
    kind: 'stt',
    controller: {
      snapshot: { entries: [] },
      replace: async () => { throw new Error('storage unavailable'); },
    },
  });
  editor.add();
  editor.update(0, 'from', 'heard');
  editor.update(0, 'to', 'correct');
  await assert.rejects(editor.save(), /storage unavailable/);
  assert.equal(editor.snapshot.error, 'save-failed');
});

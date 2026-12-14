import test from 'node:test';
import assert from 'node:assert/strict';

import {
  dictationControlsView,
  mountDictationControls,
  mountReadAloudControls,
  readAloudControlsView,
} from '../src/controls-ui.js';

function fakeDocument() {
  const createElement = (tagName) => {
    const listeners = new Map();
    return {
      tagName,
      dataset: {},
      children: [],
      attributes: {},
      hidden: false,
      disabled: false,
      append(...children) { this.children.push(...children); },
      setAttribute(name, value) { this.attributes[name] = String(value); },
      addEventListener(type, listener) { listeners.set(type, listener); },
      click() { listeners.get('click')?.(); },
      remove() { this.removed = true; },
    };
  };
  return { createElement };
}

function observableEngine(snapshot, methods = {}) {
  let observer;
  return {
    snapshot,
    subscribe(next) { observer = next; return () => { observer = null; }; },
    emit(next) { this.snapshot = next; observer?.(next); },
    ...methods,
  };
}

test('Read Aloud view keeps stop, pause and replay distinct', () => {
  assert.equal(readAloudControlsView({ phase: 'speaking' }).action, 'pause');
  assert.equal(readAloudControlsView({ phase: 'paused' }).action, 'resume');
  assert.equal(readAloudControlsView({ phase: 'ready' }).action, 'replay');
  const idle = readAloudControlsView({ phase: 'idle', replayAvailable: true });
  assert.equal(idle.action, 'speak');
  assert.equal(idle.replay, true);
});

test('Dictation view exposes finish only while listening', () => {
  assert.equal(dictationControlsView({ phase: 'idle' }).action, 'start');
  assert.equal(dictationControlsView({ phase: 'listening' }).action, 'finish');
  assert.equal(dictationControlsView({ phase: 'transcribing' }).disabled, true);
});

test('recoverable Dictation error directs the user to recovery', () => {
  const view = dictationControlsView({ phase: 'error', recoverable: true });
  assert.equal(view.action, null);
  assert.equal(view.disabled, true);
  assert.match(view.status, /recording is available/i);
});

test('mounted Read Aloud controls call the supplied message boundary', async () => {
  const calls = [];
  const readAloud = observableEngine(
    { phase: 'idle', replayAvailable: false },
    {
      speak: async (message) => calls.push(['speak', message]),
      pause: () => calls.push(['pause']),
      resume: () => calls.push(['resume']),
      stop: () => calls.push(['stop']),
      replay: async () => calls.push(['replay']),
    },
  );
  const container = { append(element) { this.element = element; } };
  const mounted = mountReadAloudControls({
    container,
    readAloud,
    getMessage: () => ({ messageId: 'message-1', text: 'Visible text' }),
    document: fakeDocument(),
  });
  const [, primary, stop, replay] = mounted.element.children;
  primary.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls[0], ['speak', { messageId: 'message-1', text: 'Visible text' }]);

  readAloud.emit({ phase: 'speaking', replayAvailable: true });
  primary.click();
  stop.click();
  readAloud.emit({ phase: 'idle', replayAvailable: true });
  replay.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.slice(1), [['pause'], ['stop'], ['replay']]);
});

test('mounted Dictation controls do not submit the host message', async () => {
  const calls = [];
  const dictation = observableEngine(
    { phase: 'idle', recoverable: false },
    {
      start: async (options) => calls.push(['start', options]),
      finish: async () => calls.push(['finish']),
      cancel: async () => calls.push(['cancel']),
    },
  );
  const container = { append(element) { this.element = element; } };
  const mounted = mountDictationControls({
    container,
    dictation,
    getStartOptions: () => ({ mode: 'insert', selection: { start: 4, end: 4 } }),
    document: fakeDocument(),
  });
  const [, primary, cancel] = mounted.element.children;
  primary.click();
  await new Promise((resolve) => setImmediate(resolve));
  dictation.emit({ phase: 'listening', recoverable: false });
  primary.click();
  cancel.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [
    ['start', { mode: 'insert', selection: { start: 4, end: 4 } }],
    ['finish'],
    ['cancel'],
  ]);
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { createPresenceBridge } from '../src/presence-bridge.js';

function source() {
  const observers = new Set();
  return {
    snapshot: { state: 'idle' },
    subscribe(observer) {
      observers.add(observer);
      return () => observers.delete(observer);
    },
    emit(state) {
      this.snapshot = { state };
      for (const observer of observers) observer({ state, sequence: 1 });
    },
    get observerCount() {
      return observers.size;
    },
  };
}

test('forwards lifecycle state without controlling the source', async () => {
  const states = [];
  const lifecycle = source();
  const bridge = createPresenceBridge({
    source: lifecycle,
    renderer: {
      load: async () => {},
      setState: async (state) => states.push(state),
      destroy: async () => {},
    },
  });

  assert.equal(await bridge.enable({ avatarUrl: '/neutral.vrm' }), true);
  lifecycle.emit('listening');
  lifecycle.emit('speaking');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(states, ['idle', 'listening', 'speaking']);
});

test('load failure falls back without subscribing to voice lifecycle', async () => {
  const lifecycle = source();
  const fallbacks = [];
  let destroyed = 0;
  const bridge = createPresenceBridge({
    source: lifecycle,
    renderer: {
      load: async () => { throw new Error('WebGL unavailable'); },
      setState: async () => {},
      destroy: async () => { destroyed += 1; },
    },
    onFallback: (event) => fallbacks.push(event.code),
  });

  assert.equal(await bridge.enable(), false);
  assert.deepEqual(bridge.snapshot, { enabled: false, failed: true });
  assert.equal(lifecycle.observerCount, 0);
  assert.equal(destroyed, 1);
  assert.deepEqual(fallbacks, ['presence-unavailable']);
});

test('runtime renderer failure detaches Presence while voice events continue', async () => {
  const lifecycle = source();
  let calls = 0;
  const bridge = createPresenceBridge({
    source: lifecycle,
    renderer: {
      load: async () => {},
      setState: async () => {
        calls += 1;
        if (calls > 1) throw new Error('avatar asset failed');
      },
      destroy: async () => {},
    },
  });
  await bridge.enable();
  lifecycle.emit('speaking');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(bridge.snapshot.failed, true);
  assert.equal(lifecycle.observerCount, 0);
  lifecycle.emit('idle');
  assert.equal(calls, 2);
});

test('disable removes the observer and renderer', async () => {
  const lifecycle = source();
  let destroyed = 0;
  const bridge = createPresenceBridge({
    source: lifecycle,
    renderer: {
      load: async () => {},
      setState: async () => {},
      destroy: async () => { destroyed += 1; },
    },
  });
  await bridge.enable();
  await bridge.disable();
  assert.equal(lifecycle.observerCount, 0);
  assert.equal(destroyed, 1);
});

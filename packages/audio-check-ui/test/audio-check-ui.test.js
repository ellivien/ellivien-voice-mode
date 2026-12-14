import test from 'node:test';
import assert from 'node:assert/strict';

import { audioCheckView, createAudioCheckController } from '../src/audio-check-ui.js';

function harness({ wirelessHint = 'none' } = {}) {
  const log = [];
  const track = { stop: () => log.push('track-stop') };
  let sendLevel;
  const controller = createAudioCheckController({
    openInput: async () => ({ getTracks: () => [track] }),
    inspectInput: async () => ({
      input: { label: 'Example Wireless Headset', observed: true, deviceId: 'device' },
      wirelessHint,
      output: { verified: false },
    }),
    createMeter: ({ onLevel }) => {
      sendLevel = onLevel;
      return { start: () => log.push('meter-start'), stop: () => log.push('meter-stop') };
    },
    getOutputCapability: () => ({ selectable: true, verified: false }),
    playTestSound: async () => log.push('test-sound'),
  });
  return { controller, log, level(value) { sendLevel({ percent: value }); } };
}

test('reports observed input without claiming output verification', async () => {
  const h = harness({ wirelessHint: 'likely' });
  await h.controller.start();
  h.level(42);
  assert.equal(h.controller.snapshot.input.observed, true);
  assert.equal(h.controller.snapshot.level, 42);
  assert.equal(h.controller.snapshot.output.selectable, true);
  assert.equal(h.controller.snapshot.output.browserVerified, false);
  assert.match(audioCheckView(h.controller.snapshot).wireless, /does not prove/);
});

test('requires listener confirmation after the sound plays', async () => {
  const h = harness();
  await h.controller.start();
  await h.controller.testOutput();
  assert.equal(h.controller.snapshot.phase, 'awaiting-confirmation');
  assert.equal(h.controller.snapshot.output.heardTestSound, null);
  assert.equal(h.controller.confirmOutput(true), true);
  assert.equal(h.controller.snapshot.output.heardTestSound, true);
  assert.match(audioCheckView(h.controller.snapshot).status, /you confirmed/i);
});

test('stopping closes the meter and every microphone track', async () => {
  const h = harness();
  await h.controller.start();
  await h.controller.stop();
  assert.deepEqual(h.log, ['meter-start', 'meter-stop', 'track-stop']);
  assert.equal(h.controller.snapshot.phase, 'idle');
});

test('failed inspection still releases the microphone', async () => {
  let stopped = false;
  const controller = createAudioCheckController({
    openInput: async () => ({ getTracks: () => [{ stop: () => { stopped = true; } }] }),
    inspectInput: async () => { throw new Error('inspection failed'); },
    createMeter: () => ({}),
    playTestSound: async () => {},
  });
  await assert.rejects(controller.start(), /inspection failed/);
  assert.equal(stopped, true);
  assert.equal(controller.snapshot.lastError, 'input-check-failed');
});

test('a meter cleanup error cannot leave the microphone track open', async () => {
  let stopped = false;
  const controller = createAudioCheckController({
    openInput: async () => ({ getTracks: () => [{ stop: () => { stopped = true; } }] }),
    inspectInput: async () => ({ input: { label: 'Mic' }, wirelessHint: 'none' }),
    createMeter: () => ({ start: () => {}, stop: () => { throw new Error('meter close failed'); } }),
    playTestSound: async () => {},
  });
  await controller.start();
  await assert.rejects(controller.stop(), /meter close failed/);
  assert.equal(stopped, true);
  assert.equal(controller.snapshot.phase, 'idle');
});

test('closing during a permission prompt stops the late stream without opening a meter', async () => {
  let grant;
  let stopped = false;
  const check = createAudioCheckController({
    openInput: () => new Promise((resolve) => { grant = resolve; }),
    inspectInput: () => assert.fail('closed diagnostic must not inspect input'),
    createMeter: () => assert.fail('closed diagnostic must not create a meter'),
    playTestSound: async () => {},
  });
  const starting = check.start();
  await check.stop();
  grant({ getTracks: () => [{ stop() { stopped = true; } }] });
  await starting;
  assert.equal(stopped, true);
  assert.equal(check.snapshot.phase, 'idle');
});

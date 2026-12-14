import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createInputLevelMeter,
  inspectInputRoute,
  outputSelectionCapability,
  playAudioCheckSound,
} from '../src/audio-check.js';

test('reports an observed input without claiming its output is verified', async () => {
  const track = {
    label: 'AirPods microphone',
    getSettings: () => ({ deviceId: 'input-1' }),
  };
  const result = await inspectInputRoute(
    { getAudioTracks: () => [track] },
    {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: 'input-1', label: 'Test AirPods' },
          { kind: 'audiooutput', deviceId: 'output-1', label: 'Test AirPods' },
        ],
      },
    },
  );

  assert.equal(result.input.observed, true);
  assert.equal(result.input.label, 'Test AirPods');
  assert.equal(result.wirelessHint, 'likely');
  assert.equal(result.output.verified, false);
});

test('describes output selection as a capability, not proof of routing', () => {
  assert.deepEqual(
    outputSelectionCapability({ mediaElementPrototype: { setSinkId() {} } }),
    { selectable: true, verified: false },
  );
  assert.deepEqual(
    outputSelectionCapability({ mediaElementPrototype: {} }),
    { selectable: false, verified: false },
  );
});

test('measures input RMS and closes its audio context', async () => {
  const levels = [];
  const frames = [];
  let closed = 0;
  class Context {
    createMediaStreamSource() {
      return { connect() {} };
    }
    createAnalyser() {
      return {
        fftSize: 0,
        getByteTimeDomainData(values) {
          values.fill(144);
        },
      };
    }
    async close() {
      closed += 1;
    }
  }
  const meter = createInputLevelMeter({
    stream: {},
    AudioContextClass: Context,
    requestFrame: (callback) => {
      frames.push(callback);
      return frames.length;
    },
    cancelFrame: () => {},
    onLevel: (level) => levels.push(level),
    fftSize: 4,
  });

  assert.equal(meter.start(), true);
  assert.equal(levels.length, 1);
  assert.ok(levels[0].rms > 0);
  assert.ok(levels[0].percent > 0);
  assert.equal(await meter.stop(), true);
  assert.equal(closed, 1);
});

test('a played test sound still requires the listener to confirm it', async () => {
  let played = 0;
  const result = await playAudioCheckSound({
    sound: new Uint8Array([1]),
    createPlayer: () => ({ play: async () => { played += 1; } }),
  });
  assert.equal(played, 1);
  assert.deepEqual(result, {
    played: true,
    outputVerified: false,
    confirmationRequired: true,
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  VOICE_STATES,
  VoiceLifecycleError,
  createVoiceLifecycle,
} from '../src/lifecycle.js';

const fixedNow = () => new Date('2026-11-13T16:30:00.000Z');

function begin(machine, turnId = 'turn-1') {
  machine.transition('START', { turnId });
  machine.transition('MIC_READY', { turnId });
}

test('exports every documented lifecycle state', () => {
  assert.deepEqual(VOICE_STATES, [
    'idle',
    'preparing',
    'listening',
    'transcribing',
    'thinking',
    'replying',
    'speaking',
    'paused',
    'ready',
    'recovering',
    'error',
  ]);
});

test('emits the normal path in sequence', () => {
  const machine = createVoiceLifecycle({ now: fixedNow });
  const causes = [
    ['START', { turnId: 'turn-1' }],
    ['MIC_READY', { turnId: 'turn-1' }],
    ['CAPTURE_FINISH', { turnId: 'turn-1' }],
    ['TRANSCRIPT_READY', { turnId: 'turn-1' }],
    ['RESPONSE_STARTED', { turnId: 'turn-1' }],
    ['RESPONSE_READY', { turnId: 'turn-1' }],
    ['PLAYBACK_STARTED', { turnId: 'turn-1' }],
    ['PLAYBACK_FINISHED', { turnId: 'turn-1' }],
  ];

  const events = causes.map(([cause, context]) =>
    machine.transition(cause, context),
  );

  assert.deepEqual(
    events.map(({ sequence, state }) => [sequence, state]),
    [
      [1, 'preparing'],
      [2, 'listening'],
      [3, 'transcribing'],
      [4, 'thinking'],
      [5, 'thinking'],
      [6, 'replying'],
      [7, 'speaking'],
      [8, 'idle'],
    ],
  );
  assert.equal(events[0].timestamp, '2026-11-13T16:30:00.000Z');
  assert.equal(machine.snapshot.turnId, null);
});

test('supports autoplay recovery and pause without conflating stop', () => {
  const machine = createVoiceLifecycle({ now: fixedNow });
  begin(machine);
  machine.transition('CAPTURE_FINISH', { turnId: 'turn-1' });
  machine.transition('TRANSCRIPT_READY', { turnId: 'turn-1' });
  machine.transition('RESPONSE_READY', { turnId: 'turn-1' });

  assert.equal(
    machine.transition('AUTOPLAY_BLOCKED', { turnId: 'turn-1' }).state,
    'ready',
  );
  assert.equal(machine.transition('PLAY', { turnId: 'turn-1' }).state, 'speaking');
  assert.equal(machine.transition('PAUSE', { turnId: 'turn-1' }).state, 'paused');
  assert.equal(machine.transition('RESUME', { turnId: 'turn-1' }).state, 'speaking');

  const stopped = machine.transition('STOP_PLAYBACK', { turnId: 'turn-1' });
  assert.equal(stopped.state, 'idle');
  assert.equal(stopped.recoverable, true);
  assert.equal(machine.snapshot.turnId, 'turn-1');
});

test('keeps the same state while advancing provider fallback attempts', () => {
  const machine = createVoiceLifecycle({ now: fixedNow });
  begin(machine);
  machine.transition('CAPTURE_FINISH', { turnId: 'turn-1' });

  const event = machine.transition('STT_PRIMARY_FAILED', {
    turnId: 'turn-1',
    provider: { kind: 'stt', id: 'remote-primary', attempt: 1 },
  });

  assert.equal(event.previous, 'transcribing');
  assert.equal(event.state, 'transcribing');
  assert.deepEqual(event.provider, {
    kind: 'stt',
    id: 'remote-primary',
    attempt: 1,
  });
  assert.ok(Object.isFrozen(event));
  assert.ok(Object.isFrozen(event.provider));
});

test('retains recovery through an exhausted STT path', () => {
  const machine = createVoiceLifecycle({ now: fixedNow });
  begin(machine);
  machine.transition('CAPTURE_FINISH', { turnId: 'turn-1' });

  const failed = machine.transition('STT_EXHAUSTED', { turnId: 'turn-1' });
  assert.equal(failed.state, 'error');
  assert.equal(failed.recoverable, true);
  assert.equal(
    machine.transition('RETRY_RECOVERY', { turnId: 'turn-1' }).state,
    'recovering',
  );
  assert.equal(
    machine.transition('AUDIO_RESTORED', { turnId: 'turn-1' }).state,
    'transcribing',
  );
});

test('rejects invalid transitions without mutating the machine', () => {
  const machine = createVoiceLifecycle({ now: fixedNow });

  assert.throws(
    () => machine.transition('MIC_READY', { turnId: 'turn-1' }),
    (error) =>
      error instanceof VoiceLifecycleError &&
      error.code === 'INVALID_TRANSITION',
  );
  assert.deepEqual(machine.snapshot, {
    state: 'idle',
    sequence: 0,
    turnId: null,
    recoverable: false,
  });
});

test('rejects stale events from an older turn', () => {
  const machine = createVoiceLifecycle({ now: fixedNow });
  begin(machine, 'current-turn');

  assert.throws(
    () =>
      machine.transition('CAPTURE_FINISH', { turnId: 'superseded-turn' }),
    (error) =>
      error instanceof VoiceLifecycleError && error.code === 'STALE_TURN',
  );
  assert.equal(machine.snapshot.state, 'listening');
  assert.equal(machine.snapshot.sequence, 2);
});

test('requires a turn identifier and validates provider metadata', () => {
  const machine = createVoiceLifecycle({ now: fixedNow });
  assert.throws(
    () => machine.transition('START'),
    (error) => error.code === 'TURN_ID_REQUIRED',
  );

  const valid = createVoiceLifecycle({ now: fixedNow });
  begin(valid);
  valid.transition('CAPTURE_FINISH', { turnId: 'turn-1' });
  assert.throws(
    () =>
      valid.transition('STT_PRIMARY_FAILED', {
        turnId: 'turn-1',
        provider: { kind: 'stt', id: 'primary', attempt: 0 },
      }),
    (error) => error.code === 'INVALID_PROVIDER',
  );
  assert.deepEqual(valid.snapshot, {
    state: 'transcribing',
    sequence: 3,
    turnId: 'turn-1',
    recoverable: true,
  });
});

test('validates a start event atomically', () => {
  const machine = createVoiceLifecycle({ now: fixedNow });

  assert.throws(
    () =>
      machine.transition('START', {
        turnId: 'turn-that-must-not-stick',
        provider: { kind: 'model', id: 'invalid', attempt: 1 },
      }),
    (error) => error.code === 'INVALID_PROVIDER',
  );
  assert.deepEqual(machine.snapshot, {
    state: 'idle',
    sequence: 0,
    turnId: null,
    recoverable: false,
  });
});

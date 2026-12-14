export const VOICE_STATES = Object.freeze([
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

const TRANSITIONS = Object.freeze({
  idle: Object.freeze({ START: 'preparing', REPLAY: 'replying' }),
  preparing: Object.freeze({
    MIC_READY: 'listening',
    MIC_DENIED: 'error',
    MIC_CANCELLED: 'idle',
  }),
  listening: Object.freeze({
    CAPTURE_FINISH: 'transcribing',
    CAPTURE_CANCEL: 'idle',
  }),
  transcribing: Object.freeze({
    TRANSCRIPT_READY: 'thinking',
    CANCEL: 'idle',
    NO_SPEECH: 'idle',
    STT_PRIMARY_FAILED: 'transcribing',
    STT_EXHAUSTED: 'error',
  }),
  thinking: Object.freeze({
    RESPONSE_STARTED: 'thinking',
    RESPONSE_READY: 'replying',
    HOST_FAILED: 'error',
    HOST_CANCELLED: 'idle',
  }),
  replying: Object.freeze({
    CANCEL: 'idle',
    TTS_PRIMARY_FAILED: 'replying',
    TTS_EXHAUSTED: 'error',
    PLAYBACK_STARTED: 'speaking',
    AUTOPLAY_BLOCKED: 'ready',
  }),
  ready: Object.freeze({ PLAY: 'speaking', STOP_PLAYBACK: 'idle' }),
  speaking: Object.freeze({
    PAUSE: 'paused',
    AUTOPLAY_BLOCKED: 'ready',
    PLAYBACK_FAILED: 'error',
    PLAYBACK_FINISHED: 'idle',
    STOP_PLAYBACK: 'idle',
  }),
  paused: Object.freeze({ RESUME: 'speaking', STOP_PLAYBACK: 'idle' }),
  error: Object.freeze({
    RETRY_RECOVERY: 'recovering',
    DISCARD_RECOVERY: 'idle',
    RESET_ERROR: 'idle',
  }),
  recovering: Object.freeze({
    AUDIO_RESTORED: 'transcribing',
    TRANSCRIPT_RESTORED: 'idle',
  }),
});

const RECOVERY_EFFECTS = Object.freeze({
  START: false,
  MIC_CANCELLED: false,
  CAPTURE_FINISH: true,
  CAPTURE_CANCEL: false,
  TRANSCRIPT_READY: true,
  NO_SPEECH: false,
  RESPONSE_READY: true,
  PLAYBACK_FINISHED: false,
  HOST_CANCELLED: true,
  STOP_PLAYBACK: true,
  AUDIO_RESTORED: true,
  TRANSCRIPT_RESTORED: true,
  DISCARD_RECOVERY: false,
});

const TERMINAL_CAUSES = new Set([
  'CAPTURE_CANCEL',
  'CANCEL',
  'MIC_CANCELLED',
  'NO_SPEECH',
  'HOST_CANCELLED',
  'PLAYBACK_FINISHED',
  'DISCARD_RECOVERY',
  'RESET_ERROR',
]);

export class VoiceLifecycleError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'VoiceLifecycleError';
    this.code = code;
  }
}

function requireTurnId(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new VoiceLifecycleError(
      'START requires a non-empty turnId.',
      'TURN_ID_REQUIRED',
    );
  }

  return value;
}

function freezeProvider(provider) {
  if (provider === undefined) return undefined;

  if (
    provider === null ||
    !['stt', 'tts'].includes(provider.kind) ||
    typeof provider.id !== 'string' ||
    provider.id.trim() === '' ||
    !Number.isInteger(provider.attempt) ||
    provider.attempt < 1
  ) {
    throw new VoiceLifecycleError(
      'provider must contain kind (stt or tts), a non-empty id and a positive integer attempt.',
      'INVALID_PROVIDER',
    );
  }

  return Object.freeze({
    kind: provider.kind,
    id: provider.id,
    attempt: provider.attempt,
  });
}

export function createVoiceLifecycle({ now = () => new Date() } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('now must be a function.');
  }

  let state = 'idle';
  let sequence = 0;
  let turnId = null;
  let recoverable = false;

  return Object.freeze({
    get snapshot() {
      return Object.freeze({ state, sequence, turnId, recoverable });
    },

    transition(cause, context = {}) {
      const next = TRANSITIONS[state]?.[cause];
      if (!next) {
        throw new VoiceLifecycleError(
          `Cannot apply ${String(cause)} while voice lifecycle is ${state}.`,
          'INVALID_TRANSITION',
        );
      }

      let nextTurnId = turnId;
      if (cause === 'START' || cause === 'REPLAY') {
        nextTurnId = requireTurnId(context.turnId);
      } else if (
        context.turnId !== undefined &&
        context.turnId !== turnId
      ) {
        throw new VoiceLifecycleError(
          `Ignored stale lifecycle event for turn ${String(context.turnId)}.`,
          'STALE_TURN',
        );
      }

      const provider = freezeProvider(context.provider);
      const timestamp = now().toISOString();
      const previous = state;
      const nextSequence = sequence + 1;
      let nextRecoverable = recoverable;

      if (typeof context.recoverable === 'boolean') {
        nextRecoverable = context.recoverable;
      } else if (Object.hasOwn(RECOVERY_EFFECTS, cause)) {
        nextRecoverable = RECOVERY_EFFECTS[cause];
      }

      const event = {
        sequence: nextSequence,
        turnId: nextTurnId,
        previous,
        state: next,
        cause,
        timestamp,
        recoverable: nextRecoverable,
      };

      if (provider) event.provider = provider;
      const immutableEvent = Object.freeze(event);

      state = next;
      sequence = nextSequence;
      recoverable = nextRecoverable;
      turnId = TERMINAL_CAUSES.has(cause) ? null : nextTurnId;

      return immutableEvent;
    },
  });
}

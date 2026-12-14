import { createVoiceLifecycle } from '../../core/src/lifecycle.js';

function requireMethods(value, label, methods) {
  for (const method of methods) {
    if (typeof value?.[method] !== 'function') {
      throw new TypeError(`${label} requires a ${method} function.`);
    }
  }
}

function cancelledError(reason = 'Voice turn was cancelled.') {
  if (reason instanceof Error) return reason;
  const error = new Error(String(reason));
  error.name = 'AbortError';
  return error;
}

export function createVoiceMode({
  dictation,
  readAloud,
  host,
  lifecycle = createVoiceLifecycle(),
  createTurnId = () => globalThis.crypto.randomUUID(),
  now = () => new Date(),
  onEvent,
} = {}) {
  requireMethods(dictation, 'dictation', ['start', 'finish', 'cancel', 'subscribe']);
  requireMethods(readAloud, 'readAloud', [
    'speak',
    'pause',
    'resume',
    'stop',
    'replay',
    'subscribe',
  ]);
  requireMethods(host, 'host', ['sendTurn']);
  if (typeof createTurnId !== 'function' || typeof now !== 'function') {
    throw new TypeError('createTurnId and now must be functions.');
  }
  if (onEvent !== undefined && typeof onEvent !== 'function') {
    throw new TypeError('onEvent must be a function when supplied.');
  }

  let active = null;
  const observers = new Set(onEvent ? [onEvent] : []);

  const publish = (event) => {
    for (const observer of [...observers, host.onLifecycleEvent]) {
      try {
        observer?.(event);
      } catch {
        // Lifecycle observers are observational and cannot control a turn.
      }
    }
    return event;
  };

  const transition = (cause, details = {}) => {
    const turnId = details.turnId ?? active?.turnId;
    return publish(lifecycle.transition(cause, { ...details, turnId }));
  };

  const unsubscribeDictation = dictation.subscribe((event) => {
    if (
      event.cause === 'provider-failed' &&
      lifecycle.snapshot.state === 'transcribing'
    ) {
      transition('STT_PRIMARY_FAILED', {
        provider: {
          kind: 'stt',
          id: event.providerId,
          attempt: event.attempt,
        },
      });
    }
  });

  const unsubscribeReadAloud = readAloud.subscribe((event) => {
    const state = lifecycle.snapshot.state;
    if (event.cause === 'provider-failed' && state === 'replying') {
      transition('TTS_PRIMARY_FAILED', {
        provider: {
          kind: 'tts',
          id: event.providerId,
          attempt: event.attempt,
        },
      });
    } else if (event.cause === 'playback-started') {
      if (state === 'replying') transition('PLAYBACK_STARTED');
      else if (state === 'ready') transition('PLAY');
    } else if (event.cause === 'autoplay-blocked' && ['replying', 'speaking'].includes(state)) {
      transition('AUTOPLAY_BLOCKED');
    } else if (event.cause === 'paused' && state === 'speaking') {
      transition('PAUSE');
    } else if (event.cause === 'resumed' && state === 'paused') {
      transition('RESUME');
    } else if (event.cause === 'playback-finished' && state === 'speaking') {
      transition('PLAYBACK_FINISHED');
      active = null;
    } else if (event.cause === 'stopped' && ['speaking', 'paused', 'ready'].includes(state)) {
      transition('STOP_PLAYBACK');
      active = null;
    } else if (event.cause === 'playback-failed' && state === 'speaking') {
      transition('PLAYBACK_FAILED', { recoverable: true });
    } else if (event.cause === 'synthesis-failed' && state === 'replying') {
      transition('TTS_EXHAUSTED', { recoverable: true });
    }
  });

  const api = {
    get snapshot() {
      return Object.freeze({
        ...lifecycle.snapshot,
        attachments: Object.freeze([...(active?.attachments ?? [])]),
      });
    },

    subscribe(observer) {
      if (typeof observer !== 'function') throw new TypeError('observer must be a function.');
      observers.add(observer);
      return () => observers.delete(observer);
    },

    async start({ language = 'auto', attachments = [] } = {}) {
      if (lifecycle.snapshot.state !== 'idle') throw new Error('Voice Mode is already active.');
      if (!Array.isArray(attachments)) throw new TypeError('attachments must be an array.');

      const turnId = createTurnId();
      active = {
        turnId,
        attachments: Object.freeze([...attachments]),
        responseController: null,
        hostTurn: null,
      };
      transition('START', { turnId });
      try {
        await dictation.start({ language, mode: 'replace' });
        if (active?.turnId !== turnId) throw cancelledError();
        transition('MIC_READY');
        return turnId;
      } catch (error) {
        if (active?.turnId !== turnId) throw error;
        if (lifecycle.snapshot.state === 'preparing') {
          transition(error?.name === 'AbortError' ? 'MIC_CANCELLED' : 'MIC_DENIED');
        }
        active = null;
        throw error;
      }
    },

    async finish() {
      if (!active || lifecycle.snapshot.state !== 'listening') {
        throw new Error('Voice Mode is not listening.');
      }
      const operation = active;
      transition('CAPTURE_FINISH');

      let dictationResult;
      try {
        dictationResult = await dictation.finish({ retainRecovery: true });
      } catch (error) {
        if (active === operation && lifecycle.snapshot.state === 'transcribing') {
          transition('STT_EXHAUSTED', { recoverable: dictation.snapshot?.recoverable ?? true });
        }
        throw error;
      }

      if (active !== operation) throw cancelledError();
      if (!dictationResult.transcript) {
        transition('NO_SPEECH');
        active = null;
        return Object.freeze({ status: 'no-speech' });
      }

      transition('TRANSCRIPT_READY', { recoverable: true });
      const responseController = new AbortController();
      operation.responseController = responseController;

      const emit = (event) => {
        if (active !== operation || responseController.signal.aborted) return;
        if (event?.type === 'response-started' && lifecycle.snapshot.state === 'thinking') {
          transition('RESPONSE_STARTED');
        }
      };

      try {
        const hostTurn = await host.sendTurn(
          Object.freeze({
            id: operation.turnId,
            text: dictationResult.transcript,
            attachments: operation.attachments,
            source: 'voice',
            createdAt: now().toISOString(),
          }),
          Object.freeze({ signal: responseController.signal, emit }),
        );
        if (!hostTurn?.completed || typeof hostTurn.completed.then !== 'function') {
          throw new TypeError('host.sendTurn must return a controller with a completed Promise.');
        }
        operation.hostTurn = hostTurn;
        const response = await hostTurn.completed;
        if (active !== operation || responseController.signal.aborted) {
          throw cancelledError(responseController.signal.reason);
        }
        if (
          typeof response?.id !== 'string' ||
          typeof response?.text !== 'string' ||
          response.text.trim() === ''
        ) {
          throw new TypeError('The host completed without a speakable response.');
        }

        if (dictationResult.recoveryRetained) {
          try {
            await dictation.completeRecovery?.(dictationResult.recordingId);
          } catch {
            // The host turn succeeded. A failed local cleanup safely leaves a
            // duplicate recovery record and must not suppress the response.
          }
        }

        if (active !== operation || responseController.signal.aborted) throw cancelledError();
        transition('RESPONSE_READY');
        const playback = await readAloud.speak({
          messageId: response.id,
          text: response.text,
          signal: responseController.signal,
        });
        return Object.freeze({ status: playback.status, responseId: response.id });
      } catch (error) {
        if (error?.name === 'AbortError' || active !== operation) throw error;
        if (lifecycle.snapshot.state === 'thinking') {
          transition('HOST_FAILED', { recoverable: true });
        }
        throw error;
      }
    },

    async cancelListening() {
      const state = lifecycle.snapshot.state;
      if (!active || !['preparing', 'listening'].includes(state)) return false;
      active = null;
      const cancelled = dictation.cancel();
      transition(state === 'preparing' ? 'MIC_CANCELLED' : 'CAPTURE_CANCEL');
      await cancelled;
      return true;
    },

    async cancelResponse() {
      if (!active || lifecycle.snapshot.state !== 'thinking') return false;
      const operation = active;
      active = null;
      operation.responseController?.abort(cancelledError());
      transition('HOST_CANCELLED', { recoverable: true });
      await operation.hostTurn?.cancel?.();
      return true;
    },

    async cancel() {
      const state = lifecycle.snapshot.state;
      if (state === 'preparing' || state === 'listening') return api.cancelListening();
      if (state === 'thinking') return api.cancelResponse();
      if (state === 'transcribing' || state === 'replying') {
        const operation = active;
        active = null;
        transition('CANCEL');
        operation?.responseController?.abort(cancelledError());
        if (state === 'transcribing') await dictation.cancel();
        else readAloud.stop();
        return true;
      }
      if (state === 'error') return api.resetError();
      if (['speaking', 'paused', 'ready'].includes(state)) return readAloud.stop();
      return false;
    },

    async replay() {
      if (lifecycle.snapshot.state !== 'idle' || !readAloud.snapshot?.replayAvailable) return false;
      const turnId = createTurnId();
      active = { turnId, attachments: [], responseController: new AbortController() };
      transition('REPLAY', { turnId });
      return readAloud.replay({ signal: active.responseController.signal });
    },

    pause() {
      return readAloud.pause();
    },

    resume() {
      return readAloud.resume();
    },

    stopSpeaking() {
      return readAloud.stop();
    },

    playReady() {
      if (lifecycle.snapshot.state !== 'ready') return false;
      return readAloud.replay({ signal: active?.responseController?.signal });
    },

    resetError() {
      if (lifecycle.snapshot.state !== 'error') return false;
      active?.responseController?.abort(new DOMException('Voice Mode reset', 'AbortError'));
      transition('RESET_ERROR');
      active = null;
      return true;
    },

    dispose() {
      unsubscribeDictation();
      unsubscribeReadAloud();
    },
  };

  return Object.freeze(api);
}

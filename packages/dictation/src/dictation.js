import { runProviderChain } from '../../provider-chain/src/provider-chain.js';

const MODES = new Set(['append', 'insert', 'replace']);

function abortError(reason = 'Dictation was cancelled.') {
  if (reason instanceof Error) return reason;
  const error = new Error(String(reason));
  error.name = 'AbortError';
  return error;
}

function cleanTranscript(value) {
  return String(value ?? '').trim();
}

function joinAtBoundary(left, middle, right) {
  if (!middle) return `${left}${right}`;
  const before = left && !/\s$/.test(left) ? ' ' : '';
  const after = right && !/^\s/.test(right) ? ' ' : '';
  return `${left}${before}${middle}${after}${right}`;
}

export function mergeDictationText({
  draft,
  transcript,
  mode = 'append',
  selectionStart,
  selectionEnd,
}) {
  const original = String(draft ?? '');
  const spoken = cleanTranscript(transcript);
  if (!spoken) return original;
  if (!MODES.has(mode)) throw new TypeError('mode must be append, insert or replace.');

  if (mode === 'replace') return spoken;
  if (mode === 'append') return joinAtBoundary(original, spoken, '');

  const start = Number.isInteger(selectionStart)
    ? Math.max(0, Math.min(selectionStart, original.length))
    : original.length;
  const end = Number.isInteger(selectionEnd)
    ? Math.max(start, Math.min(selectionEnd, original.length))
    : start;
  return joinAtBoundary(original.slice(0, start), spoken, original.slice(end));
}

export function createDictation({
  capture,
  providers,
  recoveryStore,
  getDraft,
  commitDraft,
  applyFixes = (text) => text,
  createId = () => globalThis.crypto.randomUUID(),
  now = () => new Date(),
  onEvent,
} = {}) {
  if (
    typeof capture?.start !== 'function' ||
    typeof capture?.finish !== 'function' ||
    typeof capture?.cancel !== 'function'
  ) {
    throw new TypeError('capture requires start, finish and cancel functions.');
  }
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new TypeError('Dictation requires at least one STT provider.');
  }
  if (
    typeof recoveryStore?.save !== 'function' ||
    typeof recoveryStore?.remove !== 'function'
  ) {
    throw new TypeError('recoveryStore requires save and remove functions.');
  }
  if (typeof getDraft !== 'function' || typeof commitDraft !== 'function') {
    throw new TypeError('getDraft and commitDraft functions are required.');
  }
  if (typeof applyFixes !== 'function') throw new TypeError('applyFixes must be a function.');
  if (typeof createId !== 'function' || typeof now !== 'function') {
    throw new TypeError('createId and now must be functions.');
  }
  if (onEvent !== undefined && typeof onEvent !== 'function') {
    throw new TypeError('onEvent must be a function when supplied.');
  }

  let phase = 'idle';
  let sequence = 0;
  let active = null;
  let recoverableRecordingId = null;
  const observers = new Set(onEvent ? [onEvent] : []);

  const emit = (nextPhase, details = {}) => {
    phase = nextPhase;
    sequence += 1;
    const value = Object.freeze({ sequence, phase: nextPhase, ...details });
    for (const observer of observers) {
      try {
        observer(value);
      } catch {
        // Observers cannot interrupt capture or transcription.
      }
    }
    return value;
  };

  return Object.freeze({
    get snapshot() {
      return Object.freeze({
        phase,
        sequence,
        recordingId: active?.recordingId ?? recoverableRecordingId,
        recoverable: recoverableRecordingId !== null,
      });
    },

    subscribe(observer) {
      if (typeof observer !== 'function') throw new TypeError('observer must be a function.');
      observers.add(observer);
      return () => observers.delete(observer);
    },

    async start({ language = 'auto', mode = 'append', selection } = {}) {
      if (active || !['idle', 'error'].includes(phase)) {
        throw new Error('Dictation is already active.');
      }
      if (!MODES.has(mode)) throw new TypeError('mode must be append, insert or replace.');
      if (typeof language !== 'string' || language.trim() === '') {
        throw new TypeError('language must be a non-empty string.');
      }

      const controller = new AbortController();
      const recordingId = createId();
      active = {
        controller,
        recordingId,
        language,
        mode,
        selection: selection ? { ...selection } : undefined,
        saved: false,
      };
      emit('preparing', { cause: 'capture-starting', recordingId });

      try {
        await capture.start({ signal: controller.signal, language });
        if (!active || active.recordingId !== recordingId) throw abortError();
        emit('listening', { cause: 'capture-started', recordingId });
        return recordingId;
      } catch (error) {
        if (active?.recordingId !== recordingId) throw error;
        active = null;
        emit(error?.name === 'AbortError' ? 'idle' : 'error', {
          cause: error?.name === 'AbortError' ? 'cancelled' : 'capture-failed',
          recordingId,
        });
        throw error;
      }
    },

    async finish({ retainRecovery = false } = {}) {
      if (!active || phase !== 'listening') {
        throw new Error('Dictation is not listening.');
      }
      if (typeof retainRecovery !== 'boolean') {
        throw new TypeError('retainRecovery must be a boolean.');
      }

      const operation = active;
      emit('transcribing', {
        cause: 'capture-finishing',
        recordingId: operation.recordingId,
      });

      try {
        const recording = await capture.finish({ signal: operation.controller.signal });
        if (operation.controller.signal.aborted) throw operation.controller.signal.reason;
        if (recording === null || recording === undefined) {
          throw new Error('The recording was empty.');
        }

        const recoveryRecord = Object.freeze({
          id: operation.recordingId,
          createdAt: now().toISOString(),
          language: operation.language,
          recording,
        });
        await recoveryStore.save(recoveryRecord);
        operation.saved = true;
        recoverableRecordingId = operation.recordingId;
        emit('transcribing', {
          cause: 'recovery-saved',
          recordingId: operation.recordingId,
        });

        const result = await runProviderChain({
          kind: 'stt',
          providers,
          input: Object.freeze({
            recordingId: operation.recordingId,
            recording,
            language: operation.language,
          }),
          signal: operation.controller.signal,
          onEvent: (providerEvent) =>
            emit('transcribing', {
              cause: `provider-${providerEvent.phase}`,
              recordingId: operation.recordingId,
              providerId: providerEvent.providerId,
              attempt: providerEvent.attempt,
            }),
        });

        const rawTranscript = cleanTranscript(result.value);
        const transcript = cleanTranscript(await applyFixes(rawTranscript, {
          language: operation.language,
        }));
        if (transcript) {
          await recoveryStore.save(Object.freeze({
            ...recoveryRecord,
            transcript,
          }));
          emit('transcribing', {
            cause: 'transcript-recovery-saved',
            recordingId: operation.recordingId,
          });
        }
        operation.controller.signal.throwIfAborted();
        const currentDraft = String(await getDraft());
        operation.controller.signal.throwIfAborted();
        const nextDraft = mergeDictationText({
          draft: currentDraft,
          transcript,
          mode: operation.mode,
          selectionStart: operation.selection?.start,
          selectionEnd: operation.selection?.end,
        });

        if (nextDraft !== currentDraft) {
          await commitDraft({
            text: nextDraft,
            previousText: currentDraft,
            transcript,
            recordingId: operation.recordingId,
          });
        }
        const recoveryRetained = retainRecovery && Boolean(transcript);
        if (!recoveryRetained) {
          await recoveryStore.remove(operation.recordingId);
          operation.saved = false;
          if (recoverableRecordingId === operation.recordingId) recoverableRecordingId = null;
        }
        if (active === operation) active = null;
        emit('idle', {
          cause: transcript ? 'dictation-ready' : 'no-speech',
          recordingId: operation.recordingId,
        });
        return Object.freeze({
          text: nextDraft,
          transcript,
          providerId: result.providerId,
          changed: nextDraft !== currentDraft,
          recordingId: operation.recordingId,
          recoveryRetained,
        });
      } catch (error) {
        if (active !== operation) throw error;
        active = null;
        emit(error?.name === 'AbortError' ? 'idle' : 'error', {
          cause: error?.name === 'AbortError' ? 'cancelled' : 'dictation-failed',
          recordingId: operation.recordingId,
          recoverable: recoverableRecordingId !== null,
        });
        throw error;
      }
    },

    async cancel() {
      if (!active) return false;
      const operation = active;
      operation.controller.abort(abortError());
      active = null;
      const cancelled = capture.cancel();
      emit('idle', {
        cause: 'cancelled',
        recordingId: operation.recordingId,
        recoverable: recoverableRecordingId !== null,
      });
      await cancelled;
      return true;
    },

    async completeRecovery(recordingId = recoverableRecordingId) {
      const id = String(recordingId ?? '').trim();
      if (!id) return false;
      try {
        await recoveryStore.remove(id);
      } catch (error) {
        emit(phase, { cause: 'recovery-cleanup-failed', recordingId: id });
        throw error;
      }
      if (recoverableRecordingId === id) recoverableRecordingId = null;
      emit(phase === 'error' ? 'idle' : phase, {
        cause: 'recovery-completed',
        recordingId: id,
      });
      return true;
    },

    async discardRecovery(recordingId = recoverableRecordingId) {
      const id = String(recordingId ?? '').trim();
      if (!id) return false;
      await recoveryStore.remove(id);
      if (active?.recordingId === id) active = null;
      if (recoverableRecordingId === id) recoverableRecordingId = null;
      emit('idle', { cause: 'recovery-discarded', recordingId: id });
      return true;
    },
  });
}

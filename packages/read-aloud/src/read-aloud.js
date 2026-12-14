import { runProviderChain } from '../../provider-chain/src/provider-chain.js';
import { chunkSpeechText, createSpeechBuffer } from '../../speech-buffer/src/speech-buffer.js';

function abortError(reason = 'Read Aloud was stopped.') {
  if (reason instanceof Error) return reason;
  const error = new Error(String(reason));
  error.name = 'AbortError';
  return error;
}

function assertPlayer(player) {
  for (const method of ['play', 'pause', 'resume', 'stop']) {
    if (typeof player?.[method] !== 'function') {
      throw new TypeError(`createPlayer must return a ${method} function.`);
    }
  }
  return player;
}

export function createReadAloud({
  providers,
  createPlayer,
  prepareText = (text) => text,
  onEvent,
} = {}) {
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new TypeError('Read Aloud requires at least one TTS provider.');
  }
  if (typeof createPlayer !== 'function') {
    throw new TypeError('Read Aloud requires a createPlayer function.');
  }
  if (typeof prepareText !== 'function') {
    throw new TypeError('prepareText must be a function.');
  }
  if (onEvent !== undefined && typeof onEvent !== 'function') {
    throw new TypeError('onEvent must be a function when supplied.');
  }

  let phase = 'idle';
  let sequence = 0;
  let generation = 0;
  let active = null;
  let prepared = null;
  const observers = new Set(onEvent ? [onEvent] : []);

  const emit = (eventPhase, details = {}) => {
    phase = eventPhase;
    sequence += 1;
    const value = Object.freeze({ sequence, phase: eventPhase, ...details });
    for (const observer of observers) {
      try {
        observer(value);
      } catch {
        // Observers cannot interrupt audio or mutate Read Aloud state.
      }
    }
    return value;
  };

  const stopActive = ({ announce = true, clearPrepared = false } = {}) => {
    if (active) {
      generation += 1;
      active.controller.abort(abortError());
      active.player?.stop();
      active.removeExternalAbort?.();
      active = null;
    }
    if (clearPrepared) prepared = null;
    if (announce && phase !== 'idle') emit('idle', { cause: 'stopped' });
    else phase = 'idle';
  };

  const playPrepared = async (item, externalSignal, startIndex) => {
    stopActive({ announce: false });
    const operation = ++generation;
    const controller = new AbortController();
    const player = assertPlayer(
      createPlayer(item.audio, {
        messageId: item.messageId,
        providerId: item.providerId,
      }),
    );

    let removeExternalAbort;
    if (externalSignal) {
      const cancel = () => controller.abort(abortError(externalSignal.reason));
      if (externalSignal.aborted) cancel();
      else {
        externalSignal.addEventListener('abort', cancel, { once: true });
        removeExternalAbort = () => externalSignal.removeEventListener('abort', cancel);
      }
    }

    active = { operation, controller, player, removeExternalAbort };
    if (controller.signal.aborted) {
      stopActive({ announce: false });
      throw controller.signal.reason;
    }

    emit('speaking', {
      cause: 'playback-started',
      messageId: item.messageId,
      providerId: item.providerId,
    });

    try {
      await player.play(startIndex === undefined ? { signal: controller.signal } : { signal: controller.signal, startIndex });
      if (active?.operation === operation) {
        active.removeExternalAbort?.();
        active = null;
        emit('idle', { cause: 'playback-finished', messageId: item.messageId });
      }
      return Object.freeze({ messageId: item.messageId, status: 'finished' });
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') {
        if (active?.operation === operation) {
          active.removeExternalAbort?.();
          active = null;
          emit('idle', { cause: 'stopped', messageId: item.messageId });
        }
        throw abortError(controller.signal.reason ?? error);
      }
      if (error?.name === 'NotAllowedError' || error?.code === 'AUTOPLAY_BLOCKED') {
        if (active?.operation === operation) {
          active.removeExternalAbort?.();
          active = null;
          emit('ready', { cause: 'autoplay-blocked', messageId: item.messageId });
        }
        return Object.freeze({ messageId: item.messageId, status: 'ready' });
      }
      if (active?.operation === operation) {
        active.removeExternalAbort?.();
        active = null;
        emit('error', { cause: 'playback-failed', messageId: item.messageId });
      }
      throw error;
    }
  };

  return Object.freeze({
    get snapshot() {
      return Object.freeze({
        phase,
        sequence,
        messageId: active?.messageId ?? prepared?.messageId ?? null,
        replayAvailable: prepared !== null,
      });
    },

    subscribe(observer) {
      if (typeof observer !== 'function') throw new TypeError('observer must be a function.');
      observers.add(observer);
      return () => observers.delete(observer);
    },

    async speak({ messageId, text, signal } = {}) {
      if (typeof messageId !== 'string' || messageId.trim() === '') {
        throw new TypeError('speak requires a non-empty messageId.');
      }
      if (typeof text !== 'string' || text.trim() === '') {
        throw new TypeError('speak requires non-empty text.');
      }

      stopActive({ announce: false });
      const operation = ++generation;
      const controller = new AbortController();
      let removeExternalAbort;
      if (signal) {
        const cancel = () => controller.abort(abortError(signal.reason));
        if (signal.aborted) cancel();
        else {
          signal.addEventListener('abort', cancel, { once: true });
          removeExternalAbort = () => signal.removeEventListener('abort', cancel);
        }
      }
      active = { operation, controller, player: null, removeExternalAbort, messageId };
      emit('preparing', { cause: 'synthesis-started', messageId });

      try {
        const spokenText = await prepareText(text, { messageId });
        if (typeof spokenText !== 'string' || spokenText.trim() === '') {
          throw new TypeError('prepareText must return non-empty text.');
        }

        const result = await runProviderChain({
          kind: 'tts',
          providers,
          input: Object.freeze({ messageId, text: spokenText }),
          signal: controller.signal,
          onEvent: (providerEvent) =>
            emit('preparing', {
              cause: `provider-${providerEvent.phase}`,
              messageId,
              providerId: providerEvent.providerId,
              attempt: providerEvent.attempt,
            }),
        });

        if (active?.operation !== operation) throw abortError();
        removeExternalAbort?.();
        active = null;
        prepared = Object.freeze({
          messageId,
          audio: result.value,
          providerId: result.providerId,
        });
        return playPrepared(prepared, signal);
      } catch (error) {
        removeExternalAbort?.();
        if (generation !== operation) throw abortError(controller.signal.reason);
        if (active?.operation === operation) active = null;
        if (controller.signal.aborted || error?.name === 'AbortError') {
          if (phase !== 'idle') emit('idle', { cause: 'stopped', messageId });
          throw abortError(controller.signal.reason ?? error);
        }
        emit('error', { cause: 'synthesis-failed', messageId });
        throw error;
      }
    },

    pause() {
      if (phase !== 'speaking' || !active?.player) return false;
      active.player.pause();
      emit('paused', { cause: 'paused', messageId: prepared?.messageId });
      return true;
    },

    resume() {
      if (phase !== 'paused' || !active?.player) return false;
      active.player.resume();
      emit('speaking', { cause: 'resumed', messageId: prepared?.messageId });
      return true;
    },

    stop() {
      const wasActive = active !== null || phase !== 'idle';
      stopActive({ announce: true });
      return wasActive;
    },

    replay({ signal, startIndex } = {}) {
      if (!prepared) {
        throw new Error('No prepared message is available to replay.');
      }
      return playPrepared(prepared, signal, startIndex);
    },

    clear() {
      stopActive({ announce: true, clearPrepared: true });
    },
  });
}

export function createBufferedReadAloud({
  providers,
  createPlayer,
  prepareText = (text) => text,
  chunkOptions,
  bufferAhead = 2,
  onChunkEvent,
  onEvent,
} = {}) {
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new TypeError('Buffered Read Aloud requires at least one TTS provider.');
  }
  if (typeof createPlayer !== 'function') {
    throw new TypeError('Buffered Read Aloud requires a createPlayer function.');
  }
  if (onChunkEvent !== undefined && typeof onChunkEvent !== 'function') {
    throw new TypeError('onChunkEvent must be a function when supplied.');
  }
  if (onEvent !== undefined && typeof onEvent !== 'function') {
    throw new TypeError('onEvent must be a function when supplied.');
  }

  const observers = new Set(onEvent ? [onEvent] : []);
  const publish = (event) => {
    for (const observer of observers) {
      try { observer(event); } catch { /* Observers cannot interrupt speech. */ }
    }
  };

  const synthesizeChunk = async ({ plan, text, index, total, signal }) => {
    if (plan.cache.has(index)) return plan.cache.get(index).audio;
    const result = await runProviderChain({
      kind: 'tts',
      providers,
      input: Object.freeze({ messageId: plan.messageId, text }),
      signal,
      onEvent: (providerEvent) => publish(Object.freeze({
        phase: 'preparing',
        cause: `provider-${providerEvent.phase}`,
        messageId: plan.messageId,
        providerId: providerEvent.providerId,
        attempt: providerEvent.attempt,
        chunkIndex: index,
        chunkTotal: total,
      })),
    });
    plan.cache.set(index, Object.freeze({
      audio: result.value,
      providerId: result.providerId,
    }));
    return result.value;
  };

  const planProvider = Object.freeze({
    id: 'ellivien-speech-buffer',
    async run({ messageId, text }, { signal }) {
      if (signal?.aborted) throw signal.reason;
      const plan = {
        messageId,
        chunks: chunkSpeechText(text, chunkOptions),
        cache: new Map(),
      };
      if (plan.chunks.length === 0) {
        throw new TypeError('Speech buffering produced no speakable chunks.');
      }
      await synthesizeChunk({
        plan,
        text: plan.chunks[0],
        index: 0,
        total: plan.chunks.length,
        signal,
      });
      return plan;
    },
  });

  const core = createReadAloud({
    providers: [planProvider],
    prepareText,
    onEvent: publish,
    createPlayer(plan) {
      if (!Array.isArray(plan?.chunks) || plan.chunks.length === 0) {
        throw new TypeError('Speech buffering produced no speakable chunks.');
      }
      const buffer = createSpeechBuffer({
        chunks: plan.chunks,
        bufferAhead,
        onEvent: onChunkEvent && (event => onChunkEvent({ ...event, messageId: plan.messageId })),
        async synthesize(text, context) {
          return synthesizeChunk({
            plan,
            text,
            index: context.index,
            total: context.total,
            signal: context.signal,
          });
        },
        createPlayer(audio, context) {
          return createPlayer(audio, Object.freeze({
            ...context,
            messageId: plan.messageId,
            providerId: plan.cache.get(context.index)?.providerId ?? null,
          }));
        },
      });
      return Object.freeze({
        play: (options) => buffer.play(options),
        pause: () => buffer.pause(),
        resume: () => buffer.resume(),
        stop: () => buffer.stop(),
      });
    },
  });

  return Object.freeze({
    get snapshot() { return core.snapshot; },
    subscribe(observer) {
      if (typeof observer !== 'function') throw new TypeError('observer must be a function.');
      observers.add(observer);
      return () => observers.delete(observer);
    },
    speak: (input) => core.speak(input),
    pause: () => core.pause(),
    resume: () => core.resume(),
    stop: () => core.stop(),
    replay: (options) => core.replay(options),
    clear: () => core.clear(),
  });
}

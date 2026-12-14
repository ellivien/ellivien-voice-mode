function abortError(reason = 'Speech playback was stopped.') {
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

function splitOversized(value, maxChars) {
  const parts = [];
  let remaining = value.trim();
  while (remaining.length > maxChars) {
    let splitAt = remaining.lastIndexOf(' ', maxChars);
    if (splitAt < 1) {
      splitAt = maxChars;
      // Keep a Unicode scalar intact when a long word has no spaces.
      if (/[\uDC00-\uDFFF]/.test(remaining[splitAt])) splitAt = splitAt === 1 ? 2 : splitAt - 1;
    }
    parts.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

export function cleanSpeechText(text) {
  return String(text ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[^\n]*\n?/g, '')
    .replace(/`/g, '')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '')
    .replace(/\*\*|__/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

export function chunkSpeechText(text, { minChars = 120, maxChars = 600 } = {}) {
  if (!Number.isInteger(minChars) || minChars < 1) {
    throw new TypeError('minChars must be a positive integer.');
  }
  if (!Number.isInteger(maxChars) || maxChars < minChars) {
    throw new TypeError('maxChars must be an integer no smaller than minChars.');
  }

  const cleaned = cleanSpeechText(text);
  if (!cleaned) return Object.freeze([]);

  const units = cleaned
    .split(/\n{2,}|(?<=[.!?])\s+(?=[\p{L}\p{N}"'“‘(])/u)
    .flatMap((unit) => splitOversized(unit.replace(/\s+/g, ' ').trim(), maxChars))
    .filter(Boolean);
  const chunks = [];
  let pending = '';

  for (const unit of units) {
    const combined = pending ? `${pending} ${unit}` : unit;
    if (combined.length <= maxChars) {
      pending = combined;
      if (pending.length >= minChars && /[.!?]["'”’)]?$/.test(pending)) {
        chunks.push(pending);
        pending = '';
      }
      continue;
    }
    if (pending) chunks.push(pending);
    pending = unit;
  }
  if (pending) chunks.push(pending);

  if (chunks.length > 1 && chunks.at(-1).length < minChars) {
    const tail = chunks.pop();
    const previous = chunks.at(-1);
    if (`${previous} ${tail}`.length <= maxChars) chunks[chunks.length - 1] = `${previous} ${tail}`;
    else chunks.push(tail);
  }
  return Object.freeze(chunks);
}

export function createSpeechBuffer({
  chunks,
  synthesize,
  createPlayer,
  bufferAhead = 2,
  onEvent,
} = {}) {
  if (!Array.isArray(chunks) || chunks.length === 0 || chunks.some((item) => (
    typeof item !== 'string' || item.trim() === ''
  ))) {
    throw new TypeError('chunks must be a non-empty array of non-empty strings.');
  }
  if (typeof synthesize !== 'function') throw new TypeError('synthesize must be a function.');
  if (typeof createPlayer !== 'function') throw new TypeError('createPlayer must be a function.');
  if (!Number.isInteger(bufferAhead) || bufferAhead < 1 || bufferAhead > 10) {
    throw new TypeError('bufferAhead must be an integer from 1 to 10.');
  }
  if (onEvent !== undefined && typeof onEvent !== 'function') {
    throw new TypeError('onEvent must be a function when supplied.');
  }

  const textChunks = Object.freeze([...chunks]);
  const observers = new Set(onEvent ? [onEvent] : []);
  const synthesis = new Map();
  let controller = null;
  let externalCleanup = null;
  let activePlayer = null;
  let phase = 'idle';
  let sequence = 0;
  let currentIndex = -1;
  let paused = false;
  let resumeWaiter = null;
  let playOperation = 0;

  const emit = (nextPhase, details = {}) => {
    phase = nextPhase;
    sequence += 1;
    const value = Object.freeze({ sequence, phase: nextPhase, ...details });
    for (const observer of observers) {
      try { observer(value); } catch { /* Observers cannot interrupt speech. */ }
    }
    return value;
  };

  const startSynthesis = (index) => {
    if (index >= textChunks.length || synthesis.has(index)) return;
    emit('buffering', { index, total: textChunks.length });
    const synthesisController = controller;
    const task = Promise.resolve()
      .then(() => synthesize(textChunks[index], {
        index,
        total: textChunks.length,
        signal: synthesisController.signal,
      }))
      .then(
        (audio) => {
          if (controller !== synthesisController || synthesisController.signal.aborted) {
            return Object.freeze({
              ok: false,
              error: abortError(synthesisController.signal.reason),
            });
          }
          if (audio === null || audio === undefined) {
            return Object.freeze({ ok: false, error: new Error('synthesize returned no audio.') });
          }
          emit('ready', { index, total: textChunks.length });
          return Object.freeze({ ok: true, audio });
        },
        (error) => Object.freeze({ ok: false, error }),
      );
    synthesis.set(index, task);
  };

  const fillWindow = (fromIndex) => {
    const end = Math.min(textChunks.length, fromIndex + bufferAhead);
    for (let index = fromIndex; index < end; index += 1) startSynthesis(index);
  };

  const waitUntilResumed = async () => {
    if (!paused) return;
    await new Promise((resolve) => { resumeWaiter = resolve; });
  };

  const stop = (reason, announce = true) => {
    if (!controller || controller.signal.aborted) return false;
    controller.abort(abortError(reason));
    activePlayer?.stop();
    activePlayer = null;
    paused = false;
    resumeWaiter?.();
    resumeWaiter = null;
    externalCleanup?.();
    externalCleanup = null;
    if (announce) emit('stopped', { index: currentIndex, total: textChunks.length });
    return true;
  };

  return Object.freeze({
    get snapshot() {
      return Object.freeze({
        phase,
        sequence,
        currentIndex,
        total: textChunks.length,
        buffered: [...synthesis.keys()].filter((index) => index > currentIndex).length,
      });
    },

    subscribe(observer) {
      if (typeof observer !== 'function') throw new TypeError('observer must be a function.');
      observers.add(observer);
      return () => observers.delete(observer);
    },

    async play({ signal, startIndex = 0 } = {}) {
      if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex >= textChunks.length) {
        throw new RangeError('The starting section is outside this speech buffer.');
      }
      if (controller && !controller.signal.aborted && !['finished', 'error'].includes(phase)) {
        throw new Error('Speech buffer is already active.');
      }
      const operation = ++playOperation;
      controller = new AbortController();
      const playbackSignal = controller.signal;
      currentIndex = -1;
      paused = false;
      synthesis.clear();
      if (signal) {
        const cancel = () => stop(signal.reason);
        if (signal.aborted) cancel();
        else {
          signal.addEventListener('abort', cancel, { once: true });
          externalCleanup = () => signal.removeEventListener('abort', cancel);
        }
      }

      try {
        playbackSignal.throwIfAborted();
        fillWindow(startIndex);
        for (let index = startIndex; index < textChunks.length; index += 1) {
          // Foreground section. Background prefetch events can refer to other sections.
          emit('buffering', { index, total: textChunks.length, foreground: true });
          await waitUntilResumed();
          playbackSignal.throwIfAborted();
          const result = await synthesis.get(index);
          playbackSignal.throwIfAborted();
          if (!result.ok) throw result.error;
          // Pause can be requested while synthesis of this chunk is pending.
          await waitUntilResumed();
          playbackSignal.throwIfAborted();

          currentIndex = index;
          activePlayer = assertPlayer(createPlayer(result.audio, {
            index,
            total: textChunks.length,
            text: textChunks[index],
          }));
          emit('playing', { index, total: textChunks.length });
          await activePlayer.play({ signal: playbackSignal });
          playbackSignal.throwIfAborted();
          activePlayer = null;
          fillWindow(index + 1);
        }
        if (operation === playOperation) {
          externalCleanup?.();
          externalCleanup = null;
          emit('finished', { index: currentIndex, total: textChunks.length });
        }
        return Object.freeze({ status: 'finished', chunks: textChunks.length });
      } catch (error) {
        if (operation !== playOperation) throw abortError(playbackSignal.reason ?? error);
        const cancelled = playbackSignal.aborted || error?.name === 'AbortError';
        if (!cancelled) {
          activePlayer?.stop();
          controller.abort(abortError('Speech buffering failed.'));
          emit('error', { index: currentIndex, total: textChunks.length });
        }
        activePlayer = null;
        externalCleanup?.();
        externalCleanup = null;
        if (cancelled) throw abortError(controller.signal.reason ?? error);
        throw error;
      }
    },

    pause() {
      if (!controller || controller.signal.aborted || paused || !['buffering', 'ready', 'playing'].includes(phase)) {
        return false;
      }
      paused = true;
      activePlayer?.pause();
      emit('paused', { index: currentIndex, total: textChunks.length });
      return true;
    },

    resume() {
      if (!paused || controller?.signal.aborted) return false;
      paused = false;
      activePlayer?.resume();
      resumeWaiter?.();
      resumeWaiter = null;
      emit(activePlayer ? 'playing' : 'buffering', {
        index: currentIndex,
        total: textChunks.length,
      });
      return true;
    },

    stop(reason) { return stop(reason); },
  });
}

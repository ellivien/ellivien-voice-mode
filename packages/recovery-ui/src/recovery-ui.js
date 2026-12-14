function requireMethod(value, method, label) {
  if (typeof value?.[method] !== 'function') {
    throw new TypeError(`${label} requires a ${method} function.`);
  }
}

function publicItem(record) {
  return Object.freeze({
    id: record.id,
    createdAt: record.createdAt,
    language: typeof record.language === 'string' ? record.language : 'auto',
  });
}

export function createRecoveryReview({ store, retryRecord, retainAfterRetry = false, onChange } = {}) {
  for (const method of ['list', 'get', 'remove']) requireMethod(store, method, 'store');
  if (typeof retryRecord !== 'function') throw new TypeError('retryRecord must be a function.');
  if (onChange !== undefined && typeof onChange !== 'function') {
    throw new TypeError('onChange must be a function when supplied.');
  }

  let phase = 'idle';
  let items = Object.freeze([]);
  let activeId = null;
  let lastError = null;
  const observers = new Set(onChange ? [onChange] : []);
  const snapshot = () => Object.freeze({ phase, items, activeId, lastError });
  const emit = () => {
    const value = snapshot();
    for (const observer of observers) {
      try { observer(value); } catch { /* Observers cannot interrupt recovery. */ }
    }
    return value;
  };
  const set = (nextPhase, details = {}) => {
    phase = nextPhase;
    activeId = details.activeId ?? null;
    lastError = details.lastError ?? null;
    return emit();
  };
  const refresh = async () => {
    set('loading');
    try {
      items = Object.freeze((await store.list()).map(publicItem));
      return set('ready');
    } catch (error) {
      set('error', { lastError: 'list-failed' });
      throw error;
    }
  };

  return Object.freeze({
    get snapshot() { return snapshot(); },

    subscribe(observer) {
      if (typeof observer !== 'function') throw new TypeError('observer must be a function.');
      observers.add(observer);
      return () => observers.delete(observer);
    },

    refresh,

    async retry(id) {
      if (phase === 'retrying' || phase === 'discarding') {
        throw new Error('Recovery is already active.');
      }
      const record = await store.get(id);
      if (!record) {
        await refresh();
        return false;
      }
      set('retrying', { activeId: id });
      try {
        await retryRecord(record);
        if (!retainAfterRetry) await store.remove(id);
        await refresh();
        return true;
      } catch (error) {
        set('error', { activeId: id, lastError: 'retry-failed' });
        throw error;
      }
    },

    async discard(id) {
      if (phase === 'retrying' || phase === 'discarding') {
        throw new Error('Recovery is already active.');
      }
      set('discarding', { activeId: id });
      try {
        await store.remove(id);
        await refresh();
        return true;
      } catch (error) {
        set('error', { activeId: id, lastError: 'discard-failed' });
        throw error;
      }
    },
  });
}

export function recoveryReviewView(snapshot) {
  const count = snapshot?.items?.length ?? 0;
  const messages = {
    idle: 'Recovery has not been checked.',
    loading: 'Checking for recoverable recordings…',
    ready: count ? `${count} recoverable recording${count === 1 ? '' : 's'}.` : 'No recoverable recordings.',
    retrying: 'Retrying transcription…',
    discarding: 'Discarding recording…',
    error: snapshot?.lastError === 'retry-failed'
      ? 'Transcription retry failed. The recording is still protected.'
      : 'Recovery needs attention.',
  };
  if (!messages[snapshot?.phase]) {
    throw new TypeError(`Unknown recovery phase: ${String(snapshot?.phase)}`);
  }
  return Object.freeze({
    status: messages[snapshot.phase],
    busy: ['loading', 'retrying', 'discarding'].includes(snapshot.phase),
    items: snapshot.items,
  });
}

function run(task) {
  void Promise.resolve().then(task).catch(() => {
    // The controller retains the recording and publishes a safe error state.
  });
}

export function mountRecoveryReview({
  container,
  review,
  document = globalThis.document,
  formatDate = (value) => new Date(value).toLocaleString(),
} = {}) {
  if (!container || typeof container.append !== 'function') {
    throw new TypeError('A DOM container is required.');
  }
  for (const method of ['refresh', 'retry', 'discard', 'subscribe']) {
    requireMethod(review, method, 'review');
  }
  if (typeof document?.createElement !== 'function') throw new TypeError('A document is required.');
  if (typeof formatDate !== 'function') throw new TypeError('formatDate must be a function.');

  const root = document.createElement('section');
  root.className = 'ellivien-recovery-review';
  root.setAttribute('aria-label', 'Voice recovery');
  const status = document.createElement('p');
  status.setAttribute('aria-live', 'polite');
  const list = document.createElement('div');
  root.append(status, list);

  const render = () => {
    const view = recoveryReviewView(review.snapshot);
    root.setAttribute('aria-busy', String(view.busy));
    status.textContent = view.status;
    list.replaceChildren();
    for (const item of view.items) {
      const row = document.createElement('article');
      row.dataset.recordingId = item.id;
      const description = document.createElement('p');
      description.textContent = `${formatDate(item.createdAt)} · ${item.language}`;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry transcription';
      retry.disabled = view.busy;
      retry.addEventListener('click', () => run(() => review.retry(item.id)));
      const discard = document.createElement('button');
      discard.type = 'button';
      discard.textContent = 'Discard recording';
      discard.disabled = view.busy;
      discard.addEventListener('click', () => run(() => review.discard(item.id)));
      row.append(description, retry, discard);
      list.append(row);
    }
  };
  const unsubscribe = review.subscribe(render);
  render();
  container.append(root);
  run(() => review.refresh());

  return Object.freeze({
    element: root,
    render,
    destroy() { unsubscribe(); root.remove(); },
  });
}

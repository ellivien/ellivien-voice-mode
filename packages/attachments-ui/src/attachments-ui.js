const DEFAULT_IMAGE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function validatePrepared(value) {
  if (
    !value ||
    typeof value.id !== 'string' || value.id.trim() === '' ||
    value.kind !== 'image' ||
    typeof value.name !== 'string' || value.name.trim() === '' ||
    typeof value.mimeType !== 'string' || value.mimeType.trim() === ''
  ) {
    throw new TypeError('prepareAttachment must return a valid opaque image attachment.');
  }
}

function publicAttachment(value) {
  return Object.freeze({
    id: value.id,
    kind: value.kind,
    name: value.name,
    mimeType: value.mimeType,
    previewUrl: typeof value.previewUrl === 'string' ? value.previewUrl : undefined,
  });
}

export function createAttachmentPicker({
  prepareAttachment,
  discardAttachment,
  allowedTypes = DEFAULT_IMAGE_TYPES,
  maxBytes = 10 * 1024 * 1024,
  maxItems = 1,
  onChange,
} = {}) {
  if (typeof prepareAttachment !== 'function') throw new TypeError('prepareAttachment must be a function.');
  if (discardAttachment !== undefined && typeof discardAttachment !== 'function') {
    throw new TypeError('discardAttachment must be a function when supplied.');
  }
  if (!Array.isArray(allowedTypes) || allowedTypes.length === 0) {
    throw new TypeError('allowedTypes must be a non-empty array.');
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new TypeError('maxBytes must be a positive integer.');
  if (!Number.isInteger(maxItems) || maxItems < 1) throw new TypeError('maxItems must be a positive integer.');
  if (onChange !== undefined && typeof onChange !== 'function') {
    throw new TypeError('onChange must be a function when supplied.');
  }

  const accepted = new Set(allowedTypes);
  let phase = 'idle';
  let prepared = [];
  let activeController = null;
  let lastError = null;
  const observers = new Set(onChange ? [onChange] : []);
  const snapshot = () => Object.freeze({
    phase,
    items: Object.freeze(prepared.map(publicAttachment)),
    lastError,
  });
  const emit = () => {
    const value = snapshot();
    for (const observer of observers) {
      try { observer(value); } catch { /* Observers cannot interrupt attachment work. */ }
    }
    return value;
  };
  const set = (nextPhase, error = null) => {
    phase = nextPhase;
    lastError = error;
    return emit();
  };

  return Object.freeze({
    get snapshot() { return snapshot(); },
    get attachments() { return Object.freeze([...prepared]); },

    subscribe(observer) {
      if (typeof observer !== 'function') throw new TypeError('observer must be a function.');
      observers.add(observer);
      return () => observers.delete(observer);
    },

    async select(file) {
      if (phase === 'preparing') throw new Error('An attachment is already being prepared.');
      if (!file || typeof file.name !== 'string' || typeof file.type !== 'string') {
        throw new TypeError('select requires a browser File-like object.');
      }
      if (!accepted.has(file.type)) {
        set('error', 'unsupported-image-type');
        return false;
      }
      if (!Number.isFinite(file.size) || file.size <= 0 || file.size > maxBytes) {
        set('error', 'image-size-rejected');
        return false;
      }
      if (prepared.length >= maxItems) {
        set('error', 'attachment-limit-reached');
        return false;
      }

      const controller = new AbortController();
      activeController = controller;
      set('preparing');
      try {
        const attachment = await prepareAttachment(file, Object.freeze({
          signal: controller.signal,
          kind: 'image',
        }));
        validatePrepared(attachment);
        if (controller.signal.aborted || activeController !== controller) {
          throw controller.signal.reason ?? new DOMException('Attachment preparation cancelled', 'AbortError');
        }
        prepared = [...prepared, Object.freeze({ ...attachment })];
        activeController = null;
        set('ready');
        return true;
      } catch (error) {
        if (activeController === controller) {
          activeController = null;
          set('error', error?.name === 'AbortError' ? 'attachment-cancelled' : 'attachment-preparation-failed');
        }
        throw error;
      }
    },

    async remove(id) {
      const index = prepared.findIndex((item) => item.id === id);
      if (index === -1) return false;
      const [attachment] = prepared.splice(index, 1);
      try {
        await discardAttachment?.(attachment);
      } catch (error) {
        prepared.splice(index, 0, attachment);
        set('error', 'attachment-discard-failed');
        throw error;
      }
      set(prepared.length ? 'ready' : 'idle');
      return true;
    },

    async clear() {
      activeController?.abort(new DOMException('Attachment preparation cancelled', 'AbortError'));
      const current = [...prepared];
      for (const attachment of current) await discardAttachment?.(attachment);
      prepared = [];
      activeController = null;
      set('idle');
    },
  });
}

export function attachmentPickerView(snapshot, { maxItems = 1 } = {}) {
  const count = snapshot?.items?.length ?? 0;
  const statuses = {
    idle: 'No photo selected.',
    preparing: 'Preparing photo…',
    ready: `${count} photo${count === 1 ? '' : 's'} ready.`,
    error: snapshot?.lastError === 'unsupported-image-type'
      ? 'Choose a JPEG, PNG, WebP or GIF image.'
      : snapshot?.lastError === 'image-size-rejected'
        ? 'That image is empty or too large.'
        : 'Photo attachment needs attention.',
  };
  if (!statuses[snapshot?.phase]) throw new TypeError(`Unknown attachment phase: ${String(snapshot?.phase)}`);
  return Object.freeze({
    status: statuses[snapshot.phase],
    busy: snapshot.phase === 'preparing',
    canSelect: snapshot.phase !== 'preparing' && count < maxItems,
    items: snapshot.items,
  });
}

function run(task) {
  void Promise.resolve().then(task).catch(() => {});
}

export function mountAttachmentPicker({
  container,
  picker,
  document = globalThis.document,
  maxItems = 1,
  accept = DEFAULT_IMAGE_TYPES.join(','),
} = {}) {
  if (!container || typeof container.append !== 'function') throw new TypeError('A DOM container is required.');
  for (const method of ['select', 'remove', 'subscribe']) {
    if (typeof picker?.[method] !== 'function') throw new TypeError(`picker requires ${method}.`);
  }
  const root = document.createElement('section');
  root.className = 'ellivien-attachment-picker';
  root.setAttribute('aria-label', 'Photo attachment');
  const status = document.createElement('p');
  status.setAttribute('aria-live', 'polite');
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.setAttribute('aria-label', 'Choose a photo');
  const list = document.createElement('div');
  root.append(status, input, list);

  const render = () => {
    const view = attachmentPickerView(picker.snapshot, { maxItems });
    status.textContent = view.status;
    input.disabled = !view.canSelect;
    root.setAttribute('aria-busy', String(view.busy));
    list.replaceChildren();
    for (const item of view.items) {
      const row = document.createElement('div');
      const name = document.createElement('span');
      name.textContent = item.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = `Remove ${item.name}`;
      remove.addEventListener('click', () => run(() => picker.remove(item.id)));
      row.append(name, remove);
      list.append(row);
    }
  };
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) run(async () => { await picker.select(file); input.value = ''; });
  });
  const unsubscribe = picker.subscribe(render);
  render();
  container.append(root);
  return Object.freeze({ element: root, render, destroy() { unsubscribe(); root.remove(); } });
}

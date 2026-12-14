import { heardAsAliases, normalizeSttFixes } from '../../stt-fixes/src/stt-fixes.js';
import { normalizeTtsPronunciations } from '../../tts-pronunciations/src/tts-pronunciations.js';

const byText = (left, right) => left.localeCompare(right, undefined, { sensitivity: 'base' });

function groupFixes(entries) {
  const targets = new Map();
  for (const rule of normalizeSttFixes(entries)) {
    if (!targets.has(rule.to)) targets.set(rule.to, []);
    targets.get(rule.to).push(rule);
  }
  return [...targets].sort(([a], [b]) => byText(a, b)).map(([to, originals]) => {
    const names = [...new Set(originals.map(entry => entry.from))].sort(byText);
    return { from: names.join(', '), to, caseSensitive: originals.every(rule => rule.caseSensitive), originals };
  });
}

function flattenFixes(rows) {
  return normalizeSttFixes(rows.flatMap(row => heardAsAliases(row.from).flatMap(from => {
    // A legacy row can contain a mix of exact-case and ordinary aliases.
    const prior = row.originals?.filter(entry => entry.from === from);
    return prior?.length
      ? prior.map(entry => ({ from, to: row.to, caseSensitive: entry.caseSensitive }))
      : [{ from, to: row.to, caseSensitive: row.originals ? false : row.caseSensitive }];
  })));
}

const CONFIG = {
  stt: {
    title: 'STT Fixes', heading: 'STT fixes', id: 'stt-corrections-modal',
    description: 'Correct words after transcription without changing text already in the composer.',
    sourceKey: 'from', targetKey: 'to', sourceLabel: 'Heard as', targetLabel: 'Correct to',
    sourcePlaceholder: 'Heard as...', targetPlaceholder: 'Correct', addLabel: '+ Add correction',
    deleteLabel: 'Delete STT correction', filePrefix: 'speech-corrections',
    invalid: 'Fill in both heard-as words and a correct word for each STT fix row, or delete the incomplete row before saving.',
    hasSource: source => heardAsAliases(source).length > 0,
    rows: groupFixes, entries: flattenFixes,
  },
  tts: {
    title: 'TTS Pronunciations', heading: 'TTS pronunciations', id: 'tts-pronunciations-modal',
    description: 'Teach spoken audio without changing the chat text. Use an ordinary respelling, or begin an exact phoneme pronunciation with ARPABET:',
    sourceKey: 'match', targetKey: 'speakAs', sourceLabel: 'Written as', targetLabel: 'Speak as',
    sourcePlaceholder: 'Written as...', targetPlaceholder: 'Say as, or ARPABET: K IH1 R IY0',
    addLabel: '+ Add pronunciation', deleteLabel: 'Delete TTS pronunciation', filePrefix: 'tts-pronunciations',
    invalid: 'Fill in both written text and spoken pronunciation for each TTS row, or delete the incomplete row before saving.',
    hasSource: source => Boolean(source.trim()),
    rows: entries => [...normalizeTtsPronunciations(entries)]
      .sort((a, b) => byText(a.match, b.match)).map(entry => ({ ...entry })),
    entries: normalizeTtsPronunciations,
  },
};
Object.values(CONFIG).forEach(Object.freeze);

export function createTextControlEditor({ kind, controller } = {}) {
  const config = CONFIG[kind];
  if (!config) throw new TypeError('kind must be stt or tts.');
  if (!Array.isArray(controller?.snapshot?.entries) || typeof controller.replace !== 'function') {
    throw new TypeError('controller requires snapshot.entries and a replace function.');
  }
  const { sourceKey, targetKey } = config;
  let rows = config.rows(controller.snapshot.entries);
  let revision = 0;
  let saving = false;
  let error = null;
  const partial = row => config.hasSource(row[sourceKey]) !== Boolean(row[targetKey].trim());

  return Object.freeze({
    config,
    get snapshot() {
      return Object.freeze({
        entries: Object.freeze(rows.map(row => Object.freeze({
          [sourceKey]: row[sourceKey], [targetKey]: row[targetKey], caseSensitive: row.caseSensitive,
        }))),
        saving, error,
      });
    },
    reset() {
      revision++;
      rows = config.rows(controller.snapshot.entries);
      error = null;
      return this.snapshot;
    },
    add() {
      revision++;
      rows.push({ [sourceKey]: '', [targetKey]: '', caseSensitive: false });
      return this.snapshot;
    },
    update(index, field, value) {
      const row = rows[index];
      if (!Number.isInteger(index) || !row) throw new RangeError('Unknown editor row.');
      if (![sourceKey, targetKey, 'caseSensitive'].includes(field)) throw new TypeError('Unknown editor field.');
      revision++;
      if (field === 'caseSensitive') {
        delete row.originals;
        row.caseSensitive = value === true;
      } else row[field] = String(value ?? '');
      return this.snapshot;
    },
    remove(index) {
      if (!Number.isInteger(index) || !rows[index]) return false;
      revision++;
      rows.splice(index, 1);
      return true;
    },
    import(value) {
      const incoming = Array.isArray(value) ? value : value?.entries;
      if (!Array.isArray(incoming) || (incoming.length && !config.rows(incoming).length)) {
        throw new TypeError('That file does not contain a ' + config.heading + ' list.');
      }
      revision++;
      rows = [...config.rows([...config.entries(rows), ...incoming]), ...rows.filter(partial)];
    },
    export() {
      return { version: 1, savedAt: Date.now(), entries: config.entries(rows) };
    },
    async save() {
      if (saving) throw new Error('Text controls are already saving.');
      const index = rows.findIndex(partial);
      if (index >= 0) {
        error = 'incomplete-row';
        const invalid = new TypeError(config.invalid);
        invalid.row = index;
        invalid.field = config.hasSource(rows[index][sourceKey]) ? targetKey : sourceKey;
        throw invalid;
      }
      saving = true;
      error = null;
      const started = revision;
      try {
        const result = await controller.replace(config.entries(rows));
        if (revision === started) rows = config.rows(result.entries);
        return result;
      } catch (saveError) {
        error = 'save-failed';
        throw saveError;
      } finally {
        saving = false;
      }
    },
  });
}

function mountEditor({ container, kind, controller, document: doc }) {
  const editor = createTextControlEditor({ kind, controller });
  const { config } = editor;
  function element(tag, name, text) {
    const node = doc.createElement(tag);
    if (name) node.className = 'speech-rule-' + name;
    if (text) node.textContent = text;
    return node;
  }
  function button(name, text, action) {
    const node = element('button', name, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  const dialog = element('dialog', 'dialog');
  dialog.className += ' ellivien-text-control-dialog';
  dialog.id = config.id;
  const panel = element('div', 'panel');
  const heading = element('h3', 'title', config.heading);
  heading.id = config.id + '-title';
  heading.tabIndex = -1;
  heading.setAttribute('autofocus', '');
  dialog.setAttribute('aria-labelledby', heading.id);
  panel.append(heading);
  if (kind === 'tts') panel.append(element('p', 'hint', config.description));
  const list = element('div', 'list');
  const status = element('p', 'status');
  status.setAttribute('role', 'status');
  panel.append(list, status);
  let fields = [];
  let session = 0;

  function render() {
    list.replaceChildren();
    fields = editor.snapshot.entries.map((entry, index) => {
      const row = element('div', 'row');
      const inputs = {};
      for (const [key, placeholder] of [
        [config.sourceKey, config.sourcePlaceholder], [config.targetKey, config.targetPlaceholder],
      ]) {
        const input = element('input');
        input.type = 'text';
        input.value = entry[key];
        input.placeholder = placeholder;
        input.setAttribute('aria-label', placeholder.replace(/\.\.\.$/, ''));
        if (key === 'from') {
          input.title = 'Separate alternative phrases with commas.';
          input.setAttribute('aria-description', input.title);
        }
        input.addEventListener('input', () => editor.update(index, key, input.value));
        row.append(input);
        inputs[key] = input;
      }
      const remove = button('delete', '', () => {
        const from = inputs[config.sourceKey].value.trim() || '(blank)';
        const to = inputs[config.targetKey].value.trim() || '(blank)';
        if (!(doc.defaultView ?? globalThis).confirm(config.deleteLabel + '?\n\n' + from + ' → ' + to)) return;
        editor.remove(index);
        render();
        add.focus();
      });
      remove.title = config.deleteLabel;
      remove.setAttribute('aria-label', config.deleteLabel);
      remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      row.append(remove);
      list.append(row);
      return inputs;
    });
  }

  const add = button('add', config.addLabel, () => {
    editor.add();
    render();
    list.scrollTop = list.scrollHeight;
    fields.at(-1)[config.sourceKey].focus();
  });
  const tools = element('div', 'tools');
  const file = element('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  file.hidden = true;
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    const opened = session;
    try {
      const value = JSON.parse(await chosen.text());
      if (opened !== session || !dialog.open) return;
      editor.import(value);
      render();
      status.textContent = config.heading + ' imported. Click Save to keep them.';
    } catch (error) {
      if (opened === session && dialog.open) {
        status.textContent = error instanceof SyntaxError ? 'That file is not valid JSON.' : error.message;
      }
    } finally {
      if (opened === session) file.value = '';
    }
  });
  const importButton = button('import', 'Import JSON', () => file.click());
  const exportButton = button('export', 'Export JSON', () => {
    const snapshot = editor.export();
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
    const link = element('a');
    const stamp = new Date(snapshot.savedAt).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    link.download = config.filePrefix + '-' + stamp + '.json';
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = config.heading + ' exported.';
  });
  tools.append(exportButton, importButton, file);
  const actions = element('div', 'actions');
  const close = button('close', 'Close', () => dialog.close());
  const save = button('save', 'Save', async () => {
    const opened = session;
    save.disabled = true;
    try {
      await editor.save();
      if (dialog.open && opened === session) {
        render();
        status.textContent = config.heading + ' saved.';
      }
    } catch (error) {
      if (dialog.open && opened === session) {
        status.textContent = error.field ? config.invalid : 'Could not save these rules. Your previous rules are still active.';
        fields[error.row]?.[error.field]?.focus();
      }
    } finally {
      save.disabled = false;
    }
  });
  actions.append(close, save);
  panel.append(add, tools, actions);
  dialog.append(panel);
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  const launch = button('launch', config.title, () => {
    if (dialog.open) return;
    session++;
    editor.reset();
    status.textContent = '';
    file.value = '';
    render();
    dialog.showModal();
    heading.focus();
  });
  launch.setAttribute('aria-haspopup', 'dialog');
  launch.setAttribute('aria-controls', dialog.id);
  container.append(launch);
  const dialogHost = doc.body ?? doc.querySelector?.('body') ?? container;
  dialogHost.append(dialog);
  return Object.freeze({ element: dialog, launch, editor, destroy() { dialog.remove(); launch.remove(); } });
}

export function mountTextControlEditors({
  container, sttFixes, ttsPronunciations, document = globalThis.document,
} = {}) {
  if (!container || typeof container.append !== 'function') throw new TypeError('A DOM container is required.');
  const stt = mountEditor({ container, kind: 'stt', controller: sttFixes, document });
  const tts = mountEditor({ container, kind: 'tts', controller: ttsPronunciations, document });
  return Object.freeze({ stt, tts, destroy() { stt.destroy(); tts.destroy(); } });
}

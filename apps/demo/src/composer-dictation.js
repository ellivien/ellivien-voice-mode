import { createDictation } from '../../../packages/dictation/src/dictation.js';

export function mountComposerDictation({
  button, draft, capture, provider, recoveryStore, applyFixes, simulated,
  canStart, onChange, notify, describeError,
}) {
  let current;
  const labels = {
    idle: simulated ? 'Try dictation with a simulated sample' : 'Dictate with your configured transcription service',
    preparing: 'Waiting for microphone permission. Tap to cancel.',
    listening: simulated ? 'Insert the simulated transcript' : 'Stop recording and transcribe into your draft',
    transcribing: 'Transcribing your message…',
  };

  function refresh() {
    const phase = current?.flow.snapshot.phase ?? 'idle';
    button.dataset.state = phase;
    button.title = labels[phase] ?? labels.idle;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(phase === 'listening'));
    button.setAttribute('aria-busy', String(phase === 'preparing' || phase === 'transcribing'));
    button.disabled = phase === 'transcribing' || !canStart();
  }

  function retire(operation) {
    if (current !== operation) return;
    clearTimeout(operation.timer);
    current = null;
    onChange();
  }

  async function discardCancelledBackup(recordingId) {
    try { await recoveryStore.remove(recordingId); }
    catch { notify('Could not remove a cancelled recording. Check Recovery in Voice settings.'); }
  }

  async function cancel() {
    if (!current) return;
    const operation = current;
    const { recordingId } = operation.flow.snapshot;
    const cancelled = operation.flow.cancel();
    retire(operation);
    try { await cancelled; }
    catch { notify('Could not close the recorder cleanly. Check your microphone before retrying.'); }
    if (recordingId && operation.finishing) await discardCancelledBackup(recordingId);
  }

  async function finish(operation) {
    if (current !== operation || operation.flow.snapshot.phase !== 'listening') return;
    operation.finishing = true;
    const { recordingId } = operation.flow.snapshot;
    clearTimeout(operation.timer);
    try {
      const result = await operation.flow.finish();
      if (current !== operation) return;
      if (!result.transcript) notify('No speech detected. Your draft is still here.');
      const doc = draft.ownerDocument;
      if ([button, draft, doc.body].includes(doc.activeElement)) draft.focus({ preventScroll: true });
    } catch (error) {
      if (current === operation && error.name !== 'AbortError') notify(describeError(error));
    } finally {
      // A pending storage write may complete after the user cancelled.
      if (current !== operation) await discardCancelledBackup(recordingId);
      retire(operation);
    }
  }

  async function start() {
    if (current || !canStart()) return;
    const operation = {};
    operation.flow = createDictation({
      capture, providers: [provider], recoveryStore, applyFixes,
      getDraft: () => draft.value,
      commitDraft({ text }) {
        if (current !== operation) return;
        draft.value = text;
        draft.dispatchEvent(new Event('input', { bubbles: true }));
      },
    });
    current = operation;
    operation.flow.subscribe(() => { if (current === operation) onChange(); });
    try {
      await operation.flow.start();
      if (current !== operation) return;
      if (simulated) notify('Demo dictation. Tap the microphone again to insert the sample.');
      operation.timer = setTimeout(() => { void finish(operation); }, 600_000);
    } catch (error) {
      if (current === operation && error.name !== 'AbortError') notify(describeError(error));
      retire(operation);
    }
  }

  button.addEventListener('click', () => {
    if (!current) void start();
    else if (current.flow.snapshot.phase === 'preparing') void cancel();
    else if (current.flow.snapshot.phase === 'listening') void finish(current);
  });
  const doc = button.ownerDocument;
  doc.addEventListener('keydown', event => {
    if (!current || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    if (doc.querySelector('dialog[open]')) return;
    event.preventDefault();
    void cancel();
  });
  return { get active() { return Boolean(current); }, cancel, refresh };
}

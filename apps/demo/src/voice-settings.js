import { createAudioCheckController, mountAudioCheck } from '../../../packages/audio-check-ui/src/audio-check-ui.js';
import { createInputLevelMeter, inspectInputRoute, outputSelectionCapability } from '../../../packages/audio-check/src/audio-check.js';
import { createRecoveryReview, mountRecoveryReview } from '../../../packages/recovery-ui/src/recovery-ui.js';
import { mountTextControlEditors } from '../../../packages/text-controls-ui/src/text-controls-ui.js';

export async function playTone() {
  const AudioContextClass = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  const context = new AudioContextClass();
  try {
    await context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 523.25;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.32);
    oscillator.connect(gain).connect(context.destination);
    const ended = new Promise((resolve) => { oscillator.onended = resolve; });
    oscillator.start();
    oscillator.stop(context.currentTime + 0.34);
    await ended;
  } finally { await context.close(); }
}

export function mountSettings({ store, retry, onRecoveryChange, sttFixes, ttsPronunciations }) {
  const byId = (id) => document.getElementById(id);
  const settings = byId('settings');
  const audio = createAudioCheckController({
    openInput: () => navigator.mediaDevices.getUserMedia({ audio: true }),
    inspectInput: inspectInputRoute,
    createMeter: createInputLevelMeter,
    getOutputCapability: outputSelectionCapability,
    playTestSound: playTone,
  });
  const recovery = createRecoveryReview({ store, retryRecord: retry, retainAfterRetry: true, onChange: onRecoveryChange });
  mountAudioCheck({ container: byId('audio-check'), controller: audio });
  mountRecoveryReview({ container: byId('recovery-review'), review: recovery });
  mountTextControlEditors({ container: byId('text-control-editors'), sttFixes, ttsPronunciations });
  byId('menu').addEventListener('click', () => {
    settings.showModal();
    void recovery.refresh().catch(() => {});
  });
  settings.addEventListener('close', () => { void audio.stop(); });
  return audio;
}

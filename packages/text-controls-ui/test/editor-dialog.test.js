import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { mountTextControlEditors } from '../src/text-controls-ui.js';
import { createSttFixes } from '../../stt-fixes/src/stt-fixes.js';
import { createTtsPronunciations } from '../../tts-pronunciations/src/tts-pronunciations.js';

class Element extends EventTarget {
  constructor(tag, ownerDocument) {
    super();
    Object.assign(this, { tag, ownerDocument, children: [], attributes: new Map(), value: '', textContent: '' });
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  focus() { this.ownerDocument.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
}

function fixture() {
  const doc = { createElement: tag => new Element(tag, doc), defaultView: { confirm: () => true } };
  doc.body = doc.createElement('body');
  const container = doc.createElement('section');
  doc.body.append(container);
  const sttFixes = createSttFixes();
  const ttsPronunciations = createTtsPronunciations();
  const dialogs = mountTextControlEditors({ container, document: doc, sttFixes, ttsPronunciations });
  return { ...dialogs, doc, sttFixes, ttsPronunciations };
}

function find(root, predicate) {
  const item = root.descendants().find(predicate);
  assert.ok(item, 'Expected control in the mounted editor');
  return item;
}
const control = (root, name) => find(root, node => node.tag === 'button' &&
  (node.textContent === name || node.attributes.get('aria-label') === name));
const field = (root, placeholder) => find(root, node => node.placeholder === placeholder);
function type(input, text) { input.value = text; input.dispatchEvent(new Event('input')); }

test('STT modal groups alternatives, validates both fields, and discards unsaved and unconfirmed deletions', async () => {
  const { stt, doc, sttFixes } = fixture();
  const modal = stt.element;
  stt.launch.click();
  assert.equal(doc.activeElement.textContent, 'STT fixes');
  control(modal, '+ Add correction').click();
  type(field(modal, 'Heard as...'), 'moon beam, , moon beem,');
  control(modal, 'Save').click();
  await settle();
  assert.equal(doc.activeElement.placeholder, 'Correct');
  assert.deepEqual(sttFixes.snapshot.entries, []);
  type(field(modal, 'Correct'), 'Moonbeam');
  control(modal, 'Save').click();
  await settle();
  assert.ok(modal.open);
  assert.equal(sttFixes.apply('moon beam and moon beem'), 'Moonbeam and Moonbeam');

  doc.defaultView.confirm = () => false;
  control(modal, 'Delete STT correction').click();
  assert.match(field(modal, 'Heard as...').value, /moon beam, moon beem/);
  doc.defaultView.confirm = () => true;
  control(modal, 'Delete STT correction').click();
  control(modal, 'Close').click();
  stt.launch.click();
  assert.equal(field(modal, 'Correct').value, 'Moonbeam');
  control(modal, 'Delete STT correction').click();
  control(modal, 'Save').click();
  await settle();
  assert.deepEqual(sttFixes.snapshot.entries, []);
});

test('imports merge with open edits, export uses flat JSON, and stale file reads cannot edit a reopened modal', async t => {
  const { stt, sttFixes } = fixture();
  stt.launch.click();
  const modal = stt.element;
  control(modal, '+ Add correction').click();
  type(field(modal, 'Heard as...'), 'ray won');
  type(field(modal, 'Correct'), 'Ray One');
  const file = find(modal, node => node.type === 'file');
  file.files = [new Blob([JSON.stringify({ entries: [{ from: ['rei won', 'rey one'], to: 'Ray One' }] })])];
  file.dispatchEvent(new Event('change'));
  await settle();
  assert.equal(sttFixes.snapshot.entries.length, 0);
  let download;
  t.mock.method(URL, 'createObjectURL', blob => { download = blob; return 'blob:fixture'; });
  control(modal, 'Export JSON').click();
  const data = JSON.parse(await download.text());
  assert.deepEqual(data.entries.map(entry => entry.from).sort(), ['ray won', 'rei won', 'rey one']);
  control(modal, 'Save').click();
  await settle();
  assert.equal(sttFixes.apply('rey one'), 'Ray One');

  let complete;
  file.files = [{ text: () => new Promise(resolve => { complete = resolve; }) }];
  file.dispatchEvent(new Event('change'));
  control(modal, 'Close').click();
  stt.launch.click();
  complete('[{"from":"stale","to":"discard"}]');
  await settle();
  assert.equal(stt.editor.export().entries.length, 3);
});

test('one written TTS phrase can include commas, and saved legacy case-sensitive aliases remain exact after editing', async () => {
  const { tts, ttsPronunciations, stt, sttFixes } = fixture();
  tts.launch.click();
  const modal = tts.element;
  control(modal, '+ Add pronunciation').click();
  type(field(modal, 'Written as...'), 'Blue, One');
  type(field(modal, 'Say as, or ARPABET: K IH1 R IY0'), 'blue won');
  control(modal, 'Save').click();
  await settle();
  assert.equal(ttsPronunciations.apply('Blue, One. Blue. One.'), 'blue won. Blue. One.');
  control(modal, 'Close').click();

  await sttFixes.replace([{ from: 'US', to: 'Place', caseSensitive: true }, { from: 'U ess', to: 'Place' }]);
  stt.launch.click();
  type(field(stt.element, 'Correct'), 'Country');
  control(stt.element, 'Save').click();
  await settle();
  assert.equal(sttFixes.apply('US, U ESS, us'), 'Country, Country, us');
});

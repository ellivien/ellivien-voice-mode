import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

// A small event/element fixture for the APIs touched by this page. Parse the
// shipped HTML, so removed controls or changed selectors break the test. This
// exercises browser-module wiring, not layout or native permission dialogs.
class Element extends EventTarget {
  constructor(tagName, ownerDocument) {
    super();
    Object.assign(this, {
      tagName, ownerDocument, children: [], attributes: new Map(), dataset: {}, style: {},
      className: '', textContent: '', hidden: false, disabled: false, value: '',
    });
    this.classList = {
      add: (...names) => {
        const classes = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const name of names) classes.add(name);
        this.className = [...classes].join(' ');
      },
      toggle: (name, force) => {
        const classes = new Set(this.className.split(/\s+/).filter(Boolean));
        const enable = force ?? !classes.has(name);
        if (enable) classes.add(name);
        else classes.delete(name);
        this.className = [...classes].join(' ');
        return enable;
      },
    };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  append(...children) {
    for (const child of children) {
      if (typeof child === 'string') continue;
      child.parentElement = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  set innerHTML(html) { this.replaceChildren(); parseElements(html, this); }
  querySelectorAll(selector) {
    const matches = (node) => {
      if (selector.startsWith('.')) return node.className.split(/\s+/).includes(selector.slice(1));
      if (selector.startsWith('#')) return node.id === selector.slice(1);
      if (selector === 'button:enabled') return node.tagName === 'button' && !node.disabled;
      if (selector === 'dialog[open]') return node.tagName === 'dialog' && node.open;
      return node.tagName === selector;
    };
    return this.children.flatMap((child) => [
      ...(matches(child) ? [child] : []), ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  getClientRects() { return this.hidden ? [] : [true]; }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() {}
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  requestSubmit() { this.dispatchEvent(new Event('submit', { cancelable: true })); }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  keydown(key, options = {}) {
    this.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, ...options }));
  }
}

function parseElements(html, root) {
  const stack = [root];
  const voidTags = new Set(['meta', 'link', 'input', 'br', 'img', 'hr']);
  for (const token of html.matchAll(/<(\/?)([\w-]+)\b([^>]*)>|([^<>]+)/gs)) {
    const [, closing, tag, attributes, text] = token;
    if (text) { stack.at(-1).textContent += text; continue; }
    if (closing) { if (stack.at(-1).tagName === tag) stack.pop(); continue; }
    const node = root.ownerDocument.createElement(tag);
    for (const attribute of attributes.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) {
      const [, key, value = ''] = attribute;
      node.setAttribute(key, value);
      if (key === 'id') node.id = value;
      if (key === 'class') node.className = value;
      if (['disabled', 'hidden', 'inert'].includes(key)) node[key] = true;
    }
    stack.at(-1).append(node);
    if (!voidTags.has(tag) && !attributes.endsWith('/')) stack.push(node);
  }
}

async function until(check, description) {
  const end = Date.now() + 4500;
  while (!check() && Date.now() < end) await wait(5);
  assert.ok(check(), description);
}

let fixtureId = 0;
async function mount(t, config = {}, respond = () => assert.fail('Unexpected request'), recognition,
  storage = new Map([['ellivien-demo-companion-name', 'Aster']])) {
  const doc = new Element('document', null);
  doc.ownerDocument = doc;
  doc.createElement = (tag) => new Element(tag, doc);
  doc.getElementById = (id) => doc.querySelector('#' + id);
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  parseElements(html, doc);
  const window = new EventTarget();
  const localVoice = { localService: true, lang: 'en-GB' };
  const speech = {
    getVoices: () => [localVoice],
    speak(utterance) { this.current = utterance; },
    cancel() {}, resume() {}, pause() {},
  };
  const restore = [];
  function replace(object, name, value) {
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    Object.defineProperty(object, name, { configurable: true, value });
    restore.push(() => {
      if (descriptor) Object.defineProperty(object, name, descriptor);
      else delete object[name];
    });
  }
  replace(globalThis, 'localStorage', {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
  });
  replace(globalThis, 'document', doc);
  replace(globalThis, 'window', window);
  if (recognition) {
    const name = recognition.prefixed ? 'webkitSpeechRecognition' : 'SpeechRecognition';
    replace(globalThis, name, recognition.Recognition);
    replace(window, name, recognition.Recognition);
  }
  replace(globalThis, 'MutationObserver', class { observe() {} disconnect() {} });
  const scheduled = new Map();
  const schedule = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  replace(globalThis, 'setTimeout', (task, ms, ...args) => {
    // Keep the real lifecycle and synchronous state transitions. Shorten only
    // the mock providers' artificial preparation and answer delays.
    const mockDelay = recognition && [320, 420, 960].includes(ms);
    const timer = schedule(task, mockDelay ? 1 : ms, ...args);
    if (ms === 600_000) scheduled.set(timer, task);
    return timer;
  });
  replace(globalThis, 'clearTimeout', (timer) => { scheduled.delete(timer); clear(timer); });
  replace(globalThis, 'speechSynthesis', speech);
  replace(globalThis, 'SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  const playback = [];
  const audioElements = [];
  replace(globalThis, 'Audio', class extends EventTarget {
    constructor(source) { super(); this.src = source; audioElements.push(this); }
    async play() {
      if (!this.src?.startsWith('data:audio/wav')) playback.push(this);
    }
    pause() {}
  });
  replace(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/config') return Response.json(config);
    return respond(url, options);
  });
  const byId = (id) => doc.getElementById(id);
  const sheet = byId('voice-sheet');
  const microphone = new EventTarget();
  microphone.label = 'Test input';
  microphone.getSettings = () => ({});
  microphone.stop = () => { microphone.stopped = true; };
  const devices = Object.assign(new EventTarget(), {
    getUserMedia: async () => ({ getTracks: () => [microphone], getAudioTracks: () => [microphone] }),
    enumerateDevices: async () => [],
  });
  replace(globalThis, 'navigator', { mediaDevices: devices });
  replace(globalThis, 'MediaRecorder', class extends EventTarget {
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.dispatchEvent(new MessageEvent('dataavailable', { data: new Blob(['fixture'], { type: 'audio/webm' }) }));
      this.dispatchEvent(new Event('stop'));
    }
  });
  t.after(async () => {
    window.dispatchEvent(new Event('pagehide'));
    await wait(0);
    for (const reset of restore.reverse()) reset();
  });
  await import('../src/main.js?fixture=' + ++fixtureId);
  const state = (expected) => until(() => sheet.dataset.state === expected, 'Expected phase ' + expected);
  return {
    doc, byId, sheet, state, speech, devices, microphone, scheduled, playback, audioElements,
    primary: sheet.querySelector('.ellivien-orb-button'), replay: sheet.querySelector('.ellivien-orb-replay'),
  };
}

test('shipped sheet handles modal keys, a mock turn, pause/resume, replay, interruption and typed chat', async (t) => {
  const { doc, byId, sheet, primary, replay, speech, state } = await mount(t);
  await state('idle');
  assert.equal(doc.activeElement, sheet);
  sheet.keydown('Tab');
  assert.equal(doc.activeElement, byId('voice-close'));
  sheet.keydown('Tab', { shiftKey: true });
  assert.equal(doc.activeElement, byId('voice-presence'));
  byId('voice-presence').click();
  assert.equal(byId('voice-presence').getAttribute('aria-pressed'), 'true');
  byId('voice-presence').click();
  primary.click();
  await state('listening');
  assert.equal(byId('voice-diagnostics').hidden, false);
  sheet.keydown('m');
  await state('muted');
  primary.click();
  await state('listening');
  primary.click();
  await state('transcribing');
  assert.equal(primary.disabled, true);
  await state('thinking');
  await state('replying');
  await state('speaking');
  assert.equal(speech.current.voice.localService, true);
  replay.click();
  await state('paused');
  replay.click();
  await state('speaking');
  speech.current.onend();
  await state('idle');
  assert.match(replay.textContent, /Replay/);
  replay.click();
  await state('speaking');
  primary.click();
  await until(() => sheet.hidden, 'interrupt closes the sheet');
  assert.equal(byId('messages').children.length, 2);
  assert.ok(byId('messages').children[0].querySelector('.voice-mode-badge'));
  assert.ok(byId('messages').children[1].querySelector('.voice-mode-badge'));
  assert.equal(byId('chat').inert, false);
  const draft = byId('draft');
  draft.value = 'A typed turn.';
  draft.dispatchEvent(new Event('input'));
  draft.keydown('Enter');
  await until(() => byId('messages').children.length === 4, 'typed turn appears in conversation');
  assert.equal(byId('messages').children[2].querySelector('.voice-mode-badge'), null);
  assert.equal(draft.value, '');
  byId('composer').requestSubmit();
  await state('listening');
  sheet.keydown('Escape');
  await until(() => doc.activeElement === byId('send'), 'close restores focus to the launcher');
});

test('the ordinary finish tap primes the reusable iPhone audio element before provider work', async t => {
  const h = await mount(t, { tts: true }, url => {
    assert.equal(url, '/api/tts');
    return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  await h.state('idle');
  h.primary.click();
  await h.state('listening');
  h.primary.click();
  await wait(0); // The orb deliberately invokes its action in a microtask.
  assert.equal(h.audioElements.length, 1);
  assert.equal(h.audioElements[0].playsInline, true);
  h.sheet.keydown('Escape');
});

test('an optional companion portrait becomes the Read Aloud control', async t => {
  const avatarUrl = '/apps/demo/assets/companion.png';
  const { byId, sheet } = await mount(t, { model: true, readAloudAvatarUrl: avatarUrl },
    () => Response.json({ text: 'Portrait reply.' }));
  sheet.keydown('Escape');
  const draft = byId('draft');
  draft.value = 'Show the portrait control.';
  draft.keydown('Enter');
  await until(() => byId('messages').querySelector('.message-avatar'), 'portrait control appears');
  const image = byId('messages').querySelector('.message-avatar');
  assert.equal(image.src, avatarUrl);
  assert.equal(image.alt, 'Aster');
  assert.equal(image.parentElement.getAttribute('aria-label'), 'Hear this message from Aster');
});

test('the microphone left of the draft runs the offline sample without requesting a device', async t => {
  const h = await mount(t);
  h.devices.getUserMedia = () => assert.fail('Mock dictation must not open the microphone');
  h.sheet.keydown('Escape');
  const mic = h.byId('dictate');
  const draft = h.byId('draft');
  await until(() => !mic.disabled, 'composer mic enabled after closing the sheet');
  const controls = h.byId('composer').children;
  assert.equal(controls[controls.indexOf(draft.parentElement) - 1], mic);
  assert.match(mic.title, /simulated sample/i);
  mic.click();
  await until(() => mic.dataset.state === 'listening', 'sample is ready');
  assert.match(h.byId('toast').textContent, /demo dictation/i);
  mic.click();
  await until(() => draft.value === 'Hello. Can you hear me?', 'sample transcribed');
  assert.equal(h.byId('messages').children.length, 0);
});

test('configured composer dictation applies an alias, preserves live edits, and leaves Send to the user', async t => {
  const calls = [];
  let reply;
  const pending = new Promise(resolve => { reply = resolve; });
  const storage = new Map([
    ['ellivien-demo-companion-name', 'Aster'],
    ['ellivien-demo-stt-fixes', JSON.stringify([{ from: 'moon beem, moon bean', to: 'Moonbeam' }])],
  ]);
  const h = await mount(t, { stt: true }, (url, request) => {
    calls.push({ url, request });
    return pending;
  }, undefined, storage);
  h.sheet.keydown('Escape');
  const mic = h.byId('dictate');
  const draft = h.byId('draft');
  await until(() => !mic.disabled, 'composer mic ready');
  draft.value = 'My text.';
  mic.focus();
  mic.click();
  await until(() => mic.dataset.state === 'listening', 'physical capture started');
  assert.equal(mic.getAttribute('aria-pressed'), 'true');
  draft.keydown('Enter');
  assert.equal(h.byId('send').disabled, true);
  assert.equal(calls.length, 0);
  mic.click();
  mic.click();
  await until(() => calls.length === 1, 'only one clip sent for transcription');
  assert.equal(h.microphone.stopped, true);
  assert.equal(mic.dataset.state, 'transcribing');
  assert.equal(mic.getAttribute('aria-busy'), 'true');
  assert.match(calls[0].url, /^\/api\/stt\?/);
  assert.ok(calls[0].request.body instanceof Blob);
  draft.value += ' I can still type.';
  reply(Response.json({ text: 'Hello moon bean.' }));
  await until(() => mic.dataset.state === 'idle', 'transcription completed');
  assert.equal(draft.value, 'My text. I can still type. Hello Moonbeam.');
  assert.equal(h.doc.activeElement, draft);
  assert.equal(h.byId('send').disabled, false);
  assert.equal(h.byId('messages').children.length, 0);
});

test('Escape on the page cancels a pending transcription after the microphone loses focus', async t => {
  let reply, request;
  const h = await mount(t, { stt: true }, (_url, options) => {
    request = options;
    return new Promise(resolve => { reply = resolve; });
  });
  h.sheet.keydown('Escape');
  const mic = h.byId('dictate'), draft = h.byId('draft');
  await until(() => !mic.disabled, 'composer ready');
  draft.value = 'Keep my words.';
  mic.focus();
  mic.click();
  await until(() => mic.dataset.state === 'listening', 'recording started');
  mic.click();
  await until(() => reply, 'transcription pending');
  assert.equal(mic.disabled, true);
  h.doc.querySelector('body').focus();
  const dialog = h.byId('companion-name-dialog');
  dialog.showModal();
  h.doc.keydown('Escape');
  assert.equal(request.signal.aborted, false, 'an open dialog owns Escape');
  dialog.close();
  h.doc.keydown('Escape');
  assert.equal(request.signal.aborted, true);
  assert.equal(mic.dataset.state, 'idle');
  reply(Response.json({ text: 'Cancelled words.' }));
  await wait(10);
  assert.equal(draft.value, 'Keep my words.');
  assert.equal(h.byId('messages').children.length, 0);
});

test('cancelling delayed permission and hiding a transcription cannot change a newer composer draft', async t => {
  let reply;
  const h = await mount(t, { stt: true }, () => new Promise(resolve => { reply = resolve; }));
  h.sheet.keydown('Escape');
  const mic = h.byId('dictate');
  const draft = h.byId('draft');
  await until(() => !mic.disabled, 'composer ready');
  const getUserMedia = h.devices.getUserMedia;
  let grant;
  h.devices.getUserMedia = () => new Promise(resolve => { grant = resolve; });
  mic.click();
  assert.equal(mic.dataset.state, 'preparing');
  mic.click();
  assert.equal(mic.dataset.state, 'idle');
  const oldTrack = { stopped: false, stop() { this.stopped = true; } };
  h.devices.getUserMedia = getUserMedia;
  mic.click();
  await until(() => mic.dataset.state === 'listening', 'replacement capture started');
  grant({ getTracks: () => [oldTrack] });
  await until(() => oldTrack.stopped, 'retired permission grant released');
  assert.ok(!h.microphone.stopped);
  mic.click();
  await until(() => reply, 'provider request underway');
  h.doc.hidden = true;
  h.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(mic.dataset.state, 'idle');
  assert.equal(mic.disabled, true);
  h.doc.hidden = false;
  h.doc.dispatchEvent(new Event('visibilitychange'));
  draft.value = 'New draft.';
  mic.click();
  await until(() => mic.dataset.state === 'listening', 'new session listening');
  reply(Response.json({ text: 'Cancelled words.' }));
  await wait(10);
  assert.equal(mic.dataset.state, 'listening');
  assert.equal(draft.value, 'New draft.');
  h.byId('menu').click();
  assert.equal(mic.dataset.state, 'idle');
  assert.equal(h.byId('messages').children.length, 0);
});

test('composer dictation preserves the draft through permission denial, silence and provider failure', async t => {
  const replies = [Response.json({ text: '' }), new Response('', { status: 503 }), Response.json({ text: 'Try again.' })];
  const h = await mount(t, { stt: true }, () => replies.shift());
  h.sheet.keydown('Escape');
  const mic = h.byId('dictate');
  const draft = h.byId('draft');
  draft.value = 'Original.';
  await until(() => !mic.disabled, 'composer ready');
  const grant = h.devices.getUserMedia;
  h.devices.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  mic.click();
  await until(() => mic.dataset.state === 'idle', 'permission denial releases controls');
  assert.match(h.byId('toast').textContent, /access was denied/i);
  assert.equal(draft.value, 'Original.');
  h.devices.getUserMedia = grant;
  for (const expected of ['No speech', 'Transcription failed', 'Try again.']) {
    mic.click();
    await until(() => mic.dataset.state === 'listening', 'microphone reopened');
    mic.click();
    await until(() => mic.dataset.state === 'idle', 'capture and transcription finished');
    if (expected === 'Try again.') assert.equal(draft.value, 'Original. Try again.');
    else {
      assert.ok(h.byId('toast').textContent.includes(expected));
      assert.equal(draft.value, 'Original.');
    }
  }
  assert.equal(h.byId('messages').children.length, 0);
});

test('the composer action is Voice Mode when empty and Send only while text is present', async (t) => {
  const { byId } = await mount(t);
  const draft = byId('draft');
  const action = byId('send');
  const voice = action.querySelector('.send-voice');
  const text = action.querySelector('.send-text');

  assert.equal(action.dataset.mode, 'voice');
  assert.equal(action.getAttribute('aria-label'), 'Open voice mode');
  assert.equal(voice.hidden, false);
  assert.equal(text.hidden, true);

  draft.value = 'A typed message';
  draft.dispatchEvent(new Event('input'));
  assert.equal(action.dataset.mode, 'text');
  assert.equal(action.getAttribute('aria-label'), 'Send message');
  assert.equal(voice.hidden, true);
  assert.equal(text.hidden, false);

  draft.value = '   ';
  draft.dispatchEvent(new Event('input'));
  assert.equal(action.dataset.mode, 'voice');
  assert.equal(action.getAttribute('aria-label'), 'Open voice mode');
  assert.equal(voice.hidden, false);
  assert.equal(text.hidden, true);
});

test('the beta walkthrough applies each speech rule at its own stage, from mic to message playback', async t => {
  const storage = new Map([
    ['ellivien-demo-companion-name', 'Aster'],
    ['ellivien-demo-stt-fixes', JSON.stringify([{ from: 'hello, hullo', to: 'Greetings' }])],
    ['ellivien-demo-tts-pronunciations', JSON.stringify([{ match: 'SQL', speakAs: 'sequel' }])],
  ]);
  const h = await mount(t, {}, undefined, undefined, storage);
  h.sheet.keydown('Escape');
  const mic = h.byId('dictate');
  const draft = h.byId('draft');
  draft.value = 'SQL.';
  draft.dispatchEvent(new Event('input'));
  await until(() => !mic.disabled, 'composer ready');
  mic.click();
  await until(() => mic.getAttribute('aria-pressed') === 'true', 'dictation active');
  mic.click();
  await until(() => draft.value === 'SQL. Greetings. Can you hear me?', 'corrected draft');
  assert.equal(h.byId('messages').children.length, 0);
  draft.keydown('Enter');
  await until(() => h.byId('messages').querySelector('.message-read-aloud'), 'assistant reply with playback');
  const reply = h.byId('messages').querySelector('.assistant');
  reply.querySelector('.message-read-aloud').click();
  const bar = h.byId('read-aloud-player');
  assert.equal(bar.dataset.phase, 'connecting');
  assert.equal(mic.disabled, true, 'connecting reserves playback');
  await until(() => h.speech.current, 'speech handed to the local voice');
  h.speech.current.onstart();
  await until(() => bar.dataset.phase === 'playing', 'audio started');
  assert.equal(mic.disabled, true, 'playback keeps the microphone closed');
  assert.match(h.speech.current.text, /sequel\. Greetings/);
  assert.match(reply.textContent, /SQL\. Greetings/);
  h.speech.current.onend();
  await until(() => bar.hidden, 'playback complete');
  assert.equal(mic.disabled, false, 'composer microphone is available again');
  assert.equal(h.byId('messages').children.length, 2);
});

test('the chosen companion name follows tap-to-talk, survives a fresh page and can be edited', async (t) => {
  const storage = new Map();
  const name = 'Lumen <Star>';
  await t.test('first visit asks before listening and applies the name to visible and accessible labels', async (visit) => {
    const h = await mount(visit, {}, undefined, undefined, storage);
    const dialog = h.byId('companion-name-dialog');
    const input = h.byId('companion-name-input');
    assert.equal(dialog.open, true);
    assert.equal(h.doc.activeElement, input);
    assert.equal(h.sheet.dataset.state, 'idle');
    assert.equal(h.byId('messages').children.length, 0);
    input.value = '  ' + name + '  ';
    h.byId('companion-name-form').requestSubmit();
    assert.equal(dialog.open, false);
    assert.equal(h.doc.activeElement, h.sheet);
    assert.equal(h.doc.querySelector('.current-room').textContent, name);
    assert.equal(h.doc.querySelector('.current-room').children.length, 0);
    assert.equal(h.byId('messages').getAttribute('aria-label'), 'Conversation with ' + name);
    assert.equal(h.byId('draft').getAttribute('aria-label'), 'Message ' + name);
    assert.equal(h.sheet.querySelector('.presence-fallback').textContent, 'L');
    assert.ok(h.sheet.querySelector('.presence-figure').getAttribute('aria-label').includes(name));

    const status = h.sheet.querySelector('.ellivien-orb-status');
    h.primary.click();
    await h.state('listening');
    assert.equal(status.textContent, name + ' is listening...');
    h.primary.click();
    await h.state('thinking');
    assert.equal(status.textContent, name + ' is thinking...');
    await h.state('replying');
    assert.equal(status.textContent, name + ' is replying');
    await h.state('speaking');
    assert.equal(status.textContent, name + ' is speaking');
    assert.equal(h.replay.textContent, 'Pause ' + name);
    assert.equal(h.byId('messages').children.at(-1).getAttribute('aria-label'), name);
    assert.equal(h.speech.current.text.includes(name), false, 'the spoken echo excludes the local display name');
    h.speech.current.onend();
    await h.state('idle');
  });

  await t.test('later visit goes straight into Voice Mode and a Settings edit updates tap-to-talk', async (visit) => {
    const h = await mount(visit, {}, undefined, undefined, storage);
    const dialog = h.byId('companion-name-dialog');
    const edit = h.byId('companion-name-edit');
    const input = h.byId('companion-name-input');
    assert.ok(!dialog.open);
    assert.equal(h.doc.querySelector('.current-room').textContent, name);
    h.sheet.keydown('Escape');
    await until(() => h.doc.activeElement === h.byId('send'), 'composer ready');
    h.byId('menu').click();
    edit.click();
    assert.equal(input.value, name);
    assert.equal(h.doc.activeElement, input);
    input.value = 'Unused draft';
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    assert.equal(h.byId('settings').open, true);
    assert.equal(h.doc.activeElement, edit);
    assert.equal(h.doc.querySelector('.current-room').textContent, name);
    edit.click();
    input.value = 'Nova';
    h.byId('companion-name-form').requestSubmit();
    assert.equal(h.doc.activeElement, edit);
    h.byId('settings').close();
    h.byId('composer').requestSubmit();
    await h.state('listening');
    const status = h.sheet.querySelector('.ellivien-orb-status');
    assert.equal(status.textContent, 'Nova is listening...');
    h.primary.click();
    await h.state('speaking');
    assert.equal(status.textContent, 'Nova is speaking');
    h.speech.current.onend();
    await h.state('idle');
    assert.equal(h.replay.textContent, 'Replay Nova');
  });
});

test('choosing the demo name dismisses the first-run question on later visits', async (t) => {
  const storage = new Map();
  await t.test('Use Aster', async (visit) => {
    const h = await mount(visit, {}, undefined, undefined, storage);
    assert.equal(h.byId('companion-name-dialog').open, true);
    h.byId('companion-name-skip').click();
    assert.equal(h.byId('companion-name-dialog').open, false);
    assert.equal(h.doc.activeElement, h.sheet);
  });
  await t.test('reload', async (visit) => {
    const h = await mount(visit, {}, undefined, undefined, storage);
    assert.ok(!h.byId('companion-name-dialog').open);
    h.primary.click();
    await h.state('listening');
    assert.equal(h.sheet.querySelector('.ellivien-orb-status').textContent, 'Aster is listening...');
  });
});

test('controlled device permission, mute, STT failure and retry-to-draft reach real UI handlers', async (t) => {
  let attempts = 0;
  const h = await mount(t, { stt: true }, (url, { body }) => {
    assert.match(url, /^\/api\/stt\?/);
    assert.ok(body instanceof Blob);
    return ++attempts === 1 ? new Response(null, { status: 503 }) : Response.json({ text: 'Recovered words.' });
  });
  const available = h.devices.getUserMedia;
  h.devices.getUserMedia = async () => { throw new DOMException('Permission denied', 'NotAllowedError'); };
  h.primary.click();
  await h.state('error');
  assert.match(h.sheet.querySelector('.ellivien-orb-hint').textContent, /Microphone access was denied/);
  h.primary.click();
  await h.state('idle');
  h.devices.getUserMedia = available;
  h.primary.click();
  await h.state('listening');
  assert.equal(h.byId('route-label').textContent, 'Test input');
  h.microphone.muted = true;
  h.microphone.dispatchEvent(new Event('mute'));
  await h.state('muted');
  assert.equal(h.primary.disabled, true);
  h.microphone.muted = false;
  h.microphone.dispatchEvent(new Event('unmute'));
  await h.state('listening');
  h.sheet.keydown('m');
  await h.state('muted');
  assert.equal(h.microphone.enabled, false);
  h.primary.click();
  await h.state('listening');
  assert.equal(h.microphone.enabled, true);
  h.primary.click();
  await h.state('error');
  assert.equal(h.microphone.stopped, true);
  assert.match(h.sheet.querySelector('.ellivien-orb-hint').textContent, /Retry the recording/);
  h.sheet.keydown('Escape');
  h.byId('menu').click();
  const retryButton = () => h.byId('recovery-review').querySelectorAll('button').find((b) => b.textContent === 'Retry transcription');
  await until(retryButton, 'failed recording is available for retry');
  retryButton().click();
  await until(() => h.byId('draft').value === 'Recovered words.', 'retry restores the draft');
  assert.equal(attempts, 2);
  assert.equal(h.byId('recovery-banner').hidden, false);
  h.byId('composer').requestSubmit();
  await until(() => h.byId('recovery-banner').hidden, 'successful send releases the backup');
  assert.equal(h.byId('draft').value, '');
});

test('blocked autoplay exposes Play and reuses the buffered reply under a user gesture', async (t) => {
  const h = await mount(t);
  h.speech.speak = (utterance) => queueMicrotask(() => utterance.onerror({ error: 'not-allowed' }));
  h.primary.click();
  await h.state('listening');
  h.primary.click();
  await h.state('ready');
  assert.match(h.replay.textContent, /Play Aster/);
  h.speech.speak = (utterance) => { h.speech.current = utterance; };
  h.primary.click();
  await h.state('speaking');
  h.speech.current.onend();
  await h.state('idle');
  assert.equal(h.byId('messages').children.length, 2);
});

test('a model failure preserves a transcript, and a TTS failure leaves the written reply readable', async (t) => {
  let modelFails = true;
  const h = await mount(t, { stt: true, model: true, tts: true }, (url, options) => {
    if (url.startsWith('/api/stt?')) return Response.json({ text: 'A fixture message.' });
    if (url === '/api/model') {
      assert.deepEqual(JSON.parse(options.body), { text: 'A fixture message.' });
      if (modelFails) return new Response(null, { status: 503 });
      return Response.json({ text: 'A fixture response.' });
    }
    assert.equal(url, '/api/tts');
    assert.deepEqual(JSON.parse(options.body), { text: 'A fixture response.' });
    return new Response(null, { status: 503 });
  });
  h.primary.click();
  await h.state('listening');
  h.primary.click();
  await h.state('error');
  assert.match(h.byId('toast').textContent, /response provider is unavailable/i);
  h.primary.click();
  await h.state('idle');
  h.primary.click();
  await until(() => h.byId('settings').open && h.sheet.hidden, 'pending recovery prevents competing turns');
  const discard = () => h.byId('recovery-review').querySelectorAll('button').find((b) => b.textContent === 'Discard recording');
  await until(discard, 'discard action is available');
  discard().click();
  await until(() => !discard(), 'record removed');
  h.byId('settings').close();
  modelFails = false;
  h.byId('composer').requestSubmit();
  await h.state('listening');
  h.primary.click();
  await h.state('error');
  h.sheet.keydown('Escape');
  assert.equal(h.byId('messages').children.at(-1).textContent, 'A fixture response.');
});

test('ten-minute deadline finishes active Voice Mode and standalone dictation through their ordinary paths', async (t) => {
  const h = await mount(t);
  h.primary.click();
  await h.state('listening');
  const deadline = [...h.scheduled.values()].at(-1);
  assert.ok(deadline);
  deadline();
  await h.state('transcribing');
  await h.state('speaking');
  h.sheet.keydown('Escape');
  await until(() => h.scheduled.size === 0, 'closing clears both deadlines');
  h.byId('draft').value = 'Existing draft.';
  h.byId('dictate').click();
  await until(() => h.byId('dictate').getAttribute('aria-pressed') === 'true', 'standalone dictation listening');
  assert.equal(h.scheduled.size, 1);
  [...h.scheduled.values()][0]();
  await until(() => h.byId('draft').value === 'Existing draft. Hello. Can you hear me?', 'timeout appends transcript');
  assert.equal(h.scheduled.size, 0);
});

test('chat Read aloud uses actual audio events, section controls and cached sections above the composer', async t => {
  const synthesis = [];
  const sentences = ['First section ', 'Second section ', 'Final section '].map(prefix => prefix + 'a long phrase '.repeat(11).trim() + '.');
  const { byId, sheet, playback } = await mount(t, { model: true, tts: true }, async (url, options) => {
    if (url === '/api/model') return Response.json({ text: sentences.join(' ') });
    if (url === '/api/tts') {
      synthesis.push(JSON.parse(options.body).text);
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg' } });
    }
    assert.fail('Unexpected route ' + url);
  });
  byId('voice-close').click();
  const draft = byId('draft'), bar = byId('read-aloud-player');
  draft.value = 'Read me a long reply.';
  draft.keydown('Enter');
  await until(() => byId('messages').querySelector('.message-read-aloud'), 'assistant has Read aloud');
  const readButton = byId('messages').querySelector('.message-read-aloud');
  assert.ok(bar.hidden);
  readButton.click();
  assert.equal(bar.dataset.phase, 'connecting');
  assert.equal(byId('dictate').disabled, true);
  await until(() => playback.length === 1, 'prepared the first audio');
  const first = playback[0];
  assert.equal(bar.dataset.phase, 'connecting', 'requesting play does not establish audible playback');
  first.dispatchEvent(new Event('playing'));
  assert.equal(bar.dataset.phase, 'playing');
  assert.equal(readButton.dataset.phase, 'playing');
  assert.equal(bar.querySelector('.audio-section').textContent, 'section 1 / 3');
  assert.ok(bar.querySelector('.audio-prev').disabled);
  first.dispatchEvent(new Event('waiting'));
  assert.equal(bar.dataset.phase, 'connecting');
  first.dispatchEvent(new Event('playing'));
  bar.querySelector('.audio-toggle').click();
  assert.equal(bar.dataset.phase, 'paused');
  assert.equal(byId('dictate').disabled, true);
  bar.querySelector('.audio-toggle').click();
  first.dispatchEvent(new Event('playing'));
  assert.equal(bar.dataset.phase, 'playing');
  const beforeNext = playback.length;
  bar.querySelector('.audio-next').click();
  await until(() => playback.length > beforeNext, 'jumped to second section');
  const second = playback.at(-1);
  second.dispatchEvent(new Event('playing'));
  assert.equal(bar.querySelector('.audio-section').textContent, 'section 2 / 3');
  assert.equal(second, first, 'Safari playback reuses the prepared element');
  const beforePrevious = playback.length;
  bar.querySelector('.audio-prev').click();
  await until(() => playback.length > beforePrevious, 'returned to first section');
  playback.at(-1).dispatchEvent(new Event('playing'));
  assert.equal(bar.querySelector('.audio-section').textContent, 'section 1 / 3');
  assert.equal(synthesis.filter(text => text === sentences[0]).length, 1);
  assert.equal(synthesis.filter(text => text === sentences[1]).length, 1);
  bar.querySelector('.audio-stop').click();
  assert.ok(bar.hidden);
  assert.equal(readButton.getAttribute('aria-pressed'), 'false');
  assert.equal(byId('dictate').disabled, false);
  const previousPlayCount = playback.length;
  readButton.click();
  await until(() => playback.length > previousPlayCount, 'cached message starts again');
  assert.equal(synthesis.filter(text => text === sentences[0]).length, 1);
  byId('composer').requestSubmit();
  await until(() => !sheet.hidden, 'voice sheet opens');
  assert.ok(bar.hidden);
  assert.equal(byId('read-aloud-player').dataset.phase, 'idle');
});

test('the chat player offers manual playback after a blocked start and ignores another reply’s retired speech', async t => {
  const { byId, speech } = await mount(t, { model: true }, () => Response.json({ text: 'A spoken reply.' }));
  byId('voice-close').click();
  const draft = byId('draft'), bar = byId('read-aloud-player');
  for (let n = 1; n <= 2; n++) {
    draft.value = 'A typed message ' + n;
    draft.keydown('Enter');
    await until(() => byId('messages').querySelectorAll('.message-read-aloud').length === n, 'typed reply received');
  }
  const [first, second] = byId('messages').querySelectorAll('.message-read-aloud');
  first.click();
  await until(() => speech.current, 'mock local voice requested');
  const retired = speech.current;
  retired.onerror({ error: 'not-allowed' });
  await until(() => bar.dataset.phase === 'ready', 'autoplay fallback visible');
  assert.equal(bar.querySelector('.audio-toggle').getAttribute('aria-label'), 'Play');
  assert.equal(byId('dictate').disabled, true);
  bar.querySelector('.audio-toggle').click();
  await until(() => speech.current !== retired, 'manual Play started a new utterance');
  const manual = speech.current;
  manual.onstart();
  assert.equal(bar.dataset.phase, 'playing');
  second.click();
  assert.equal(first.dataset.phase, 'idle');
  await until(() => speech.current !== manual, 'second message has its own speech');
  speech.current.onstart();
  manual.onend();
  assert.equal(bar.dataset.phase, 'playing');
  assert.equal(second.getAttribute('aria-pressed'), 'true');
  speech.current.onend();
  await until(() => bar.hidden, 'naturally finished playback closes the bar');
  assert.equal(byId('dictate').disabled, false);
});

test('chat playback failure leaves the written reply, supports retry and cancels a late provider result', async t => {
  let releaseAudio;
  let requests = 0;
  const { byId, playback } = await mount(t, { model: true, tts: true }, (url) => {
    if (url === '/api/model') return Response.json({ text: 'The reply stays readable.' });
    assert.equal(url, '/api/tts');
    if (++requests === 1) return new Response(null, { status: 503 });
    return new Promise(resolve => { releaseAudio = () => resolve(new Response(new Uint8Array([1]), {
      headers: { 'Content-Type': 'audio/mpeg' },
    })); });
  });
  byId('voice-close').click();
  const draft = byId('draft'), bar = byId('read-aloud-player');
  draft.value = 'A written message.';
  draft.keydown('Enter');
  await until(() => byId('messages').querySelector('.message-read-aloud'), 'reply is present');
  const read = byId('messages').querySelector('.message-read-aloud');
  read.click();
  await until(() => bar.dataset.phase === 'error', 'failed synthesis reports a retry');
  assert.equal(read.parentElement.textContent, 'The reply stays readable.');
  assert.equal(bar.querySelector('.audio-toggle').getAttribute('aria-label'), 'Retry');
  assert.equal(byId('dictate').disabled, false);
  bar.querySelector('.audio-toggle').click();
  await until(() => requests === 2, 'retry reaches provider');
  assert.equal(bar.dataset.phase, 'connecting');
  bar.querySelector('.audio-stop').click();
  releaseAudio();
  await wait(5);
  assert.ok(bar.hidden);
  assert.equal(playback.length, 0);
});

test('device interruption pauses the chat transport and resumes the same section without additional synthesis', async t => {
  let requests = 0;
  const { byId, playback } = await mount(t, { model: true, tts: true }, url => {
    if (url === '/api/model') return Response.json({ text: 'A spoken section.' });
    assert.equal(url, '/api/tts');
    requests++;
    return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  byId('voice-close').click();
  const draft = byId('draft'), bar = byId('read-aloud-player');
  draft.value = 'A typed message.';
  draft.keydown('Enter');
  await until(() => byId('messages').querySelector('.message-read-aloud'), 'reply is ready');
  byId('messages').querySelector('.message-read-aloud').click();
  await until(() => playback.length === 1, 'audio is prepared');
  const audio = playback[0], toggle = bar.querySelector('.audio-toggle');
  let pauses = 0, resumes = 0;
  audio.pause = () => {
    pauses++;
    audio.paused = true;
    audio.dispatchEvent(new Event('pause'));
  };
  audio.play = () => {
    resumes++;
    audio.paused = false;
    return Promise.resolve();
  };
  audio.paused = false;
  audio.dispatchEvent(new Event('playing'));
  audio.paused = true;
  audio.dispatchEvent(new Event('pause'));
  assert.equal(bar.dataset.phase, 'paused');
  assert.equal(toggle.getAttribute('aria-label'), 'Resume');
  assert.equal(pauses, 0, 'the device already paused this element');
  audio.dispatchEvent(new Event('waiting'));
  audio.dispatchEvent(new Event('playing')); // Stale while the device still reports paused.
  assert.equal(bar.dataset.phase, 'paused');
  toggle.click();
  assert.equal(resumes, 1);
  audio.dispatchEvent(new Event('playing'));
  assert.equal(bar.dataset.phase, 'playing');
  toggle.click();
  assert.equal(pauses, 1, 'button-driven pause does not recurse through its media event');
  audio.paused = false;
  audio.dispatchEvent(new Event('playing')); // OS transport resumed without a tap on the page.
  assert.equal(bar.dataset.phase, 'playing');
  assert.equal(resumes, 1, 'external resume requires no second play call');
  assert.equal(requests, 1);
  audio.ended = true;
  audio.dispatchEvent(new Event('pause'));
  assert.equal(bar.dataset.phase, 'playing', 'native end-of-media pause is not an interruption');
  audio.dispatchEvent(new Event('ended'));
  await until(() => bar.hidden, 'completed naturally');
  audio.dispatchEvent(new Event('pause'));
  assert.ok(bar.hidden);
});

test('the timed silent fallback identifies itself in the chat player', async t => {
  const { byId, speech } = await mount(t, { model: true }, () => Response.json({ text: 'A demo reply.' }));
  speech.getVoices = () => [];
  byId('voice-close').click();
  const draft = byId('draft'), bar = byId('read-aloud-player');
  draft.value = 'A typed message.';
  draft.keydown('Enter');
  await until(() => byId('messages').querySelector('.message-read-aloud'), 'reply is ready');
  byId('messages').querySelector('.message-read-aloud').click();
  await until(() => bar.dataset.phase === 'playing', 'timed playback started');
  assert.equal(bar.querySelector('.audio-title').textContent, 'Demo playback');
  bar.querySelector('.audio-stop').click();
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { attachmentPickerView, createAttachmentPicker } from '../src/attachments-ui.js';

function file(overrides = {}) {
  return { name: 'photo.png', type: 'image/png', size: 100, ...overrides };
}

test('prepares an opaque host attachment without exposing the source File', async () => {
  let source;
  const picker = createAttachmentPicker({
    prepareAttachment: async (input) => {
      source = input;
      return {
        id: 'attachment-1', kind: 'image', name: input.name,
        mimeType: input.type, previewUrl: 'blob:preview', hostSecret: 'not-for-ui',
      };
    },
  });
  const selected = file();
  assert.equal(await picker.select(selected), true);
  assert.equal(source, selected);
  assert.equal(picker.attachments[0].hostSecret, 'not-for-ui');
  assert.equal('hostSecret' in picker.snapshot.items[0], false);
  assert.equal('file' in picker.snapshot.items[0], false);
  assert.match(attachmentPickerView(picker.snapshot).status, /1 photo ready/);
});

test('rejects unsupported and oversized images before host preparation', async () => {
  let calls = 0;
  const picker = createAttachmentPicker({
    maxBytes: 100,
    prepareAttachment: async () => { calls += 1; },
  });
  assert.equal(await picker.select(file({ type: 'text/plain' })), false);
  assert.equal(picker.snapshot.lastError, 'unsupported-image-type');
  assert.equal(await picker.select(file({ size: 101 })), false);
  assert.equal(picker.snapshot.lastError, 'image-size-rejected');
  assert.equal(calls, 0);
});

test('browser input cannot exceed the configured attachment count', async () => {
  const picker = createAttachmentPicker({
    maxItems: 1,
    prepareAttachment: async (input) => ({
      id: input.name, kind: 'image', name: input.name, mimeType: input.type,
    }),
  });
  await picker.select(file({ name: 'one.png' }));
  assert.equal(await picker.select(file({ name: 'two.png' })), false);
  assert.equal(picker.snapshot.lastError, 'attachment-limit-reached');
});

test('removal asks the host to discard its opaque attachment', async () => {
  const discarded = [];
  const picker = createAttachmentPicker({
    prepareAttachment: async (input) => ({
      id: 'attachment-1', kind: 'image', name: input.name, mimeType: input.type,
    }),
    discardAttachment: async (attachment) => discarded.push(attachment.id),
  });
  await picker.select(file());
  assert.equal(await picker.remove('attachment-1'), true);
  assert.deepEqual(discarded, ['attachment-1']);
  assert.deepEqual(picker.attachments, []);
});

test('failed host discard restores the prepared attachment', async () => {
  const picker = createAttachmentPicker({
    prepareAttachment: async (input) => ({
      id: 'attachment-1', kind: 'image', name: input.name, mimeType: input.type,
    }),
    discardAttachment: async () => { throw new Error('host unavailable'); },
  });
  await picker.select(file());
  await assert.rejects(picker.remove('attachment-1'), /host unavailable/);
  assert.equal(picker.attachments.length, 1);
  assert.equal(picker.snapshot.lastError, 'attachment-discard-failed');
});

test('clear cancels an in-flight preparation without a late attachment', async () => {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const picker = createAttachmentPicker({
    prepareAttachment: async (input) => {
      await waiting;
      return { id: 'late', kind: 'image', name: input.name, mimeType: input.type };
    },
  });
  const selecting = picker.select(file());
  await new Promise((resolve) => setImmediate(resolve));
  await picker.clear();
  release();
  await assert.rejects(selecting, (error) => error.name === 'AbortError');
  assert.deepEqual(picker.attachments, []);
  assert.equal(picker.snapshot.phase, 'idle');
});

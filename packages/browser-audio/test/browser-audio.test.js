import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createMediaRecorderCapture,
  preferredRecordingMimeType,
} from '../src/media-recorder-capture.js';
import { createAudioElementPlayer } from '../src/audio-element-player.js';
import { createReusableAudioOutput } from '../src/reusable-audio-output.js';

class FakeRecorder extends EventTarget {
  static isTypeSupported(type) {
    return type === 'audio/webm';
  }

  constructor(stream, options = {}) {
    super();
    this.stream = stream;
    this.mimeType = options.mimeType ?? '';
    this.state = 'inactive';
  }

  start() {
    this.state = 'recording';
  }

  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.dispatchEvent(new MessageEvent('dataavailable', {
      data: new Blob(['voice'], { type: this.mimeType || 'audio/webm' }),
    }));
    this.dispatchEvent(new Event('stop'));
  }
}

function microphone() {
  let stopped = 0;
  const stream = {
    getTracks: () => [{ stop: () => { stopped += 1; } }],
  };
  return {
    mediaDevices: { getUserMedia: async () => stream },
    get stopped() {
      return stopped;
    },
  };
}

test('chooses the first recording format the browser supports', () => {
  assert.equal(
    preferredRecordingMimeType(FakeRecorder, ['audio/mp4', 'audio/webm']),
    'audio/webm',
  );
});

test('captures a blob and always stops microphone tracks', async () => {
  const mic = microphone();
  const capture = createMediaRecorderCapture({
    mediaDevices: mic.mediaDevices,
    MediaRecorderClass: FakeRecorder,
    mimeTypes: ['audio/webm'],
  });
  await capture.start();
  const recording = await capture.finish();

  assert.equal(await recording.text(), 'voice');
  assert.equal(recording.type, 'audio/webm');
  assert.equal(mic.stopped, 1);
  assert.equal(capture.active, false);
});

test('cancelling capture discards chunks and stops tracks', async () => {
  const mic = microphone();
  const capture = createMediaRecorderCapture({
    mediaDevices: mic.mediaDevices,
    MediaRecorderClass: FakeRecorder,
  });
  await capture.start();
  assert.equal(await capture.cancel(), true);
  assert.equal(mic.stopped, 1);
  assert.equal(capture.active, false);
});

class FakeAudio extends EventTarget {
  constructor(source) {
    super();
    this.source = source;
    this.currentTime = 4;
    this.pauses = 0;
    FakeAudio.instances.push(this);
  }
  static instances = [];
  play() {
    return Promise.resolve();
  }
  pause() {
    this.pauses += 1;
  }
}

function fakeUrl() {
  const revoked = [];
  return {
    revoked,
    createObjectURL: () => 'blob:test-audio',
    revokeObjectURL: (value) => revoked.push(value),
  };
}

test('audio player resolves on ended and releases its object URL', async () => {
  FakeAudio.instances.length = 0;
  const URLApi = fakeUrl();
  const player = createAudioElementPlayer(new Blob(['audio']), {
    AudioClass: FakeAudio,
    URLApi,
  });
  const playing = player.play();
  FakeAudio.instances[0].dispatchEvent(new Event('ended'));
  await playing;
  assert.deepEqual(URLApi.revoked, ['blob:test-audio']);
});

test('audio player pause, resume and stop control the same element', async () => {
  FakeAudio.instances.length = 0;
  const URLApi = fakeUrl();
  const player = createAudioElementPlayer(new Uint8Array([1, 2]), {
    AudioClass: FakeAudio,
    URLApi,
  });
  const playing = player.play();
  player.pause();
  await player.resume();
  player.stop();
  await assert.rejects(playing, (error) => error.name === 'AbortError');
  assert.equal(FakeAudio.instances[0].currentTime, 0);
  assert.ok(FakeAudio.instances[0].pauses >= 2);
  assert.deepEqual(URLApi.revoked, ['blob:test-audio']);
});

test('Voice Mode can prepare and reuse one Safari audio element across replies', async () => {
  FakeAudio.instances.length = 0;
  const output = createReusableAudioOutput({ AudioClass: FakeAudio, URLApi: fakeUrl() });
  assert.equal(await output.preparePlayback(), true);
  assert.equal(FakeAudio.instances.length, 1);
  assert.equal(FakeAudio.instances[0].playsInline, true);
  const first = output.createPlayer(new Uint8Array([1]));
  const playing = first.play();
  FakeAudio.instances[0].dispatchEvent(new Event('ended'));
  await playing;
  const second = output.createPlayer(new Uint8Array([2]));
  const again = second.play();
  assert.equal(FakeAudio.instances.length, 1);
  FakeAudio.instances[0].dispatchEvent(new Event('ended'));
  await again;
});

test('late preparation completion cannot pause the real reply', async () => {
  let releasePrepare;
  class DelayedPrepareAudio extends FakeAudio {
    play() {
      if (this.source === undefined && this.src?.startsWith('data:audio/wav')) {
        return new Promise(resolve => { releasePrepare = resolve; });
      }
      return Promise.resolve();
    }
  }
  FakeAudio.instances.length = 0;
  const output = createReusableAudioOutput({ AudioClass: DelayedPrepareAudio, URLApi: fakeUrl() });
  const preparing = output.preparePlayback();
  const player = output.createPlayer(new Uint8Array([1]));
  const playing = player.play();
  releasePrepare();
  await preparing;
  assert.equal(FakeAudio.instances[0].pauses, 0);
  FakeAudio.instances[0].dispatchEvent(new Event('ended'));
  await playing;
});

test('autoplay rejection is preserved for Read Aloud recovery', async () => {
  class BlockedAudio extends FakeAudio {
    play() {
      return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
    }
  }
  const player = createAudioElementPlayer(new Blob(['audio']), {
    AudioClass: BlockedAudio,
    URLApi: fakeUrl(),
  });
  await assert.rejects(player.play(), (error) => error.name === 'NotAllowedError');
});

test('a recorder initialization failure releases the permitted stream', async () => {
  const mic = microphone();
  class FailingRecorder extends FakeRecorder { start() { throw new Error('Unavailable'); } }
  const capture = createMediaRecorderCapture({ mediaDevices: mic.mediaDevices, MediaRecorderClass: FailingRecorder });
  await assert.rejects(capture.start(), /Unavailable/);
  assert.equal(mic.stopped, 1);
  assert.equal(capture.stream, null);
});

test('permission arriving after cancellation immediately releases the new stream', async () => {
  const mic = microphone();
  const controller = new AbortController();
  const capture = createMediaRecorderCapture({ mediaDevices: mic.mediaDevices, MediaRecorderClass: FakeRecorder });
  const opening = capture.start({ signal: controller.signal });
  controller.abort();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.equal(mic.stopped, 1);
  assert.equal(capture.active, false);
});

test('cancelling a permission prompt cannot replace a subsequent recording', async () => {
  let permit;
  let attempt = 0;
  const first = microphone();
  const second = microphone();
  const capture = createMediaRecorderCapture({
    MediaRecorderClass: FakeRecorder,
    mediaDevices: {
      getUserMedia: () => ++attempt === 1
        ? new Promise(resolve => { permit = resolve; })
        : second.mediaDevices.getUserMedia(),
    },
  });
  const pending = capture.start();
  await assert.rejects(capture.start(), /already active/);
  await capture.cancel();
  await capture.start();
  permit(await first.mediaDevices.getUserMedia());
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(first.stopped, 1);
  assert.equal(second.stopped, 0);
  assert.equal(await (await capture.finish()).text(), 'voice');
  assert.equal(second.stopped, 1);
});

test('a recorder failure releases the stream even before the user finishes', async () => {
  const mic = microphone();
  let recorder;
  class DeviceRecorder extends FakeRecorder {
    start(timeslice) {
      super.start();
      recorder = this;
      assert.equal(timeslice, 250);
    }
  }
  const capture = createMediaRecorderCapture({ mediaDevices: mic.mediaDevices, MediaRecorderClass: DeviceRecorder });
  await capture.start();
  recorder.dispatchEvent(new Event('error'));
  assert.equal(mic.stopped, 1);
  await assert.rejects(capture.finish(), /recording failed/);
  assert.equal(mic.stopped, 1);
  assert.equal(capture.stream, null);
});

test('blocked audio resume also rejects the pending playback and releases the object URL', async () => {
  class ResumeBlockedAudio extends FakeAudio {
    play() {
      if (this.pauses) return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
      return Promise.resolve();
    }
  }
  const URLApi = fakeUrl();
  const player = createAudioElementPlayer(new Blob(['audio']), { AudioClass: ResumeBlockedAudio, URLApi });
  const playing = player.play();
  player.pause();
  player.resume();
  await assert.rejects(playing, { name: 'NotAllowedError' });
  assert.deepEqual(URLApi.revoked, ['blob:test-audio']);
});

# Local Whisper setup

`@ellivien/local-whisper` performs completed-recording transcription in
the browser. Audio decoding and inference remain on the device. The browser may
still download the Transformers.js runtime and model unless the host serves
both locally.

## Dependency

The package declares `@xenova/transformers` `^2.17.2` as a peer dependency. Add
that dependency to the host application using its existing package manager.
Do not add a second copy if the host already supplies a compatible version.

## Create the runtime and provider

```js
import { createLocalWhisperRuntime } from './packages/local-whisper/src/local-whisper.js';
import { createLocalSttProvider } from './packages/providers/src/providers.js';

const whisper = createLocalWhisperRuntime({
  model: 'Xenova/whisper-tiny',
  allowRemoteModels: true,
  allowLocalModels: false,
});

const localStt = createLocalSttProvider({
  id: 'local-whisper',
  transcribe: (recording, options) => whisper.transcribe(recording, options),
});
```

Place `localStt` in the Dictation provider list. It is the Version 1
transcription provider.

## First download and caching

The default model is the multilingual `Xenova/whisper-tiny`. Pass the host's
speech-to-text language setting to the provider as a language code such as
`de`, or use `auto` to let Whisper detect the language. The runtime always uses
the `transcribe` task, so recognised speech remains in its original language
rather than being translated into English.

The first use may be noticeably slower because the runtime and model must be
downloaded, compiled and cached.
The host interface should say this plainly and should not describe the delay as
a frozen microphone.

Preloading is optional. Calling `await whisper.load()` after an explicit user
choice warms the model without opening the microphone. Do not download a large
model silently on a metered connection.

Browser cache eviction can require a later re-download. Model availability is
therefore a cached optimisation, not an offline guarantee, unless the host
also controls service-worker and local asset storage.

## Self-hosted models

For a deployment that must not fetch models from a third-party model host:

1. obtain the model and runtime files through a licence-compatible route;
2. serve them from the host's own versioned, integrity-controlled asset path;
3. configure the Transformers.js environment in the injected `loadTransformers`
   function;
4. set `allowRemoteModels: false` and `allowLocalModels: true`; and
5. confirm in browser network tools that no remote model request occurs.

The exact Transformers.js asset-path configuration varies with its version and
bundler. Follow that version's upstream documentation rather than copying an
unverified path from this project.

## Browser requirements and performance

- The browser must support Web Audio decoding for the recorded format.
- Inference cost, memory use and speed vary substantially by device.
- The runtime decodes at 16 kHz and processes bounded chunks in order.
- Cancellation is checked between chunks; it cannot interrupt arbitrary work
  inside the underlying inference call.
- A failed model initialisation is cleared so a later attempt can retry.

Test the intended mobile devices. A model that feels light on a laptop may be
uncomfortable on an older phone.

## Privacy disclosure

“Local transcription” means recorded audio is not sent to an STT provider by
this adapter. It does not mean there is no network activity: remote runtime or
model downloads may occur. Disclose the model host, expected first-download
size where known, cache behaviour and the fact that the host's companion model
still receives the completed transcript.

If a host later adds another transcription provider, it must clearly disclose
where recordings are sent and obtain any consent that provider requires.

## Troubleshooting

- **Model never becomes ready:** inspect Content Security Policy, worker/WASM
  loading and the model request. Then call `reset()` before a deliberate retry.
- **Audio cannot be decoded:** verify the browser's MediaRecorder MIME type and
  test the captured Blob directly.
- **The tab becomes unresponsive:** use the smaller default model, reduce
  concurrent work and test on the real target device.
- **Cancellation feels delayed:** the current inference call must return before
  the runtime can observe cancellation between chunks.
- **Unexpected network traffic:** disable remote models and verify the injected
  Transformers.js environment before claiming a fully self-hosted setup.

# Installation and first integration

Ellivien Voice Mode is a source-first JavaScript workspace. The initial release
does not require a framework and does not require every surface to be installed.
Choose Read Aloud, Dictation, full Voice Mode or Voice Mode with optional
Presence according to the host application's needs.

## Requirements

- Node.js 20 or later for the test suite and local demo;
- a modern browser with ES modules;
- HTTPS in production, or `localhost` during development, for microphone access;
- a host application that owns model turns, authentication and conversation
  storage; and
- authenticated server routes for cloud TTS.

Provider API keys, cloned-voice IDs and model credentials never belong in the
browser bundle.

### Secure the host before adding Voice Mode

Environment variables hide provider credentials; they do not authenticate the
people calling the host's OpenAI or Fish Audio routes. Enable the host portal's
password protection before publishing it. For the Ellivien companion portal
file pack, this means installing and enabling the included **Password + KV
Sync** add-on before adding Voice Mode or sharing the public URL. The password
layer protects provider usage independently; KV conversation sync is optional.

There is no separate speech access code in Ellivien Voice Mode. The host
portal's authenticated session is the shared boundary for model and speech
usage. A deployer who publishes without that protection risks other people
using both their OpenAI API credits and their Fish Audio allowance.

## Verify the repository

From the repository root:

```sh
npm test
npm run demo
```

Open `http://127.0.0.1:4173/` to try an offline voice turn. The initial
orb uses simulated input, a local model fixture and device-local playback.
For the controls, optional microphone input, server environment variables and
adapter setup, see the [quick start](../README.md).

## Choose an installation profile

| Desired feature | Packages to compose |
| --- | --- |
| Speak an existing assistant message | `read-aloud`, one TTS provider and a player |
| Buffer long spoken responses | `speech-buffer` composed through the Read Aloud player |
| Add microphone dictation to a composer | `dictation`, one STT provider, capture and recovery |
| Edit recognition and pronunciation rules | `stt-fixes`, `tts-pronunciations` and optional `text-controls-ui` |
| Run a complete spoken turn | The same Dictation and Read Aloud instances plus `voice-mode` |
| Add the default interface | `orb-ui` |
| Add an animated avatar | `presence` and, for VRM, `presence-vrm` |

The package manifests expose ES modules directly from `src`. Until registry
packages are released, integrate from a checked-out repository or a workspace
dependency rather than copying private portal code.

## Minimal composition order

1. Create a recovery store. IndexedDB is the browser default.
2. Create a microphone capture implementation.
3. Configure at least one STT provider.
4. Create Dictation with host-owned draft getters, commit callbacks and optional
   STT Fixes preprocessing.
5. Configure at least one TTS provider and an audio player.
6. Create `createBufferedReadAloud()` with optional TTS Pronunciations, or use
   the unbuffered constructor only when the provider already returns one
   suitably bounded audio item.
7. Implement the small host `sendTurn` boundary.
8. Compose those instances with Voice Mode.
9. Mount the orb or provide an equivalent accessible interface.

If Voice Mode enters `error`, the host may call `voiceMode.resetError()` after
showing the recovery controls. This returns the lifecycle to `idle` without
discarding a retained recording. Retrying or discarding that recording remains
an explicit recovery action.

The [demo entry point](../apps/demo/src/main.js) shows how the full-screen
sheet and composer share these engines. The demo reads its available adapters
from the local server at startup.

Voice Mode asks Dictation to retain its audio-plus-transcript recovery record
until `host.sendTurn().completed` resolves with a valid response. Failed or
cancelled host turns therefore keep the recoverable transcript; a successful
host handoff clears it before speech begins. Standalone Dictation clears its
record after the host composer callback succeeds.

## Host boundary

The required host method accepts a completed transcript and returns a
controller with a `completed` promise:

```js
const host = {
  sendTurn(input, { signal, emit }) {
    emit({ type: 'response-started', responseId: input.id });
    return {
      completed: callCompanionModel(input.text, {
        attachments: input.attachments,
        signal,
      }),
      cancel: () => cancelCompanionModelTurn(input.id),
    };
  },
};
```

The completed value must contain non-empty string `id` and `text` fields. The
host continues to own prompts, memories, threads, model selection and response
persistence. See [`HOST-CONTRACT.md`](HOST-CONTRACT.md) for the full contract.

## Cloud provider boundary

TTS browser adapters call same-origin authenticated endpoints. Reference
server handlers require both authentication and a usage policy before they
will start:

```js
const handler = createFishTtsHandler({
  apiKey: process.env.FISH_API_KEY,
  voiceId: process.env.FISH_VOICE_ID,
  model: process.env.FISH_MODEL,
  authenticate: (request) => sessions.requireUser(request),
  authorizeUsage: ({ subject, estimated }) =>
    speechQuota.reserve(subject, estimated),
});
```

Wrap the returned Web Standard `Request` to `Response` handler in the host's
own route convention. Do not expose it as an unauthenticated proxy. Concrete
provider rules are in [`PROVIDER-ROUTES.md`](PROVIDER-ROUTES.md).

## Presence

Presence is optional and observes lifecycle events. The initial release does
not bundle a character. A host may provide a VRM only when it has verified the
model, textures and animations for its intended use. If the asset fails to
load, the voice experience must continue through the orb.

See [`PRESENCE-VRM.md`](PRESENCE-VRM.md) for the manifest and provenance gate.

## Before production

- test denied microphone permission and browser autoplay refusal;
- force each preferred provider to fail and verify the fallback;
- verify recovery retry, expiry and deliberate discard;
- enforce authentication, CSRF/origin checks, rate limits and cost limits;
- publish an accurate data-flow disclosure for every configured provider;
- test keyboard, screen-reader, mobile and reduced-motion behaviour; and
- run the clean-room acceptance plan against a neutral host.

Never treat a successful neutral demo as proof that a production provider,
browser or deployment is correctly configured.

# Ellivien Voice Mode — Version 1

A voice conversation sheet for a web app. Tap the orb to listen, tap again to
send, and follow its colour and status as the reply is prepared and spoken.
The same JavaScript packages also provide standalone dictation and read-aloud
controls for an existing app.

**Trying Version 1?** Enter your companion’s name on first launch or
keep the default, Aster. The first voice check takes two taps and uses no credentials. To hear a particular voice, connect
your own Fish Audio account. [Beta test and feedback guide](guides/BETA-TEST.md) · [Create a Fish Audio voice clone and connect it](guides/FISH-AUDIO-AUTHORISED-VOICE.md)

## Run the demo

Use Node.js 20 or later and a browser with ES module support. From a clone or
an extracted copy of this repository, run the following in the directory that
contains this README.

```sh
npm run demo
```

Open **http://127.0.0.1:4173/**. The default demo runs without an install step,
an account, a model download, a microphone or an API key. Press Ctrl+C in the
terminal to stop the server.

1. Tap the orb once to start a turn. Tap it again to send the simulated
   utterance. The mock supplies a fixed sentence and a local reply.
2. During playback, use the sheet controls to pause, resume or stop. A local
   system voice reads the reply on supported browsers. When a local voice is
   unavailable, timed silent playback still exercises the controls.
3. Close the sheet. Tap the microphone to the left of the message field,
   then tap it again to put the transcript in your draft. With the default
   settings you get a sample sentence. A configured STT adapter transcribes
   your microphone. Edit the draft and press **Send** when it is ready.
4. Choose **Read aloud** on a companion reply. A small player above the
   composer pulses while connecting and during playback. Use it to pause,
   resume or stop. The wave button on an empty composer reopens Voice Mode.
5. Open **Voice settings** to edit recognition corrections and spoken
   pronunciations, check audio, or recover a failed turn.

While the sheet is open, press M to mute or unmute the microphone and Escape
to return to the composer. A physical or operating-system microphone mute
must be cleared on the device. Ordinary tap-to-talk retains its ten-minute
recording limit. Presence displays a monogram in place of the private
character. [Portrait and VRM integration](docs/PRESENCE-VRM.md)

## Protect a public portal first

Do not publish a portal with working OpenAI or Fish Audio routes unless the
portal is protected by authentication. If you are using the Ellivien companion
portal file pack, install and enable its included **Password + KV Sync** add-on
before adding Voice Mode or sharing the portal URL. Only its password layer is
required for this protection; KV conversation sync remains optional.

Environment variables keep provider keys out of the browser, but they do not
by themselves stop an unauthorised visitor from using the portal's server
routes. Publishing without password protection can expose the owner's OpenAI
API credits and Fish Audio allowance to other people. Anyone who deliberately
deploys without the security add-on accepts that risk.

## Connect Voice Mode

Version 1 uses local Whisper for real microphone transcription, so recorded
audio does not need to be sent to a paid transcription service. The included
offline demonstration uses a synthetic transcript until a host wires the local
runtime. [Local Whisper setup](docs/LOCAL-WHISPER.md)

If you have not yet created a voice for spoken replies, follow the
[Fish Audio voice-cloning and connection guide](guides/FISH-AUDIO-AUTHORISED-VOICE.md).
It covers authorised source audio, creating a private clone, finding its voice
ID, keeping the API key server-side and connecting it to Voice Mode. An
[illustrated Ellivien walkthrough](https://ellivien.blogspot.com/2026/11/give-your-ai-companion-voice-you-can.html)
is also available.

The response and voice stages can be enabled independently. The blank example
configuration keeps the built-in demo behaviour. The loopback development
server reads its settings at startup.

| Setting | Meaning |
| --- | --- |
| `PORT` | Local listening port, default `4173` |
| `EVM_SPEECH_LANGUAGE` | One language tag used throughout Voice Mode and composer dictation. Defaults to `en-GB`. |
| `EVM_READ_ALOUD_AVATAR_URL` | Optional same-origin portrait path, such as `/apps/demo/assets/companion.png`. When set, the companion portrait becomes the Read Aloud control; otherwise the neutral speaker button is used. |
| `EVM_MODEL_URL` | Model adapter accepting JSON with a string `text` and returning the reply in the same shape |
| `EVM_TTS_URL` | Text-to-speech adapter accepting JSON with a string `text` and returning playable `audio/*` bytes |
| `EVM_MODEL_TOKEN`, `EVM_TTS_TOKEN` | Optional server-to-adapter bearer tokens |
| `EVM_MODEL_FORMAT`, `EVM_TTS_FORMAT` | Leave blank for the adapter contracts above, use `openai-compatible` for a compatible service, or select `fish-audio` for TTS with a key, voice ID and model. Fish uses a fixed URL, so leave `EVM_TTS_URL` blank. |
| `EVM_CHAT_MODEL`, `EVM_TTS_MODEL`, `EVM_TTS_VOICE` | Model IDs and a voice provided by your service for the compatible stages you enable |

To try a model adapter that you run locally, set its URL for one invocation.

```sh
EVM_MODEL_URL=http://127.0.0.1:8080/reply npm run demo
```

For several settings, copy `.env.example` to `.env`, fill in the desired
values, then start with `node --env-file=.env apps/demo/server.mjs` on Node
20.6 or newer. `npm run demo` reads the process environment. Use the adapter
contract above for a custom host. For a service that already implements chat
completions or speech synthesis in OpenAI-compatible format, the demo can call
those endpoints directly through its local server.
[Compatible endpoint setup and hosting](docs/PROVIDER-ROUTES.md#use-a-compatible-chat-or-speech-endpoint)

With local Whisper wired, tapping the orb requests the system microphone and
transcribes the completed recording in the browser. A model adapter receives
the submitted text. A TTS adapter receives the spoken reply a chunk at a time.
The demo keeps conversation display in memory and
stores unfinished recorded turns in browser-local recovery. Review or discard
them in Settings. [Privacy and recovery](docs/SECURITY-PRIVACY.md)

Photo and file attachments are deliberately not shown in this first public
demo. The core has an optional opaque attachment boundary, but a host should
add controls only when upload, model delivery, deletion and mobile behaviour
are implemented and tested end to end. This keeps attachments from delaying
the Voice Mode release or appearing to work when a host has not wired them.

## Planned optional add-ons

This first release deliberately focuses on dependable tap-to-talk Voice Mode.
Later optional add-ons may include a fully hands-free driving interface,
photo and file uploads during a voice conversation, and companion Betas.
Betas are embodied companion avatars inside the portal: they can animate,
respond to the conversation and act as controls such as Read Aloud. None of
these future features is required to use the core Voice Mode release.

## Embed Voice Mode

The library ships as source ES modules. A host supplies capture, transcription
providers, a model turn handler and speech playback. It can also supply its own
character name, corrections, pronunciations and an optional VRM. The demo
provides the browser entry point and a working host. [Installation and composition](docs/INSTALLATION.md) · [Host contract](docs/HOST-CONTRACT.md) · [Feature matrix](docs/FEATURE-MATRIX.md)

## Verify a checkout

```sh
npm test
node scripts/check-demo.mjs
npm run audit:release
```

The test suite uses synthetic input and injected providers. The demo check follows both entry URLs through the Node HTTP handlers, fetching the stylesheet and module graph in memory. The release audit
scans candidate files, validates local documentation links, checks licence
declarations and lists optional peer dependencies for review. Real-device
audio and a host's authentication, TTS limits and provider settings need
testing in that host. [Visual comparison procedure](docs/VISUAL-VERIFICATION.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Clean-room integration checklist](docs/CLEAN-ROOM-ACCEPTANCE.md)

For a local source-only review copy, run `npm run review:source` from the Git checkout. It checks the candidate and writes a fresh audited directory under `release/`. Earlier Git commits contain personal fixture labels. [First public snapshot](docs/RELEASE-BOUNDARY.md#preparing-the-first-public-source-snapshot)

The code is licensed under Apache-2.0. Hosts provide any character models and
licensed voices they use. [Licence](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md) · [Brand policy](BRAND-POLICY.md)

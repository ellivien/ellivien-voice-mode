# Provider routes


## Local demo adapter protocol

The loopback demo accepts server-side adapter URLs and optional bearer tokens.
The browser calls the local server under the same origin. GET `/api/config`
returns three booleans named `stt`, `model` and `tts`. The server forwards
only the following POST requests to enabled adapters.

| Route | Adapter receives | Adapter returns |
| --- | --- | --- |
| `/api/stt?language=en` | Original audio bytes with the MediaRecorder MIME type and optional language query | JSON `{"text":"The transcript"}` (empty text means silence) |
| `/api/model` | JSON `{"text":"The user's message"}` | JSON `{"text":"The reply"}` |
| `/api/tts` | JSON `{"text":"One reply chunk"}` | Audio bytes with a playable `audio/*` content type |

Use HTTPS for a remote adapter or HTTP on loopback for a local one. The
development relay accepts same-origin browser requests, uses server-owned
destinations, rejects redirects, bounds audio at 25 MiB and JSON at 256 KiB,
and limits upstream work to 60 seconds per request. Provider errors become
short error codes. The text-only model protocol sends one turn per request.
Add conversation history, vendor-specific messages, resource limits and
identity inside your own host adapter when needed. The local server binds to
IPv4 loopback. For a public app, implement the authenticated host boundary
below. [Environment settings](../README.md#connect-your-own-adapters)

## Use a Fish Audio voice

The local demo supports Fish Audio directly for read-aloud. Select
`EVM_TTS_FORMAT=fish-audio`, set the API key in `EVM_TTS_TOKEN`, the voice
reference ID in `EVM_TTS_VOICE` and the speech model in `EVM_TTS_MODEL`.
Leave `EVM_TTS_URL` blank. Only the local server uses these settings.
If a saved pronunciation uses ARPABET, Fish receives matching dictionary
items with the spoken chunk. Plain respellings are applied before synthesis.
[Create a voice, connect it and hear the first reply](../guides/FISH-AUDIO-AUTHORISED-VOICE.md)

## Use a compatible chat or speech endpoint

You can connect a locally hosted or remote service that already implements
an OpenAI-compatible API. Each stage takes the **full endpoint URL**. For
example, if your local service listens on port 8080, copy `.env.example` to
`.env` and use these settings for the stages your service offers. Replace
the model and voice placeholders with IDs accepted by your service.

```dotenv
EVM_MODEL_FORMAT=openai-compatible
EVM_MODEL_URL=http://127.0.0.1:8080/v1/chat/completions
EVM_CHAT_MODEL=your-chat-model

EVM_TTS_FORMAT=openai-compatible
EVM_TTS_URL=http://127.0.0.1:8080/v1/audio/speech
EVM_TTS_MODEL=your-speech-model
EVM_TTS_VOICE=your-authorised-voice
```

Add the corresponding `EVM_*_TOKEN` in your local file if the service
requires a bearer token. On Node 20.6 or later, run
`node --env-file=.env apps/demo/server.mjs` and open the demo. To try just
the model, fill in only the three `EVM_MODEL_FORMAT`, `EVM_MODEL_URL` and
`EVM_CHAT_MODEL` entries and the token if required.

The composer microphone and tap-to-talk send the recorded file as multipart form data with the selected
STT model. The chat stage sends
a single user message to the configured model. The speech stage requests MP3
audio for each reply chunk using the selected voice. The host can add
conversation history through its own adapter. All destinations, models, voices
and credentials are owned by the server configuration.

## Server handler library

`@ellivien/voice-server-routes` supplies Web Standard `Request` to `Response`
handlers for:

- Fish Audio text to speech; and
- ElevenLabs text to speech.

They are framework-neutral reference boundaries, not public unauthenticated
proxies. A deployer wraps a handler in the routing convention used by their own
server or serverless host.

Verify the configured model, request shape and terms with your provider before enabling a paid adapter.

## Required security hooks

Every factory requires both hooks and refuses to initialise without them:

```js
const security = {
  authenticate: (request) => sessions.requireUser(request),
  authorizeUsage: ({ operation, subject, estimated }) =>
    speechQuota.reserve({ operation, subject, estimated }),
};
```

`authenticate` must validate the host's own session and CSRF/origin policy. It
returns an opaque subject or a false value. The route never sends that subject
to a speech provider.

`authorizeUsage` runs before the provider request and returns `true` or
`{ allowed: true, reservation }`. It receives an estimated character or byte
count so the host can enforce per-user rate and spending limits. A false result
returns HTTP 429. An exception fails closed with HTTP 503.

An optional `recordUsage` hook can settle the reservation after success. A
settlement error does not turn already purchased audio into an HTTP failure,
because inviting the browser to retry could incur the provider cost twice.
Quota implementations should therefore debit or reserve enough in the
pre-request hook and reconcile asynchronously.

## Server-only provider configuration

Keys, voice IDs and models are factory configuration. Browser JSON may contain
text, but it cannot choose or override those values.

```js
const fishTts = createFishTtsHandler({
  apiKey: process.env.FISH_API_KEY,
  voiceId: process.env.FISH_VOICE_ID,
  model: 's3-pro-free',
  ...security,
});
```

The Fish handler validates model and format against its supported set. Supply
an authorised voice ID from your own account. Provider availability and
billing depend on the configured account and model.

ElevenLabs likewise requires an explicit server-side voice and model. Optional
voice settings and server-managed pronunciation dictionary locators can be
supplied through `providerOptions`; client overrides are discarded.

The relevant live contracts should be rechecked before release:

- [Fish Audio quickstart](https://github.com/fishaudio/docs/blob/main/developer-guide/getting-started/quickstart.mdx)
- [ElevenLabs create speech](https://elevenlabs.io/docs/api-reference/text-to-speech/convert)

## Errors and data handling

Provider response bodies are never copied into browser errors. Routes emit only
stable codes, mark every response `no-store`, and do not log text, audio,
credentials, voice IDs or provider error bodies. Hosts may log opaque request
IDs and stable codes around the handler, subject to their own privacy policy.

Version 1 transcribes with local Whisper in the browser. TTS routes send the
prepared spoken text to the selected provider.

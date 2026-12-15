# Create a Fish Audio voice clone for Ellivien Voice Mode

> **Use only a voice you are authorised to use.** Do not copy or imitate a
> ChatGPT, platform or provider voice, or any person’s voice, without explicit,
> informed permission for this particular synthetic-voice use. This guide does
> not grant permission to clone any voice.
>
> Do not use recordings of ChatGPT Voice Output or any platform or provider
> preset voice as cloning material; those voices are not licensed to users for
> cloning or redistribution. Keep generated speech identifiable as AI-generated,
> particularly when it is shared outside a private companion interface.

You can try Voice Mode before you have a Fish Audio account. Follow this
guide when you want spoken replies to use a particular voice. If
you already have a private Fish voice you can use, start at step 3.

For the same process with screenshots, demonstrations and more background,
read the illustrated Ellivien article:
[Give Your AI Companion a Voice You Can Keep](https://ellivien.blogspot.com/2026/11/give-your-ai-companion-voice-you-can.html).

## Set up your voice

1. Create a Fish Audio account or sign in. For a new voice, record about a
   minute of clear, natural speech from one speaker in a quiet room. Use
   your own voice or get the speaker’s permission to clone it in Fish for
   your companion. A phone voice memo works. Listen back before uploading.
2. Open Fish’s voice-cloning page, upload the clip, name the voice and choose
   **Private**. Once it’s ready, open the saved voice and copy its **voice ID**
   (also called the reference ID). This identifies the sound of your voice.
   [Create a voice](https://fish.audio/app/voice-cloning) · [Fish’s voice-cloning guide](https://docs.fish.audio/features/voice-cloning)
3. In Fish’s developer area, choose **Get your API key** and save the key
   somewhere private. The key gives the beta access to your Fish account.
   Check that your account can use the `s3-pro-free` speech model before
   proceeding. [Get your API key](https://docs.fish.audio/developer-guide/getting-started/api-key) · [Fish API quickstart](https://docs.fish.audio/developer-guide/getting-started/quickstart)

## Connect Fish to your local beta

1. Use Node.js 20.6 or later for these steps. Stop any running demo with
   **Ctrl+C**. In the extracted folder containing `package.json`, make a copy
   of `.env.example` named exactly `.env`. If you already have a `.env`, edit
   that file. On a Mac, **Command+Shift+.** shows hidden files in Finder.
2. Open `.env` in a plain-text editor. Set these entries, replacing the two
   placeholders with your own details. Leave the URL empty. The beta knows
   Fish’s address. Save the file and keep it on your computer.

   ```dotenv
   EVM_TTS_FORMAT=fish-audio
   EVM_TTS_URL=
   EVM_TTS_MODEL=s3-pro-free
   EVM_TTS_VOICE=paste-your-voice-id-here
   EVM_TTS_TOKEN=paste-your-api-key-here
   ```

3. Open a terminal in that folder and start the demo with this command. It
   reads your saved settings each time it starts.

   ```sh
   node --env-file=.env apps/demo/server.mjs
   ```

4. Open or reload **http://127.0.0.1:4173/** on that computer. On first launch,
   choose the name shown on the sheet. Tap the orb, wait for
   the listening status, then tap again. With only Fish configured, the demo
   uses a sample sentence and reads its reply in your
   selected voice. If the browser offers **Play**, tap it to hear the reply.

This first check needs only Fish. The demo sends the words of the reply to Fish
for read-aloud. The demo’s echo reply can contain words you just spoke. For
ordinary tap-to-talk with your real microphone, connect speech-to-text as a
separate step. [Transcription setup](../docs/PROVIDER-ROUTES.md#use-a-compatible-endpoint)

If the sample plays in a device voice, stop the server, check the filename
and launch it with the command in step 3. If speech is unavailable, confirm
the voice is ready in the same Fish account as your key and that the selected
model is accessible to that account. After editing `.env`, restart the server
and reload the page. For feedback, share the on-screen symptom and your device.
Keep the key, reference ID and recordings private.

## For people integrating Fish into a portal

Use this route only for:

- your own voice; or
- a speaker who has given explicit, informed permission for the specific clone
  and intended uses.

Do not use found recordings, celebrity or public-figure audio, a deceased
person's voice, a private conversation, a child's voice, or audio whose speaker
cannot meaningfully consent. Permission to possess or publish a recording is
not automatically permission to build a reusable voice model from it.

### Consent record

Before recording or upload, record in a private place outside this repository:

- the speaker's identity and confirmation that they control the voice;
- who will operate the model;
- the companion, product or context in which it will speak;
- whether use is private, shared or commercial;
- which provider receives the reference audio and generated text;
- how the speaker can pause use and request deletion; and
- the date and exact scope of permission.

A practical permission statement is:

> I understand that the named operator will upload my selected recordings to
> Fish Audio to create a synthetic voice for the stated purpose. I understand
> that generated audio may sound like me, that listeners should be told when it
> is synthetic, and that I can withdraw permission for future use and request
> deletion of the stored model and source files.

Adapt the wording to the real use and obtain appropriate legal advice where the
context, jurisdiction or audience requires it. Do not treat this example as a
substitute for consent or legal review.

### Prepare reference audio

Fish Audio's current guide accepts common audio formats and recommends clean,
single-speaker speech. Use material recorded deliberately for this model:

- choose a quiet room with no background music or other speakers;
- use the same microphone position across clips;
- include natural pacing and the emotional range the authorised use needs;
- keep an exact transcript when practical; and
- listen to every file before upload for accidental names or private speech.

Store the source recording outside the EVM repository. Never commit it, attach
it to a public issue or place it in a demo fixture.

### Create a private Fish voice model

The safest ordinary route is Fish Audio's own authenticated interface. Keep the
new model private. If an experienced host operator uses the API, the current
official contract creates a persistent model with multipart `POST /model` and
returns its model ID and state. Follow the live official guide rather than
copying a stale request:

- [Fish Audio voice-cloning guide](https://github.com/fishaudio/docs/blob/main/features/voice-cloning.mdx)
- [Fish Audio create-model reference](https://github.com/fishaudio/docs/blob/main/api-reference/endpoint/model/create-model.mdx)

Keep the API key, returned voice/model ID and source recordings in the host's
server-side secret/configuration route. Do not expose them through browser
JavaScript, public configuration endpoints, screenshots or logs.

The current Fish documentation says models are private by default and may be
made unlisted or public. EVM's reference setup deliberately stays private. A
later choice to publish a voice is separate from permission to use it privately
and requires renewed, explicit agreement from the speaker.

### Connect the model to your portal server

Configure the reference TTS handler on the host server:

```js
const fishTts = createFishTtsHandler({
  apiKey: process.env.FISH_API_KEY,
  voiceId: process.env.FISH_VOICE_ID,
  model: 's3-pro-free',
  authenticate: (request) => sessions.requireUser(request),
  authorizeUsage: ({ subject, estimated }) =>
    speechQuota.reserve(subject, estimated),
});
```

The model name above reflects the provider contract checked on 14 December
2026, not a promise of permanent availability or price. Fish describes this
free model as time-limited, so recheck the [current S3 Pro information](https://fish.audio/blog/fish-audio-s3-pro/)
and your own account before deployment, and choose a model you are permitted
to use.

The browser calls only the host's authenticated same-origin route. It sends the
text to speak; it cannot choose or retrieve the Fish API key or voice ID. Apply
session authentication, origin/CSRF protection, per-user usage limits, request
size limits and provider timeouts before the request can incur cost.

### Disclosure to listeners

Tell listeners that the audio is synthetic and name the provider/data flow in
the host's privacy disclosure. For example:

> Spoken replies use an authorised synthetic voice. The reply text is sent by
> our authenticated server to Fish Audio to generate audio. Your microphone
> recording is handled separately by the transcription option you choose.

Do not imply that a synthetic recording is a live statement from the original
speaker. Watermark or label generated audio where the provider, platform,
audience or applicable law requires it.

### Test without leaking the voice

- use synthetic text containing no private conversation content;
- verify that browser requests contain no key or voice ID;
- force authentication and quota failure before provider work;
- confirm provider error bodies are redacted;
- verify pause, stop and replay without buying the same audio twice; and
- check that public logs and issue templates contain only opaque request IDs and
  stable error codes.

Keep voice samples outside the repository. The beta can run with its local
playback option or use the voice the tester explicitly configures.

### Withdrawal and deletion

If the speaker withdraws permission:

1. disable the host route or remove its voice configuration immediately;
2. stop generating and distributing new audio;
3. delete the Fish voice model through the current provider interface;
4. remove retained source recordings and generated samples under the agreed
   policy;
5. rotate any credential that was exposed during the process; and
6. record completion privately without copying the speaker's data into a public
   issue or commit.

Withdrawal does not automatically erase audio already distributed elsewhere,
which is one reason the intended audience and retention boundary must be clear
before cloning begins.

# Troubleshooting

Start with the lifecycle state and stable error code. Do not ask users to post
recordings, transcripts, credentials, private companion conversations or full
authorisation headers in a public issue.

## Microphone

### Permission is denied

- Confirm the page is on HTTPS or `localhost`.
- Check the browser's permission for the exact site.
- Ensure another active capture was stopped and all tracks were released.
- Keep Read Aloud available; microphone denial must not disable TTS.

### The wrong microphone appears selected

Audio Check reports the input observed from track settings and device labels.
A Bluetooth- or AirPods-like label is only a hint. It does not prove the active
speaker output. Use the listener-confirmed test sound for output.

### The input meter is flat

Confirm the stream has a live audio track, the operating system input is not
muted and the browser tab still has permission. Stop Audio Check before opening
a second capture path.

## Transcription

### A cloud provider fails

Inspect the stable browser error and server status without logging the response
body. Verify host authentication, origin/CSRF policy, usage reservation,
provider key configuration, request size and provider availability. Force the
fallback during testing rather than assuming it works.

### Local Whisper is slow on first use

The runtime and model may be downloading and compiling. Label that warm-up in
the interface. See [`LOCAL-WHISPER.md`](LOCAL-WHISPER.md) for caching,
self-hosting and device-performance guidance.

### A failed recording is missing

Recovery must save before STT begins. Check IndexedDB availability, retention
age and storage quota. Do not clear the record merely because a same-session
retry failed.

## Speech and playback

### The reply is visible but does not play

The browser may have blocked autoplay. Voice Mode should enter `ready` and
offer an explicit play action. Do not synthesise the same paid response again
when the prepared audio can be replayed.

### Pause behaves like stop

The player must implement distinct `pause`, `resume` and `stop` methods. Stop
rejects the active playback as cancellation; pause retains the same player and
prepared audio.

### Speech uses the wrong voice

Cloud voice IDs are server configuration and cannot be selected by browser
payload. Check the deployment secret/configuration without printing it. For
browser Speech Synthesis, available voices belong to the browser and operating
system rather than EVM.

### A long reply plays out of order

Use the shared speech buffer. Synthesis may complete ahead of playback, but
chunks must enter the player in source order. Any chunk failure stops the
sequence rather than skipping text.

## Host responses

### Voice Mode remains in thinking

The host must emit `response-started` and resolve its authoritative
`completed` promise with non-empty `id` and `text`. Confirm that cancellation
settles the host operation and that a stream adapter does not forget to resolve
after its final delta.

### A cancelled response speaks later

Forward the supplied `AbortSignal`, implement the optional host `cancel`, and
discard late completions. Do not reuse a turn ID for a later request.

## Attachments

### A selected image never reaches the model

The picker returns an opaque host attachment; EVM does not upload it to the
model. Verify the host's `prepareAttachment`, storage and model-delivery path.
Do not replace the opaque reference with an unbounded base64 payload.

## Presence

### The avatar fails to load

Verify the model URL, CORS policy, Three.js and three-vrm peer versions and the
complete provenance manifest. Presence failure must detach the renderer and
leave the orb and voice lifecycle active.

### The avatar licence is unclear

Do not bundle it. Use a host-owned asset only after confirming redistribution,
modification, commercial-use and attribution terms for the model, textures and
animations.

## Useful issue report

Include:

- EVM revision and host framework/version;
- browser and operating-system versions;
- the lifecycle state and stable error code;
- whether the issue reproduces in the neutral demo;
- the configured provider order, without keys or voice IDs;
- minimal reproduction steps; and
- redacted console output that contains no speech or conversation content.

If a diagnostic is uncertain, say what was observed rather than claiming a
route, device or provider was verified.

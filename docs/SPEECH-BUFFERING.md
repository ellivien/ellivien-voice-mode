# Long-response speech buffering

`@ellivien/speech-buffer` separates response text shaping from provider and
browser audio implementations.

`chunkSpeechText()` removes presentation-only markup and creates bounded chunks
at paragraph and sentence boundaries where possible. A single unbroken token
may exceed the configured maximum because the engine will not invent a split
inside a word.

`createSpeechBuffer()` accepts the chunks plus two injected functions:

- `synthesize(text, context)` returns opaque audio for one chunk; and
- `createPlayer(audio, context)` returns the standard play, pause, resume and
  stop controls.

Synthesis may run ahead by a small configurable window. Playback always awaits
the next source index, so a later provider request cannot speak early merely
because it completed first. The window advances only after the current chunk
finishes, limiting queued provider work and memory use.

One abort signal covers queued synthesis and active playback. Stop aborts both;
pause affects playback without discarding already buffered audio. Provider
adapters remain responsible for respecting the supplied signal, and audio
players must settle their `play()` promise when stopped.

The buffer does not own TTS credentials, provider selection, visible controls
or message storage. Read Aloud and Voice Mode compose it with their existing
provider chain and browser player.

`createBufferedReadAloud()` is the ready-made composition. It prepares TTS
pronunciations before chunking, resolves provider fallback for the first chunk
before announcing playback, keeps a bounded synthesis window ahead of the
listener and caches successful chunk audio for replay. A replay therefore does
not make another paid provider request for chunks that were already prepared.
Use `createReadAloud()` directly only when the chosen provider or player already
owns an equivalent single-audio buffering strategy.

# STT fixes and TTS pronunciations

The text-control packages are neutral, editable engines. They contain no names,
private vocabulary or mandatory corrections. A host supplies the entries and,
when persistence is wanted, a small local storage adapter with asynchronous
`load()` and `save(snapshot)` functions.

## STT fixes

`@ellivien/stt-fixes` applies recognition corrections to a completed transcript
before Dictation or Voice Mode hands it to the host. It never edits text that
was already present in the composer.

In the editor, put alternative transcriptions such as `sea glass, see glass`
in one **Heard as** field and `seaglass` in the correction field. Either
variant produces the same correction. A TTS row has one written phrase and
one spoken form. Commas in a TTS phrase are literal.

Entries have this shape:

```js
{ from: 'jay son', to: 'JSON', caseSensitive: false }
```

Matching is whole-term and Unicode-aware. Edits are persisted before the live
rule set changes, so a failed save cannot leave the interface claiming that an
unsaved correction is active. `replace`, `upsert` and `remove` provide the
editing boundary; `apply` is synchronous for use in a transcription pipeline.

## TTS pronunciations

`@ellivien/tts-pronunciations` prepares a separate spoken copy of message text.
The written message remains unchanged.

Ordinary respellings are applied locally:

```js
{ match: 'SQL', speakAs: 'sequel', caseSensitive: false }
```

Entries beginning with `ARPABET:` (and the supported tagged phoneme form) are
not inserted into plain text. Pass a chunk to `providerItems(text)` for the
matching phonemes, or call `providerItems()` for the full dictionary. The
demo sends matching items to Fish when that adapter is selected. Providers that do
not support phonemes can ignore those optional items without corrupting the
spoken text.

## Persistence and sync

The packages deliberately do not choose IndexedDB, localStorage or cloud sync.
That decision belongs to the host. Snapshots are versioned and contain only the
editable entries plus a save time. A public demo may use local persistence; a
deployer may add authenticated sync without making it a dependency of speech.

# Migration from an existing voice feature

Migration should replace one responsibility at a time. Do not paste an entire
portal into Ellivien Voice Mode or replace a working conversation stack in one
unreviewable change.

## 1. Record the current behaviour

Before editing, record:

- how the host sends model turns and persists replies;
- where microphone capture, STT, TTS and playback currently live;
- provider credentials and routes, without copying their values into notes;
- current pause, stop, retry and attachment behaviour;
- storage used for temporary audio; and
- the existing test and rollback commands.

Run the host's tests and create a recoverable branch or copy.

## 2. Adopt Read Aloud first

Connect one existing assistant message to `read-aloud`. Keep the written source
authoritative. Verify pause, resume, stop, replay and a forced provider failure.
Do not change microphone or message-submission behaviour in this step.

## 3. Adopt Dictation

Connect `dictation` to the existing composer through `getDraft` and
`commitDraft`. Choose append, insert or replace deliberately. Confirm that an
existing draft survives and that Dictation never submits the message itself.

Enable local recovery before removing the old transcription path. Force the
STT chain to fail and verify that the recording remains available for retry or
deliberate discard.

## 4. Add the host adapter

Wrap the host's existing turn function behind `sendTurn`. Keep prompts,
threads, memories, authentication and model configuration inside the host.
Map cancellation through the supplied `AbortSignal` and optional `cancel`
method. Reject late responses from cancelled turns.

## 5. Compose Voice Mode

Pass the already tested Dictation and Read Aloud instances to `voice-mode`.
Mount the orb or adapt the lifecycle to an equally accessible host interface.
Verify the complete path before deleting an old orchestration layer.

## 6. Add optional capabilities

Add photo attachments only through host-owned preparation and deletion hooks.
Add Presence only after ordinary voice conversation works without it. Break the
avatar URL deliberately and confirm the orb continues to work.

## 7. Remove the old path

Remove old audio code only after the new path passes the host's original tests,
the EVM integration checks and the deliberate failure cases. Search for stale
keys, voice IDs, provider routes, duplicated event listeners and obsolete
recording stores. Remove secrets through the host's secret-management route,
not through a source commit.

## Behaviour mapping

| Existing concern | EVM boundary |
| --- | --- |
| Microphone recording | `browser-audio` capture |
| Speech recognition | ordered STT providers in `dictation` |
| Temporary failed audio | `recovery` and `recovery-ui` |
| Composer text update | host `getDraft` / `commitDraft` callbacks |
| Companion model request | host `sendTurn` |
| Speech generation | ordered TTS providers in `read-aloud` |
| Playback controls | `read-aloud` and `controls-ui` |
| Voice state display | lifecycle plus `orb-ui` |
| Avatar animation | optional `presence` subscriber |

The migration is complete only when the host retains its original non-voice
behaviour and no private prompt, conversation data, credential or character
asset has crossed into the EVM repository.

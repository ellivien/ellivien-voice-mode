# Voice lifecycle specification

This document defines the proposed observable lifecycle shared by the core,
orb UI, host hooks and optional Presence. Internal implementation details may
change; the meaning and ordering of states must remain stable.

## States

| State | Meaning |
| --- | --- |
| `idle` | No capture, transcription, host generation or playback is active. |
| `preparing` | The browser is requesting microphone access or preparing audio resources. |
| `listening` | Microphone capture is active. |
| `transcribing` | Capture has stopped and an STT adapter is producing text. |
| `thinking` | The host has accepted the text turn and is producing a companion response. |
| `replying` | A complete response exists and speech audio is being prepared. |
| `speaking` | Companion audio is actively playing. |
| `paused` | Playback is suspended and resumable. |
| `ready` | Speech exists but browser autoplay was refused; a user gesture can play it. |
| `recovering` | Saved audio or text is being restored or retranscribed. |
| `error` | The current operation cannot continue without retry, discard or a new turn. |

`thinking` is the stable public state even if a host calls the underlying work
“generating”. The sheet also presents muted input as a view state.
Interrupting playback cancels the active audio. The sheet can
then close or return to listening readiness according to its mode. Display labels may be relational and companion-specific without
changing the state name.

## Normal path

```text
idle
  -> preparing
  -> listening
  -> transcribing
  -> thinking
  -> replying
  -> speaking
  -> idle
```

If autoplay is refused:

```text
replying -> ready -> speaking -> idle
```

If the user pauses:

```text
speaking -> paused -> speaking
```

## Transition table

| Current state | Event | Next state | Required effect |
| --- | --- | --- | --- |
| `idle` | `REPLAY` | `replying` | Prepare the last buffered reply for playback without another host turn. |
| `transcribing`, `replying` | `CANCEL` | `idle` | Cancel pending transcription or speech preparation and ignore late completions. |
| `idle` | `START` | `preparing` | Open or reuse the permitted audio session. |
| `preparing` | `MIC_READY` | `listening` | Begin capture and input diagnostics. |
| `preparing` | `MIC_DENIED` | `error` | Explain the permission failure without losing other recoverable work. |
| `preparing` | `MIC_CANCELLED` | `idle` | Close an opening audio session without creating a turn. |
| `listening` | `CAPTURE_FINISH` | `transcribing` | Persist raw audio before beginning STT. |
| `listening` | `CAPTURE_CANCEL` | `idle` | Stop tracks and discard only the cancelled capture. |
| `transcribing` | `TRANSCRIPT_READY` | `thinking` | Save the transcript, apply STT fixes and submit one host turn. |
| `transcribing` | `NO_SPEECH` | `idle` | Finish without submitting when no spoken text was detected. |
| `transcribing` | `STT_PRIMARY_FAILED` | `transcribing` | Try the next configured STT adapter with the same saved audio. |
| `transcribing` | `STT_EXHAUSTED` | `error` | Retain audio and expose retry/discard controls. |
| `thinking` | `RESPONSE_STARTED` | `thinking` | Accept ordered text deltas without beginning speech from incomplete unsafe fragments. |
| `thinking` | `RESPONSE_READY` | `replying` | Reconcile streamed text with the authoritative complete response. |
| `thinking` | `HOST_FAILED` | `error` | Retain the transcript for retry. |
| `thinking` | `HOST_CANCELLED` | `idle` | Cancel generation while retaining the transcript and any host-kept draft. |
| `replying` | `TTS_PRIMARY_FAILED` | `replying` | Retry according to policy, then try the next configured provider. |
| `replying` | `TTS_EXHAUSTED` | `error` | Preserve response text and expose retry/read-text options. |
| `replying` | `PLAYBACK_STARTED` | `speaking` | Emit speaking state once real audio begins. |
| `replying` | `AUTOPLAY_BLOCKED` | `ready` | Preserve prepared speech and request one user gesture. |
| `ready` | `PLAY` | `speaking` | Start the preserved response audio. |
| `ready` | `STOP_PLAYBACK` | `idle` | Dismiss prepared speech while retaining response text. |
| `speaking` | `PAUSE` | `paused` | Suspend without resetting playback position. |
| `paused` | `RESUME` | `speaking` | Continue from the preserved position. |
| `paused` | `STOP_PLAYBACK` | `idle` | Stop paused audio but retain response text for replay. |
| `speaking` | `PLAYBACK_FINISHED` | `idle` | Release temporary audio resources. |
| `speaking` | `STOP_PLAYBACK` | `idle` | Stop audio but retain response text for replay. |
| `speaking` | `PLAYBACK_FAILED` | `error` | Preserve response text and expose replay or read-text recovery. |
| `error` | `RETRY_RECOVERY` | `recovering` | Retry from the newest valid saved artefact. |
| `recovering` | `AUDIO_RESTORED` | `transcribing` | Retranscribe saved audio. |
| `recovering` | `TRANSCRIPT_RESTORED` | `idle` | Return text for review before resubmission. |
| `error` | `DISCARD_RECOVERY` | `idle` | Delete only the selected recovery record. |

## Invariants

1. At most one microphone capture is active.
2. Captured audio is recoverably stored before any remote transcription call.
3. Provider fallback reuses the same logical turn and does not duplicate the
   host message.
4. Pause never means stop, cancel or discard.
5. Stopping playback never deletes the response text.
6. Autoplay refusal never causes response loss.
7. Recovery is cleared only after successful handoff or deliberate discard.
8. A stale or cancelled turn cannot enqueue speech after a newer turn owns the
   session.
9. Lifecycle events are emitted in transition order and carry monotonically
   increasing sequence numbers.
10. Presence failure cannot block capture, transcription, response generation
    or the orb.

## Observable event

Each accepted transition emits an immutable event equivalent to:

```ts
interface VoiceLifecycleEvent {
  sequence: number;
  turnId: string | null;
  previous: VoiceState;
  state: VoiceState;
  cause: string;
  timestamp: string;
  recoverable: boolean;
  provider?: {
    kind: 'stt' | 'tts';
    id: string;
    attempt: number;
  };
}
```

Events contain no transcript text, audio, credentials or private provider error
body. Those travel through their dedicated bounded interfaces.

## Stop semantics

The UI must distinguish three actions:

- **Finish listening** stops capture and submits the recording for
  transcription.
- **Cancel listening** stops capture and discards that unsent recording after
  an explicit choice where recovery already exists.
- **Stop speaking** stops playback but retains response text for replay.

A host may additionally expose **Cancel response**, which interrupts model
generation without conflating it with any of the actions above.

## Recovery priority

Retry begins from the newest trustworthy artefact:

1. completed response text;
2. completed transcript;
3. saved raw audio.

The system must not repeat paid or remote work when a later-stage artefact is
already available.

## Required behavioural tests

- every normal-path transition and emitted event order;
- microphone denial and capture cancellation;
- primary STT failure followed by local success;
- all STT adapters failing while audio remains recoverable;
- primary TTS failure followed by secondary success;
- all TTS adapters failing while response text remains available;
- autoplay refusal followed by user-initiated playback;
- pause/resume position preservation;
- stop playback followed by replay;
- refresh recovery from both raw audio and transcript;
- cancelled/stale turns being unable to enqueue speech; and
- Presence load or WebGL failure leaving the orb functional.

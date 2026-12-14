# Installable surfaces

Ellivien Voice Mode is the complete conversational experience, but adopters
must not be forced to install an orb or full voice loop merely to gain ordinary
dictation or message playback.

The project therefore exposes shared audio capabilities through four composable
surfaces.

## 1. Read Aloud

Read Aloud speaks an existing assistant message. It requires no microphone and
does not send a new model turn.

It uses:

- text-to-speech provider adapters and fallback policy;
- speech-text cleanup;
- TTS pronunciations;
- chunk buffering and ordered playback; and
- pause, resume, stop and replay controls.

The host supplies message text and a stable message ID. Playback never edits the
written message. TTS-only pronunciation substitutions affect speech, not the
visible transcript.
Long responses use the shared speech buffer: synthesis may run ahead within a
bounded window, while playback remains in source order.

## 2. Dictation

Dictation converts microphone input into editable composer text. It does not
submit the message automatically by default.

It uses:

- microphone capture and input diagnostics;
- speech-to-text provider adapters and fallback policy;
- STT Fixes;
- recoverable audio while transcription is incomplete; and
- an explicit result callback to the host composer.

The host decides whether the result replaces, inserts at the cursor or appends
to existing text. Dictation must never erase an existing draft.

## 3. Conversational Voice Mode

Voice Mode composes Dictation and Read Aloud around the host contract and voice
lifecycle:

```text
capture -> STT -> editable/recoverable transcript -> host turn -> TTS -> playback
```

It adds:

- the living orb;
- automatic host submission after successful transcription;
- thinking, replying, ready and recovery states;
- continuous turn orchestration;
- optional image attachment; and
- Voice Mode-specific retry and interruption behaviour.

Voice Mode reuses the same STT, TTS, corrections, pronunciations and audio
packages as the standalone surfaces. It must not maintain forked copies.

## 4. Presence with β

Presence subscribes to lifecycle events from Voice Mode, Read Aloud or the host
application. It is never a dependency of audio capture, transcription or
speech.

If Presence is missing, disabled or fails, the orb or ordinary portal controls
continue working.

## Installation profiles

| Desired result | Required surfaces |
| --- | --- |
| Speaker button on assistant messages | Read Aloud |
| Microphone button in a composer | Dictation |
| Full spoken conversation with orb | Voice Mode, which composes Read Aloud and Dictation |
| Animated companion during conversation | Voice Mode plus Presence |
| Animated companion during ordinary message playback | Read Aloud plus Presence and host lifecycle bridging |

## Dependency direction

```text
audio capture ─┐
STT adapters ──┼─> Dictation ─┐
STT Fixes ─────┘              │
                              ├─> Voice Mode ─> orb
TTS adapters ──┐              │              └> optional Presence
playback ──────┼─> Read Aloud ┘
pronunciations ┘
```

Lower-level packages never import a host portal, the orb or Presence.

The concrete text-control and buffering contracts are documented in
[`STT fixes and TTS pronunciations`](TEXT-CONTROLS.md) and
[`long-response speech buffering`](SPEECH-BUFFERING.md).
The optional framework-neutral DOM bindings are documented in
[`neutral control interfaces`](CONTROL-INTERFACES.md).

## Host integration principles

- Read Aloud receives text; it does not query a portal transcript directly.
- Dictation returns text; it does not locate or submit a portal composer
  directly.
- Voice Mode communicates only through the documented host adapter.
- Presence observes lifecycle events; it does not control providers or host
  turns.
- Each surface can be styled by the host without changing its behavioural
  contract.

## Required surface-level tests

- Read Aloud works without microphone permission.
- Dictation works without a configured TTS provider.
- Dictation preserves existing composer text.
- Voice Mode uses the same provider fallback implementations as the standalone
  surfaces.
- Stopping Read Aloud cannot cancel a host model response.
- Removing Presence does not change audio behaviour.
- Installing only one surface does not ship credentials or unused provider
  configuration for another.

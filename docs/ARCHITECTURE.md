# Architecture

The public interfaces are described in the
[`host integration contract`](HOST-CONTRACT.md) and
[`voice lifecycle specification`](LIFECYCLE.md). The
[`installable surfaces`](SURFACES.md) compose ordinary Read Aloud and Dictation
into full Voice Mode without duplicating their audio machinery.

## Core lifecycle

A completed turn follows the lifecycle below.

```text
idle → preparing → listening → transcribing → thinking → replying → speaking → idle
```

A user can pause and resume speech. Autoplay refusal enters `ready` with
prepared audio for the next play gesture. Stop, provider failure, retry and
recovery have explicit transitions.

## Host adapter

The host companion application supplies a small integration boundary instead
of exposing its rooms, globals or storage implementation. The first contract
should cover:

- sending a text turn and receiving or streaming the companion response;
- the companion's display name and configurable relational labels;
- optional image attachments;
- lifecycle and error events;
- provider configuration references, never raw browser-visible secrets; and
- optional persistence hooks.

The core must not know about private portal rooms, companion canon, thread
storage, authentication implementation or cloud vendor.

## Provider adapters

Speech-to-text and text-to-speech providers implement narrow interfaces. API
keys remain in a server-side deployment boundary. A provider chain defines the
preferred adapter and explicit fallbacks.

The provider packages support the following integrations.

- local Whisper transcription in Version 1, with a provider interface for later host extensions;
- Fish Audio and ElevenLabs text-to-speech adapters;
- retries within a provider followed by configurable cross-provider fallback;
- cancellation and timeouts; and
- clear failure provenance without exposing secrets.

Provider availability, pricing and terms must be described as current external
facts, not permanent properties of Ellivien Voice Mode.

## Recovery

Raw recorded audio is persisted locally before transcription. Recovery records
have explicit ownership, age and deletion rules. They are cleared only after a
successful handoff or a deliberate discard.

Recovery must remain usable when either transcription or response generation
fails and after a browser refresh.

## Presence

Presence is an optional subscriber to lifecycle events. The voice core neither
loads nor assumes a VRM.

```text
Voice lifecycle events -> orb UI
                       -> optional VRM Presence
                       -> host application hooks
```

The Presence package accepts a character manifest containing model, permitted
motions, expressions, placement defaults and asset provenance. Missing or
unsupported Presence must fall back to the orb without breaking conversation.

## Repository areas

```text
packages/core/             Lifecycle and host contract
packages/orb-ui/           Accessible default interface
packages/browser-audio/    Browser capture and playback
packages/audio-check/      Device diagnostics
packages/recovery/         Local recoverable audio and transcripts
packages/providers/        Browser STT and TTS adapters
packages/server-routes/    Authenticated reference handlers
packages/dictation/        Standalone composer dictation surface
packages/read-aloud/       Standalone message playback surface
packages/presence-vrm/     Optional VRM Presence
apps/demo/                 Neutral clean-provenance demonstration
guides/                    Integration and provider guides
docs/                      Architecture, privacy and release policy
```

See the [installation guide](INSTALLATION.md) for a working composition.

# Verified feature matrix

This matrix reconciles the intended public promise with the neutral `0.1.0`
candidate. "Implemented" means the behaviour exists in this repository with
automated evidence; browser and clean-room acceptance remain separate gates.

| Capability | Candidate status | Evidence or boundary |
| --- | --- | --- |
| Fish Audio TTS | Implemented and demo-wired | The local demo accepts a Fish API key, reference ID and speech model for read-aloud. Portal integrations can use the authenticated reference handler. |
| ElevenLabs TTS | Implemented | Authenticated reference handler behind the same server-side credential and usage-policy contract. |
| Authorised voice clones | Supported by provider voice IDs | Document consent and data flow; never bundle a clone, ID or reference recording. |
| Local STT | Implemented and the Version 1 path | Browser Transformers.js/Whisper runtime with cached model loading, decoded-audio chunking and cancellation; limitations are documented. |
| Additional STT providers | Deferred | Version 1 does not bundle a paid transcription route. Hosts can add another provider later through the provider interface. |
| Automatic TTS fallback | Implemented | The same ordered provider policy switches providers after bounded retries. |
| STT Fixes | Implemented and demo-wired | Neutral engine plus a dedicated editable dialog, local demo persistence and transcript-only application. |
| TTS Pronunciations | Implemented and demo-wired | Dedicated dialog; plain-text substitutions never alter the visible message and optional phoneme items remain provider-owned. |
| Standalone message Read Aloud | Implemented and demo-wired | A companion reply opens a compact player with connecting and playback feedback, pause, resume and stop. |
| Standalone composer Dictation | Implemented and demo-wired | The microphone appends corrected speech to an editable draft. Press Send to submit it. |
| Long-response chunking | Implemented and demo-wired | Natural-boundary chunks, bounded synthesis window, ordered playback, cancellation and progress events. |
| Living orb lifecycle | Implemented and demo-wired | Immutable tested state machine and accessible neutral component. |
| Direct endpoint configuration | Implemented for chat and speech | Independently choose adapter or OpenAI-compatible format for chat and speech. Each enabled stage uses a server-owned endpoint. |
| Pause, resume, replay and stop | Implemented | Deterministic cancellation and browser autoplay recovery are behaviourally tested. |
| Retry and recovery controls | Implemented and demo-wired | Separate retry and deliberate discard actions retain data on failed retry. |
| Recoverable raw audio | Implemented | IndexedDB storage with explicit expiry and discard rules. |
| Recoverable transcript | Implemented | Voice Mode retains the audio-plus-transcript record until valid host completion; failure or cancellation leaves it recoverable. |
| Microphone input identification | Implemented and demo-wired | Capability-aware observed-device labelling. |
| Live input-level meter | Implemented and demo-wired | Accessible progress meter with deterministic stream and AudioContext cleanup. |
| AirPods/Bluetooth warning | Implemented as inference | Copy explicitly says an input-label hint does not prove the speaker route. |
| Speaker/output test | Implemented and demo-wired | Explicit tone plus listener confirmation; output selection is reported only where the browser exposes it. |
| Photo/file attachment during Voice Mode | Deferred from `0.1.0` | The core accepts opaque host attachments, but the public demo intentionally shows no attachment control until upload, model delivery, deletion and mobile behaviour can be documented and tested end to end. |
| Fully hands-free mode | Deferred from `0.1.0` | Removed from the first public candidate so the release contains only the dependable tap-to-talk path. It may return later as an optional add-on after real-device acceptance. |
| Companion Betas | Deferred optional add-on | Embodied companion avatars may later animate, respond and provide controls such as Read Aloud. The core Voice Mode does not depend on them. |
| VRM Presence beside the orb | Implemented, asset optional | Generic Three.js/three-vrm adapter and manifest provenance gate; no character asset is bundled. |
| Standalone VRM Presence | Implemented | Lifecycle-source independent through the Presence bridge. |
| Graceful orb fallback | Implemented | Missing, disabled and failed Presence paths retain ordinary voice behaviour. |
| Configurable companion name | Implemented | Host-supplied display labels change presentation without changing lifecycle state. |
| Relational interface labels | Implemented | Neutral defaults with host overrides. |
| Server-side BYOK | Present through deployment environment variables | Reference routes now require authentication and cost-limit hooks; deployment-specific session and quota implementations remain host-owned. |
| Local voice cues | Outside `0.1.0` scope | No private experimental cue system or emotion claim is shipped. |

## Public promise that can already be retained

- explicit voice lifecycle rather than an ambiguous loading spinner;
- recoverable recordings and transcripts;
- local Whisper transcription;
- provider-independent TTS and STT interfaces;
- pronunciation and recognition corrections;
- optional Presence with a safe orb fallback; and
- server-side handling of provider credentials.

## Pre-publication review

1. Complete the documented clean-room installation using only public material.
2. Perform responsive browser, keyboard, accessibility and real-device audio
   acceptance on the runnable demo.
3. Verify current provider terms immediately before release.
4. Run the release-mode privacy, licence, secret and provenance audit.

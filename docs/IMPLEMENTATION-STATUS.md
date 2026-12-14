# Implementation status

This document distinguishes tested public extraction work from behaviour that
still exists only in the private reference portal. A checked item is not a
release claim; all release blockers and clean-room acceptance must still pass.

## Implemented in this repository

- [x] immutable voice lifecycle with ordered events and stale-turn protection;
- [x] ordered STT and TTS provider fallback with bounded retries and redacted
  failures;
- [x] standalone Read Aloud with pronunciation preprocessing, pause, resume,
  stop, replay and autoplay recovery;
- [x] standalone Dictation with append, insert and explicit replace behaviour;
- [x] full Voice Mode composition through a host adapter;
- [x] model-response cancellation that rejects late speech;
- [x] browser MediaRecorder capture and audio-element playback;
- [x] IndexedDB recovery backend with expiry and deliberate removal;
- [x] transcript recovery retained through full Voice Mode until successful
  host completion, rather than cleared immediately after transcription;
- [x] local Whisper STT and authenticated same-origin TTS browser adapters;
- [x] injectable local STT adapter boundary;
- [x] completely local Whisper runtime with cached model loading, chunked
  transcription and cancellation;
- [x] Audio Check input inspection, live level measurement, output capability
  detection and listener-confirmed test sound;
- [x] neutral accessible orb with reduced-motion support;
- [x] optional Presence lifecycle bridge with failure-safe orb fallback;
- [x] neutral editable STT Fixes with injected persistence and atomic edits;
- [x] neutral editable TTS Pronunciations with plain-text and optional phoneme
  outputs;
- [x] separate accessible STT Fixes and TTS Pronunciations dialogs with atomic
  save behaviour and host-injected persistence;
- [x] long-response text chunking with bounded, ordered speech buffering;
- [x] authenticated reference handlers for Fish Audio and ElevenLabs TTS with
  required cost-limit hooks;
- [x] neutral DOM controls for standalone Read Aloud and Dictation;
- [x] recovery review with explicit retry and discard actions;
- [x] an Audio Check interface with listener-confirmed output;
- [x] an optional host attachment contract (not exposed by the `0.1.0` demo);
- [x] optional Three.js/three-vrm renderer adapter with deterministic teardown
  and an explicit asset-provenance gate.

The automated suite currently covers these modules without provider
credentials, private prompts, private conversation data or private assets.

## Runnable interface

The demo opens directly in the responsive Voice Mode sheet. It includes local
mock providers and accepts separately configured STT, model and TTS adapter
URLs. See the [demo and setup guide](../README.md) for the entry point and
controls. The generic standalone library controls are available to hosts
integrating individual features.

The first public candidate includes tap-to-talk Voice Mode only. Fully
hands-free operation is deliberately deferred until a later optional add-on
has passed real-device acceptance. [Beta test](../guides/BETA-TEST.md)

Hardware microphone and output routing, vendor-specific deployments and
installation into a separate neutral host require their own acceptance checks.
The [clean-room checklist](CLEAN-ROOM-ACCEPTANCE.md) covers that integration.

## Publication boundary

Until every applicable release item is complete:

- package manifests remain marked `private` to prevent accidental registry
  publication; this does not prevent a public source repository;
- package versions are prepared as `0.1.0`;
- source code is covered by Apache-2.0 while the brand and any future assets
  retain their separately documented boundaries;
- no provider credentials or private clone identifiers are included; and
- no remote publication or deployment is performed.

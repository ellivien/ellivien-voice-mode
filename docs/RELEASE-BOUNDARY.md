# Public release boundary

## Preparing the first public source snapshot

The release audit checks the candidate working tree. Its result does not
cover an existing Git object database. Two historical versions of synthetic
test fixtures used personal labels that have since been removed. For the
first public repository, use the reviewed source files with fresh history or
have the owner review and sanitise existing history before publishing it.
A snapshot from the current commit excludes uncommitted candidate work.

Run `npm run review:source` in the source checkout to prepare a local review
directory. The command audits the current files, uses the Git file list and
an explicit source-path allowlist, copies regular files to a fresh directory
under ignored `release/`, then runs the release audit independently in that
directory. The printed `release/source-review-*` path contains the completed
review copy, including uncommitted candidate changes. Local environment files,
Git metadata and ignored files are excluded. Run `npm test` inside the copy
to verify it on its own.

Use the same history-free copy for a private beta. When present, the
checkout’s ignored protected-term list applies to both the original scan
and the independent export scan. It stays in the maintainer’s checkout.

## Public candidates

- generic lifecycle and state-machine behaviour;
- orb UI, controls and accessibility patterns;
- audio capture, playback, buffering and cancellation;
- recoverable local recordings and transcripts;
- neutral STT correction and TTS pronunciation tooling;
- provider interfaces and server-side BYOK examples;
- capability-aware microphone and output diagnostics;
- generic host and attachment contracts;
- generic VRM lifecycle integration; and
- newly created example beta characters whose provenance permits redistribution.

## Must remain private

- private portal source as a whole;
- prompts, canon, memories, room names and relationship configuration;
- API keys, tokens, account identifiers and deployment secrets;
- cloned voice IDs, reference recordings and generated private voice samples;
- private companion VRMs, portraits, textures, rooms and wardrobe assets;
- private storage, authentication and cloud coupling; and
- any animation or model without verified redistribution and commercial-use
  rights.

## Required transformations

- replace personal names and correction defaults with neutral examples;
- replace portal globals with injected interfaces;
- replace hard-coded provider and voice configuration with validated server
  environment settings;
- isolate CSS from the private application shell;
- convert structural private-portal tests into behavioural contract tests;
- document what leaves the device for every adapter;
- make local analysis optional and inspectable; and
- make browser limitations visible rather than implying unavailable certainty.

## Voice-cloning boundary

The public guide supports only a person's own voice or a voice for which they
have explicit, informed permission to create and use a clone. Reference audio,
voice IDs and credentials are never bundled. The guide must explain provider
data flow, retention considerations, disclosure and current terms.

## Presence asset ledger

Every distributed model, texture, animation and environment must record:

- creator and source;
- licence and version;
- whether redistribution and modification are permitted;
- whether commercial use is permitted;
- required attribution; and
- any restrictions that prevent bundling.

An asset does not ship until every field is resolved.

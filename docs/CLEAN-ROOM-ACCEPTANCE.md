# Clean-room acceptance

Before a public release, Ellivien Voice Mode must be integrated into a separate
test portal by an installer who has no private project handover. This is a test
of the repository and its documentation, not of the installer's ability to
reverse-engineer Ellivien.

The intended acceptance environment is a recoverable copy or branch of a
neutral portal. The installer receives only:

- the candidate public repository;
- the target portal and its existing public-facing project documentation;
- synthetic test configuration; and
- owner-approved provider credentials supplied through the portal's normal
  secret-management route.

The installer must not receive private handovers, unpublished implementation
notes, private prompts, real conversation data or source voice-clone audio. If
the public instructions are insufficient, that is a documentation defect to
fix in the repository.

## Safety boundary

The rehearsal must:

- inspect and test the target before changing it;
- work on a recoverable branch or copy;
- preserve the portal's model, prompt, threads, authentication, styling and
  existing storage unless an integration step explicitly requires otherwise;
- avoid committing credentials or personal data;
- avoid creating new cloud infrastructure without the owner's approval;
- make no production deployment, public release or remote publication; and
- delete no Worker, namespace, database, secret or other cloud resource.

Any later infrastructure cleanup requires a separate live-state inspection,
confirmation that no user data depends on the resource and explicit owner
approval.

## Acceptance sequence

### A. Establish the baseline

1. Record the target revision and current configuration shape.
2. Run its existing tests and build.
3. Confirm the rollback route.

### B. Install standalone Read Aloud

1. Add playback to an existing assistant message.
2. Verify ordered chunk playback, pause, resume, stop and replay.
3. Force the preferred TTS provider to fail and verify documented fallback.
4. Confirm that spoken substitutions do not alter visible message text.

### C. Install standalone Dictation

1. Add microphone input to the existing composer.
2. Verify replace, insert or append behaviour selected by the host.
3. Confirm an existing draft is never erased.
4. Force the preferred STT provider to fail and verify documented fallback.
5. Verify temporary audio and transcript recovery behaviour.

### D. Install full Voice Mode

1. Compose the same Read Aloud and Dictation packages through the host adapter.
2. Verify the documented lifecycle from listening through ready or recovery.
3. Verify interruption, retry, image attachment and cancellation semantics.
4. Confirm Voice Mode does not introduce a second copy of the audio engines.

### E. Exercise failures deliberately

Test denied microphone permission, unavailable providers, interrupted network,
browser autoplay restrictions, refresh during recovery and malformed provider
responses. A failure must produce a useful recovery route rather than silently
discarding audio or text.

### F. Add optional Presence

1. Confirm the portal works without Presence installed.
2. Add a neutral test avatar through the public guide.
3. Break or remove the avatar asset deliberately.
4. Confirm the experience falls back to the orb or ordinary controls without
   changing audio behaviour.

### G. Run regression checks

Run the target portal's original tests plus the integration tests on supported
desktop and mobile layouts. Produce a report containing the exact files
changed, commands run, results, unresolved defects and any unclear instruction.

## Success criteria

The clean-room integration passes when:

- the installer completes it using only public materials;
- standalone Read Aloud and Dictation work independently;
- full Voice Mode composes those same implementations;
- provider and browser failures are recoverable;
- Presence remains optional and failure-safe;
- the target portal retains its original non-voice behaviour; and
- no secret, private data, private asset or Ellivien-specific assumption enters
  the candidate repository.

## Documentation feedback

Every difficulty belongs in one of four buckets:

1. a missing or ambiguous public instruction;
2. an integration API that is too coupled to the original portal;
3. a product defect or missing test; or
4. an explicitly unsupported host capability.

Fix the repository or document the limitation before repeating the rehearsal.
Do not solve a clean-room failure by giving the installer private context.

# Neutral control interfaces

The interface packages are small DOM adapters over the tested engines. They do
not reimplement capture, transcription, provider fallback, recovery or audio
playback, and hosts may replace their presentation while retaining the same
behavioural contracts.

## Read Aloud and Dictation

`@ellivien/voice-controls-ui` mounts keyboard-native buttons and polite live
status text.

Read Aloud keeps pause, resume, stop, play and replay distinct. The host supplies
the selected message through `getMessage()`; controls never query or edit the
portal transcript.

Dictation starts and finishes the supplied Dictation engine. The host may return
append, insert or replace options plus a cursor selection through
`getStartOptions()`. Finishing Dictation updates the composer through the engine
contract and does not submit the message.

## STT Fixes and TTS Pronunciations

`@ellivien/text-controls-ui` mounts two separate accessible dialogs over the
neutral text-control engines. Each dialog works on a private editing copy, then
uses the engine's atomic `replace()` boundary when Save is chosen. Failed
persistence leaves the previously active rules intact and reports the failure
instead of pretending the edits are live.

The STT dialog groups comma-separated alternatives for one correction. The
TTS dialog accepts one written phrase and one pronunciation per row. Both
start empty. Import merges JSON into the open draft, and Export writes its
entries to a JSON file. Save applies edits and leaves the dialog open. Close
or Escape discards changes since the last save. Existing exact-case rules
survive editing. The demo persists these settings in localStorage.

## Recovery review

`@ellivien/voice-recovery-ui` lists safe metadata rather than raw audio. Retry
hands the protected record to a host-supplied retranscription function and
removes it only after that handoff succeeds. Failure retains the recording.
With `retainAfterRetry` enabled, the host keeps the backup through a retry
until it explicitly removes the record. The demo uses this option to protect
a restored draft until send succeeds. Discard is a separate explicit action.

## Audio Check

`@ellivien/audio-check-ui` composes the Audio Check core through injected input,
inspection, meter and test-sound functions. It shows an observed microphone and
live level, but a wireless-looking input label is described only as a hint. A
played sound remains unconfirmed until the listener answers whether they heard
it. Closing or failing the check stops every microphone track even if meter
cleanup itself fails.

## Photo attachments

`@ellivien/voice-attachments-ui` validates a selected image's MIME type, size
and configured count before calling the host's `prepareAttachment` capability.
The public UI snapshot contains only opaque attachment metadata; it does not
retain or expose the source `File`.

The host owns validation beyond the client hints, upload, storage, preview URL
lifetime, deletion and model delivery. Voice Mode receives the picker's
`attachments` array when a turn starts. Clearing during preparation aborts the
host operation and rejects late results.

## Styling and lifecycle

Every mount function returns its root element plus `render()` and `destroy()`.
Class names use an `ellivien-` prefix, but no private portal CSS or globals are
required. Hosts remain responsible for visual styling and testing the mounted
controls at their supported mobile and desktop breakpoints.

# Security and privacy design

## Running the demo

With the default configuration, the page loads its files and capability flags from
the loopback server. Typed turns, the tap-to-talk demo’s simulated
transcript and the mock reply are generated in the browser. The demo uses an
installed local system voice when available. Audio Check opens a microphone
only after user activation. Local Whisper processes microphone audio in the
browser, a model adapter receives submitted text, and TTS receives prepared chunks of
response text. Configuring each adapter opts into that data flow. Selecting
Fish Audio for TTS sends each spoken reply chunk, any matching phoneme rules
and the configured voice ID to Fish through the local server. Echo replies can
include the tester’s words. Exporting speech corrections creates a local JSON
file that can contain personal names or vocabulary.

The companion display name is a preference saved by this browser for the
demo’s address. Choosing a name updates labels and the Presence initial.
The demo keeps that preference out of its model and speech requests.

The demo conversation is in memory. Browser-local recovery can retain the raw
recording and transcript of an unfinished turn in IndexedDB. After a refresh, a saved transcript returns to the composer. Retrying raw-only
audio requires an explicit action. A successful handoff or deliberate discard
removes the backup. The recovery store expires old
records on access after seven days. Clearing this site's browser data removes
its recovery records and settings.

## Credential boundary

Provider API keys must never be embedded in browser JavaScript, committed to
the repository, returned by configuration endpoints or written to client logs.
Reference adapters receive authenticated requests at a server boundary and read
credentials from deployment environment variables or an equivalent secret
store.

Deployers remain responsible for authenticating those endpoints, applying
appropriate request and cost limits, and preventing their server from becoming
an unauthorised public speech proxy.

The reference server handlers enforce this boundary structurally: they refuse
to initialise without injected `authenticate` and `authorizeUsage` hooks. They
authenticate before reading a request body, bound actual streamed bytes, reserve
usage before contacting a provider, keep provider configuration server-only and
return redacted stable errors. See the
[`reference provider routes`](PROVIDER-ROUTES.md) for the concrete contract.

## Data-flow disclosure

The interface must identify where each operation runs:

| Operation | Default location | External data flow |
| --- | --- | --- |
| Tap-to-talk recording | Browser | Local Whisper receives the recorded audio on the device. |
| Local Whisper STT | Browser | Model download may use a configured host; recorded audio remains local. |
| Local recovery | Browser storage | None unless the host explicitly adds sync. |
| Companion response | Host application | Governed by the host's model and conversation data flow. |
| Cloud TTS | Configured provider | Response text and chosen voice/reference ID are sent through the server adapter. |
| Local playback cue | Browser | Voice Mode can play a short device-generated tone when manual playback is needed. |
| VRM Presence | Browser | No required external flow after assets are loaded. |

Provider retention, training, commercial-use and voice-cloning terms are
external policies and must be linked rather than paraphrased as permanent facts.

## Recovery data

Recovery is protective but still stores potentially sensitive speech. The
public implementation must:

- explain that a recording is being retained for recovery;
- store it locally by default;
- record creation time and owning draft/turn;
- expose retry and discard actions;
- clear it after successful handoff or deliberate discard;
- define and enforce a maximum retention age; and
- avoid silently syncing recordings to cloud storage.

## Voice cloning

Examples and guides support only the user's own voice or a voice for which the
user has explicit, informed permission to create and use a clone. The project
does not distribute reference recordings, private voice IDs or instructions for
impersonation and bypassing provider safeguards.

## Browser limitations

Device labels and output-routing APIs vary by browser, operating system and
permission state. Ellivien Voice Mode must distinguish:

- an observed input device;
- an inferred Bluetooth/AirPods-style input;
- a test sound the user confirms they heard; and
- a browser-verified output selection where that capability exists.

It must never present an inferred or unavailable output route as verified.

## Logs and diagnostics

Public diagnostics must redact credentials, authorisation headers, reference
IDs, private host URLs and transcript/audio content by default. Bug-reporting
guidance must tell users not to paste secrets, recordings or private companion
conversations into public issues.

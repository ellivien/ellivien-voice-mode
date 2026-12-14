# Host integration contract

This document defines the proposed boundary between Ellivien Voice Mode and the
companion application that hosts it. It is a behavioural specification, not yet
a frozen JavaScript or TypeScript API.

## Design goals

The contract must:

- work with an existing portal, a new application or the neutral demo;
- avoid assumptions about model provider, hosting platform or thread storage;
- keep provider credentials outside the browser;
- support both complete and streamed companion responses;
- make image attachments optional;
- give the host enough lifecycle information to coordinate its own interface;
  and
- let Voice Mode run without VRM Presence.

## Host responsibilities

The host application owns:

- conversation and thread persistence;
- model requests and response streaming;
- user authentication and authorisation;
- attachment validation, storage and model delivery;
- companion identity and relational interface labels;
- server routes and deployment secrets; and
- any cloud sync beyond Voice Mode's local recovery store.

Voice Mode owns microphone capture, transcription orchestration, lifecycle
state, speech playback, local recovery and its own accessible controls.

## Proposed adapter shape

The first implementation should satisfy an interface equivalent to:

```ts
interface VoiceModeHost {
  getCompanion(): CompanionPresentation;
  getCapabilities(): HostCapabilities;
  sendTurn(input: VoiceTurnInput, context: VoiceTurnContext): HostTurn;
  prepareAttachment?(file: File, context: AttachmentContext): Promise<HostAttachment>;
  onLifecycleEvent?(event: VoiceLifecycleEvent): void;
}
```

The names may change during implementation. The separation of responsibilities
must not.

## Companion presentation

```ts
interface CompanionPresentation {
  id: string;
  displayName: string;
  labels?: Partial<VoiceModeLabels>;
}
```

`id` is a stable host-local identifier, not a provider account or voice ID.
`displayName` may appear in phrases such as “Aster is listening”. Labels let a
host choose relational language without changing state-machine behaviour.

Neutral defaults must always exist. A host may override labels such as:

```ts
interface VoiceModeLabels {
  startListening: string;
  listening: string;
  transcribing: string;
  thinking: string;
  replying: string;
  speaking: string;
  paused: string;
  readyToPlay: string;
  recovering: string;
  retryRecovery: string;
  discardRecovery: string;
}
```

Overrides are display text only. They cannot add instructions to model prompts
or provider requests.

## Capabilities

```ts
interface HostCapabilities {
  streamingResponses: boolean;
  imageAttachments: boolean;
  responseCancellation: boolean;
}
```

The core hides or disables unsupported controls. A missing optional capability
must not prevent ordinary voice conversation.

## Sending a voice turn

```ts
interface VoiceTurnInput {
  id: string;
  text: string;
  attachments: HostAttachment[];
  source: 'voice';
  createdAt: string;
}

interface VoiceTurnContext {
  signal: AbortSignal;
  emit: (event: HostResponseEvent) => void;
}
```

The host returns a small controller:

```ts
interface HostTurn {
  completed: Promise<HostResponse>;
  cancel?: () => void | Promise<void>;
}
```

The host may resolve `completed` with one complete response or emit ordered
response events while the model works. In both cases, `completed` is
authoritative.

```ts
type HostResponseEvent =
  | { type: 'response-started'; responseId: string }
  | { type: 'response-delta'; responseId: string; text: string }
  | { type: 'response-completed'; responseId: string; text: string };

interface HostResponse {
  id: string;
  text: string;
}
```

Voice Mode must preserve event order, ignore duplicates by response ID and use
the completed response to reconcile a partial stream.

## Attachments

Image attachment is optional. When supported, the host validates the selected
file and returns an opaque attachment reference:

```ts
interface HostAttachment {
  id: string;
  kind: 'image';
  name: string;
  mimeType: string;
  previewUrl?: string;
}
```

The public contract never assumes that a browser blob URL, cloud URL or base64
payload is the host's storage format. The host owns upload, deletion and model
delivery. Voice Mode owns only selection status and an optional local preview.

## Cancellation and interruption

- Stopping microphone capture does not cancel a host turn that has already been
  accepted.
- Stopping speech playback does not delete the completed host response.
- Cancelling generation calls both the supplied `AbortSignal` and `cancel` when
  available.
- A late response from a cancelled turn must not enter the active speech queue.
- Pause suspends playback; it does not cancel generation or discard audio.

## Errors

Host errors use stable categories rather than provider-specific message text:

```ts
type HostErrorCode =
  | 'unauthorised'
  | 'attachment-rejected'
  | 'rate-limited'
  | 'provider-unavailable'
  | 'timeout'
  | 'cancelled'
  | 'unknown';
```

Provider details may be attached for logs, but user-facing text must not expose
credentials, internal URLs or private host state.

After presenting an error and any available recording recovery, a host may call
`voiceMode.resetError()`. Resetting the lifecycle does not delete a retained
recording; retry and discard remain separate deliberate actions.

## Lifecycle notifications

`onLifecycleEvent` is observational. A host cannot mutate the state machine by
changing an event object. Events are also available to the orb and optional
Presence through the core's event target.

## Explicit exclusions

The host contract does not expose or standardise:

- private prompts, memories or companion canon;
- provider API keys;
- cloned voice IDs;
- room names or portal globals;
- the host's database schema; or
- the host model's proprietary event format.

Those remain behind the adapter.

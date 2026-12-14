# Voice sheet comparison

**Review status.** The default light sheet was compared with the local reference HTML, the final shell transformations, the shared styles, the hands-free stylesheet and the voice-state renderer. No desktop or mobile screenshots were captured. The dimensions below are calculated from the styles at 100% zoom with zero safe-area insets. A rendered comparison and a real-device audio pass remain open.

A direct source check matched 45 base CSS declarations across 11 pairs of corresponding elements. It also matched the coordinates, dimensions and corner radii of all five waveform bars and verified the static label references in the demo markup.

## Composition

The previous demo had a dark marketing header, a two-column dashboard, a typed simulation box and permanently visible tool cards. The demo now opens directly on the voice sheet. The host composer and conversation sit behind the dimmed, blurred backdrop. The sheet has a lower-case title, a close button, a single central orb, status and hint text, and the Presence control. Settings and recovery are accessible from the host menu after closing the sheet.

| Viewport in CSS pixels | Expected normal sheet | Expected orb |
| --- | --- | --- |
| 1440 × 900 | 460 px wide, horizontally centred, 18 px above bottom | 132 px diameter |
| 390 × 844 | 366 px wide, 12 px side gutters, bottom inset of 18 px plus the safe area | 132 px diameter |
| 844 × 390 | 810.24 px wide, centred vertically, diagnostics and orb in adjacent grid columns | 132.6 px diameter |

The source uses the system UI font stack, an 8 px backdrop blur, a 28 px panel radius and a 24 px radius for the inner area. The orb has a five-bar glyph, three colour stops and a violet shadow. Recording switches to a white square. Listening and speaking use a 1.8 second expanding ring. Busy states dim the orb. An empty hint still contributes its flex gap. Short landscape screens have their own padding, typography, icon sizes and grid rules. Presence has a separate layout with a 430 px maximum sheet width and responsive portrait placement.

## Behaviour to compare

| State or action | Visible result |
| --- | --- |
| Open the demo | “Tap to talk”, five white bars and the Presence control visible |
| Tap once | Listening status, stop square, input diagnostics and meter track. The mock identifies its simulated input. |
| Tap again | “Transcribing...”, then the companion's thinking and replying states with the orb disabled |
| Playback | Pulsing waveform, speaking status and a separate pause control |
| Pause, resume, replay | Companion-specific action labels. Replay becomes available after the reply finishes. |
| Tap the speaking orb | Playback stops and the sheet closes. |
| Mute | M toggles input mute while the sheet is open. Settings also exposes the microphone control. |
| Permission or provider error | Actionable status or notification, with recovery for a previously captured turn |
| Rotate or use a keyboard | Short landscape reorganises the panel. Tab stays within the open sheet, Escape closes it and focus returns to the voice control. |

The standalone host uses a synthetic companion, one room and an initially empty conversation. Its private-asset replacements are a monogram in the portrait slot, system-local speech (or timed silent playback) and a generated ready cue. Device labels depend on the available inputs. A model adapter receives text. Attachments are deliberately absent from the `0.1.0` demo; a host can add its own end-to-end attachment delivery later. [Presence integration](PRESENCE-VRM.md) · [Host contract](HOST-CONTRACT.md)

## Manual sign-off

Use the same logical viewport, zoom level, theme and motion preference on both sides. Keep the reference in its default light theme, use an empty or synthetic conversation and start with Presence off. Capture idle and listening at all three sizes, then check the visible transition sequence, play/pause/replay, error recovery and Presence. Check live metering, mute, microphone permission, text entry with the mobile keyboard, safe-area insets and reduced motion on a device.

Compare sheet and orb bounds, text baselines, icon and footer alignment, focus rings, pulse and pressed feedback. Record discrepancies against the state and viewport. Keep any later comparison captures in the ignored `release/visual-review/` directory for human review. An example pair of filenames is `desktop-idle-reference.png` and `desktop-idle-demo.png`.

In the composer, check the microphone immediately left of the field and the
Read aloud player above it. On desktop the player shows elapsed section
time. On a narrow screen its clock is hidden to leave room for the controls.
Watch the connecting and speaking states and pause the audio. Repeat with
reduced motion enabled, when the labels should carry the same information
without a pulse. In Voice settings, open both speech editors on a phone,
add a rule with the keyboard visible, and check that Save stays reachable.

# Try Ellivien Voice Mode Version 1

Start on a computer with Node.js 20 or later. Extract the source archive
or clone the repository. In the folder containing `package.json`, run:

```sh
npm run demo
```

Open **http://127.0.0.1:4173/** on that computer. On your first visit, enter
your companion’s name or keep **Aster**. The name appears in the voice sheet,
including “is listening” and “is replying”. You can change it later by closing
Voice Mode and opening **Voice settings** from the menu. Each browser remembers
its own choice. Your Fish voice is selected separately.

Leave the terminal running. The default settings use a fixed sample for
tap-to-talk and an echo reply. An installed
local voice reads the reply when available. Systems without one simulate
the playback timing.

To hear the demo speak in your companion’s voice, set up Fish Audio and try
the two-tap sample. You can do this before configuring ordinary microphone
dictation or connecting a model. [Fish Audio setup and first listening check](FISH-AUDIO-AUTHORISED-VOICE.md)

| Try this | What to look for |
| --- | --- |
| Tap the orb, then tap again. | The sample turn moves from listening through a reply and back to idle. |
| Repeat three tap-to-talk turns. | Each tap starts or finishes exactly one turn, and each turn receives one reply before the sheet returns to idle. |
| Open **Presence**, move or resize the portrait, then close the sheet. | The portrait shows your companion’s initial and responds to the controls. The composer shows your turns in order. |

## Try dictation, speech fixes and Read aloud

1. Close the voice sheet and open **Voice settings → STT Fixes**. Select
   **+ Add correction**, enter `hello, hullo` on the left and `Greetings`
   on the right. Choose **Save**, then close the editor and settings.
2. Type `My draft.` in the composer. Tap the microphone on its left, then
   tap it again. With the default sample, the field now contains
   `My draft. Greetings. Can you hear me?` You can still edit it. With
   local Whisper wired into your host, try saying “hello” or “hullo” yourself.
3. In **Voice settings → TTS Pronunciations**, enter `SQL` as the
   written term and `sequel` as its pronunciation. Save. Send a message
   that mentions SQL. The demo’s echo reply keeps the spelling SQL.
4. Tap the speaker icon (**Read aloud**) on that reply. Look for
   **Connecting…**, then **Speaking** in the player above the message field.
   Pause and resume, then try **Stop**. Longer replies also let you go forward
   or back a section. With an audible voice you should hear “sequel”. If the
   browser asks for a playback gesture, press **Play**. **Demo playback**
   means the demo is simulating the timing because it has no audible voice
   available.

The rules are saved in this browser. You can remove the test rows when
you’re finished. If you’re updating an earlier beta, extract the new ZIP
to a fresh folder. If you use Fish or another adapter, copy your own
`.env` into that folder and restart the server with
`node --env-file=.env apps/demo/server.mjs`.

For real microphone transcription, wire the included local Whisper runtime
into your host. Fish supplies the voice for read-aloud. A real model reply can
be connected separately through the model adapter.
[Local Whisper setup](../docs/LOCAL-WHISPER.md) · [Provider setup](../docs/PROVIDER-ROUTES.md)

For iPhone testing, serve the demo from an HTTPS address reachable by the
phone; the computer’s loopback address always refers to the device on which
you type it. Allow microphone access when prompted, then repeat the ordinary
tap-to-talk checks above in Safari.

## Send feedback

Please take two screenshots of the Voice Mode sheet on your device. Take the
first while your companion is listening. For the second, wait until your companion is replying
and the audio is playing. Use a throwaway phrase such as “tell me about the
moon”. Keep the orb and buttons visible so the maintainer can check their size
and spacing. Crop out notifications and any personal chat. The setup screen,
voice ID and API key can stay private.

Send the maintainer your **device, OS, browser version, turn number and the
step that behaved differently**. Synthetic phrases
from the table are enough to reproduce a problem. Keep your keys, recordings,
voice IDs and personal conversations on your own device.

Press Ctrl+C in the terminal to stop the demo.

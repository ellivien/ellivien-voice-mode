# Third-party notices

Ellivien Voice Mode does not vendor these libraries or character assets. The
following packages are optional peer/runtime dependencies of particular
surfaces and must be installed by the adopting host.

| Package | Purpose | Declared licence | Upstream |
| --- | --- | --- | --- |
| `three` | WebGL scene and glTF loading for optional Presence | MIT | [three.js licence](https://threejs.org/license/) |
| `@pixiv/three-vrm` | Optional VRM loading and runtime support | MIT | [three-vrm repository](https://github.com/pixiv/three-vrm) |
| `@xenova/transformers` 2.17.2 | Optional browser-local Whisper inference | Apache-2.0 | [Transformers.js repository](https://github.com/xenova/transformers.js) |

This list was checked on 22 November 2026 against the upstream package and
licence pages. A release audit must recheck the exact resolved versions and
their distributed licence files before vendoring, bundling or publishing a
lockfile.

No VRM, texture, animation, voice, recording or model weight is bundled in the
initial release. Hosts are responsible for establishing permissions for their
own assets and configured provider services.

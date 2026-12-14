# Presence

## Demo portrait slot

The Presence control opens the reserved portrait area beside the orb and
uses a CSS-rendered monogram. To use a portrait you created or licensed, add
a PNG or WebP under `apps/demo/assets/` in your own checkout. Change the
existing `mountDemoPresence()` call in `apps/demo/src/main.js` to:

```js
mountDemoPresence({ imageUrl: '/assets/portrait.webp' });
```

The slot controls the image dimensions at each screen size. The adapter
accepts same-origin URLs and restores the monogram if the portrait fails
to load. Keep personal artwork out of any public fork.

Drag the figure to position it. Pinch, use the wheel or Shift-drag to resize.
With the figure focused, use arrow keys to move it, Shift+Up/Down to resize
and Home to restore automatic framing. In portrait the demo centres the
visible artwork over the orb and aims for 72% of the screen width. It
scales down to leave room for the microphone panel. Short landscape
screens can place the portrait beside the controls. A manual adjustment
is saved under `ellivien-demo-presence-v1` in localStorage.
Private character outfits, motions and models have no bundled assets.

## Animated characters in a host

`@ellivien/voice-presence-vrm` is the optional Three.js renderer behind the
failure-safe Presence bridge. It uses injected Three.js and three-vrm modules,
so installing ordinary Voice Mode, Read Aloud or Dictation does not load WebGL
or an avatar dependency.

The adapter follows the current documented integration shape:

- `GLTFLoader` registers `VRMLoaderPlugin`;
- the loaded `gltf.userData.vrm.scene` is added to a Three.js scene;
- `vrm.update(delta)` runs inside `WebGLRenderer.setAnimationLoop()`; and
- disabling or failing Presence stops the loop and disposes the VRM scene,
  materials, textures, renderer and WebGL context.

Lifecycle states may map to optional VRM expression names in the manifest. A
missing mapping is neutral; the renderer does not infer emotions or control the
voice lifecycle. Any load, expression or render failure is handled by the
existing Presence bridge, which unsubscribes and leaves the orb and audio
running.

The adapter declares Three.js and `@pixiv/three-vrm` as peer dependencies. The demo runs without these peers, and contract tests use injected fakes. Deployers should follow the official installation and bundling
guidance:

- [three-vrm usage](https://pixiv.github.io/three-vrm/docs/modules/three-vrm)
- [Three.js GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html)
- [Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer)

## Asset provenance gate

The renderer does not confer redistribution rights on a model. A manifest may
be used privately with ordinary identification fields, but any model proposed
for bundling must pass `validateVrmManifest(manifest, {
requireRedistributable: true })`.

That gate requires recorded creator, source and licence plus explicit `true`
values for redistribution, modification and commercial use. An example β
character remains a release blocker until the actual VRM, textures and any
motions independently satisfy that ledger. No private character model has been
copied into this repository.

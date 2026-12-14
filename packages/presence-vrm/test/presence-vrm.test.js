import test from 'node:test';
import assert from 'node:assert/strict';

import { createThreeVrmRenderer, validateVrmManifest } from '../src/presence-vrm.js';

function harness({ validVrm = true } = {}) {
  const log = [];
  const expressionValues = [];
  const vrm = {
    scene: { traverse: () => {} },
    update: (delta) => log.push(['update', delta]),
    expressionManager: {
      setValue: (name, value) => expressionValues.push([name, value]),
      update: () => log.push(['expressions-update']),
    },
  };
  class WebGLRenderer {
    constructor(options) { log.push(['renderer', options]); }
    setPixelRatio(value) { log.push(['pixel-ratio', value]); }
    setClearAlpha(value) { log.push(['clear-alpha', value]); }
    setSize(width, height, updateStyle) { log.push(['size', width, height, updateStyle]); }
    setAnimationLoop(callback) { this.loop = callback; log.push(['loop', callback === null ? 'stop' : 'start']); }
    render() { log.push(['render']); }
    dispose() { log.push(['dispose']); }
    forceContextLoss() { log.push(['context-loss']); }
  }
  class Scene {
    add(value) { log.push(['add', value]); }
    remove(value) { log.push(['remove', value]); }
  }
  class PerspectiveCamera {
    constructor() { this.position = { set: (...value) => log.push(['camera-position', ...value]) }; }
    lookAt(...value) { log.push(['look-at', ...value]); }
    updateProjectionMatrix() { log.push(['projection']); }
  }
  class Clock { getDelta() { return 0.016; } }
  class AmbientLight {}
  class DirectionalLight { constructor() { this.position = { set: () => {} }; } }
  class GLTFLoader {
    register(factory) { this.plugin = factory({}); log.push(['plugin', this.plugin.constructor.name]); }
    async loadAsync(url) { log.push(['load', url]); return { scene: vrm.scene, userData: { vrm: validVrm ? vrm : null } }; }
  }
  class VRMLoaderPlugin {}
  const THREE = { WebGLRenderer, Scene, PerspectiveCamera, Clock, AmbientLight, DirectionalLight };
  const canvas = { clientWidth: 320, clientHeight: 180 };
  const renderer = createThreeVrmRenderer({
    canvas, THREE, GLTFLoader, VRMLoaderPlugin, devicePixelRatio: 3,
    VRMUtils: { rotateVRM0: () => log.push(['rotate']), deepDispose: () => log.push(['deep-dispose']) },
  });
  return { renderer, log, expressionValues, vrm };
}

test('requires a complete provenance ledger before a bundled manifest can pass', () => {
  const manifest = {
    id: 'aster-beta', name: 'Aster β', modelUrl: '/aster.vrm',
    provenance: {
      creator: 'Example Studio', source: 'https://example.test/asset', licence: 'CC-BY-4.0',
      redistribution: true, modification: true, commercialUse: true,
    },
  };
  assert.equal(validateVrmManifest(manifest, { requireRedistributable: true }).id, 'aster-beta');
  assert.throws(() => validateVrmManifest({
    ...manifest, provenance: { ...manifest.provenance, redistribution: false },
  }, { requireRedistributable: true }), /redistribution/);
});

test('loads a VRM through the official GLTF loader plugin boundary', async () => {
  const h = harness();
  await h.renderer.load({ modelUrl: '/neutral.vrm' });
  assert.equal(h.renderer.snapshot.loaded, true);
  assert.ok(h.log.some((entry) => entry[0] === 'plugin'));
  assert.ok(h.log.some((entry) => entry[0] === 'load' && entry[1] === '/neutral.vrm'));
  assert.ok(h.log.some((entry) => entry[0] === 'pixel-ratio' && entry[1] === 2));
  assert.ok(h.log.some((entry) => entry[0] === 'loop' && entry[1] === 'start'));
});

test('maps lifecycle states onto optional manifest expressions', async () => {
  const h = harness();
  await h.renderer.load({
    modelUrl: '/neutral.vrm',
    expressions: { listening: { name: 'happy', weight: 0.6 }, speaking: 'aa' },
  });
  await h.renderer.setState('listening');
  await h.renderer.setState('speaking');
  assert.deepEqual(h.expressionValues, [
    ['happy', 0.6],
    ['happy', 0],
    ['aa', 1],
  ]);
  assert.equal(h.renderer.snapshot.expression, 'aa');
});

test('destroy stops rendering and releases VRM and WebGL resources', async () => {
  const h = harness();
  await h.renderer.load({ modelUrl: '/neutral.vrm' });
  await h.renderer.destroy();
  assert.equal(h.renderer.snapshot.loaded, false);
  assert.ok(h.log.some((entry) => entry[0] === 'loop' && entry[1] === 'stop'));
  assert.ok(h.log.some((entry) => entry[0] === 'deep-dispose'));
  assert.ok(h.log.some((entry) => entry[0] === 'dispose'));
  assert.ok(h.log.some((entry) => entry[0] === 'context-loss'));
});

test('an invalid glTF fails closed and tears down its WebGL context', async () => {
  const h = harness({ validVrm: false });
  await assert.rejects(h.renderer.load({ modelUrl: '/not-vrm.glb' }), /supported VRM/);
  assert.equal(h.renderer.snapshot.loaded, false);
  assert.ok(h.log.some((entry) => entry[0] === 'context-loss'));
});

const DEFAULT_CAMERA = Object.freeze({
  position: Object.freeze([0, 1.35, 1.8]),
  lookAt: Object.freeze([0, 1.3, 0]),
  fov: 30,
});

function nonEmpty(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
  return value.trim();
}

export function validateVrmManifest(manifest, { requireRedistributable = false } = {}) {
  if (!manifest || typeof manifest !== 'object') throw new TypeError('manifest must be an object.');
  const result = {
    id: nonEmpty(manifest.id, 'manifest.id'),
    name: nonEmpty(manifest.name, 'manifest.name'),
    modelUrl: nonEmpty(manifest.modelUrl, 'manifest.modelUrl'),
    expressions: Object.freeze({ ...(manifest.expressions ?? {}) }),
  };
  if (requireRedistributable) {
    const provenance = manifest.provenance;
    for (const field of ['creator', 'source', 'licence']) nonEmpty(provenance?.[field], `manifest.provenance.${field}`);
    for (const field of ['redistribution', 'modification', 'commercialUse']) {
      if (provenance?.[field] !== true) {
        throw new TypeError(`manifest.provenance.${field} must be explicitly true.`);
      }
    }
    result.provenance = Object.freeze({ ...provenance });
  }
  return Object.freeze(result);
}

function requireConstructor(value, label) {
  if (typeof value !== 'function') throw new TypeError(`${label} must be a constructor.`);
}

function vector(value, fallback, label) {
  const selected = value ?? fallback;
  if (!Array.isArray(selected) || selected.length !== 3 || selected.some((item) => !Number.isFinite(item))) {
    throw new TypeError(`${label} must contain three finite numbers.`);
  }
  return selected;
}

function expressionFor(value) {
  if (typeof value === 'string' && value.trim()) return { name: value.trim(), weight: 1 };
  if (value && typeof value.name === 'string' && value.name.trim()) {
    const weight = value.weight ?? 1;
    if (!Number.isFinite(weight) || weight < 0 || weight > 1) {
      throw new TypeError('expression weight must be from 0 to 1.');
    }
    return { name: value.name.trim(), weight };
  }
  return null;
}

function disposeScene(scene) {
  scene?.traverse?.((object) => {
    object.geometry?.dispose?.();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials.filter(Boolean)) {
      for (const value of Object.values(material)) {
        if (value?.isTexture) value.dispose?.();
      }
      material.dispose?.();
    }
  });
}

export function createThreeVrmRenderer({
  canvas,
  THREE,
  GLTFLoader,
  VRMLoaderPlugin,
  VRMUtils,
  ResizeObserverClass = globalThis.ResizeObserver,
  devicePixelRatio = globalThis.devicePixelRatio ?? 1,
  onEvent,
} = {}) {
  if (!canvas || typeof canvas !== 'object') throw new TypeError('A canvas is required.');
  if (!THREE || typeof THREE !== 'object') throw new TypeError('THREE is required.');
  requireConstructor(THREE.WebGLRenderer, 'THREE.WebGLRenderer');
  requireConstructor(THREE.Scene, 'THREE.Scene');
  requireConstructor(THREE.PerspectiveCamera, 'THREE.PerspectiveCamera');
  requireConstructor(THREE.Clock, 'THREE.Clock');
  requireConstructor(GLTFLoader, 'GLTFLoader');
  requireConstructor(VRMLoaderPlugin, 'VRMLoaderPlugin');
  if (onEvent !== undefined && typeof onEvent !== 'function') {
    throw new TypeError('onEvent must be a function when supplied.');
  }

  let renderer = null;
  let scene = null;
  let camera = null;
  let clock = null;
  let vrm = null;
  let resizeObserver = null;
  let activeExpression = null;
  let generation = 0;
  let expressions = Object.freeze({});

  const emit = (phase, details = {}) => {
    try { onEvent?.(Object.freeze({ phase, ...details })); } catch { /* Observational only. */ }
  };

  const resize = () => {
    if (!renderer || !camera) return;
    const width = Math.max(1, Number(canvas.clientWidth || canvas.width || 1));
    const height = Math.max(1, Number(canvas.clientHeight || canvas.height || 1));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  const destroy = async () => {
    generation += 1;
    resizeObserver?.disconnect?.();
    resizeObserver = null;
    renderer?.setAnimationLoop?.(null);
    if (vrm?.scene && scene) scene.remove(vrm.scene);
    if (vrm) {
      if (typeof VRMUtils?.deepDispose === 'function') VRMUtils.deepDispose(vrm.scene);
      else disposeScene(vrm.scene);
    }
    renderer?.dispose?.();
    renderer?.forceContextLoss?.();
    renderer = null;
    scene = null;
    camera = null;
    clock = null;
    vrm = null;
    activeExpression = null;
    expressions = Object.freeze({});
    emit('destroyed');
  };

  return Object.freeze({
    get snapshot() {
      return Object.freeze({ loaded: vrm !== null, expression: activeExpression });
    },

    async load(config = {}) {
      if (renderer || vrm) await destroy();
      const modelUrl = nonEmpty(config.modelUrl ?? config.avatarUrl, 'modelUrl');
      const cameraConfig = { ...DEFAULT_CAMERA, ...(config.camera ?? {}) };
      const position = vector(cameraConfig.position, DEFAULT_CAMERA.position, 'camera.position');
      const lookAt = vector(cameraConfig.lookAt, DEFAULT_CAMERA.lookAt, 'camera.lookAt');
      if (!Number.isFinite(cameraConfig.fov) || cameraConfig.fov <= 0 || cameraConfig.fov >= 180) {
        throw new TypeError('camera.fov must be between 0 and 180.');
      }
      expressions = Object.freeze({ ...(config.expressions ?? {}) });
      const operation = ++generation;
      emit('loading');

      try {
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        renderer.setPixelRatio(Math.min(2, Math.max(1, Number(devicePixelRatio) || 1)));
        if (config.background !== undefined) renderer.setClearColor(config.background, 1);
        else renderer.setClearAlpha?.(0);
        scene = new THREE.Scene();
        camera = new THREE.PerspectiveCamera(cameraConfig.fov, 1, 0.1, 20);
        camera.position.set(...position);
        camera.lookAt(...lookAt);
        if (typeof THREE.AmbientLight === 'function') scene.add(new THREE.AmbientLight(0xffffff, 1.5));
        if (typeof THREE.DirectionalLight === 'function') {
          const light = new THREE.DirectionalLight(0xffffff, 2);
          light.position?.set?.(1, 2, 2);
          scene.add(light);
        }
        const loader = new GLTFLoader();
        loader.register((parser) => new VRMLoaderPlugin(parser));
        const gltf = await loader.loadAsync(modelUrl);
        if (operation !== generation) throw new DOMException('VRM load cancelled', 'AbortError');
        vrm = gltf?.userData?.vrm;
        if (!vrm?.scene || typeof vrm.update !== 'function') {
          throw new Error('The loaded asset did not contain a supported VRM.');
        }
        VRMUtils?.removeUnnecessaryVertices?.(gltf.scene);
        VRMUtils?.removeUnnecessaryJoints?.(gltf.scene);
        VRMUtils?.rotateVRM0?.(vrm);
        scene.add(vrm.scene);
        clock = new THREE.Clock();
        resize();
        if (typeof ResizeObserverClass === 'function') {
          resizeObserver = new ResizeObserverClass(resize);
          resizeObserver.observe(canvas);
        }
        renderer.setAnimationLoop(() => {
          if (!vrm || !scene || !camera) return;
          vrm.update(clock.getDelta());
          renderer.render(scene, camera);
        });
        emit('loaded');
      } catch (error) {
        await destroy();
        throw error;
      }
    },

    async setState(state) {
      if (!vrm) throw new Error('VRM renderer is not loaded.');
      const manager = vrm.expressionManager;
      if (activeExpression && typeof manager?.setValue === 'function') {
        manager.setValue(activeExpression, 0);
      }
      const next = expressionFor(expressions[state]);
      activeExpression = next?.name ?? null;
      if (next && typeof manager?.setValue === 'function') manager.setValue(next.name, next.weight);
      manager?.update?.();
      emit('state', { state, expression: activeExpression });
    },

    destroy,
  });
}

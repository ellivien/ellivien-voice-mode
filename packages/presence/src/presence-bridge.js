export function createPresenceBridge({
  source,
  renderer,
  onFallback,
} = {}) {
  if (typeof source?.subscribe !== 'function') {
    throw new TypeError('Presence requires a lifecycle source with subscribe.');
  }
  for (const method of ['load', 'setState', 'destroy']) {
    if (typeof renderer?.[method] !== 'function') {
      throw new TypeError(`Presence renderer requires a ${method} function.`);
    }
  }
  if (onFallback !== undefined && typeof onFallback !== 'function') {
    throw new TypeError('onFallback must be a function when supplied.');
  }

  let enabled = false;
  let failed = false;
  let unsubscribe = null;

  const fallback = async (error) => {
    if (failed) return;
    failed = true;
    enabled = false;
    unsubscribe?.();
    unsubscribe = null;
    try {
      await renderer.destroy();
    } catch {
      // A broken renderer cannot prevent the ordinary orb from continuing.
    }
    try {
      onFallback?.(Object.freeze({ code: 'presence-unavailable', error }));
    } catch {
      // Fallback notification is observational.
    }
  };

  return Object.freeze({
    get snapshot() {
      return Object.freeze({ enabled, failed });
    },

    async enable(config = {}) {
      if (enabled) return true;
      if (failed) return false;
      try {
        await renderer.load(config);
        unsubscribe = source.subscribe((event) => {
          if (!enabled) return;
          Promise.resolve(renderer.setState(event.state, event)).catch(fallback);
        });
        enabled = true;
        if (source.snapshot?.state) {
          await renderer.setState(source.snapshot.state, null);
        }
        return true;
      } catch (error) {
        await fallback(error);
        return false;
      }
    },

    async disable() {
      unsubscribe?.();
      unsubscribe = null;
      enabled = false;
      await renderer.destroy();
    },
  });
}

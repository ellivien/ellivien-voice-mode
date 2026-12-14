const PROVIDER_KINDS = new Set(['stt', 'tts']);

export class ProviderChainError extends Error {
  constructor(message, { code, kind, failures = [], cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'ProviderChainError';
    this.code = code;
    this.kind = kind;
    this.failures = Object.freeze(failures.map((failure) => Object.freeze(failure)));
  }
}

function assertConfiguration(kind, providers, onEvent) {
  if (!PROVIDER_KINDS.has(kind)) {
    throw new TypeError('kind must be stt or tts.');
  }
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new TypeError('providers must be a non-empty array.');
  }
  if (onEvent !== undefined && typeof onEvent !== 'function') {
    throw new TypeError('onEvent must be a function when supplied.');
  }

  const ids = new Set();
  for (const provider of providers) {
    if (
      !provider ||
      typeof provider.id !== 'string' ||
      provider.id.trim() === '' ||
      typeof provider.run !== 'function'
    ) {
      throw new TypeError('each provider requires a non-empty id and run function.');
    }
    if (ids.has(provider.id)) {
      throw new TypeError(`provider id ${provider.id} is duplicated.`);
    }
    ids.add(provider.id);

    const maxAttempts = provider.maxAttempts ?? 1;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) {
      throw new TypeError('provider maxAttempts must be an integer from 1 to 5.');
    }
    if (provider.shouldRetry !== undefined && typeof provider.shouldRetry !== 'function') {
      throw new TypeError('provider shouldRetry must be a function when supplied.');
    }
  }
}

function abortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const error = new Error('The provider chain was cancelled.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError(signal);
}

function isAbort(error, signal) {
  return Boolean(signal?.aborted || error?.name === 'AbortError');
}

function publicFailure(error, provider, attempt) {
  const code =
    typeof error?.code === 'string' && error.code.trim() !== ''
      ? error.code
      : 'provider-failed';

  return {
    providerId: provider.id,
    attempt,
    code,
    retryable: false,
  };
}

function event(kind, providerId, attempt, phase, extra = {}) {
  return Object.freeze({ kind, providerId, attempt, phase, ...extra });
}

/**
 * Runs compatible providers in order without changing the logical input.
 * Provider-specific errors remain in the local cause chain; emitted events and
 * the final failures list expose only stable codes.
 */
export async function runProviderChain({
  kind,
  providers,
  input,
  signal,
  onEvent,
}) {
  assertConfiguration(kind, providers, onEvent);
  throwIfAborted(signal);

  const failures = [];

  for (const provider of providers) {
    const maxAttempts = provider.maxAttempts ?? 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      throwIfAborted(signal);
      onEvent?.(event(kind, provider.id, attempt, 'started'));

      try {
        const value = await provider.run(input, {
          signal,
          attempt,
          providerId: provider.id,
          kind,
        });
        throwIfAborted(signal);
        onEvent?.(event(kind, provider.id, attempt, 'succeeded'));
        return Object.freeze({
          value,
          providerId: provider.id,
          attempt,
          failures: Object.freeze([...failures]),
        });
      } catch (error) {
        if (isAbort(error, signal)) throw abortError(signal);

        const failure = publicFailure(error, provider, attempt);
        let retryable = false;
        if (attempt < maxAttempts) {
          retryable = provider.shouldRetry
            ? Boolean(await provider.shouldRetry(error, { attempt, signal }))
            : true;
        }

        const recorded = Object.freeze({ ...failure, retryable });
        failures.push(recorded);
        onEvent?.(
          event(kind, provider.id, attempt, 'failed', {
            code: recorded.code,
            retryable,
          }),
        );

        if (!retryable) break;
      }
    }
  }

  throw new ProviderChainError(`All configured ${kind.toUpperCase()} providers failed.`, {
    code: 'PROVIDERS_EXHAUSTED',
    kind,
    failures,
  });
}

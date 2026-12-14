const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result), { once: true });
    request.addEventListener('error', () => reject(request.error), { once: true });
  });
}

function transactionComplete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.addEventListener('complete', () => resolve(), { once: true });
    transaction.addEventListener('abort', () => reject(transaction.error), { once: true });
    transaction.addEventListener('error', () => reject(transaction.error), { once: true });
  });
}

export function createIndexedDbRecoveryBackend({
  indexedDB = globalThis.indexedDB,
  databaseName = 'ellivien-voice-mode',
  storeName = 'recoverable-recordings',
} = {}) {
  if (typeof indexedDB?.open !== 'function') {
    throw new TypeError('IndexedDB is unavailable.');
  }

  let databasePromise;
  const database = () => {
    if (!databasePromise) {
      const request = indexedDB.open(databaseName, 1);
      request.addEventListener('upgradeneeded', () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          request.result.createObjectStore(storeName, { keyPath: 'id' });
        }
      });
      databasePromise = requestResult(request).catch((error) => {
        databasePromise = undefined;
        throw error;
      });
    }
    return databasePromise;
  };

  return Object.freeze({
    async put(record) {
      const db = await database();
      const transaction = db.transaction(storeName, 'readwrite');
      transaction.objectStore(storeName).put(record);
      await transactionComplete(transaction);
    },

    async get(id) {
      const db = await database();
      const transaction = db.transaction(storeName, 'readonly');
      return requestResult(transaction.objectStore(storeName).get(id));
    },

    async getAll() {
      const db = await database();
      const transaction = db.transaction(storeName, 'readonly');
      return requestResult(transaction.objectStore(storeName).getAll());
    },

    async delete(id) {
      const db = await database();
      const transaction = db.transaction(storeName, 'readwrite');
      transaction.objectStore(storeName).delete(id);
      await transactionComplete(transaction);
    },
  });
}

function validateBackend(backend) {
  for (const method of ['put', 'get', 'getAll', 'delete']) {
    if (typeof backend?.[method] !== 'function') {
      throw new TypeError(`recovery backend requires a ${method} function.`);
    }
  }
}

function validateRecord(record) {
  if (!record || typeof record.id !== 'string' || record.id.trim() === '') {
    throw new TypeError('recovery record requires a non-empty id.');
  }
  const created = Date.parse(record.createdAt);
  if (!Number.isFinite(created)) {
    throw new TypeError('recovery record requires a valid createdAt timestamp.');
  }
  if (record.recording === undefined || record.recording === null) {
    throw new TypeError('recovery record requires recording data.');
  }
}

export function createRecoveryStore({
  backend = createIndexedDbRecoveryBackend(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  now = () => new Date(),
} = {}) {
  validateBackend(backend);
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
    throw new TypeError('maxAgeMs must be a positive number.');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function.');

  const isExpired = (record) =>
    now().getTime() - Date.parse(record.createdAt) > maxAgeMs;

  return Object.freeze({
    async save(record) {
      validateRecord(record);
      await backend.put(record);
      return record.id;
    },

    async get(id) {
      const record = await backend.get(id);
      if (!record) return null;
      if (isExpired(record)) {
        await backend.delete(id);
        return null;
      }
      return record;
    },

    async list() {
      const records = await backend.getAll();
      const valid = [];
      for (const record of records) {
        if (isExpired(record)) await backend.delete(record.id);
        else valid.push(record);
      }
      return valid.sort((left, right) =>
        Date.parse(right.createdAt) - Date.parse(left.createdAt),
      );
    },

    async remove(id) {
      if (typeof id !== 'string' || id.trim() === '') {
        throw new TypeError('remove requires a non-empty id.');
      }
      await backend.delete(id);
    },

    async purgeExpired() {
      const records = await backend.getAll();
      const expired = records.filter(isExpired);
      await Promise.all(expired.map((record) => backend.delete(record.id)));
      return expired.length;
    },
  });
}

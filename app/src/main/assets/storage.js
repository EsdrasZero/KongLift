import { findSchemaProblem, migrateState } from './state.js';

export const STORAGE_KEY = 'konglift.state';
export const BACKUP_KEY_PREFIX = 'konglift.backup.';
export const SAFETY_COPY_KEY_PREFIX = 'konglift.pre-restore.';
export const SAFETY_COPIES_KEPT = 3;

export class StorageBlockedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StorageBlockedError';
  }
}

export class StorageWriteError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StorageWriteError';
  }
}

export class StorageUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StorageUnavailableError';
  }
}

function safetyStampsNewestFirst(storage) {
  const stamps = [];
  for (let i = 0; i < storage.length; i += 1) {
    const name = storage.key(i);
    if (!name?.startsWith(SAFETY_COPY_KEY_PREFIX)) continue;
    const stamp = Number(name.slice(SAFETY_COPY_KEY_PREFIX.length));
    if (Number.isSafeInteger(stamp) && stamp >= 0) stamps.push(stamp);
  }
  return stamps.sort((a, b) => b - a);
}

export function createLocalStorageBackend(storage, key = STORAGE_KEY) {
  return {
    read: () => storage.getItem(key),
    write: (raw) => storage.setItem(key, raw),
    archive(timestamp) {
      const raw = storage.getItem(key);
      const backupKey = `${BACKUP_KEY_PREFIX}${timestamp}`;
      if (raw !== null) storage.setItem(backupKey, raw);
      storage.removeItem(key);
      return backupKey;
    },
    saveSafetyCopy(timestamp) {
      const raw = storage.getItem(key);
      if (raw === null) return null;
      const [newest] = safetyStampsNewestFirst(storage);
      const stamp = newest === undefined ? timestamp : Math.max(timestamp, newest + 1);
      const copyKey = `${SAFETY_COPY_KEY_PREFIX}${stamp}`;
      storage.setItem(copyKey, raw);
      return copyKey;
    },
    discardSafetyCopy(name) {
      if (name.startsWith(SAFETY_COPY_KEY_PREFIX)) storage.removeItem(name);
    },
    pruneSafetyCopies() {
      safetyStampsNewestFirst(storage)
        .slice(SAFETY_COPIES_KEPT)
        .forEach((stamp) => storage.removeItem(`${SAFETY_COPY_KEY_PREFIX}${stamp}`));
    },
    readLatestSafetyCopy() {
      const [newest] = safetyStampsNewestFirst(storage);
      if (newest === undefined) return null;
      const name = `${SAFETY_COPY_KEY_PREFIX}${newest}`;
      return { name, timestamp: newest, raw: storage.getItem(name) };
    },
  };
}

export function createBridgeBackend(bridge) {
  return {
    read() {
      let envelope;
      try {
        envelope = JSON.parse(bridge.load());
      } catch {
        envelope = null;
      }
      if (!envelope || envelope.error !== undefined || typeof envelope.found !== 'boolean') {
        throw new StorageUnavailableError('Não foi possível ler os dados salvos no aparelho.');
      }
      if (!envelope.found) return null;
      if (typeof envelope.content !== 'string') {
        throw new StorageUnavailableError('Não foi possível ler os dados salvos no aparelho.');
      }
      return envelope.content;
    },
    write(raw) {
      if (bridge.save(raw) !== true) throw new StorageWriteError('Não foi possível gravar os dados no aparelho.');
    },
    archive(timestamp) {
      const backupName = bridge.archiveCorrupted(String(timestamp));
      if (typeof backupName !== 'string' || backupName.length === 0) {
        throw new StorageWriteError('Não foi possível guardar a cópia de segurança no aparelho.');
      }
      return backupName;
    },
    saveSafetyCopy(timestamp) {
      const copyName = bridge.saveSafetyCopy(String(timestamp));
      if (typeof copyName !== 'string') {
        throw new StorageWriteError('Não foi possível guardar a cópia de segurança no aparelho.');
      }
      return copyName.length > 0 ? copyName : null;
    },
    discardSafetyCopy(name) {
      bridge.discardSafetyCopy(name);
    },
    pruneSafetyCopies() {
      bridge.pruneSafetyCopies();
    },
    readLatestSafetyCopy() {
      let envelope;
      try {
        envelope = JSON.parse(bridge.loadLatestSafetyCopy());
      } catch {
        envelope = null;
      }
      if (envelope?.found === false) return null;
      if (
        envelope?.found !== true ||
        typeof envelope.name !== 'string' ||
        !Number.isSafeInteger(envelope.timestamp) ||
        typeof envelope.content !== 'string'
      ) {
        throw new StorageUnavailableError('Não foi possível ler a cópia de segurança no aparelho.');
      }
      return { name: envelope.name, timestamp: envelope.timestamp, raw: envelope.content };
    },
  };
}

export function selectBackend(scope = globalThis) {
  return scope.AndroidStorage
    ? createBridgeBackend(scope.AndroidStorage)
    : createLocalStorageBackend(scope.localStorage);
}

function bestEffort(action) {
  try {
    action();
  } catch {
    return;
  }
}

export function createStorage({ backend = selectBackend() } = {}) {
  let writable = false;

  function corrupted(reason, raw) {
    writable = false;
    return { status: 'corrupted', reason, raw };
  }

  function load() {
    writable = false;
    const raw = backend.read();
    if (raw === null) {
      writable = true;
      return { status: 'empty' };
    }
    let value;
    try {
      value = migrateState(JSON.parse(raw));
    } catch {
      return corrupted('o conteúdo salvo não é JSON válido', raw);
    }
    const problem = findSchemaProblem(value);
    if (problem) return corrupted(problem, raw);
    writable = true;
    return { status: 'ok', state: value };
  }

  function save(state) {
    if (!writable) {
      throw new StorageBlockedError('Gravação bloqueada: os dados salvos não foram carregados com sucesso.');
    }
    const problem = findSchemaProblem(state);
    if (problem) throw new Error(`Estado inválido não foi gravado: ${problem}.`);
    backend.write(JSON.stringify(state));
  }

  function replaceAll(state, timestamp) {
    if (!writable) {
      throw new StorageBlockedError('Gravação bloqueada: os dados salvos não foram carregados com sucesso.');
    }
    const problem = findSchemaProblem(state);
    if (problem) throw new Error(`Estado inválido não foi gravado: ${problem}.`);
    const raw = JSON.stringify(state);
    const safetyCopy = backend.saveSafetyCopy(timestamp);
    try {
      backend.write(raw);
    } catch (error) {
      if (safetyCopy) bestEffort(() => backend.discardSafetyCopy(safetyCopy));
      throw error;
    }
    bestEffort(() => backend.pruneSafetyCopies());
    return safetyCopy;
  }

  function latestSafetyCopy() {
    return backend.readLatestSafetyCopy();
  }

  function archiveCorrupted(timestamp) {
    const backupName = backend.archive(timestamp);
    writable = true;
    return backupName;
  }

  return { load, save, replaceAll, latestSafetyCopy, archiveCorrupted };
}

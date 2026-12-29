import { MigrationError, SCHEMA_VERSION, findSchemaProblem, migrateState } from './state.js';

export const STORAGE_KEY = 'konglift.state';
export const BACKUP_KEY_PREFIX = 'konglift.backup.';
export const SAFETY_COPY_KEY_PREFIX = 'konglift.pre-restore.';
export const PRE_V3_COPY_KEY = 'konglift.pre-v3';
export const FILE_KEY_PREFIX = 'konglift.';
export const SAFETY_COPIES_KEPT = 3;
export const MAX_STATE_BYTES = 1024 * 1024;
export const MAX_HISTORY_BYTES = 8 * 1024 * 1024;
export const LIMIT_WARNING_RATIO = 0.8;
export const HISTORY_NAME_PATTERN = /^history\.(\d{1,18})\.json$/;
const HISTORY_REFERENCE_PATTERN = /"historyFile":"(history\.\d{1,18}\.json)"/g;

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

export class StorageLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StorageLimitError';
  }
}

export class SafetyCopyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SafetyCopyError';
  }
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const byteLength = (text) => new TextEncoder().encode(text).length;

export function historyReferences(raw) {
  return [...String(raw).matchAll(HISTORY_REFERENCE_PATTERN)].map((match) => match[1]);
}

function keysWithPrefix(storage, prefix) {
  const keys = [];
  for (let i = 0; i < storage.length; i += 1) {
    const name = storage.key(i);
    if (name?.startsWith(prefix)) keys.push(name);
  }
  return keys;
}

function safetyStampsNewestFirst(storage) {
  return keysWithPrefix(storage, SAFETY_COPY_KEY_PREFIX)
    .map((name) => Number(name.slice(SAFETY_COPY_KEY_PREFIX.length)))
    .filter((stamp) => Number.isSafeInteger(stamp) && stamp >= 0)
    .sort((a, b) => b - a);
}

const historyFileNames = (storage) =>
  keysWithPrefix(storage, FILE_KEY_PREFIX)
    .map((key) => key.slice(FILE_KEY_PREFIX.length))
    .filter((name) => HISTORY_NAME_PATTERN.test(name));

export function createLocalStorageBackend(storage, key = STORAGE_KEY) {
  const historyKey = (name) => {
    if (!HISTORY_NAME_PATTERN.test(name)) throw new StorageWriteError(`Nome de histórico inválido: ${name}.`);
    return `${FILE_KEY_PREFIX}${name}`;
  };
  return {
    read: () => storage.getItem(key),
    write: (raw) => storage.setItem(key, raw),
    readHistory: (name) => storage.getItem(historyKey(name)),
    writeHistory(name, raw) {
      const target = historyKey(name);
      if (storage.getItem(target) !== null) throw new StorageWriteError(`O arquivo de histórico ${name} já existe.`);
      storage.setItem(target, raw);
    },
    collectGarbage() {
      const state = storage.getItem(key);
      if (state === null) return;
      const sources = [state, ...keysWithPrefix(storage, SAFETY_COPY_KEY_PREFIX).map((name) => storage.getItem(name))];
      const referenced = new Set(sources.flatMap(historyReferences));
      historyFileNames(storage)
        .filter((name) => !referenced.has(name))
        .forEach((name) => storage.removeItem(`${FILE_KEY_PREFIX}${name}`));
    },
    savePreV3Copy() {
      const existing = storage.getItem(PRE_V3_COPY_KEY);
      if (existing !== null) return PRE_V3_COPY_KEY;
      const raw = storage.getItem(key);
      if (raw === null) return null;
      storage.setItem(PRE_V3_COPY_KEY, raw);
      return PRE_V3_COPY_KEY;
    },
    archive(timestamp) {
      const raw = storage.getItem(key);
      const backupKey = `${BACKUP_KEY_PREFIX}${timestamp}`;
      for (const name of historyFileNames(storage)) {
        storage.setItem(`${backupKey}.${name}`, storage.getItem(`${FILE_KEY_PREFIX}${name}`));
        storage.removeItem(`${FILE_KEY_PREFIX}${name}`);
      }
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

function parseFoundEnvelope(response, message) {
  let envelope;
  try {
    envelope = JSON.parse(response);
  } catch {
    envelope = null;
  }
  if (!envelope || envelope.error !== undefined || typeof envelope.found !== 'boolean') throw new StorageUnavailableError(message);
  if (!envelope.found) return null;
  if (typeof envelope.content !== 'string') throw new StorageUnavailableError(message);
  return envelope;
}

export function createBridgeBackend(bridge) {
  return {
    read() {
      return parseFoundEnvelope(bridge.load(), 'Não foi possível ler os dados salvos no aparelho.')?.content ?? null;
    },
    write(raw) {
      if (bridge.save(raw) !== true) throw new StorageWriteError('Não foi possível gravar os dados no aparelho.');
    },
    readHistory(name) {
      return parseFoundEnvelope(bridge.loadHistory(name), 'Não foi possível ler o histórico salvo no aparelho.')?.content ?? null;
    },
    writeHistory(name, raw) {
      if (bridge.saveHistory(name, raw) !== true) throw new StorageWriteError('Não foi possível gravar o histórico no aparelho.');
    },
    collectGarbage() {
      bridge.collectHistoryGarbage();
    },
    savePreV3Copy() {
      const name = bridge.savePreV3Copy();
      if (typeof name !== 'string') throw new StorageWriteError('Não foi possível guardar a cópia dos dados da versão anterior.');
      return name.length > 0 ? name : null;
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

const historyStamp = (name) => (name ? Number(HISTORY_NAME_PATTERN.exec(name)[1]) : 0);

export function createStorage({ backend = selectBackend(), now = () => Date.now() } = {}) {
  let writable = false;
  let legacy = false;
  let persisted = null;
  let lastStamp = 0;

  function corrupted(reason, raw) {
    writable = false;
    return { status: 'corrupted', reason, raw };
  }

  function decodeCurrent(doc) {
    const { historyFile, historySessions } = doc;
    const pointerValid =
      historyFile === null
        ? historySessions === 0
        : typeof historyFile === 'string' &&
          HISTORY_NAME_PATTERN.test(historyFile) &&
          Number.isInteger(historySessions) &&
          historySessions >= 1;
    if (!pointerValid) return { problem: 'referência ao arquivo de histórico inválida' };
    let sessions = [];
    let historyBytes = 0;
    if (historyFile !== null) {
      const historyRaw = backend.readHistory(historyFile);
      if (historyRaw === null) return { problem: `arquivo de histórico ausente (${historyFile})` };
      let file;
      try {
        file = JSON.parse(historyRaw);
      } catch {
        return { problem: 'o arquivo de histórico não é JSON válido' };
      }
      if (!isObject(file) || file.schemaVersion !== SCHEMA_VERSION || !Array.isArray(file.sessions) || file.sessions.length !== historySessions) {
        return { problem: 'o arquivo de histórico não confere com o estado salvo' };
      }
      sessions = file.sessions;
      historyBytes = byteLength(historyRaw);
    }
    const state = {
      schemaVersion: doc.schemaVersion,
      plans: doc.plans,
      activePlanId: doc.activePlanId,
      activeSession: doc.activeSession,
      history: sessions,
    };
    const problem = findSchemaProblem(state);
    return problem ? { problem } : { state, legacy: false, historyFile, historyBytes, migratedFrom: null };
  }

  function decode(raw) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { problem: 'o conteúdo salvo não é JSON válido' };
    }
    if (isObject(parsed) && parsed.schemaVersion === SCHEMA_VERSION) return decodeCurrent(parsed);
    let state;
    try {
      state = migrateState(parsed);
    } catch (error) {
      if (error instanceof MigrationError) return { problem: error.message };
      throw error;
    }
    const problem = findSchemaProblem(state);
    if (problem) return { problem };
    return { state, legacy: true, historyFile: null, historyBytes: 0, migratedFrom: parsed.schemaVersion };
  }

  function load() {
    writable = false;
    const raw = backend.read();
    if (raw === null) {
      writable = true;
      legacy = false;
      persisted = { history: [], historyFile: null, historyBytes: 0, stateBytes: 0 };
      return { status: 'empty' };
    }
    const decoded = decode(raw);
    if (decoded.problem) return corrupted(decoded.problem, raw);
    writable = true;
    legacy = decoded.legacy;
    persisted = {
      history: legacy ? null : decoded.state.history,
      historyFile: decoded.historyFile,
      historyBytes: decoded.historyBytes,
      stateBytes: byteLength(raw),
    };
    lastStamp = Math.max(lastStamp, historyStamp(decoded.historyFile));
    if (!legacy) bestEffort(() => backend.collectGarbage());
    return { status: 'ok', state: decoded.state, migratedFrom: decoded.migratedFrom };
  }

  function nextHistoryName() {
    lastStamp = Math.max(now(), lastStamp + 1);
    return `history.${lastStamp}.json`;
  }

  function commit(state, safetyTimestamp) {
    if (!writable) {
      throw new StorageBlockedError('Gravação bloqueada: os dados salvos não foram carregados com sucesso.');
    }
    const problem = findSchemaProblem(state);
    if (problem) throw new Error(`Estado inválido não foi gravado: ${problem}.`);
    const historyChanged = state.history !== persisted.history;
    let { historyFile, historyBytes } = persisted;
    let historyRaw = null;
    if (historyChanged) {
      if (state.history.length === 0) {
        historyFile = null;
        historyBytes = 0;
      } else {
        historyRaw = JSON.stringify({ schemaVersion: SCHEMA_VERSION, sessions: state.history });
        historyBytes = byteLength(historyRaw);
        if (historyBytes > MAX_HISTORY_BYTES) {
          throw new StorageLimitError('O histórico atingiu o limite de 8 MB. Exporte um backup; nada foi gravado.');
        }
      }
    }
    const encodeState = (name) =>
      JSON.stringify({
        schemaVersion: SCHEMA_VERSION,
        historyFile: name,
        historySessions: state.history.length,
        plans: state.plans,
        activePlanId: state.activePlanId,
        activeSession: state.activeSession,
      });
    let fileName = historyRaw === null ? historyFile : nextHistoryName();
    let stateRaw = encodeState(fileName);
    if (byteLength(stateRaw) > MAX_STATE_BYTES) {
      throw new StorageLimitError('Os dados do plano e do treino atingiram o limite de 1 MB; nada foi gravado.');
    }
    if (legacy) backend.savePreV3Copy();
    const safetyCopy = safetyTimestamp === null ? null : backend.saveSafetyCopy(safetyTimestamp);
    try {
      if (historyRaw !== null) {
        try {
          backend.writeHistory(fileName, historyRaw);
        } catch {
          fileName = nextHistoryName();
          stateRaw = encodeState(fileName);
          backend.writeHistory(fileName, historyRaw);
        }
      }
      backend.write(stateRaw);
    } catch (error) {
      if (safetyCopy) bestEffort(() => backend.discardSafetyCopy(safetyCopy));
      throw error;
    }
    legacy = false;
    persisted = { history: state.history, historyFile: fileName, historyBytes, stateBytes: byteLength(stateRaw) };
    if (safetyTimestamp !== null) bestEffort(() => backend.pruneSafetyCopies());
    if (historyChanged) bestEffort(() => backend.collectGarbage());
    return safetyCopy;
  }

  const save = (state) => {
    commit(state, null);
  };

  const replaceAll = (state, timestamp) => commit(state, timestamp);

  function latestSafetyCopy() {
    return backend.readLatestSafetyCopy();
  }

  function loadLatestSafetyCopy() {
    const copy = backend.readLatestSafetyCopy();
    if (!copy) return null;
    const decoded = decode(copy.raw);
    if (decoded.problem) throw new SafetyCopyError(`A cópia de segurança é inválida: ${decoded.problem}.`);
    return { state: decoded.state, timestamp: copy.timestamp, name: copy.name };
  }

  function usage() {
    const { stateBytes, historyBytes } = persisted ?? { stateBytes: 0, historyBytes: 0 };
    return {
      stateBytes,
      historyBytes,
      maxStateBytes: MAX_STATE_BYTES,
      maxHistoryBytes: MAX_HISTORY_BYTES,
      nearLimit: stateBytes >= MAX_STATE_BYTES * LIMIT_WARNING_RATIO || historyBytes >= MAX_HISTORY_BYTES * LIMIT_WARNING_RATIO,
    };
  }

  function archiveCorrupted(timestamp) {
    const backupName = backend.archive(timestamp);
    writable = true;
    legacy = false;
    persisted = { history: [], historyFile: null, historyBytes: 0, stateBytes: 0 };
    return backupName;
  }

  return { load, save, replaceAll, latestSafetyCopy, loadLatestSafetyCopy, usage, archiveCorrupted };
}

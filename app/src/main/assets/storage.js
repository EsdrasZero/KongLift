import { findSchemaProblem } from './state.js';

export const STORAGE_KEY = 'meutreino.state';
export const BACKUP_KEY_PREFIX = 'meutreino.backup.';

export class StorageBlockedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StorageBlockedError';
  }
}

export function createStorage({ backend = globalThis.localStorage, key = STORAGE_KEY } = {}) {
  let writable = false;

  function corrupted(reason, raw) {
    writable = false;
    return { status: 'corrupted', reason, raw };
  }

  function load() {
    const raw = backend.getItem(key);
    if (raw === null) {
      writable = true;
      return { status: 'empty' };
    }
    let value;
    try {
      value = JSON.parse(raw);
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
    backend.setItem(key, JSON.stringify(state));
  }

  function archiveCorrupted(timestamp) {
    const raw = backend.getItem(key);
    const backupKey = `${BACKUP_KEY_PREFIX}${timestamp}`;
    if (raw !== null) backend.setItem(backupKey, raw);
    backend.removeItem(key);
    writable = true;
    return backupKey;
  }

  return { load, save, archiveCorrupted };
}

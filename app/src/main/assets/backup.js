import { calendarDate } from './cycle.js';
import { SCHEMA_VERSION, findSchemaProblem, migrateState } from './state.js';

export const BACKUP_APP_ID = 'konglift';
export const BACKUP_FORMAT = 1;
export const APP_VERSION = '1.1.0';
export const MAX_BACKUP_BYTES = 2 * 1024 * 1024;
export const BACKUP_MIME_TYPE = 'application/json';

export class BackupFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BackupFormatError';
  }
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isPositiveInteger = (value) => Number.isInteger(value) && value >= 1;
const toHex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export const backupFileName = (timestamp) => `konglift-backup-${calendarDate(timestamp)}.json`;

export const hasBackupContent = (state) => Boolean(state.plan) || state.history.length > 0;

export function summarizeState(state) {
  return { planTitle: state.plan ? state.plan.title : null, sessions: state.history.length };
}

async function stateDigest(state, digest) {
  return toHex(await digest(new TextEncoder().encode(JSON.stringify(state))));
}

export async function createBackup(state, timestamp, digest) {
  const problem = findSchemaProblem(state);
  if (problem) throw new BackupFormatError(`Estado inválido não foi exportado: ${problem}.`);
  const envelope = {
    app: BACKUP_APP_ID,
    backupFormat: BACKUP_FORMAT,
    appVersion: APP_VERSION,
    schemaVersion: state.schemaVersion,
    exportedAt: new Date(timestamp).toISOString(),
    stateSha256: await stateDigest(state, digest),
    state,
  };
  const text = JSON.stringify(envelope, null, 2);
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) {
    throw new BackupFormatError('O backup ficaria maior que 2 MB e não poderia ser restaurado.');
  }
  return text;
}

function requireField(envelope, name, isValid) {
  if (!isValid(envelope[name])) {
    throw new BackupFormatError(`O backup está incompleto: campo “${name}” ausente ou inválido.`);
  }
}

export async function readBackup(bytes, digest) {
  if (bytes.byteLength > MAX_BACKUP_BYTES) {
    throw new BackupFormatError('O arquivo tem mais de 2 MB e não pode ser um backup do KongLift.');
  }
  let envelope;
  try {
    envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new BackupFormatError('O arquivo não é um JSON válido: pode estar truncado ou não ser um backup.');
  }
  if (!isObject(envelope) || envelope.app !== BACKUP_APP_ID) {
    throw new BackupFormatError('O arquivo não é um backup do KongLift.');
  }
  if (envelope.backupFormat !== BACKUP_FORMAT) {
    throw new BackupFormatError(
      `Formato de backup desconhecido (${JSON.stringify(envelope.backupFormat) ?? 'ausente'}). Atualize o KongLift para restaurá-lo.`,
    );
  }
  requireField(envelope, 'state', isObject);
  requireField(envelope, 'stateSha256', (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value));
  requireField(envelope, 'schemaVersion', isPositiveInteger);
  requireField(envelope, 'exportedAt', (value) => typeof value === 'string' && Number.isFinite(Date.parse(value)));
  requireField(envelope, 'appVersion', (value) => typeof value === 'string');
  if ((await stateDigest(envelope.state, digest)) !== envelope.stateSha256) {
    throw new BackupFormatError('A verificação SHA-256 falhou: o arquivo foi alterado ou está corrompido.');
  }
  if (envelope.schemaVersion !== envelope.state.schemaVersion) {
    throw new BackupFormatError('O backup é inconsistente: a versão do esquema não confere com o estado salvo.');
  }
  if (envelope.schemaVersion > SCHEMA_VERSION) {
    throw new BackupFormatError(
      `O backup usa o esquema de dados ${envelope.schemaVersion}, mais novo que o deste app (${SCHEMA_VERSION}). Atualize o KongLift para restaurá-lo.`,
    );
  }
  const state = migrateState(envelope.state);
  const problem = findSchemaProblem(state);
  if (problem) throw new BackupFormatError(`O conteúdo do backup é inválido: ${problem}.`);
  return { state, exportedAt: Date.parse(envelope.exportedAt), appVersion: envelope.appVersion };
}

export function readSafetyCopy(raw) {
  let state;
  try {
    state = migrateState(JSON.parse(raw));
  } catch {
    throw new BackupFormatError('A cópia de segurança não é um JSON válido.');
  }
  const problem = findSchemaProblem(state);
  if (problem) throw new BackupFormatError(`A cópia de segurança é inválida: ${problem}.`);
  return state;
}

export function createBrowserBackupIO(win) {
  return {
    async exportBackup(name, content) {
      const url = win.URL.createObjectURL(new win.Blob([content], { type: BACKUP_MIME_TYPE }));
      const link = win.document.createElement('a');
      link.href = url;
      link.download = name;
      link.hidden = true;
      win.document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        win.setTimeout(() => win.URL.revokeObjectURL(url), 0);
      }
      return { status: 'downloaded', name };
    },
  };
}

const RESULT_STATUSES = new Set(['saved', 'cancelled', 'error']);

function normalizeResult(result) {
  if (!RESULT_STATUSES.has(result.status)) {
    return { status: 'error', name: null, reason: null, emptyFileRemoved: null, existingFileKept: false };
  }
  return {
    status: result.status,
    name: typeof result.name === 'string' ? result.name : null,
    reason: typeof result.reason === 'string' ? result.reason : null,
    emptyFileRemoved: typeof result.emptyFileRemoved === 'boolean' ? result.emptyFileRemoved : null,
    existingFileKept: result.existingFileKept === true,
  };
}

export function createBridgeBackupIO(bridge, scope) {
  const pending = new Map();
  let sequence = 0;
  let unrequestedHandler = null;
  scope.onAndroidBackupResult = (result) => {
    if (!isObject(result)) return;
    if (result.requestId === null) {
      unrequestedHandler?.(normalizeResult(result));
      return;
    }
    const resolve = pending.get(result.requestId);
    if (!resolve) return;
    pending.delete(result.requestId);
    resolve(normalizeResult(result));
  };
  return {
    onUnrequestedResult(handler) {
      unrequestedHandler = handler;
      try {
        bridge.ready();
      } catch {
        return;
      }
    },
    exportBackup(name, content) {
      sequence += 1;
      const requestId = String(sequence);
      return new Promise((resolve) => {
        pending.set(requestId, resolve);
        let accepted = false;
        try {
          accepted = bridge.exportBackup(requestId, name, content) === true;
        } catch {
          accepted = false;
        }
        if (!accepted && pending.delete(requestId)) resolve(normalizeResult({ status: 'error' }));
      });
    },
  };
}

export function selectBackupIO(scope = globalThis) {
  return scope.AndroidBackup ? createBridgeBackupIO(scope.AndroidBackup, scope) : createBrowserBackupIO(scope);
}

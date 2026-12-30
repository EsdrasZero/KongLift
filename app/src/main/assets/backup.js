import { calendarDate } from './cycle.js';
import { MigrationError, SCHEMA_VERSION, activePlan, findSchemaProblem, migrateState } from './state.js';

export const BACKUP_APP_ID = 'konglift';
export const BACKUP_FORMAT = 2;
export const LEGACY_BACKUP_FORMAT = 1;
export const APP_VERSION = '1.2.0';
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
export const BACKUP_MIME_TYPE = 'application/json';
const LEGACY_SCHEMA_LIMIT = 2;

export class BackupFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BackupFormatError';
  }
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isPositiveInteger = (value) => Number.isInteger(value) && value >= 1;
const isSha256 = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const toHex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export const backupFileName = (timestamp) => `konglift-backup-${calendarDate(timestamp)}.json`;

export const hasBackupContent = (state) => state.plans.length > 0 || state.history.length > 0;

export function summarizeState(state) {
  return { planTitle: activePlan(state)?.title ?? null, sessions: state.history.length };
}

async function sha256Of(value, digest) {
  return toHex(await digest(new TextEncoder().encode(JSON.stringify(value))));
}

export async function createBackup(model, timestamp, digest) {
  const problem = findSchemaProblem(model);
  if (problem) throw new BackupFormatError(`Estado inválido não foi exportado: ${problem}.`);
  const state = {
    schemaVersion: model.schemaVersion,
    plans: model.plans,
    activePlanId: model.activePlanId,
    activeSession: model.activeSession,
  };
  const header = {
    app: BACKUP_APP_ID,
    backupFormat: BACKUP_FORMAT,
    appVersion: APP_VERSION,
    schemaVersion: model.schemaVersion,
    exportedAt: new Date(timestamp).toISOString(),
    stateSha256: await sha256Of(state, digest),
    historySha256: await sha256Of(model.history, digest),
  };
  const lines = Object.entries(header).map(([name, value]) => `  ${JSON.stringify(name)}: ${JSON.stringify(value)},`);
  const text = ['{', ...lines, `  "state": ${JSON.stringify(state)},`, `  "history": ${JSON.stringify(model.history)}`, '}', ''].join('\n');
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) {
    throw new BackupFormatError('O backup ficaria maior que 10 MB e não poderia ser restaurado.');
  }
  return text;
}

function requireField(envelope, name, isValid) {
  if (!isValid(envelope[name])) {
    throw new BackupFormatError(`O backup está incompleto: campo “${name}” ausente ou inválido.`);
  }
}

async function requireDigest(value, expected, digest) {
  if ((await sha256Of(value, digest)) !== expected) {
    throw new BackupFormatError('A verificação SHA-256 falhou: o arquivo foi alterado ou está corrompido.');
  }
}

function requireKnownSchema(envelope) {
  if (envelope.schemaVersion !== envelope.state.schemaVersion) {
    throw new BackupFormatError('O backup é inconsistente: a versão do esquema não confere com o estado salvo.');
  }
  if (envelope.schemaVersion > SCHEMA_VERSION) {
    throw new BackupFormatError(
      `O backup usa o esquema de dados ${envelope.schemaVersion}, mais novo que o deste app (${SCHEMA_VERSION}). Atualize o KongLift para restaurá-lo.`,
    );
  }
}

function validated(state) {
  const problem = findSchemaProblem(state);
  if (problem) throw new BackupFormatError(`O conteúdo do backup é inválido: ${problem}.`);
  return state;
}

async function readLegacy(envelope, digest) {
  requireField(envelope, 'state', isObject);
  requireField(envelope, 'stateSha256', isSha256);
  requireField(envelope, 'schemaVersion', isPositiveInteger);
  await requireDigest(envelope.state, envelope.stateSha256, digest);
  requireKnownSchema(envelope);
  if (envelope.schemaVersion > LEGACY_SCHEMA_LIMIT) {
    throw new BackupFormatError('O backup é inconsistente: o formato 1 não comporta o esquema de dados atual.');
  }
  try {
    return validated(migrateState(envelope.state));
  } catch (error) {
    if (error instanceof MigrationError) throw new BackupFormatError(`O conteúdo do backup é inválido: ${error.message}.`);
    throw error;
  }
}

async function readCurrent(envelope, digest) {
  requireField(envelope, 'state', isObject);
  requireField(envelope, 'history', Array.isArray);
  requireField(envelope, 'stateSha256', isSha256);
  requireField(envelope, 'historySha256', isSha256);
  requireField(envelope, 'schemaVersion', isPositiveInteger);
  await requireDigest(envelope.state, envelope.stateSha256, digest);
  await requireDigest(envelope.history, envelope.historySha256, digest);
  requireKnownSchema(envelope);
  if (envelope.schemaVersion !== SCHEMA_VERSION) {
    throw new BackupFormatError('O backup é inconsistente: o formato 2 exige o esquema de dados 3.');
  }
  const { schemaVersion, plans, activePlanId, activeSession } = envelope.state;
  return validated({ schemaVersion, plans, activePlanId, activeSession, history: envelope.history });
}

export async function readBackup(bytes, digest) {
  if (bytes.byteLength > MAX_BACKUP_BYTES) {
    throw new BackupFormatError('O arquivo tem mais de 10 MB e não pode ser um backup do KongLift.');
  }
  if (bytes.byteLength === 0) {
    throw new BackupFormatError(
      'O arquivo está vazio (0 bytes) e não contém um backup. Se ele foi copiado ou baixado de outro lugar, a cópia pode ter falhado.',
    );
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
  if (envelope.backupFormat !== BACKUP_FORMAT && envelope.backupFormat !== LEGACY_BACKUP_FORMAT) {
    throw new BackupFormatError(
      `Formato de backup desconhecido (${JSON.stringify(envelope.backupFormat) ?? 'ausente'}). Atualize o KongLift para restaurá-lo.`,
    );
  }
  requireField(envelope, 'exportedAt', (value) => typeof value === 'string' && Number.isFinite(Date.parse(value)));
  requireField(envelope, 'appVersion', (value) => typeof value === 'string');
  const state = envelope.backupFormat === BACKUP_FORMAT ? await readCurrent(envelope, digest) : await readLegacy(envelope, digest);
  return { state, exportedAt: Date.parse(envelope.exportedAt), appVersion: envelope.appVersion, backupFormat: envelope.backupFormat };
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

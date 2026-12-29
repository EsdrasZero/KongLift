import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { createApp } from '../app/src/main/assets/app.js';
import {
  createStorage,
  createLocalStorageBackend,
  createBridgeBackend,
  STORAGE_KEY,
} from '../app/src/main/assets/storage.js';

export const ASSETS_DIR = new URL('../app/src/main/assets/', import.meta.url);
export const SAMPLE_URL = new URL('../amostras/treino_readaptacao.html', import.meta.url);
export const HOSTILE_URL = new URL('./fixtures/conteudo_hostil.html', import.meta.url);
export const BACKUP_V1_URL = new URL('./fixtures/backup_schema_v1.json', import.meta.url);

export const readSample = () => readFileSync(SAMPLE_URL, 'utf8');
export const readHostile = () => readFileSync(HOSTILE_URL, 'utf8');
export const readBackupV1 = () => readFileSync(BACKUP_V1_URL, 'utf8');
export const readSampleWithoutCycle = () => readSample().replace(/<table><thead><tr><th>Período<\/th>[\s\S]*?<\/table>/u, '');

export function createWindow() {
  const indexHtml = readFileSync(new URL('index.html', ASSETS_DIR), 'utf8');
  return new JSDOM(indexHtml, { url: 'http://localhost/', runScripts: 'dangerously' }).window;
}

export function createClock(start = new Date(2026, 11, 29, 8, 0, 0).getTime()) {
  return {
    current: start,
    now() {
      return this.current;
    },
    advanceMinutes(minutes) {
      this.current += minutes * 60000;
    },
  };
}

const HISTORY_NAME = /^history\.(\d{1,18})\.json$/;
const HISTORY_REFERENCE = /"historyFile":"(history\.\d{1,18}\.json)"/g;

export function createFakeBridge({ content = null, failSaves = false, failLoad = false } = {}) {
  return {
    content,
    failSaves,
    failLoad,
    backups: new Map(),
    safetyCopies: new Map(),
    histories: new Map(),
    preV3Copy: null,
    loadHistory(name) {
      if (this.failLoad || !HISTORY_NAME.test(name)) return JSON.stringify({ error: 'IOException' });
      const found = this.histories.get(name);
      return JSON.stringify(found === undefined ? { found: false } : { found: true, content: found });
    },
    saveHistory(name, raw) {
      if (this.failSaves || !HISTORY_NAME.test(name) || this.histories.has(name)) return false;
      this.histories.set(name, raw);
      return true;
    },
    collectHistoryGarbage() {
      if (this.content === null) return false;
      const referenced = new Set([this.content, ...this.safetyCopies.values()].flatMap((raw) => [...raw.matchAll(HISTORY_REFERENCE)].map((m) => m[1])));
      for (const name of [...this.histories.keys()]) if (!referenced.has(name)) this.histories.delete(name);
      return true;
    },
    savePreV3Copy() {
      if (this.failSaves) return null;
      if (this.preV3Copy !== null) return 'state.pre-v3.json';
      if (this.content === null) return '';
      this.preV3Copy = this.content;
      return 'state.pre-v3.json';
    },
    load() {
      if (this.failLoad) return JSON.stringify({ error: 'IOException' });
      return JSON.stringify(this.content === null ? { found: false } : { found: true, content: this.content });
    },
    save(raw) {
      if (this.failSaves) return false;
      this.content = raw;
      return true;
    },
    archiveCorrupted(timestamp) {
      if (this.failSaves) return null;
      const name = `state.backup.${timestamp}.json`;
      for (const [history, raw] of this.histories) this.backups.set(`state.backup.${timestamp}.${history}`, raw);
      this.histories.clear();
      if (this.content !== null) this.backups.set(name, this.content);
      this.content = null;
      return name;
    },
    safetyStamps() {
      return [...this.safetyCopies.keys()].map((name) => Number(/^state\.pre-restore\.(\d+)\.json$/.exec(name)[1])).sort((a, b) => b - a);
    },
    saveSafetyCopy(timestamp) {
      if (this.failSaves) return null;
      if (this.content === null) return '';
      const [newest] = this.safetyStamps();
      const stamp = newest === undefined ? Number(timestamp) : Math.max(Number(timestamp), newest + 1);
      const name = `state.pre-restore.${stamp}.json`;
      this.safetyCopies.set(name, this.content);
      return name;
    },
    discardSafetyCopy(name) {
      return this.safetyCopies.delete(name);
    },
    pruneSafetyCopies() {
      for (const stamp of this.safetyStamps().slice(3)) this.safetyCopies.delete(`state.pre-restore.${stamp}.json`);
      return true;
    },
    loadLatestSafetyCopy() {
      if (this.failLoad) return JSON.stringify({ error: 'IOException' });
      const [newest] = this.safetyStamps();
      if (newest === undefined) return JSON.stringify({ found: false });
      const name = `state.pre-restore.${newest}.json`;
      return JSON.stringify({ found: true, name, timestamp: newest, content: this.safetyCopies.get(name) });
    },
  };
}

export function createFakeBackupIO(result = (name) => ({ status: 'downloaded', name })) {
  return {
    exports: [],
    result,
    async exportBackup(name, content) {
      this.exports.push({ name, content });
      return this.result(name, content);
    },
  };
}

export function createFakeUpdateIO({ version = '1.2.0', opens = true } = {}) {
  return {
    opened: 0,
    opens,
    installedVersion: () => version,
    openReleases() {
      this.opened += 1;
      return this.opens;
    },
  };
}

export function bootApp({
  raw = null,
  entries = null,
  clock = createClock(),
  wrapStorage = (storage) => storage,
  bridge = null,
  backupIO = createFakeBackupIO(),
  updateIO = createFakeUpdateIO(),
} = {}) {
  const window = createWindow();
  if (entries !== null) Object.entries(entries).forEach(([key, value]) => window.localStorage.setItem(key, value));
  if (raw !== null && !bridge) window.localStorage.setItem(STORAGE_KEY, raw);
  const backend = bridge ? createBridgeBackend(bridge) : createLocalStorageBackend(window.localStorage);
  const storage = wrapStorage(createStorage({ backend, now: () => clock.now() }));
  const app = createApp({
    window,
    storage,
    now: () => clock.now(),
    digest: (bytes) => webcrypto.subtle.digest('SHA-256', bytes),
    backupIO: typeof backupIO === 'function' ? backupIO(window) : backupIO,
    updateIO,
  });
  const loaded = app.start();
  return {
    window,
    document: window.document,
    app,
    clock,
    loaded,
    backupIO,
    updateIO,
    backend,
    entries: () => Object.fromEntries(Object.entries(window.localStorage)),
    rawState: () => (bridge ? bridge.content : window.localStorage.getItem(STORAGE_KEY)),
    persisted: () => {
      const loaded = createStorage({ backend }).load();
      if (loaded.status !== 'ok') throw new Error(`estado persistido ilegível: ${loaded.reason ?? loaded.status}`);
      return loaded.state;
    },
  };
}

export const planOf = (state) => state.plans.find((plan) => plan.id === state.activePlanId) ?? null;

export function selectFile(window, content, name = 'plano.html') {
  const file = new window.File([content], name, { type: 'text/html' });
  const input = window.document.getElementById('plan-file');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change'));
}

export function selectBackupFile(window, content, name = 'konglift-backup.json', type = 'application/json') {
  const file = new window.File([content], name, { type });
  const input = window.document.getElementById('backup-file');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new window.Event('change'));
}

export async function waitFor(predicate, { timeout = 2000, message = 'condição não atendida' } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Tempo esgotado: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export async function answerDialog(document, action) {
  const button = await waitFor(() => document.querySelector(`.overlay [data-action="${action}"]`), {
    message: 'diálogo de confirmação não apareceu',
  });
  const message = document.querySelector('.overlay .dialog-message').textContent;
  button.click();
  return message;
}

export const noticeText = (document) => document.getElementById('notice').textContent;

export const cardFor = (document, index) => document.querySelector(`.workout-card[data-workout="${index}"]`);

export const checkboxes = (document) => [...document.querySelectorAll('.exercise-list input[type="checkbox"]')];

export async function importAndWait(window, content) {
  selectFile(window, content);
  await waitFor(() => !window.document.getElementById('notice').hidden, { message: 'aviso de importação não apareceu' });
}

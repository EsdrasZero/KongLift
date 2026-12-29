import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { parsePlan } from '../app/src/main/assets/parser.js';
import { activePlan, createEmptyState, replacePlan, recordSet, toggleExercise, finishActiveSession, SCHEMA_VERSION } from '../app/src/main/assets/state.js';
import {
  APP_VERSION,
  BACKUP_FORMAT,
  MAX_BACKUP_BYTES,
  BackupFormatError,
  backupFileName,
  createBackup,
  readBackup,
  hasBackupContent,
  createBrowserBackupIO,
  createBridgeBackupIO,
  selectBackupIO,
} from '../app/src/main/assets/backup.js';
import {
  createStorage,
  createLocalStorageBackend,
  createBridgeBackend,
  STORAGE_KEY,
  SAFETY_COPY_KEY_PREFIX,
  StorageBlockedError,
  StorageWriteError,
  StorageUnavailableError,
} from '../app/src/main/assets/storage.js';
import { readFileSync } from 'node:fs';
import { createFakeBridge, readBackupV1, readSample } from './helpers.js';

const digest = (bytes) => webcrypto.subtle.digest('SHA-256', bytes);
const encode = (text) => new TextEncoder().encode(text);
const read = (text) => readBackup(encode(text), digest);
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const { DOMParser } = new JSDOM('').window;
const at = (hour, minute = 0) => new Date(2026, 11, 29, hour, minute).getTime();

const EMPTY_RAW = JSON.stringify({ schemaVersion: 3, historyFile: null, historySessions: 0, plans: [], activePlanId: null, activeSession: null });
const readCompat = (name) => readFileSync(new URL(`./fixtures/compat/${name}`, import.meta.url), 'utf8');
const loadedState = (backend) => createStorage({ backend }).load().state;

function fullState() {
  let state = replacePlan(createEmptyState(), parsePlan(readSample(), DOMParser), 'hash-a', at(7));
  state = toggleExercise(state, 0, 1, at(8));
  state = recordSet(state, 0, 2, { loadGrams: 42500, reps: 10 }, 3, at(8, 10));
  state = recordSet(state, 0, 2, { loadGrams: null, reps: 12 }, 3, at(8, 12));
  state = finishActiveSession(state, at(9));
  return recordSet(toggleExercise(state, 2, 3, at(10)), 2, 0, { loadGrams: 999990, reps: 999 }, 4, at(10, 5));
}

const splitModel = ({ history, ...state }) => ({ state, history });

function envelopeWith(model, overrides = {}) {
  const { state, history } = splitModel(model);
  return JSON.stringify({
    app: 'konglift',
    backupFormat: BACKUP_FORMAT,
    appVersion: APP_VERSION,
    schemaVersion: model.schemaVersion,
    exportedAt: '2026-12-29T13:00:00.000Z',
    stateSha256: sha256(JSON.stringify(state)),
    historySha256: sha256(JSON.stringify(history)),
    state,
    history,
    ...overrides,
  });
}

function legacyEnvelopeWith(state, overrides = {}) {
  return JSON.stringify({
    app: 'konglift',
    backupFormat: 1,
    appVersion: '1.1.0',
    schemaVersion: state.schemaVersion,
    exportedAt: '2026-12-29T13:00:00.000Z',
    stateSha256: sha256(JSON.stringify(state)),
    state,
    ...overrides,
  });
}

const EMPTY_V2 = { schemaVersion: 2, plan: null, activeSession: null, history: [], cycleStart: null, cycleStartedAt: null };

async function rejection(text) {
  await assert.rejects(read(text), BackupFormatError);
  try {
    await read(text);
  } catch (error) {
    return error.message;
  }
}

test('nome sugerido usa a data local', () => {
  assert.equal(backupFileName(new Date(2026, 0, 5, 23, 59).getTime()), 'konglift-backup-2026-01-05.json');
});

test('formato 2: cabeçalho legível, SHA-256 do estado e do histórico e corpo compacto', async () => {
  const model = fullState();
  const text = await createBackup(model, Date.UTC(2026, 11, 29, 13, 0), digest);
  const envelope = JSON.parse(text);
  const { state, history } = splitModel(model);
  assert.deepEqual(Object.keys(envelope), ['app', 'backupFormat', 'appVersion', 'schemaVersion', 'exportedAt', 'stateSha256', 'historySha256', 'state', 'history']);
  assert.equal(envelope.app, 'konglift');
  assert.equal(envelope.backupFormat, 2);
  assert.equal(envelope.appVersion, APP_VERSION);
  assert.equal(envelope.schemaVersion, SCHEMA_VERSION);
  assert.equal(envelope.exportedAt, '2026-12-29T13:00:00.000Z');
  assert.equal(envelope.stateSha256, sha256(JSON.stringify(state)));
  assert.equal(envelope.historySha256, sha256(JSON.stringify(history)));
  assert.deepEqual([envelope.state, envelope.history], [state, history]);
  const lines = text.trimEnd().split('\n');
  assert.equal(lines.length, 11);
  assert.equal(lines[2], '  "backupFormat": 2,');
  assert.equal(lines[8], `  "state": ${JSON.stringify(state)},`);
  assert.equal(lines[9], `  "history": ${JSON.stringify(history)}`);
});

test('ida e volta preserva plano, ciclo, histórico e sessão em andamento', async () => {
  const state = fullState();
  assert.ok(activePlan(state).cycle && activePlan(state).cycleStart && state.history.length === 1 && state.activeSession);
  assert.deepEqual(state.history[0].exercises[2].sets.map((set) => set.loadGrams), [42500, null]);
  const restored = await read(await createBackup(state, at(11), digest));
  assert.deepEqual(restored.state, state);
  assert.equal(restored.exportedAt, at(11));
});

test('estado inválido não é exportado', async () => {
  await assert.rejects(createBackup({ ...createEmptyState(), history: 'x' }, at(8), digest), /Estado inválido não foi exportado/);
  await assert.rejects(createBackup(EMPTY_V2, at(8), digest), /Estado inválido não foi exportado/);
});

test('arquivo adulterado: hash divergente no histórico ou no estado', async () => {
  const text = await createBackup(fullState(), at(11), digest);
  for (const [from, to] of [['"done":1,', '"done":7,'], ['"loadGrams":42500', '"loadGrams":52500'], ['"workoutIndex":2', '"workoutIndex":1']]) {
    const tampered = text.replace(from, to);
    assert.notEqual(tampered, text, from);
    assert.match(await rejection(tampered), /SHA-256 falhou/, from);
  }
});

test('arquivo truncado: não é JSON', async () => {
  const text = (await createBackup(fullState(), at(11), digest)).trimEnd();
  for (const cut of [text.length - 1, Math.floor(text.length / 2), 10]) {
    assert.match(await rejection(text.slice(0, cut)), /não é um JSON válido/);
  }
});

test('arquivo que não é JSON nem UTF-8', async () => {
  assert.match(await rejection(readSample()), /não é um JSON válido/);
  await assert.rejects(readBackup(new Uint8Array([0x7b, 0xff, 0x7d]), digest), /não é um JSON válido/);
});

test('JSON que não é backup do KongLift', async () => {
  for (const text of ['[]', 'null', '"texto"', '{}', JSON.stringify({ app: 'outro', state: {} }), EMPTY_RAW]) {
    assert.match(await rejection(text), /não é um backup do KongLift/, text);
  }
});

test('acima do limite de tamanho', async () => {
  assert.equal(MAX_BACKUP_BYTES, 10 * 1024 * 1024);
  assert.match(await rejection(' '.repeat(MAX_BACKUP_BYTES + 1)), /mais de 10 MB/);
});

test('formato de backup desconhecido', async () => {
  const state = createEmptyState();
  assert.match(await rejection(envelopeWith(state, { backupFormat: 3 })), /Formato de backup desconhecido \(3\)/);
  assert.match(await rejection(envelopeWith(state, { backupFormat: undefined })), /Formato de backup desconhecido \(ausente\)/);
});

test('schemaVersion mais novo que o do app é rejeitado mesmo com hash correto', async () => {
  const newer = { ...createEmptyState(), schemaVersion: SCHEMA_VERSION + 1 };
  assert.match(await rejection(envelopeWith(newer)), /esquema de dados 4, mais novo que o deste app \(3\)/);
  assert.match(await rejection(legacyEnvelopeWith(newer)), /esquema de dados 4, mais novo que o deste app \(3\)/);
});

test('schemaVersion do envelope diferente do estado é inconsistente', async () => {
  assert.match(await rejection(envelopeWith(createEmptyState(), { schemaVersion: 2 })), /inconsistente/);
  assert.match(await rejection(legacyEnvelopeWith(EMPTY_V2, { schemaVersion: 1 })), /inconsistente/);
});

test('formato 1 não pode trazer o esquema 3 nem o formato 2 um esquema antigo', async () => {
  assert.match(await rejection(legacyEnvelopeWith(createEmptyState())), /formato 1 não comporta/);
  const v2 = { ...EMPTY_V2 };
  assert.match(
    await rejection(JSON.stringify({ ...JSON.parse(envelopeWith(createEmptyState())), schemaVersion: 2, state: v2, stateSha256: sha256(JSON.stringify(v2)) })),
    /formato 2 exige/,
  );
});

test('backup real exportado pela 1.1.0 (formato 1) é restaurado sem perda', async () => {
  const raw = readCompat('backup_1.1.0.json');
  const original = JSON.parse(raw).state;
  const { state, appVersion, backupFormat } = await read(raw);
  assert.deepEqual([appVersion, backupFormat, state.schemaVersion], ['1.1.0', 1, SCHEMA_VERSION]);
  const plan = activePlan(state);
  assert.deepEqual(
    [plan.sourceHash, plan.title, plan.subtitle, plan.workouts, plan.cycle, plan.cycleStart, plan.cycleStartedAt, plan.parserVersion, plan.importedAt],
    [original.plan.hash, original.plan.title, original.plan.subtitle, original.plan.workouts, original.plan.cycle, original.cycleStart, original.cycleStartedAt, original.plan.parserVersion, original.plan.importedAt],
  );
  assert.deepEqual(
    state.history.map(({ planId, exercises, ...rest }) => [planId, exercises, rest]),
    original.history.map((entry) => [plan.id, null, entry]),
  );
  assert.deepEqual(
    [state.activeSession.workoutIndex, state.activeSession.startedAt, state.activeSession.done, state.activeSession.exercises],
    [original.activeSession.workoutIndex, original.activeSession.startedAt, original.activeSession.done, []],
  );
  const tampered = raw.replace('"done": 7', '"done": 6');
  assert.notEqual(tampered, raw);
  assert.match(await rejection(tampered), /SHA-256 falhou/);
});

test('campos obrigatórios ausentes ou inválidos', async () => {
  const state = createEmptyState();
  for (const [field, value] of [
    ['state', undefined],
    ['state', []],
    ['history', undefined],
    ['history', {}],
    ['stateSha256', 'abc'],
    ['historySha256', undefined],
    ['schemaVersion', 0],
    ['exportedAt', 'ontem'],
    ['appVersion', 1],
  ]) {
    assert.match(await rejection(envelopeWith(state, { [field]: value })), new RegExp(`campo “${field}”`), field);
  }
});

test('estado com hash correto mas esquema inválido é rejeitado pela validação normal', async () => {
  assert.match(await rejection(envelopeWith({ ...createEmptyState(), plans: 'x' })), /conteúdo do backup é inválido: plano/);
  assert.match(await rejection(legacyEnvelopeWith({ ...EMPTY_V2, history: 'x' })), /conteúdo do backup é inválido: .*histórico/);
});

test('fixture de esquema v1 passa pela migração antes da validação', async () => {
  const { state, exportedAt, appVersion } = await read(readBackupV1());
  assert.equal(state.schemaVersion, SCHEMA_VERSION);
  assert.equal(activePlan(state).title, 'Plano antigo v1');
  assert.equal(activePlan(state).parserVersion, 1);
  assert.equal(activePlan(state).cycle, null);
  assert.deepEqual(state.activeSession.done, [0, 2]);
  assert.deepEqual(state.history.map((entry) => entry.cycleWeek), [null, null]);
  assert.equal(exportedAt, Date.UTC(2026, 10, 5, 12, 30));
  assert.equal(appVersion, '1.0.0');
});

test('há conteúdo para exportar só com plano ou histórico', () => {
  assert.equal(hasBackupContent(createEmptyState()), false);
  assert.equal(hasBackupContent(fullState()), true);
});

test('navegador: exporta por download com blob JSON e libera a URL', async () => {
  const { window } = new JSDOM('<body></body>', { url: 'http://localhost/' });
  const created = [];
  const revoked = [];
  const clicks = [];
  window.URL.createObjectURL = (blob) => {
    created.push(blob);
    return 'blob:http://localhost/1';
  };
  window.URL.revokeObjectURL = (url) => revoked.push(url);
  window.document.addEventListener('click', (event) => {
    event.preventDefault();
    clicks.push({ href: event.target.href, download: event.target.download });
  });
  const result = await createBrowserBackupIO(window).exportBackup('konglift-backup-2026-12-29.json', '{"a":1}');
  assert.deepEqual(result, { status: 'downloaded', name: 'konglift-backup-2026-12-29.json' });
  assert.deepEqual(clicks, [{ href: 'blob:http://localhost/1', download: 'konglift-backup-2026-12-29.json' }]);
  assert.equal(created[0].type, 'application/json');
  assert.equal(await created[0].text(), '{"a":1}');
  assert.equal(window.document.querySelector('a'), null);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(revoked, ['blob:http://localhost/1']);
});

const result = (status, extra = {}) => ({ status, name: null, reason: null, emptyFileRemoved: null, existingFileKept: false, ...extra });

function fakeExportBridge(scope) {
  return {
    calls: [],
    readyCalls: 0,
    accept: true,
    ready() {
      this.readyCalls += 1;
    },
    exportBackup(requestId, name, content) {
      this.calls.push({ requestId, name, content });
      return this.accept;
    },
    answer(result) {
      scope.onAndroidBackupResult(result);
    },
  };
}

test('ponte: resultado salvo, cancelado e erro chegam ao JS pelo identificador da requisição', async () => {
  const scope = {};
  const bridge = fakeExportBridge(scope);
  const io = createBridgeBackupIO(bridge, scope);
  const first = io.exportBackup('a.json', 'A');
  const second = io.exportBackup('b.json', 'B');
  assert.deepEqual(bridge.calls.map(({ requestId, name, content }) => [requestId, name, content]), [['1', 'a.json', 'A'], ['2', 'b.json', 'B']]);
  bridge.answer({ requestId: '2', status: 'cancelled' });
  bridge.answer({ requestId: '1', status: 'saved', name: 'meu-backup.json' });
  assert.deepEqual(await first, result('saved', { name: 'meu-backup.json' }));
  assert.deepEqual(await second, result('cancelled'));
  const third = io.exportBackup('c.json', 'C');
  bridge.answer({ requestId: '3', status: 'error', reason: 'write-failed', name: 'c.json', emptyFileRemoved: false });
  assert.deepEqual(await third, result('error', { reason: 'write-failed', name: 'c.json', emptyFileRemoved: false }));
  const fourth = io.exportBackup('d.json', 'D');
  bridge.answer({ requestId: '4', status: 'error', reason: 'write-failed', name: 'd.json', emptyFileRemoved: null, existingFileKept: true });
  assert.deepEqual(await fourth, result('error', { reason: 'write-failed', name: 'd.json', existingFileKept: true }));
});

test('ponte: recusa, exceção, status desconhecido e resposta sem requisição pendente', async () => {
  const scope = {};
  const bridge = fakeExportBridge(scope);
  const io = createBridgeBackupIO(bridge, scope);
  bridge.accept = false;
  assert.deepEqual(await io.exportBackup('a.json', 'A'), result('error'));
  bridge.exportBackup = () => {
    throw new Error('ponte indisponível');
  };
  assert.deepEqual(await io.exportBackup('b.json', 'B'), result('error'));
  bridge.exportBackup = () => true;
  const pending = io.exportBackup('c.json', 'C');
  bridge.answer({ requestId: '99', status: 'saved' });
  bridge.answer(null);
  bridge.answer({ requestId: '3', status: 'talvez' });
  assert.deepEqual(await pending, result('error'));
});

test('ponte: resultado sem requisição vai para o tratador registrado, que sinaliza ready à ponte', () => {
  const scope = {};
  const bridge = fakeExportBridge(scope);
  const io = createBridgeBackupIO(bridge, scope);
  bridge.answer({ requestId: null, status: 'error', reason: 'interrupted', name: 'x.json', emptyFileRemoved: true });
  const received = [];
  io.onUnrequestedResult((value) => received.push(value));
  assert.equal(bridge.readyCalls, 1);
  bridge.answer({ requestId: null, status: 'error', reason: 'interrupted', name: 'x.json', emptyFileRemoved: true });
  assert.deepEqual(received, [result('error', { reason: 'interrupted', name: 'x.json', emptyFileRemoved: true })]);
  bridge.ready = () => {
    throw new Error('ponte antiga');
  };
  assert.doesNotThrow(() => io.onUnrequestedResult(() => {}));
});

test('seleção do adaptador de exportação: ponte quando window.AndroidBackup existe', async () => {
  const scope = {};
  scope.AndroidBackup = fakeExportBridge(scope);
  const io = selectBackupIO(scope);
  const pending = io.exportBackup('a.json', 'A');
  assert.equal(typeof scope.onAndroidBackupResult, 'function');
  scope.onAndroidBackupResult({ requestId: '1', status: 'saved' });
  assert.equal((await pending).status, 'saved');
  const { window } = new JSDOM('', { url: 'http://localhost/' });
  assert.equal(window.onAndroidBackupResult, undefined);
  selectBackupIO(window);
  assert.equal(window.onAndroidBackupResult, undefined);
});

const freshLocalStorage = () => new JSDOM('', { url: 'http://localhost/' }).window.localStorage;
const safetyKeys = (localStorage) =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith(SAFETY_COPY_KEY_PREFIX))
    .sort();

test('substituir tudo guarda cópia do estado atual antes de gravar o novo', () => {
  const localStorage = freshLocalStorage();
  const storage = createStorage({ backend: createLocalStorageBackend(localStorage) });
  storage.load();
  storage.save(fullState());
  const before = localStorage.getItem(STORAGE_KEY);
  const copy = storage.replaceAll(createEmptyState(), 1000);
  assert.equal(copy, `${SAFETY_COPY_KEY_PREFIX}1000`);
  assert.equal(localStorage.getItem(copy), before);
  assert.deepEqual(loadedState(createLocalStorageBackend(localStorage)), createEmptyState());
  assert.deepEqual(storage.loadLatestSafetyCopy().state, fullState());
});

test('mantém só as três cópias mais recentes; com relógio voltando, a nova cópia continua sendo a mais recente', () => {
  const localStorage = freshLocalStorage();
  const storage = createStorage({ backend: createLocalStorageBackend(localStorage) });
  storage.load();
  storage.save(createEmptyState());
  for (const stamp of [100, 200, 300, 400]) storage.replaceAll(createEmptyState(), stamp);
  assert.deepEqual(safetyKeys(localStorage), [200, 300, 400].map((stamp) => `${SAFETY_COPY_KEY_PREFIX}${stamp}`));
  assert.equal(storage.replaceAll(createEmptyState(), 50), `${SAFETY_COPY_KEY_PREFIX}401`);
  assert.deepEqual(safetyKeys(localStorage), [300, 400, 401].map((stamp) => `${SAFETY_COPY_KEY_PREFIX}${stamp}`));
  assert.equal(storage.latestSafetyCopy().timestamp, 401);
});

function failingWriteBackend(localStorage) {
  const backend = createLocalStorageBackend(localStorage);
  return {
    ...backend,
    failWrites: false,
    write(raw) {
      if (this.failWrites) throw new StorageWriteError('Não foi possível gravar os dados no aparelho.');
      backend.write(raw);
    },
  };
}

test('falha de gravação não elimina cópia anterior e descarta só a cópia recém-criada', () => {
  const localStorage = freshLocalStorage();
  const backend = failingWriteBackend(localStorage);
  const storage = createStorage({ backend });
  storage.load();
  storage.save(createEmptyState());
  for (const stamp of [100, 200, 300]) storage.replaceAll(createEmptyState(), stamp);
  const withoutHistories = () => Object.fromEntries(Object.entries(localStorage).filter(([key]) => !key.startsWith('konglift.history.')));
  const before = withoutHistories();
  backend.failWrites = true;
  assert.throws(() => storage.replaceAll(fullState(), 400), StorageWriteError);
  assert.deepEqual(withoutHistories(), before);
  backend.failWrites = false;
  storage.replaceAll(fullState(), 500);
  assert.deepEqual(safetyKeys(localStorage), [200, 300, 500].map((stamp) => `${SAFETY_COPY_KEY_PREFIX}${stamp}`));
  assert.deepEqual(
    Object.keys(localStorage).filter((key) => key.startsWith('konglift.history.')),
    [`konglift.${JSON.parse(localStorage.getItem(STORAGE_KEY)).historyFile}`],
    'histórico órfão da tentativa falha foi recolhido',
  );
});

test('descarte das excedentes acontece só depois da gravação do novo estado', () => {
  const localStorage = freshLocalStorage();
  const backend = createLocalStorageBackend(localStorage);
  const order = [];
  const storage = createStorage({
    backend: {
      ...backend,
      saveSafetyCopy: (stamp) => (order.push('copy'), backend.saveSafetyCopy(stamp)),
      writeHistory: (name, raw) => (order.push('history'), backend.writeHistory(name, raw)),
      write: (raw) => (order.push('write'), backend.write(raw)),
      pruneSafetyCopies: () => (order.push('prune'), backend.pruneSafetyCopies()),
      collectGarbage: () => (order.push('gc'), backend.collectGarbage()),
    },
  });
  storage.load();
  storage.save(createEmptyState());
  order.length = 0;
  storage.replaceAll(fullState(), 1);
  assert.deepEqual(order, ['copy', 'history', 'write', 'prune', 'gc']);
});

test('falha no descarte das excedentes não desfaz a substituição', () => {
  const localStorage = freshLocalStorage();
  const backend = createLocalStorageBackend(localStorage);
  const storage = createStorage({
    backend: {
      ...backend,
      pruneSafetyCopies() {
        throw new Error('disco');
      },
    },
  });
  storage.load();
  storage.save(createEmptyState());
  assert.equal(storage.replaceAll(fullState(), 1), `${SAFETY_COPY_KEY_PREFIX}1`);
  assert.deepEqual(loadedState(backend), fullState());
});

test('cópia mais recente: ausente, presente e ignorando chaves estranhas', () => {
  const localStorage = freshLocalStorage();
  const storage = createStorage({ backend: createLocalStorageBackend(localStorage) });
  assert.equal(storage.latestSafetyCopy(), null);
  localStorage.setItem(`${SAFETY_COPY_KEY_PREFIX}abc`, 'x');
  localStorage.setItem(`${SAFETY_COPY_KEY_PREFIX}10`, 'dez');
  localStorage.setItem(`${SAFETY_COPY_KEY_PREFIX}9`, 'nove');
  assert.deepEqual(storage.latestSafetyCopy(), { name: `${SAFETY_COPY_KEY_PREFIX}10`, timestamp: 10, raw: 'dez' });
});

test('ponte: leitura da cópia mais recente e envelopes malformados', () => {
  const bridge = createFakeBridge({ content: EMPTY_RAW });
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  storage.load();
  assert.equal(storage.latestSafetyCopy(), null);
  storage.replaceAll(fullState(), 5);
  assert.deepEqual(storage.latestSafetyCopy(), {
    name: 'state.pre-restore.5.json',
    timestamp: 5,
    raw: EMPTY_RAW,
  });
  for (const response of ['', 'null', '{}', '{"error":"IOException"}', '{"found":true,"name":"a","timestamp":"1","content":""}']) {
    const broken = createStorage({ backend: createBridgeBackend({ loadLatestSafetyCopy: () => response }) });
    assert.throws(() => broken.latestSafetyCopy(), StorageUnavailableError, response);
  }
});

test('ponte: falha de gravação descarta só a cópia recém-criada', () => {
  const bridge = createFakeBridge({ content: EMPTY_RAW });
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  storage.load();
  storage.replaceAll(fullState(), 1);
  const copiesBefore = [...bridge.safetyCopies];
  const contentBefore = bridge.content;
  bridge.save = () => false;
  assert.throws(() => storage.replaceAll(createEmptyState(), 2), StorageWriteError);
  assert.deepEqual([...bridge.safetyCopies], copiesBefore);
  assert.equal(bridge.content, contentBefore);
});

test('cópia de segurança passa pela migração e pela validação de esquema', () => {
  const localStorage = freshLocalStorage();
  const storage = createStorage({ backend: createLocalStorageBackend(localStorage) });
  const v1 = JSON.stringify({ schemaVersion: 1, plan: null, activeSession: null, history: [] });
  localStorage.setItem(`${SAFETY_COPY_KEY_PREFIX}1`, v1);
  assert.deepEqual(storage.loadLatestSafetyCopy().state, createEmptyState());
  localStorage.setItem(`${SAFETY_COPY_KEY_PREFIX}2`, '{"schemaVersion":');
  assert.throws(() => storage.loadLatestSafetyCopy(), /cópia de segurança é inválida: o conteúdo salvo não é JSON válido/);
  localStorage.setItem(`${SAFETY_COPY_KEY_PREFIX}3`, EMPTY_RAW.replace('"plans":[]', '"plans":"x"'));
  assert.throws(() => storage.loadLatestSafetyCopy(), /cópia de segurança é inválida: plano/);
});

test('sem estado atual não há cópia a guardar', () => {
  const localStorage = freshLocalStorage();
  const storage = createStorage({ backend: createLocalStorageBackend(localStorage) });
  storage.load();
  assert.equal(storage.replaceAll(createEmptyState(), 1), null);
  assert.deepEqual(safetyKeys(localStorage), []);
  assert.ok(localStorage.getItem(STORAGE_KEY));
});

test('substituir tudo: bloqueado sem carga válida e estado inválido não toca em nada', () => {
  const localStorage = freshLocalStorage();
  localStorage.setItem(STORAGE_KEY, 'lixo');
  const blocked = createStorage({ backend: createLocalStorageBackend(localStorage) });
  blocked.load();
  assert.throws(() => blocked.replaceAll(createEmptyState(), 1), StorageBlockedError);
  assert.deepEqual(safetyKeys(localStorage), []);

  const clean = freshLocalStorage();
  const storage = createStorage({ backend: createLocalStorageBackend(clean) });
  storage.load();
  storage.save(createEmptyState());
  assert.throws(() => storage.replaceAll({ schemaVersion: 2 }, 1), /Estado inválido/);
  assert.deepEqual(safetyKeys(clean), []);
});

test('ponte: cópia de segurança e falhas', () => {
  const bridge = createFakeBridge({ content: EMPTY_RAW });
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  storage.load();
  assert.equal(storage.replaceAll(fullState(), 7), 'state.pre-restore.7.json');
  assert.equal(bridge.safetyCopies.get('state.pre-restore.7.json'), EMPTY_RAW);
  assert.deepEqual(loadedState(createBridgeBackend(bridge)), fullState());

  const before = bridge.content;
  bridge.failSaves = true;
  assert.throws(() => storage.replaceAll(createEmptyState(), 8), StorageWriteError);
  assert.equal(bridge.content, before);

  const empty = createFakeBridge();
  const fresh = createStorage({ backend: createBridgeBackend(empty) });
  fresh.load();
  assert.equal(fresh.replaceAll(createEmptyState(), 9), null);
  assert.equal(empty.safetyCopies.size, 0);
});

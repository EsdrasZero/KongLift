import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  createStorage,
  createLocalStorageBackend,
  createBridgeBackend,
  selectBackend,
  STORAGE_KEY,
  BACKUP_KEY_PREFIX,
  PRE_V3_COPY_KEY,
  MAX_HISTORY_BYTES,
  MAX_STATE_BYTES,
  StorageBlockedError,
  StorageWriteError,
  StorageUnavailableError,
  StorageLimitError,
} from '../app/src/main/assets/storage.js';
import { parsePlan } from '../app/src/main/assets/parser.js';
import {
  createEmptyState,
  finishActiveSession,
  recordSet,
  replacePlan,
  toggleExercise,
} from '../app/src/main/assets/state.js';
import { createFakeBridge, readSample } from './helpers.js';

const { DOMParser } = new JSDOM('').window;
const samplePlan = parsePlan(readSample(), DOMParser);
const freshLocalStorage = () => new JSDOM('', { url: 'http://localhost/' }).window.localStorage;
const clockAt = (start = 1_000_000) => {
  let current = start;
  return { now: () => current, advance: (ms = 1000) => (current += ms) };
};
const storageOver = (localStorage, clock = clockAt()) =>
  createStorage({ backend: createLocalStorageBackend(localStorage), now: clock.now });
const historyKeys = (localStorage) =>
  Object.keys(localStorage).filter((key) => /^konglift\.history\.\d+\.json$/.test(key)).sort();
const EMPTY_RAW = JSON.stringify({ schemaVersion: 3, historyFile: null, historySessions: 0, plans: [], activePlanId: null, activeSession: null });

function withSessions(count, start = 10_000) {
  let state = replacePlan(createEmptyState(), samplePlan, 'hash-a', start);
  for (let i = 0; i < count; i += 1) {
    const at = start + (i + 1) * 3_600_000;
    state = recordSet(state, 0, 0, { loadGrams: 40000 + i * 500, reps: 8 }, 3, at);
    state = toggleExercise(state, 0, 1, at + 1000);
    state = finishActiveSession(state, at + 2000);
  }
  return state;
}

function instrumented(backend, failAt = new Set()) {
  const calls = [];
  const wrap = (name) => (...args) => {
    calls.push(name);
    if (failAt.has(name)) throw new StorageWriteError(`falha simulada em ${name}`);
    return backend[name](...args);
  };
  return {
    calls,
    failAt,
    backend: Object.fromEntries(Object.keys(backend).map((name) => [name, wrap(name)])),
  };
}

test('armazenamento vazio carrega como "empty" e permite gravar no esquema 3', () => {
  const localStorage = freshLocalStorage();
  const storage = storageOver(localStorage);
  assert.deepEqual(storage.load(), { status: 'empty' });
  storage.save(createEmptyState());
  assert.equal(localStorage.getItem(STORAGE_KEY), EMPTY_RAW);
  assert.deepEqual(historyKeys(localStorage), []);
});

test('ida e volta preserva plano, sessão em andamento e histórico com cargas', () => {
  const localStorage = freshLocalStorage();
  const first = storageOver(localStorage);
  first.load();
  const state = recordSet(withSessions(3), 1, 2, { loadGrams: null, reps: 12 }, 3, 99_000_000);
  first.save(state);
  const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY));
  assert.equal(persisted.history, undefined);
  assert.deepEqual([persisted.historySessions, historyKeys(localStorage)], [3, [`konglift.${persisted.historyFile}`]]);
  const loaded = storageOver(localStorage).load();
  assert.deepEqual(loaded, { status: 'ok', state, migratedFrom: null });
});

test('marcar ou registrar série sem finalizar não regrava o histórico', () => {
  const localStorage = freshLocalStorage();
  const probe = instrumented(createLocalStorageBackend(localStorage));
  const storage = createStorage({ backend: probe.backend, now: clockAt().now });
  storage.load();
  let state = withSessions(2);
  storage.save(state);
  assert.equal(probe.calls.filter((name) => name === 'writeHistory').length, 1);
  state = toggleExercise(state, 2, 0, 50_000_000);
  storage.save(state);
  state = recordSet(state, 2, 1, { loadGrams: 20000, reps: 10 }, 3, 50_000_100);
  storage.save(state);
  assert.equal(probe.calls.filter((name) => name === 'writeHistory').length, 1);
  state = finishActiveSession(state, 50_000_200);
  storage.save(state);
  assert.equal(probe.calls.filter((name) => name === 'writeHistory').length, 2);
  assert.equal(historyKeys(localStorage).length, 1, 'arquivo anterior descartado após a troca');
  assert.equal(storageOver(localStorage).load().state.history.length, 3);
});

test('gravar antes de carregar é bloqueado', () => {
  assert.throws(() => storageOver(freshLocalStorage()).save(createEmptyState()), StorageBlockedError);
});

for (const [description, raw, reason] of [
  ['JSON inválido', '{"schemaVersion":1,', /não é JSON válido/],
  ['schemaVersion desconhecido', JSON.stringify({ ...JSON.parse(EMPTY_RAW), schemaVersion: 4 }), /schemaVersion desconhecido \(4\)/],
  ['formato inválido', JSON.stringify({ ...JSON.parse(EMPTY_RAW), plans: 'x' }), /plano/],
  ['ponteiro de histórico inválido', JSON.stringify({ ...JSON.parse(EMPTY_RAW), historyFile: '../x.json', historySessions: 1 }), /referência/],
  ['arquivo de histórico ausente', JSON.stringify({ ...JSON.parse(EMPTY_RAW), historyFile: 'history.5.json', historySessions: 1 }), /ausente/],
  ['v2 inválido', JSON.stringify({ schemaVersion: 2, plan: null, activeSession: null, history: 'x', cycleStart: null, cycleStartedAt: null }), /histórico/],
]) {
  test(`${description}: não sobrescreve e preserva o dado bruto`, () => {
    const localStorage = freshLocalStorage();
    localStorage.setItem(STORAGE_KEY, raw);
    const storage = storageOver(localStorage);
    const result = storage.load();
    assert.equal(result.status, 'corrupted');
    assert.match(result.reason, reason);
    assert.equal(result.raw, raw);
    assert.throws(() => storage.save(createEmptyState()), StorageBlockedError);
    assert.equal(localStorage.getItem(STORAGE_KEY), raw);
  });
}

test('histórico com contagem divergente do ponteiro é corrompido e nada é apagado', () => {
  const localStorage = freshLocalStorage();
  const storage = storageOver(localStorage);
  storage.load();
  storage.save(withSessions(2));
  const pointer = JSON.parse(localStorage.getItem(STORAGE_KEY));
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...pointer, historySessions: 3 }));
  const before = { ...localStorage };
  assert.match(storageOver(localStorage).load().reason, /não confere/);
  assert.deepEqual({ ...localStorage }, before);
});

test('guardar cópia de dado corrompido move estado e arquivos de histórico para fora da coleta', () => {
  const localStorage = freshLocalStorage();
  const healthy = storageOver(localStorage);
  healthy.load();
  healthy.save(withSessions(2));
  const pointer = JSON.parse(localStorage.getItem(STORAGE_KEY));
  const historyRaw = localStorage.getItem(`konglift.${pointer.historyFile}`);
  localStorage.setItem(STORAGE_KEY, `${localStorage.getItem(STORAGE_KEY)}lixo`);
  const storage = storageOver(localStorage);
  assert.equal(storage.load().status, 'corrupted');
  const backupKey = storage.archiveCorrupted(1234);
  assert.equal(backupKey, `${BACKUP_KEY_PREFIX}1234`);
  assert.match(localStorage.getItem(backupKey), /lixo$/);
  assert.equal(localStorage.getItem(`${backupKey}.${pointer.historyFile}`), historyRaw);
  assert.deepEqual([localStorage.getItem(STORAGE_KEY), historyKeys(localStorage)], [null, []]);
  storage.save(withSessions(1));
  assert.equal(localStorage.getItem(`${backupKey}.${pointer.historyFile}`), historyRaw, 'coleta não toca nos arquivados');
  assert.equal(storageOver(localStorage).load().status, 'ok');
});

test('estado inválido não é gravado', () => {
  const localStorage = freshLocalStorage();
  const storage = storageOver(localStorage);
  storage.load();
  assert.throws(() => storage.save({ schemaVersion: 1 }), /Estado inválido/);
  assert.equal(localStorage.getItem(STORAGE_KEY), null);
});

test('seleção de adaptador: ponte quando window.AndroidStorage existe, localStorage caso contrário', () => {
  const bridge = createFakeBridge();
  const viaBridge = createStorage({ backend: selectBackend({ AndroidStorage: bridge, localStorage: freshLocalStorage() }) });
  viaBridge.load();
  viaBridge.save(createEmptyState());
  assert.equal(bridge.content, EMPTY_RAW);

  const localStorage = freshLocalStorage();
  const viaLocal = createStorage({ backend: selectBackend({ localStorage }) });
  viaLocal.load();
  viaLocal.save(createEmptyState());
  assert.equal(localStorage.getItem(STORAGE_KEY), EMPTY_RAW);
});

test('ponte: ida e volta com arquivo de histórico separado', () => {
  const bridge = createFakeBridge();
  const storage = createStorage({ backend: createBridgeBackend(bridge), now: clockAt().now });
  assert.deepEqual(storage.load(), { status: 'empty' });
  const state = withSessions(2);
  storage.save(state);
  assert.deepEqual([...bridge.histories.keys()], [JSON.parse(bridge.content).historyFile]);
  assert.deepEqual(createStorage({ backend: createBridgeBackend(bridge) }).load(), { status: 'ok', state, migratedFrom: null });
});

test('ponte: save retornando false vira StorageWriteError e mantém o conteúdo anterior', () => {
  const bridge = createFakeBridge({ content: EMPTY_RAW });
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  storage.load();
  bridge.failSaves = true;
  assert.throws(() => storage.save(withSessions(1)), StorageWriteError);
  assert.deepEqual([bridge.content, bridge.histories.size], [EMPTY_RAW, 0]);
});

test('ponte: falha de leitura do estado ou do histórico não é tratada como vazio e bloqueia gravação', () => {
  const bridge = createFakeBridge({ content: 'qualquer', failLoad: true });
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  assert.throws(() => storage.load(), StorageUnavailableError);
  assert.throws(() => storage.save(createEmptyState()), StorageBlockedError);
  assert.equal(bridge.content, 'qualquer');

  const healthy = createFakeBridge();
  const writer = createStorage({ backend: createBridgeBackend(healthy) });
  writer.load();
  writer.save(withSessions(1));
  const reader = createStorage({ backend: { ...createBridgeBackend(healthy), readHistory: () => createBridgeBackend({ loadHistory: () => '{"error":"IOException"}' }).readHistory('history.1.json') } });
  assert.throws(() => reader.load(), StorageUnavailableError);
  assert.throws(() => reader.save(createEmptyState()), StorageBlockedError);
});

test('ponte: envelope malformado é falha de leitura', () => {
  for (const response of ['', 'null', '{}', '{"found":true}', '{"found":"sim"}']) {
    const storage = createStorage({ backend: createBridgeBackend({ load: () => response }) });
    assert.throws(() => storage.load(), StorageUnavailableError, response);
  }
});

test('ponte: guardar cópia de dado corrompido leva os arquivos de histórico junto', () => {
  const bridge = createFakeBridge();
  const writer = createStorage({ backend: createBridgeBackend(bridge), now: () => 500 });
  writer.load();
  writer.save(withSessions(1));
  bridge.content = '{"schemaVersion":9}';
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  assert.equal(storage.load().status, 'corrupted');
  assert.equal(storage.archiveCorrupted(77), 'state.backup.77.json');
  assert.equal(bridge.backups.get('state.backup.77.json'), '{"schemaVersion":9}');
  assert.ok(bridge.backups.has('state.backup.77.history.500.json'));
  assert.deepEqual([bridge.content, bridge.histories.size], [null, 0]);
  storage.save(createEmptyState());
});

test('ponte: falha ao guardar cópia mantém gravação bloqueada', () => {
  const bridge = createFakeBridge({ content: 'lixo' });
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  storage.load();
  bridge.failSaves = true;
  assert.throws(() => storage.archiveCorrupted(1), StorageWriteError);
  assert.throws(() => storage.save(createEmptyState()), StorageBlockedError);
  assert.equal(bridge.content, 'lixo');
});

test('estado v1 é migrado para v3 na leitura e só é regravado no próximo save, com cópia pré-v3', () => {
  const localStorage = freshLocalStorage();
  const v1 = JSON.stringify({ schemaVersion: 1, plan: null, activeSession: null, history: [] });
  localStorage.setItem(STORAGE_KEY, v1);
  const storage = storageOver(localStorage);
  const loaded = storage.load();
  assert.deepEqual(loaded, { status: 'ok', state: createEmptyState(), migratedFrom: 1 });
  assert.equal(localStorage.getItem(STORAGE_KEY), v1);
  assert.equal(localStorage.getItem(PRE_V3_COPY_KEY), null);
  storage.save(loaded.state);
  assert.equal(JSON.parse(localStorage.getItem(STORAGE_KEY)).schemaVersion, 3);
  assert.equal(localStorage.getItem(PRE_V3_COPY_KEY), v1);
});

test('cópia pré-v3 fica fora da rotação e nunca é sobrescrita', () => {
  const localStorage = freshLocalStorage();
  const v2 = JSON.stringify({ schemaVersion: 2, plan: null, activeSession: null, history: [], cycleStart: null, cycleStartedAt: null });
  localStorage.setItem(STORAGE_KEY, v2);
  const clock = clockAt();
  const storage = storageOver(localStorage, clock);
  const { state } = storage.load();
  storage.save(state);
  for (let i = 0; i < 5; i += 1) {
    clock.advance();
    storage.replaceAll(withSessions(i + 1, 20_000 + i), clock.now());
  }
  assert.equal(localStorage.getItem(PRE_V3_COPY_KEY), v2);
  localStorage.setItem(STORAGE_KEY, v2);
  const again = storageOver(localStorage, clock);
  again.save(again.load().state);
  assert.equal(localStorage.getItem(PRE_V3_COPY_KEY), v2);
  assert.equal(Object.keys(localStorage).filter((key) => key.startsWith('konglift.pre-restore.')).length, 3);
});

test('falha ao guardar a cópia pré-v3 impede a primeira gravação v3', () => {
  const localStorage = freshLocalStorage();
  const v2 = JSON.stringify({ schemaVersion: 2, plan: null, activeSession: null, history: [], cycleStart: null, cycleStartedAt: null });
  localStorage.setItem(STORAGE_KEY, v2);
  const probe = instrumented(createLocalStorageBackend(localStorage), new Set(['savePreV3Copy']));
  const storage = createStorage({ backend: probe.backend, now: clockAt().now });
  const { state } = storage.load();
  assert.throws(() => storage.save(state), StorageWriteError);
  assert.equal(localStorage.getItem(STORAGE_KEY), v2);
  probe.failAt.clear();
  storage.save(state);
  assert.equal(localStorage.getItem(PRE_V3_COPY_KEY), v2);
});

for (const point of ['saveSafetyCopy', 'writeHistory', 'write']) {
  test(`falha em ${point} durante a troca: estado e histórico anteriores continuam íntegros`, () => {
    const localStorage = freshLocalStorage();
    const clock = clockAt();
    const setup = storageOver(localStorage, clock);
    setup.load();
    const before = withSessions(2);
    setup.save(before);
    const snapshot = { ...localStorage };
    const probe = instrumented(createLocalStorageBackend(localStorage), new Set([point]));
    const storage = createStorage({ backend: probe.backend, now: clock.now });
    storage.load();
    clock.advance();
    assert.throws(() => storage.replaceAll(withSessions(4, 70_000), clock.now()), StorageWriteError);
    assert.deepEqual(storageOver(localStorage, clock).load().state, before);
    assert.equal(localStorage.getItem(STORAGE_KEY), snapshot[STORAGE_KEY]);
    assert.deepEqual(
      Object.keys(localStorage).filter((key) => key.startsWith('konglift.pre-restore.')),
      [],
      'cópia nova descartada',
    );
    probe.failAt.clear();
    clock.advance();
    const after = withSessions(4, 70_000);
    storage.replaceAll(after, clock.now());
    assert.deepEqual(storageOver(localStorage, clock).load().state, after);
    const pointer = JSON.parse(localStorage.getItem(STORAGE_KEY));
    const copy = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.startsWith('konglift.pre-restore.'))));
    assert.deepEqual(historyKeys(localStorage), [`konglift.${copy.historyFile}`, `konglift.${pointer.historyFile}`].sort(), 'órfão coletado; cópia de segurança mantém o seu');
  });
}

test('queda depois de gravar o histórico novo e antes do estado: a leitura usa o par anterior e o órfão é coletado', () => {
  const localStorage = freshLocalStorage();
  const clock = clockAt();
  const setup = storageOver(localStorage, clock);
  setup.load();
  const before = withSessions(1);
  setup.save(before);
  const probe = instrumented(createLocalStorageBackend(localStorage), new Set(['write']));
  const crashing = createStorage({ backend: probe.backend, now: clock.now });
  crashing.load();
  clock.advance();
  assert.throws(() => crashing.save(withSessions(2)));
  assert.equal(historyKeys(localStorage).length, 2);
  const restarted = storageOver(localStorage, clock);
  assert.deepEqual(restarted.load().state, before);
  assert.equal(historyKeys(localStorage).length, 1, 'a carga recolhe o órfão');
});

test('queda depois de gravar o estado e antes da coleta: nada se perde e a próxima gravação limpa', () => {
  const localStorage = freshLocalStorage();
  const clock = clockAt();
  const probe = instrumented(createLocalStorageBackend(localStorage), new Set(['collectGarbage']));
  const storage = createStorage({ backend: probe.backend, now: clock.now });
  storage.load();
  storage.save(withSessions(1));
  clock.advance();
  const after = withSessions(2);
  storage.save(after);
  assert.equal(historyKeys(localStorage).length, 2);
  assert.deepEqual(storageOver(localStorage, clock).load().state, after);
  assert.equal(historyKeys(localStorage).length, 1);
});

test('nome de histórico já ocupado (relógio voltou) usa o nome seguinte', () => {
  const localStorage = freshLocalStorage();
  const clock = clockAt(5_000_000);
  const storage = storageOver(localStorage, clock);
  storage.load();
  localStorage.setItem('konglift.history.5000000.json', 'órfão');
  storage.save(withSessions(1));
  assert.equal(JSON.parse(localStorage.getItem(STORAGE_KEY)).historyFile, 'history.5000001.json');
  assert.equal(storageOver(localStorage, clock).load().status, 'ok');
});

test('coleta nunca apaga histórico referenciado por cópia de segurança e aborta sem estado', () => {
  const localStorage = freshLocalStorage();
  const clock = clockAt();
  const storage = storageOver(localStorage, clock);
  storage.load();
  storage.save(withSessions(2));
  const first = JSON.parse(localStorage.getItem(STORAGE_KEY)).historyFile;
  clock.advance();
  storage.replaceAll(withSessions(3, 30_000), clock.now());
  assert.ok(localStorage.getItem(`konglift.${first}`), 'referenciado pela cópia');
  const backend = createLocalStorageBackend(localStorage);
  localStorage.removeItem(STORAGE_KEY);
  backend.collectGarbage();
  assert.equal(historyKeys(localStorage).length, 2);
});

test('desfazer restauração: cópia v3 traz o histórico do arquivo que ela referencia', () => {
  const localStorage = freshLocalStorage();
  const clock = clockAt();
  const storage = storageOver(localStorage, clock);
  storage.load();
  const original = withSessions(2);
  storage.save(original);
  clock.advance();
  const restored = withSessions(5, 40_000);
  storage.replaceAll(restored, clock.now());
  const copy = storage.loadLatestSafetyCopy();
  assert.deepEqual(copy.state, original);
  clock.advance();
  storage.replaceAll(copy.state, clock.now());
  assert.deepEqual(storageOver(localStorage, clock).load().state, original);
  assert.deepEqual(storage.loadLatestSafetyCopy().state, restored, 'desfazer é reversível');
});

test('desfazer: cópia em esquema v2 é migrada; cópia com histórico ausente é recusada', () => {
  const localStorage = freshLocalStorage();
  const v2 = JSON.stringify({ schemaVersion: 2, plan: null, activeSession: null, history: [], cycleStart: null, cycleStartedAt: null });
  localStorage.setItem('konglift.pre-restore.10', v2);
  const storage = storageOver(localStorage);
  storage.load();
  assert.deepEqual(storage.loadLatestSafetyCopy(), { state: createEmptyState(), timestamp: 10, name: 'konglift.pre-restore.10' });
  localStorage.setItem('konglift.pre-restore.11', JSON.stringify({ ...JSON.parse(EMPTY_RAW), historyFile: 'history.9.json', historySessions: 1 }));
  assert.throws(() => storage.loadLatestSafetyCopy(), /ausente/);
});

test('limite do histórico bloqueia a gravação sem perder o estado em memória nem o persistido', () => {
  const localStorage = freshLocalStorage();
  const storage = storageOver(localStorage);
  storage.load();
  const base = withSessions(1);
  storage.save(base);
  const snapshot = { ...localStorage };
  const filler = 'x'.repeat(4000);
  const bloated = {
    ...base,
    history: Array.from({ length: Math.ceil(MAX_HISTORY_BYTES / 4000) + 1 }, () => ({ ...base.history[0], workoutName: filler })),
  };
  assert.throws(() => storage.save(bloated), StorageLimitError);
  assert.deepEqual({ ...localStorage }, snapshot);
  storage.save(toggleExercise(base, 1, 0, 90_000_000));
  assert.equal(storageOver(localStorage).load().state.activeSession.workoutIndex, 1);
});

test('limite do estado bloqueia a gravação; uso avisa a partir de 80%', () => {
  const localStorage = freshLocalStorage();
  const storage = storageOver(localStorage);
  storage.load();
  const base = withSessions(1);
  storage.save(base);
  assert.equal(storage.usage().nearLimit, false);
  const withTitle = (size) => ({ ...base, plans: [{ ...base.plans[0], subtitle: 'y'.repeat(size) }] });
  assert.throws(() => storage.save(withTitle(MAX_STATE_BYTES)), StorageLimitError);
  storage.save(withTitle(Math.ceil(MAX_STATE_BYTES * 0.81)));
  const usage = storage.usage();
  assert.equal(usage.nearLimit, true);
  assert.ok(usage.stateBytes > MAX_STATE_BYTES * 0.8 && usage.stateBytes < MAX_STATE_BYTES);
  assert.equal(storageOver(localStorage).load().status, 'ok');
});

test('dimensionamento: cinco anos de treino com cargas cabem com folga nos limites', () => {
  let state = replacePlan(createEmptyState(), samplePlan, 'hash-a', 0);
  const sessions = [];
  for (let day = 0; day < 5 * 52 * 4; day += 1) {
    const workoutIndex = day % samplePlan.workouts.length;
    let session = state;
    const at = day * 86_400_000;
    samplePlan.workouts[workoutIndex].exercises.forEach((_, position) => {
      for (let set = 0; set < 4; set += 1) session = recordSet(session, workoutIndex, position, { loadGrams: 102500, reps: 12 }, 4, at + position * 1000 + set);
    });
    sessions.push(finishActiveSession(session, at + 3_600_000).history.at(-1));
  }
  state = { ...state, history: sessions };
  const historyBytes = new TextEncoder().encode(JSON.stringify({ schemaVersion: 3, sessions })).length;
  assert.ok(historyBytes < MAX_HISTORY_BYTES * 0.8, `${historyBytes} bytes`);
  const localStorage = freshLocalStorage();
  const storage = storageOver(localStorage);
  storage.load();
  storage.save(state);
  assert.equal(storage.usage().nearLimit, false);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { JSDOM } from 'jsdom';
import {
  createStorage,
  createLocalStorageBackend,
  createBridgeBackend,
  STORAGE_KEY,
  PRE_V3_COPY_KEY,
} from '../app/src/main/assets/storage.js';
import { readBackup } from '../app/src/main/assets/backup.js';
import { SCHEMA_VERSION, activePlan, findSchemaProblem } from '../app/src/main/assets/state.js';
import { createFakeBridge, readBackupV1 } from './helpers.js';

const COMPAT_DIR = new URL('./fixtures/compat/', import.meta.url);
const STATE_FIXTURES = ['estado_1.0.0.json', 'estado_1.1.0.json'];
const BACKUP_FIXTURES = ['backup_1.1.0.json'];
const SCHEMA3_FIXTURES = [{ state: 'estado_1.2.0.json', history: 'historico_1.2.0.json', backup: 'backup_1.2.0.json' }];
const readCompat = (name) => readFileSync(new URL(name, COMPAT_DIR), 'utf8');
const freshLocalStorage = () => new JSDOM('', { url: 'http://localhost/' }).window.localStorage;
const digest = (bytes) => webcrypto.subtle.digest('SHA-256', bytes);

function assertNoLoss(legacy, model) {
  assert.equal(findSchemaProblem(model), null);
  assert.equal(model.schemaVersion, SCHEMA_VERSION);
  const plan = activePlan(model);
  if (legacy.plan === null) {
    assert.deepEqual([model.plans, model.activePlanId], [[], null]);
  } else {
    assert.equal(model.plans.length, 1);
    assert.deepEqual(
      {
        hash: plan.sourceHash,
        importedAt: plan.importedAt,
        parserVersion: plan.parserVersion,
        title: plan.title,
        subtitle: plan.subtitle,
        workouts: plan.workouts,
        cycle: plan.cycle,
      },
      { cycle: null, parserVersion: 1, ...legacy.plan },
    );
    assert.deepEqual([plan.cycleStart, plan.cycleStartedAt], [legacy.cycleStart ?? null, legacy.cycleStartedAt ?? null]);
  }
  if (legacy.activeSession === null) {
    assert.equal(model.activeSession, null);
  } else {
    const { planHash, ...session } = legacy.activeSession;
    assert.equal(planHash, plan.sourceHash);
    assert.deepEqual(model.activeSession, { ...session, planId: plan.id, exercises: [] });
  }
  assert.equal(model.history.length, legacy.history.length);
  model.history.forEach((entry, index) => {
    const { planId, exercises, ...rest } = entry;
    assert.deepEqual(rest, { cycleWeek: null, ...legacy.history[index] });
    assert.equal(planId, legacy.plan && legacy.history[index].planHash === legacy.plan.hash ? plan.id : null);
    assert.equal(exercises, null, 'sessão antiga aparece sem cargas');
  });
}

test('toda versão instalável (publicada ou só de teste) tem fixture e nenhuma foi removida', () => {
  const present = readdirSync(COMPAT_DIR);
  const schema3 = SCHEMA3_FIXTURES.flatMap(({ state, history, backup }) => [state, history, backup]);
  for (const name of [...STATE_FIXTURES, ...BACKUP_FIXTURES, ...schema3]) assert.ok(present.includes(name), name);
});

for (const name of STATE_FIXTURES) {
  test(`${name}: migra direto para o esquema atual sem perda, grava e relê igual`, () => {
    const raw = readCompat(name);
    const legacy = JSON.parse(raw);
    assert.ok(legacy.plan && legacy.history.length > 0 && legacy.activeSession && legacy.cycleStart, 'fixture cobre plano, ciclo, sessão e histórico');
    const localStorage = freshLocalStorage();
    localStorage.setItem(STORAGE_KEY, raw);
    const storage = createStorage({ backend: createLocalStorageBackend(localStorage) });
    const loaded = storage.load();
    assert.deepEqual([loaded.status, loaded.migratedFrom], ['ok', legacy.schemaVersion]);
    assertNoLoss(legacy, loaded.state);
    assert.equal(localStorage.getItem(STORAGE_KEY), raw, 'leitura não regrava');

    storage.save(loaded.state);
    assert.equal(localStorage.getItem(PRE_V3_COPY_KEY), raw);
    assert.deepEqual(createStorage({ backend: createLocalStorageBackend(localStorage) }).load().state, loaded.state);
  });

  test(`${name}: pela ponte Android, com cópia pré-v3 em arquivo`, () => {
    const raw = readCompat(name);
    const bridge = createFakeBridge({ content: raw });
    const storage = createStorage({ backend: createBridgeBackend(bridge) });
    const loaded = storage.load();
    assertNoLoss(JSON.parse(raw), loaded.state);
    storage.save(loaded.state);
    assert.equal(bridge.preV3Copy, raw);
    assert.equal(bridge.histories.size, 1);
    assert.deepEqual(createStorage({ backend: createBridgeBackend(bridge) }).load().state, loaded.state);
  });
}

test('estado em esquema v1 migra direto para o atual sem perda', () => {
  const legacy = JSON.parse(readBackupV1()).state;
  assert.equal(legacy.schemaVersion, 1);
  const localStorage = freshLocalStorage();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(legacy));
  const loaded = createStorage({ backend: createLocalStorageBackend(localStorage) }).load();
  assert.deepEqual([loaded.status, loaded.migratedFrom], ['ok', 1]);
  assertNoLoss(legacy, loaded.state);
});

for (const name of BACKUP_FIXTURES) {
  test(`${name}: backup da versão anterior restaura sem perda`, async () => {
    const raw = readCompat(name);
    const { state } = await readBackup(new TextEncoder().encode(raw), digest);
    assertNoLoss(JSON.parse(raw).state, state);
  });
}

const withSets = (sessionOrState) => (sessionOrState.exercises ?? []).filter((exercise) => exercise.sets.length > 0);

for (const fixture of SCHEMA3_FIXTURES) {
  test(`${fixture.state}: estado do esquema 3 abre sem migração, com séries, e regrava igual pela ponte Android`, () => {
    const raw = readCompat(fixture.state);
    const historyRaw = readCompat(fixture.history);
    const stored = JSON.parse(raw);
    assert.equal(stored.schemaVersion, SCHEMA_VERSION);
    const bridge = createFakeBridge({ content: raw });
    bridge.histories.set(stored.historyFile, historyRaw);
    const storage = createStorage({ backend: createBridgeBackend(bridge) });
    const loaded = storage.load();
    assert.deepEqual([loaded.status, loaded.migratedFrom], ['ok', null]);
    assert.equal(findSchemaProblem(loaded.state), null);
    assert.equal(bridge.content, raw, 'leitura não regrava');
    const model = loaded.state;
    assert.deepEqual(model.history, JSON.parse(historyRaw).sessions);
    assert.ok(model.history.some((session) => session.exercises === null), 'fixture cobre sessão antiga sem detalhes');
    assert.ok(model.history.some((session) => withSets(session).some((exercise) => exercise.sets.some((set) => set.loadGrams === null))), 'fixture cobre série com peso do corpo');
    assert.ok(model.history.some((session) => withSets(session).some((exercise) => exercise.sets.some((set) => set.loadGrams > 0))), 'fixture cobre série com carga');
    assert.ok(withSets(model.activeSession).length > 0, 'fixture cobre treino em andamento com séries');
    assert.ok(activePlan(model).cycleStart, 'fixture cobre ciclo iniciado');

    storage.save(model);
    assert.equal(bridge.preV3Copy, null, 'esquema 3 não gera cópia pré-v3');
    assert.deepEqual(createStorage({ backend: createBridgeBackend(bridge) }).load().state, model);
  });

  test(`${fixture.state}: estado, histórico e backup gerados juntos pelo APK conferem entre si`, async () => {
    const { historyFile, historySessions, ...state } = JSON.parse(readCompat(fixture.state));
    const sessions = JSON.parse(readCompat(fixture.history)).sessions;
    const backup = await readBackup(new TextEncoder().encode(readCompat(fixture.backup)), digest);
    assert.equal(historySessions, sessions.length);
    assert.deepEqual(sessions, backup.state.history);
    const { history, ...backupState } = backup.state;
    assert.deepEqual(state, backupState);
  });

  test(`${fixture.backup}: backup formato 2 da versão anterior restaura sem perda`, async () => {
    const raw = readCompat(fixture.backup);
    const envelope = JSON.parse(raw);
    assert.equal(envelope.backupFormat, 2);
    const { state } = await readBackup(new TextEncoder().encode(raw), digest);
    const { history, ...rest } = state;
    assert.deepEqual(rest, envelope.state);
    assert.deepEqual(history, envelope.history);
    assert.equal(findSchemaProblem(state), null);
  });
}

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
const PUBLISHED_STATE_FIXTURES = ['estado_1.0.0.json', 'estado_1.1.0.json'];
const PUBLISHED_BACKUP_FIXTURES = ['backup_1.1.0.json'];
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

test('toda versão publicada tem fixture de estado e nenhuma foi removida', () => {
  const present = readdirSync(COMPAT_DIR);
  for (const name of [...PUBLISHED_STATE_FIXTURES, ...PUBLISHED_BACKUP_FIXTURES]) assert.ok(present.includes(name), name);
});

for (const name of PUBLISHED_STATE_FIXTURES) {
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

for (const name of PUBLISHED_BACKUP_FIXTURES) {
  test(`${name}: backup publicado restaura sem perda`, async () => {
    const raw = readCompat(name);
    const { state } = await readBackup(new TextEncoder().encode(raw), digest);
    assertNoLoss(JSON.parse(raw).state, state);
  });
}

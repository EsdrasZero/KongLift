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
  StorageBlockedError,
  StorageWriteError,
  StorageUnavailableError,
} from '../app/src/main/assets/storage.js';
import { createEmptyState } from '../app/src/main/assets/state.js';
import { createFakeBridge } from './helpers.js';

const freshLocalStorage = () => new JSDOM('', { url: 'http://localhost/' }).window.localStorage;
const storageOver = (localStorage) => createStorage({ backend: createLocalStorageBackend(localStorage) });

test('armazenamento vazio carrega como "empty" e permite gravar', () => {
  const localStorage = freshLocalStorage();
  const storage = storageOver(localStorage);
  assert.deepEqual(storage.load(), { status: 'empty' });
  storage.save(createEmptyState());
  assert.deepEqual(JSON.parse(localStorage.getItem(STORAGE_KEY)), createEmptyState());
});

test('ida e volta preserva o estado', () => {
  const localStorage = freshLocalStorage();
  const first = storageOver(localStorage);
  first.load();
  first.save(createEmptyState());
  assert.deepEqual(storageOver(localStorage).load(), { status: 'ok', state: createEmptyState() });
});

test('gravar antes de carregar é bloqueado', () => {
  assert.throws(() => storageOver(freshLocalStorage()).save(createEmptyState()), StorageBlockedError);
});

for (const [description, raw, reason] of [
  ['JSON inválido', '{"schemaVersion":1,', /não é JSON válido/],
  ['schemaVersion desconhecido', JSON.stringify({ ...createEmptyState(), schemaVersion: 3 }), /schemaVersion desconhecido \(3\)/],
  ['formato inválido', JSON.stringify({ ...createEmptyState(), history: 'x' }), /histórico/],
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

test('guardar cópia move o dado bruto para chave de backup e libera gravação', () => {
  const localStorage = freshLocalStorage();
  localStorage.setItem(STORAGE_KEY, 'lixo');
  const storage = storageOver(localStorage);
  storage.load();
  const backupKey = storage.archiveCorrupted(1234);
  assert.equal(backupKey, `${BACKUP_KEY_PREFIX}1234`);
  assert.equal(localStorage.getItem(backupKey), 'lixo');
  assert.equal(localStorage.getItem(STORAGE_KEY), null);
  storage.save(createEmptyState());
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
  assert.deepEqual(JSON.parse(bridge.content), createEmptyState());

  const localStorage = freshLocalStorage();
  const viaLocal = createStorage({ backend: selectBackend({ localStorage }) });
  viaLocal.load();
  viaLocal.save(createEmptyState());
  assert.deepEqual(JSON.parse(localStorage.getItem(STORAGE_KEY)), createEmptyState());
});

test('ponte: ida e volta, arquivo ausente e conteúdo existente', () => {
  const bridge = createFakeBridge();
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  assert.deepEqual(storage.load(), { status: 'empty' });
  storage.save(createEmptyState());
  assert.deepEqual(createStorage({ backend: createBridgeBackend(bridge) }).load(), { status: 'ok', state: createEmptyState() });
});

test('ponte: save retornando false vira StorageWriteError e mantém o conteúdo anterior', () => {
  const bridge = createFakeBridge({ content: JSON.stringify(createEmptyState()) });
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  storage.load();
  bridge.failSaves = true;
  const before = bridge.content;
  assert.throws(() => storage.save({ ...createEmptyState(), history: [] }), StorageWriteError);
  assert.equal(bridge.content, before);
});

test('ponte: falha de leitura não é tratada como armazenamento vazio e bloqueia gravação', () => {
  const bridge = createFakeBridge({ content: 'qualquer', failLoad: true });
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  assert.throws(() => storage.load(), StorageUnavailableError);
  assert.throws(() => storage.save(createEmptyState()), StorageBlockedError);
  assert.equal(bridge.content, 'qualquer');
});

test('ponte: envelope malformado é falha de leitura', () => {
  for (const response of ['', 'null', '{}', '{"found":true}', '{"found":"sim"}']) {
    const storage = createStorage({ backend: createBridgeBackend({ load: () => response }) });
    assert.throws(() => storage.load(), StorageUnavailableError, response);
  }
});

test('ponte: guardar cópia de dado corrompido', () => {
  const bridge = createFakeBridge({ content: '{"schemaVersion":9}' });
  const storage = createStorage({ backend: createBridgeBackend(bridge) });
  assert.equal(storage.load().status, 'corrupted');
  assert.equal(storage.archiveCorrupted(77), 'state.backup.77.json');
  assert.equal(bridge.backups.get('state.backup.77.json'), '{"schemaVersion":9}');
  assert.equal(bridge.content, null);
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

test('estado v1 é migrado para v2 na leitura e só é regravado no próximo save', () => {
  const localStorage = freshLocalStorage();
  const v1 = JSON.stringify({ schemaVersion: 1, plan: null, activeSession: null, history: [] });
  localStorage.setItem(STORAGE_KEY, v1);
  const storage = storageOver(localStorage);
  const loaded = storage.load();
  assert.equal(loaded.status, 'ok');
  assert.deepEqual(loaded.state, createEmptyState());
  assert.equal(localStorage.getItem(STORAGE_KEY), v1);
  storage.save(loaded.state);
  assert.equal(JSON.parse(localStorage.getItem(STORAGE_KEY)).schemaVersion, 2);
});

test('estado v1 inválido continua bloqueado após a migração', () => {
  const localStorage = freshLocalStorage();
  const raw = JSON.stringify({ schemaVersion: 1, plan: null, activeSession: null, history: 'x' });
  localStorage.setItem(STORAGE_KEY, raw);
  const storage = storageOver(localStorage);
  assert.equal(storage.load().status, 'corrupted');
  assert.throws(() => storage.save(createEmptyState()), StorageBlockedError);
  assert.equal(localStorage.getItem(STORAGE_KEY), raw);
});

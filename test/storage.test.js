import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createStorage, STORAGE_KEY, BACKUP_KEY_PREFIX, StorageBlockedError } from '../app/src/main/assets/storage.js';
import { createEmptyState } from '../app/src/main/assets/state.js';

const freshBackend = () => new JSDOM('', { url: 'http://localhost/' }).window.localStorage;

test('armazenamento vazio carrega como "empty" e permite gravar', () => {
  const backend = freshBackend();
  const storage = createStorage({ backend });
  assert.deepEqual(storage.load(), { status: 'empty' });
  storage.save(createEmptyState());
  assert.deepEqual(JSON.parse(backend.getItem(STORAGE_KEY)), createEmptyState());
});

test('ida e volta preserva o estado', () => {
  const backend = freshBackend();
  const first = createStorage({ backend });
  first.load();
  first.save(createEmptyState());
  assert.deepEqual(createStorage({ backend }).load(), { status: 'ok', state: createEmptyState() });
});

test('gravar antes de carregar é bloqueado', () => {
  assert.throws(() => createStorage({ backend: freshBackend() }).save(createEmptyState()), StorageBlockedError);
});

for (const [description, raw, reason] of [
  ['JSON inválido', '{"schemaVersion":1,', /não é JSON válido/],
  ['schemaVersion desconhecido', JSON.stringify({ ...createEmptyState(), schemaVersion: 2 }), /schemaVersion desconhecido \(2\)/],
  ['formato inválido', JSON.stringify({ ...createEmptyState(), history: 'x' }), /histórico/],
]) {
  test(`${description}: não sobrescreve e preserva o dado bruto`, () => {
    const backend = freshBackend();
    backend.setItem(STORAGE_KEY, raw);
    const storage = createStorage({ backend });
    const result = storage.load();
    assert.equal(result.status, 'corrupted');
    assert.match(result.reason, reason);
    assert.equal(result.raw, raw);
    assert.throws(() => storage.save(createEmptyState()), StorageBlockedError);
    assert.equal(backend.getItem(STORAGE_KEY), raw);
  });
}

test('guardar cópia move o dado bruto para chave de backup e libera gravação', () => {
  const backend = freshBackend();
  backend.setItem(STORAGE_KEY, 'lixo');
  const storage = createStorage({ backend });
  storage.load();
  const backupKey = storage.archiveCorrupted(1234);
  assert.equal(backupKey, `${BACKUP_KEY_PREFIX}1234`);
  assert.equal(backend.getItem(backupKey), 'lixo');
  assert.equal(backend.getItem(STORAGE_KEY), null);
  storage.save(createEmptyState());
  assert.equal(createStorage({ backend }).load().status, 'ok');
});

test('estado inválido não é gravado', () => {
  const backend = freshBackend();
  const storage = createStorage({ backend });
  storage.load();
  assert.throws(() => storage.save({ schemaVersion: 1 }), /Estado inválido/);
  assert.equal(backend.getItem(STORAGE_KEY), null);
});

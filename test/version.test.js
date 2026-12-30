import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { APP_VERSION } from '../app/src/main/assets/backup.js';

const gradle = readFileSync(new URL('../app/build.gradle.kts', import.meta.url), 'utf8');
const PUBLISHED_VERSION_CODES = { '1.0.0': 1, '1.2.0': 3 };
const UNPUBLISHED_TEST_BUILD_CODES = { '1.1.0': 2 };
const INSTALLABLE_VERSION_CODES = { ...PUBLISHED_VERSION_CODES, ...UNPUBLISHED_TEST_BUILD_CODES };

test('APP_VERSION do backup é o versionName do Android', () => {
  assert.equal(/versionName = "([^"]+)"/.exec(gradle)[1], APP_VERSION);
});

test('versionCode: o da versão já publicada, ou maior que o de todo APK já instalável', () => {
  const versionCode = Number(/versionCode = (\d+)/.exec(gradle)[1]);
  const earlier = Object.entries(INSTALLABLE_VERSION_CODES).filter(([version]) => version !== APP_VERSION).map(([, code]) => code);
  assert.ok(earlier.every((previous) => versionCode > previous));
  if (APP_VERSION in INSTALLABLE_VERSION_CODES) assert.equal(versionCode, INSTALLABLE_VERSION_CODES[APP_VERSION]);
  assert.equal(new Set(Object.values(INSTALLABLE_VERSION_CODES)).size, Object.keys(INSTALLABLE_VERSION_CODES).length, 'versionCode repetido');
});

test('a 1.1.0 não foi publicada: depois da 1.0.0 veio a 1.2.0', () => {
  assert.deepEqual(Object.keys(PUBLISHED_VERSION_CODES), ['1.0.0', '1.2.0']);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /1\.1\.0[^.]*never published/);
});

test('toda versão instalável, publicada ou só de teste, tem fixture de estado para o teste de migração', () => {
  for (const version of Object.keys(INSTALLABLE_VERSION_CODES)) {
    assert.ok(existsSync(new URL(`./fixtures/compat/estado_${version}.json`, import.meta.url)), version);
  }
});

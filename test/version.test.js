import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { APP_VERSION } from '../app/src/main/assets/backup.js';

const gradle = readFileSync(new URL('../app/build.gradle.kts', import.meta.url), 'utf8');
const PUBLISHED_VERSION_CODES = { '1.0.0': 1 };
const UNPUBLISHED_TEST_BUILD_CODES = { '1.1.0': 2 };
const INSTALLABLE_VERSION_CODES = { ...PUBLISHED_VERSION_CODES, ...UNPUBLISHED_TEST_BUILD_CODES };

test('APP_VERSION do backup é o versionName do Android', () => {
  assert.equal(/versionName = "([^"]+)"/.exec(gradle)[1], APP_VERSION);
});

test('versionCode 3 na 1.2.0, maior que o de todo APK já instalável, publicado ou só de teste', () => {
  const versionCode = Number(/versionCode = (\d+)/.exec(gradle)[1]);
  assert.equal(versionCode, 3);
  assert.ok(Object.values(INSTALLABLE_VERSION_CODES).every((previous) => versionCode > previous));
  assert.equal(INSTALLABLE_VERSION_CODES[APP_VERSION], undefined, 'a versão em desenvolvimento ainda não foi gerada para instalação');
});

test('a 1.1.0 não foi publicada: o próximo Release vem depois da 1.0.0', () => {
  assert.deepEqual(Object.keys(PUBLISHED_VERSION_CODES), ['1.0.0']);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /1\.1\.0[^.]*never published/);
});

test('toda versão instalável, publicada ou só de teste, tem fixture de estado para o teste de migração', () => {
  for (const version of Object.keys(INSTALLABLE_VERSION_CODES)) {
    assert.ok(existsSync(new URL(`./fixtures/compat/estado_${version}.json`, import.meta.url)), version);
  }
});

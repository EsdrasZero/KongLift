import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { APP_VERSION } from '../app/src/main/assets/backup.js';

const gradle = readFileSync(new URL('../app/build.gradle.kts', import.meta.url), 'utf8');
const PUBLISHED_VERSION_CODES = { '1.0.0': 1, '1.1.0': 2 };

test('APP_VERSION do backup é o versionName do Android', () => {
  assert.equal(/versionName = "([^"]+)"/.exec(gradle)[1], APP_VERSION);
});

test('versionCode 3 na 1.2.0, maior que o de toda versão publicada', () => {
  const versionCode = Number(/versionCode = (\d+)/.exec(gradle)[1]);
  assert.equal(versionCode, 3);
  assert.ok(Object.values(PUBLISHED_VERSION_CODES).every((published) => versionCode > published));
  assert.equal(PUBLISHED_VERSION_CODES[APP_VERSION], undefined, 'a versão em desenvolvimento ainda não foi publicada');
});

test('toda versão publicada tem fixture de estado para o teste de migração', () => {
  for (const version of Object.keys(PUBLISHED_VERSION_CODES)) {
    assert.ok(existsSync(new URL(`./fixtures/compat/estado_${version}.json`, import.meta.url)), version);
  }
});

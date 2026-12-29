import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_VERSION } from '../app/src/main/assets/backup.js';

const gradle = readFileSync(new URL('../app/build.gradle.kts', import.meta.url), 'utf8');

test('APP_VERSION do backup é o versionName do Android', () => {
  assert.equal(/versionName = "([^"]+)"/.exec(gradle)[1], APP_VERSION);
});

test('versionCode avança para 2 na 1.1.0', () => {
  assert.equal(Number(/versionCode = (\d+)/.exec(gradle)[1]), 2);
});

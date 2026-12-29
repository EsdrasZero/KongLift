import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { ASSETS_DIR } from './helpers.js';

const scripts = readdirSync(ASSETS_DIR)
  .filter((name) => name.endsWith('.js'))
  .map((name) => ({ name, source: readFileSync(new URL(name, ASSETS_DIR), 'utf8') }));

test('assets esperados existem', () => {
  const files = readdirSync(ASSETS_DIR).sort();
  for (const required of ['app.js', 'cycle.js', 'index.html', 'main.js', 'parser.js', 'state.js', 'storage.js', 'style.css']) {
    assert.ok(files.includes(required), `${required} ausente`);
  }
});

test('nenhum asset injeta HTML ou avalia código dinamicamente', () => {
  const forbidden = /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\s*\(|new Function)\b/;
  for (const { name, source } of scripts) assert.doesNotMatch(source, forbidden, name);
});

test('somente storage.js acessa localStorage e a ponte AndroidStorage', () => {
  const offenders = scripts.filter(({ name, source }) => name !== 'storage.js' && /localStorage|AndroidStorage/.test(source));
  assert.deepEqual(offenders.map(({ name }) => name), []);
});

test('index.html declara CSP restritiva sem scripts inline', () => {
  const html = readFileSync(new URL('index.html', ASSETS_DIR), 'utf8');
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; script-src 'self';/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
});

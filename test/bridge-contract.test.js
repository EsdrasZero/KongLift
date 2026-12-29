import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const kotlin = (name) => readFileSync(new URL(`../app/src/main/java/br/app/konglift/${name}`, import.meta.url), 'utf8');
const asset = (name) => readFileSync(new URL(`../app/src/main/assets/${name}`, import.meta.url), 'utf8');

const exposed = (source) => [...source.matchAll(/@JavascriptInterface\s+fun (\w+)/g)].map((match) => match[1]).sort();
const jsName = (source) => /const val JS_NAME = "(\w+)"/.exec(source)[1];
const calledOnBridge = (source) => [...new Set([...source.matchAll(/\bbridge\.(\w+)\(/g)].map((match) => match[1]))].sort();

test('ponte de armazenamento: nome e métodos do Kotlin conferem com o storage.js', () => {
  const bridge = kotlin('AndroidStorageBridge.kt');
  assert.equal(jsName(bridge), 'AndroidStorage');
  assert.match(asset('storage.js'), /scope\.AndroidStorage/);
  assert.deepEqual(calledOnBridge(asset('storage.js')), exposed(bridge));
});

test('ponte de backup: nome, métodos e callback do Kotlin conferem com o backup.js', () => {
  const bridge = kotlin('AndroidBackupBridge.kt');
  assert.equal(jsName(bridge), 'AndroidBackup');
  assert.match(asset('backup.js'), /scope\.AndroidBackup/);
  assert.deepEqual(calledOnBridge(asset('backup.js')), exposed(bridge));
  assert.match(kotlin('BackupExport.kt'), /window\.onAndroidBackupResult\(\$payload\)/);
  assert.match(asset('backup.js'), /scope\.onAndroidBackupResult = /);
});

test('ponte de atualização: métodos sem argumentos e URL fixa só no nativo', () => {
  const bridge = kotlin('AndroidUpdatesBridge.kt');
  assert.equal(jsName(bridge), 'AndroidUpdates');
  assert.match(asset('updates.js'), /scope\.AndroidUpdates/);
  assert.deepEqual(calledOnBridge(asset('updates.js')), exposed(bridge));
  assert.deepEqual([...bridge.matchAll(/@JavascriptInterface\s+fun (\w+)\(([^)]*)\)/g)].map((match) => match[2]), ['', '']);
  assert.deepEqual([...asset('updates.js').matchAll(/\bbridge\.\w+\(([^)]*)\)/g)].map((match) => match[1]), ['', '']);
  const url = /const val RELEASES_URL = "([^"]+)"/.exec(bridge)[1];
  assert.equal(url, 'https://github.com/EsdrasZero/KongLift/releases/latest');
  assert.match(asset('updates.js'), new RegExp(`RELEASES_URL = '${url.replaceAll('.', '\\.')}'`));
  const activity = kotlin('MainActivity.kt');
  assert.match(activity, /AndroidUpdatesBridge\(installedVersionName\(\), ::openInBrowser\)/);
  assert.match(activity, /catch \(error: ActivityNotFoundException\) \{\s+false/);
});

test('teclado: o conteúdo recebe o padding do IME além das barras do sistema', () => {
  const activity = kotlin('MainActivity.kt');
  assert.match(activity, /WindowInsetsCompat\.Type\.ime\(\)/);
  assert.match(activity, /contentPadding\(bars\.left, bars\.top, bars\.right, bars\.bottom, ime\.bottom\)/);
  assert.match(readFileSync(new URL('../app/src/main/AndroidManifest.xml', import.meta.url), 'utf8'), /android:windowSoftInputMode="adjustResize"/);
});

test('limites e tipo do backup são os mesmos no JS e no Kotlin', () => {
  const native = kotlin('BackupExport.kt');
  assert.match(native, /const val MAX_BACKUP_BYTES = 10 \* 1024 \* 1024/);
  assert.match(asset('backup.js'), /export const MAX_BACKUP_BYTES = 10 \* 1024 \* 1024;/);
  const store = kotlin('FileStateStore.kt');
  assert.match(store, /const val MAX_STATE_BYTES = 1024 \* 1024\n/);
  assert.match(asset('storage.js'), /export const MAX_STATE_BYTES = 1024 \* 1024;/);
  assert.match(store, /const val MAX_HISTORY_BYTES = 8 \* 1024 \* 1024\n/);
  assert.match(asset('storage.js'), /export const MAX_HISTORY_BYTES = 8 \* 1024 \* 1024;/);
  assert.match(native, /const val BACKUP_MIME_TYPE = "application\/json"/);
  assert.match(asset('backup.js'), /export const BACKUP_MIME_TYPE = 'application\/json';/);
  for (const reason of ['interrupted']) {
    assert.match(native, new RegExp(`= "${reason}"`));
    assert.match(asset('app.js'), new RegExp(`'${reason}'`));
  }
});

test('nomes e referência de arquivo de histórico são os mesmos no JS e no Kotlin', () => {
  const store = kotlin('FileStateStore.kt');
  assert.ok(store.includes('Regex("^history\\\\.[0-9]{1,18}\\\\.json$")'));
  assert.match(asset('storage.js'), /HISTORY_NAME_PATTERN = \/\^history\\\.\(\\d\{1,18\}\)\\\.json\$\//);
  assert.ok(store.includes('Regex("\\"historyFile\\":\\"(history\\\\.[0-9]{1,18}\\\\.json)\\"")'));
  assert.match(asset('storage.js'), /HISTORY_REFERENCE_PATTERN = \/"historyFile":"\(history\\\.\\d\{1,18\}\\\.json\)"\/g/);
});

test('exportação nativa abre o documento em modo "wt"', () => {
  assert.match(kotlin('ContentResolverDocuments.kt'), /const val TRUNCATE_WRITE_MODE = "wt"/);
  assert.match(kotlin('ContentResolverDocuments.kt'), /openOutputStream\(document, TRUNCATE_WRITE_MODE\)/);
});

test('manifesto continua sem permissões de uso', () => {
  const manifest = readFileSync(new URL('../app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  const declared = [...manifest.matchAll(/<uses-permission[\s\S]*?\/>/g)].map((match) => match[0]);
  assert.ok(declared.every((entry) => /tools:node="remove"/.test(entry)), declared.join('\n'));
  assert.doesNotMatch(manifest, /<queries/);
});

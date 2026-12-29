import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { SAFETY_COPY_KEY_PREFIX } from '../app/src/main/assets/storage.js';
import {
  bootApp,
  createClock,
  createFakeBackupIO,
  createFakeBridge,
  readSample,
  readHostile,
  readBackupV1,
  importAndWait,
  selectBackupFile,
  waitFor,
  answerDialog,
  noticeText,
  cardFor,
  checkboxes,
} from './helpers.js';

const persisted = (env) => JSON.parse(env.rawState());
const exportButton = (document) => document.querySelector('[data-action="export-backup"]');
const safetyKeys = (window) => Object.keys(window.localStorage).filter((key) => key.startsWith(SAFETY_COPY_KEY_PREFIX));
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

async function bootWithHistory(options = {}) {
  const env = bootApp(options);
  await importAndWait(env.window, readSample());
  cardFor(env.document, 0).click();
  checkboxes(env.document)[1].click();
  env.document.querySelector('[data-action="finish"]').click();
  await answerDialog(env.document, 'confirm');
  await waitFor(() => env.window.location.hash === '#/concluido');
  env.window.history.back();
  await waitFor(() => env.window.location.hash === '#/');
  cardFor(env.document, 2).click();
  checkboxes(env.document)[3].click();
  env.window.history.back();
  await waitFor(() => env.window.location.hash === '#/');
  return env;
}

function openBackup(env) {
  env.document.querySelector('[data-action="backup"]').click();
  assert.equal(env.window.location.hash, '#/backup');
}

async function exportFrom(env) {
  openBackup(env);
  const count = env.backupIO.exports.length;
  exportButton(env.document).click();
  await waitFor(() => env.backupIO.exports.length > count, { message: 'exportação não chamada' });
  await waitFor(() => !env.document.getElementById('notice').hidden, { message: 'aviso da exportação' });
  return env.backupIO.exports.at(-1);
}

async function restoreRejected(env, content, name) {
  const rawBefore = env.rawState();
  selectBackupFile(env.window, content, name);
  await waitFor(() => !env.document.getElementById('notice').hidden, { message: 'aviso de rejeição' });
  assert.equal(env.document.querySelector('.overlay'), null);
  assert.equal(env.rawState(), rawBefore);
  assert.deepEqual(safetyKeys(env.window), []);
  return noticeText(env.document);
}

async function readConfirmation(document) {
  await waitFor(() => document.querySelector('.overlay .restore-compare'), { message: 'confirmação da restauração' });
  return document.querySelector('.overlay .restore-compare').textContent;
}

test('ida e volta completa: exportar, restaurar em app vazio e reabrir a partir do armazenamento', async () => {
  const clock = createClock();
  const source = await bootWithHistory({ clock });
  const original = persisted(source);
  const rawBeforeExport = source.rawState();
  assert.ok(original.plan.cycle && original.cycleStart && original.history.length === 1 && original.activeSession);

  const exported = await exportFrom(source);
  assert.equal(exported.name, 'konglift-backup-2026-12-29.json');
  assert.match(noticeText(source.document), /Download do backup iniciado: konglift-backup-2026-12-29\.json\./);
  assert.deepEqual(JSON.parse(exported.content).state, original);
  assert.equal(source.rawState(), rawBeforeExport);
  source.window.close();

  const target = bootApp({ clock });
  assert.ok(target.document.querySelector('.empty'));
  openBackup(target);
  assert.ok(exportButton(target.document).disabled);
  selectBackupFile(target.window, exported.content);
  const comparison = await readConfirmation(target.document);
  assert.match(comparison, /^HojePlanoNenhum planoHistórico0 sessõesBackupPlano.+Histórico1 sessãoExportado em29\/12\/2026 às 08:00$/);
  assert.match(await answerDialog(target.document, 'confirm'), /Todos os dados atuais serão substituídos/);
  await waitFor(() => /Backup restaurado/.test(noticeText(target.document)));
  assert.match(noticeText(target.document), /plano “.+”, 1 sessão no histórico\./);
  assert.deepEqual(persisted(target), original);
  assert.deepEqual(safetyKeys(target.window), []);
  assert.match(target.document.querySelector('[data-section="current"]').textContent, /Histórico1 sessão/);
  const raw = target.rawState();
  target.window.close();

  const reopened = bootApp({ raw, clock });
  assert.equal(reopened.loaded.status, 'ok');
  assert.deepEqual(reopened.loaded.state, original);
  assert.equal(reopened.window.location.hash, '#/treino/2');
  reopened.window.close();
});

test('exportar fica desabilitado sem plano e sem histórico', async () => {
  const env = bootApp();
  openBackup(env);
  assert.ok(exportButton(env.document).disabled);
  assert.match(env.document.querySelector('.screen').textContent, /Nada para exportar/);
  exportButton(env.document).click();
  await settle();
  assert.equal(env.backupIO.exports.length, 0);
  env.window.history.back();
  await waitFor(() => env.window.location.hash === '#/');
  await importAndWait(env.window, readSample());
  openBackup(env);
  assert.equal(exportButton(env.document).disabled, false);
  env.window.close();
});

test('exportação cancelada ou com erro informa e não altera nada', async () => {
  const backupIO = createFakeBackupIO(() => ({ status: 'cancelled', name: null }));
  const env = await bootWithHistory({ backupIO });
  const rawBefore = env.rawState();
  await exportFrom(env);
  assert.match(noticeText(env.document), /Exportação cancelada\. Nenhum arquivo foi gravado\./);
  backupIO.result = () => ({ status: 'error', name: null });
  exportButton(env.document).click();
  await waitFor(() => env.document.getElementById('notice').getAttribute('role') === 'alert');
  assert.match(noticeText(env.document), /Não foi possível gravar o arquivo de backup\./);
  backupIO.result = (name) => ({ status: 'saved', name: `Download/${name}` });
  exportButton(env.document).click();
  await waitFor(() => /Backup salvo/.test(noticeText(env.document)));
  assert.match(noticeText(env.document), /Backup salvo: Download\/konglift-backup-2026-12-29\.json\./);
  assert.equal(env.rawState(), rawBefore);
  env.window.close();
});

test('restauração rejeitada: adulterado, truncado, versão mais nova, HTML e JSON alheio não alteram nada', async () => {
  const exporter = await bootWithHistory();
  const { content } = await exportFrom(exporter);
  exporter.window.close();

  const env = await bootWithHistory();
  openBackup(env);
  const tampered = content.replace(/"workoutName": "([^"]+)"/, '"workoutName": "$1 editado"');
  assert.notEqual(tampered, content);
  assert.match(await restoreRejected(env, tampered), /SHA-256 falhou.*Nenhum dado foi alterado\./);
  assert.match(await restoreRejected(env, content.slice(0, -20)), /não é um JSON válido/);

  const newerState = { ...JSON.parse(content).state, schemaVersion: 3 };
  const newer = JSON.stringify({ ...JSON.parse(content), schemaVersion: 3, stateSha256: sha256(JSON.stringify(newerState)), state: newerState });
  assert.match(await restoreRejected(env, newer), /esquema de dados 3, mais novo que o deste app \(2\)\. Atualize o KongLift/);
  assert.match(await restoreRejected(env, JSON.stringify({ ...JSON.parse(content), backupFormat: 9 })), /Formato de backup desconhecido \(9\)/);
  assert.match(await restoreRejected(env, readSample(), 'treino_readaptacao.html'), /não é um JSON válido/);
  assert.match(await restoreRejected(env, '{"nome":"outra coisa"}', 'outro.json'), /não é um backup do KongLift/);
  env.window.close();
});

test('arquivo acima do limite é recusado sem ser lido', async () => {
  const env = bootApp();
  openBackup(env);
  const big = new env.window.File([new Uint8Array(2 * 1024 * 1024 + 1)], 'grande.json', { type: 'application/json' });
  let read = false;
  big.arrayBuffer = async () => {
    read = true;
    return new ArrayBuffer(0);
  };
  const input = env.document.getElementById('backup-file');
  Object.defineProperty(input, 'files', { value: [big], configurable: true });
  input.dispatchEvent(new env.window.Event('change'));
  await waitFor(() => !env.document.getElementById('notice').hidden);
  assert.match(noticeText(env.document), /mais de 2 MB/);
  assert.equal(read, false);
  env.window.close();
});

test('fixture de esquema v1 é migrada, substitui o estado atual e guarda cópia do anterior', async () => {
  const clock = createClock();
  const env = await bootWithHistory({ clock });
  const rawBefore = env.rawState();
  openBackup(env);
  selectBackupFile(env.window, readBackupV1());
  const comparison = await readConfirmation(env.document);
  assert.match(comparison, /^HojePlano.+Histórico1 sessãoBackupPlanoPlano antigo v1Histórico2 sessõesExportado em05\/11\/2026 às \d\d:30$/);
  await answerDialog(env.document, 'confirm');
  await waitFor(() => /Backup restaurado/.test(noticeText(env.document)));
  const state = persisted(env);
  assert.equal(state.schemaVersion, 2);
  assert.equal(state.plan.title, 'Plano antigo v1');
  assert.equal(state.plan.cycle, null);
  assert.equal(state.cycleStart, null);
  assert.deepEqual(state.history.map((entry) => entry.cycleWeek), [null, null]);
  assert.deepEqual(safetyKeys(env.window), [`${SAFETY_COPY_KEY_PREFIX}${clock.now()}`]);
  assert.equal(env.window.localStorage.getItem(`${SAFETY_COPY_KEY_PREFIX}${clock.now()}`), rawBefore);
  env.window.history.back();
  await waitFor(() => env.window.location.hash === '#/');
  assert.equal(env.document.querySelector('.plan-title').textContent, 'Plano antigo v1');
  assert.match(cardFor(env.document, 1).textContent, /Em andamento · 2\/3/);
  env.window.close();
});

test('cancelar o seletor ou a confirmação não altera nada nem guarda cópia', async () => {
  const env = await bootWithHistory();
  const rawBefore = env.rawState();
  openBackup(env);
  const input = env.document.getElementById('backup-file');
  Object.defineProperty(input, 'files', { value: [], configurable: true });
  input.dispatchEvent(new env.window.Event('change'));
  await settle();
  assert.equal(env.document.querySelector('.overlay'), null);
  assert.ok(env.document.getElementById('notice').hidden);

  selectBackupFile(env.window, readBackupV1());
  await readConfirmation(env.document);
  await answerDialog(env.document, 'cancel');
  await settle();
  assert.equal(env.rawState(), rawBefore);
  assert.deepEqual(safetyKeys(env.window), []);
  assert.ok(env.document.getElementById('notice').hidden);
  assert.doesNotMatch(env.document.querySelector('[data-section="current"]').textContent, /Plano antigo v1/);

  selectBackupFile(env.window, readBackupV1());
  await readConfirmation(env.document);
  assert.equal(env.app.handleBack(), true);
  await settle();
  assert.equal(env.document.querySelector('.overlay'), null);
  assert.equal(env.rawState(), rawBefore);
  env.window.close();
});

test('ponte Android: cópia de segurança vai para arquivo separado antes de substituir', async () => {
  const bridge = createFakeBridge();
  const clock = createClock();
  const env = await bootWithHistory({ bridge, clock });
  const before = bridge.content;
  openBackup(env);
  selectBackupFile(env.window, readBackupV1());
  await readConfirmation(env.document);
  await answerDialog(env.document, 'confirm');
  await waitFor(() => /Backup restaurado/.test(noticeText(env.document)));
  assert.deepEqual([...bridge.safetyCopies], [[`state.pre-restore.${clock.now()}.json`, before]]);
  assert.equal(JSON.parse(bridge.content).plan.title, 'Plano antigo v1');
  assert.equal(env.window.localStorage.length, 0);
  env.window.close();
});

test('falha de gravação na restauração não altera o estado nem a tela', async () => {
  const bridge = createFakeBridge();
  const env = await bootWithHistory({ bridge });
  const before = bridge.content;
  openBackup(env);
  const currentBefore = env.document.querySelector('[data-section="current"]').textContent;
  bridge.save = () => false;
  selectBackupFile(env.window, readBackupV1());
  await readConfirmation(env.document);
  await answerDialog(env.document, 'confirm');
  await waitFor(() => env.document.getElementById('notice').getAttribute('role') === 'alert');
  assert.match(noticeText(env.document), /Não foi possível restaurar o backup\. Não foi possível gravar os dados no aparelho\. Nenhum dado foi alterado\./);
  assert.equal(bridge.content, before);
  assert.equal(env.document.querySelector('[data-section="current"]').textContent, currentBefore);

  bridge.save = function save(raw) {
    this.content = raw;
    return true;
  };
  env.window.history.back();
  await waitFor(() => env.window.location.hash === '#/');
  cardFor(env.document, 2).click();
  checkboxes(env.document)[0].click();
  assert.deepEqual(JSON.parse(bridge.content).activeSession.done, [0, 3]);
  env.window.close();
});

test('falha ao guardar a cópia de segurança impede a substituição', async () => {
  const bridge = createFakeBridge();
  const env = await bootWithHistory({ bridge });
  const before = bridge.content;
  openBackup(env);
  bridge.saveSafetyCopy = () => null;
  selectBackupFile(env.window, readBackupV1());
  await readConfirmation(env.document);
  await answerDialog(env.document, 'confirm');
  await waitFor(() => env.document.getElementById('notice').getAttribute('role') === 'alert');
  assert.match(noticeText(env.document), /cópia de segurança.*Nenhum dado foi alterado\./);
  assert.equal(bridge.content, before);
  env.window.close();
});

test('conteúdo hostil do backup aparece como texto na confirmação e na tela', async () => {
  const exporter = bootApp();
  await importAndWait(exporter.window, readHostile());
  const envelope = JSON.parse((await exportFrom(exporter)).content);
  exporter.window.close();
  const hostileTitle = '<img src=x onerror="window.__pwned=\'titulo\'"><b>Plano</b>';
  envelope.state.plan.title = hostileTitle;
  envelope.stateSha256 = sha256(JSON.stringify(envelope.state));

  const env = bootApp();
  openBackup(env);
  selectBackupFile(env.window, JSON.stringify(envelope));
  await readConfirmation(env.document);
  const overlay = env.document.querySelector('.overlay');
  assert.equal(overlay.querySelector('img, b, script'), null);
  assert.ok(overlay.textContent.includes(hostileTitle));
  await answerDialog(env.document, 'confirm');
  await waitFor(() => /Backup restaurado/.test(noticeText(env.document)));
  assert.ok(env.document.querySelector('[data-section="current"]').textContent.includes(hostileTitle));
  env.window.history.back();
  await waitFor(() => env.window.location.hash === '#/');
  assert.equal(env.document.querySelector('.plan-title').textContent, hostileTitle);
  assert.equal(env.document.querySelector('#app b'), null);
  assert.equal(env.document.querySelector('#app img:not(.brand-logo)'), null);
  assert.equal(env.window.__pwned, undefined);
  env.window.close();
});

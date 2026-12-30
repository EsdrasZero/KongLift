import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, readSample, selectFile, selectBackupFile, waitFor, noticeText, importAndWait } from './helpers.js';

const noticeShown = (env) => waitFor(() => !env.document.getElementById('notice').hidden, { message: 'aviso' });

function chooseFile(env, inputId, file) {
  const input = env.document.getElementById(inputId);
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new env.window.Event('change'));
}

function fileWith(env, name, size, read) {
  const file = new env.window.File([''], name);
  Object.defineProperty(file, 'size', { value: size });
  file.arrayBuffer = read;
  return file;
}

function trackRelease(env) {
  const calls = [];
  env.window.AndroidFiles = { releasePickedFiles: () => calls.push('release') };
  return calls;
}

test('backup vazio tem mensagem própria, diferente de JSON inválido, e nada é alterado', async () => {
  const env = bootApp();
  await importAndWait(env.window, readSample());
  const rawBefore = env.rawState();
  env.window.location.hash = '#/backup';
  await waitFor(() => env.document.querySelector('[data-action="restore-backup"]'));
  selectBackupFile(env.window, '');
  await noticeShown(env);
  assert.match(noticeText(env.document), /O arquivo está vazio \(0 bytes\)/);
  assert.doesNotMatch(noticeText(env.document), /JSON válido/);
  assert.match(noticeText(env.document), /Nenhum dado foi alterado/);
  assert.equal(env.document.querySelector('.overlay'), null);
  assert.equal(env.rawState(), rawBefore);
  env.window.close();
});

test('plano vazio tem mensagem própria e nada é alterado', async () => {
  const env = bootApp();
  await importAndWait(env.window, readSample());
  const rawBefore = env.rawState();
  await importAndWait(env.window, '');
  assert.match(noticeText(env.document), /O arquivo está vazio \(0 bytes\)/);
  assert.doesNotMatch(noticeText(env.document), /Nenhum treino encontrado/);
  assert.equal(env.rawState(), rawBefore);
  env.window.close();
});

test('falha de leitura do arquivo escolhido não vira erro de gravação', async () => {
  for (const [inputId, prepare] of [
    ['plan-file', async () => {}],
    ['backup-file', async (env) => {
      env.window.location.hash = '#/backup';
      await waitFor(() => env.document.querySelector('[data-action="restore-backup"]'));
    }],
  ]) {
    const env = bootApp();
    await prepare(env);
    const unreadable = fileWith(env, 'x', 7561, async () => {
      throw new env.window.DOMException('The requested file could not be read', 'NotReadableError');
    });
    chooseFile(env, inputId, unreadable);
    await noticeShown(env);
    assert.match(noticeText(env.document), /Não foi possível ler o arquivo escolhido\./, inputId);
    assert.doesNotMatch(noticeText(env.document), /salvar os dados/, inputId);
    env.window.close();
  }
});

test('plano maior que o limite é recusado pelos bytes lidos, mesmo com tamanho informado pequeno', async () => {
  const env = bootApp();
  const big = new Uint8Array(2 * 1024 * 1024 + 1).fill(0x20);
  chooseFile(env, 'plan-file', fileWith(env, 'plano.html', 10, async () => big.buffer));
  await noticeShown(env);
  assert.match(noticeText(env.document), /Arquivo maior que 2 MB\./);
  env.window.close();
});

test('a cópia temporária do arquivo escolhido é liberada depois da leitura, com sucesso ou falha', async () => {
  const env = bootApp();
  const calls = trackRelease(env);
  await importAndWait(env.window, readSample());
  assert.deepEqual(calls, ['release']);
  await importAndWait(env.window, '');
  assert.deepEqual(calls, ['release', 'release']);
  env.window.location.hash = '#/backup';
  await waitFor(() => env.document.querySelector('[data-action="restore-backup"]'));
  selectBackupFile(env.window, '{');
  await noticeShown(env);
  assert.deepEqual(calls, ['release', 'release', 'release']);
  env.window.close();
});

test('sem a ponte Android (navegador), a leitura segue normalmente', async () => {
  const env = bootApp();
  assert.equal(env.window.AndroidFiles, undefined);
  selectFile(env.window, readSample());
  await waitFor(() => /carregado/.test(noticeText(env.document)), { message: 'plano carregado' });
  env.window.close();
});

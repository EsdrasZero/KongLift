import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, BACKUP_KEY_PREFIX } from '../app/src/main/assets/storage.js';
import { formatDuration } from '../app/src/main/assets/app.js';
import {
  bootApp,
  createClock,
  readSample,
  readSampleWithoutCycle,
  readHostile,
  selectFile,
  waitFor,
  answerDialog,
  noticeText,
  cardFor,
  checkboxes,
  importAndWait,
  createFakeBridge,
  planOf,
} from './helpers.js';

const finishButton = (document) => document.querySelector('[data-action="finish"]');
const markPositions = (document, positions) => positions.forEach((position) => checkboxes(document)[position].click());
const checkedStates = (document) => checkboxes(document).map((checkbox) => checkbox.checked);
const persisted = (env) => env.persisted();

async function bootWithSample(options) {
  const env = bootApp(options);
  await importAndWait(env.window, readSample());
  return env;
}

async function goBackTo(env, hash) {
  env.window.history.back();
  await waitFor(() => env.window.location.hash === hash, { message: `voltar para ${hash}` });
}

test('fluxo completo: importar, marcar, recriar a partir do storage, finalizar parcial e ver histórico', async () => {
  const clock = createClock();
  const first = bootApp({ clock });
  assert.match(first.document.querySelector('.empty h2').textContent, /Nenhum plano carregado/);

  await importAndWait(first.window, readSample());
  assert.match(noticeText(first.document), /4 treinos, 29 exercícios/);
  assert.equal(first.document.querySelectorAll('.workout-card').length, 4);

  cardFor(first.document, 1).click();
  assert.equal(first.window.location.hash, '#/treino/1');
  assert.equal(checkboxes(first.document).length, 7);
  assert.ok(finishButton(first.document).disabled);

  markPositions(first.document, [0, 2, 4]);
  assert.deepEqual(persisted(first).activeSession, {
    planId: persisted(first).activePlanId,
    workoutIndex: 1,
    startedAt: clock.now(),
    done: [0, 2, 4],
    exercises: [],
  });
  const rawAfterMarks = first.rawState();
  first.window.close();

  clock.advanceMinutes(40);
  const second = bootApp({ raw: rawAfterMarks, clock });
  assert.equal(second.loaded.status, 'ok');
  assert.equal(second.window.location.hash, '#/treino/1');
  assert.deepEqual(checkedStates(second.document), [true, false, true, false, true, false, false]);
  assert.match(second.document.querySelector('.progress-text').textContent, /^3 de 7 feitos · iniciado às 08:00$/);

  await goBackTo(second, '#/');
  assert.match(cardFor(second.document, 1).textContent, /Em andamento · 3\/7/);

  cardFor(second.document, 1).click();
  finishButton(second.document).click();
  assert.match(await answerDialog(second.document, 'confirm'), /^Faltam 4 exercícios de 7\. Deseja finalizar mesmo assim\?$/);
  await waitFor(() => second.window.location.hash === '#/concluido');

  const finishedText = second.document.querySelector('.finished').textContent;
  assert.match(finishedText, /Treino concluído/);
  assert.match(finishedText, /Dia 2 — Inferiores A/);
  assert.match(finishedText, /Terça-feira, 29 de dezembro de 2026/);
  assert.match(finishedText, /40 min/);
  assert.match(finishedText, /3 de 7 feitos/);

  const finalState = persisted(second);
  assert.equal(finalState.activeSession, null);
  const { exercises, ...entry } = finalState.history[0];
  assert.equal(finalState.history.length, 1);
  assert.deepEqual(entry, {
    planId: finalState.activePlanId,
    planHash: planOf(finalState).sourceHash,
    workoutIndex: 1,
    workoutName: 'Dia 2 — Inferiores A',
    done: 3,
    total: 7,
    startedAt: clock.now() - 40 * 60000,
    finishedAt: clock.now(),
    cycleWeek: 1,
  });
  assert.deepEqual(exercises.map((exercise) => [exercise.done, exercise.sets.length]), [0, 1, 2, 3, 4, 5, 6].map((position) => [[0, 2, 4].includes(position), 0]));

  [...second.document.querySelectorAll('.finished ~ .btn')].at(-1).click();
  await waitFor(() => second.window.location.hash === '#/');
  const card = cardFor(second.document, 1).textContent;
  assert.match(card, /Concluído nesta semana · 3\/7/);
  assert.doesNotMatch(card, /Em andamento/);

  second.document.querySelector('[data-action="history"]').click();
  const items = second.document.querySelectorAll('.history-item');
  assert.equal(items.length, 1);
  assert.match(items[0].textContent, /Dia 2 — Inferiores A.*29\/12\/2026 · 08:40 · 40 min.*3\/7/);
  second.window.close();
});

test('cada marcação é gravada antes de a tela ser atualizada', async () => {
  const snapshots = [];
  let documentRef = null;
  const env = await bootWithSample({
    wrapStorage: (storage) => ({
      ...storage,
      save(state) {
        if (documentRef?.querySelector('.progress-text')) {
          snapshots.push({ checked: checkedStates(documentRef), progress: documentRef.querySelector('.progress-text').textContent });
        }
        storage.save(state);
      },
    }),
  });
  documentRef = env.document;
  cardFor(env.document, 0).click();
  checkboxes(env.document)[0].click();
  assert.deepEqual(snapshots, [{ checked: Array(7).fill(false), progress: '0 de 7 feitos' }]);
  assert.equal(checkedStates(env.document)[0], true);
  assert.match(env.document.querySelector('.progress-text').textContent, /^1 de 7 feitos/);
  env.window.close();
});

test('falha ao gravar não altera a tela nem o estado', async () => {
  let failSaves = false;
  const env = await bootWithSample({
    wrapStorage: (storage) => ({
      ...storage,
      save(state) {
        if (failSaves) {
          const error = new Error('cheio');
          error.name = 'QuotaExceededError';
          throw error;
        }
        storage.save(state);
      },
    }),
  });
  const rawBefore = env.rawState();
  cardFor(env.document, 0).click();
  failSaves = true;
  checkboxes(env.document)[0].click();
  assert.equal(checkedStates(env.document)[0], false);
  assert.match(noticeText(env.document), /Sem espaço para salvar/);
  assert.equal(env.rawState(), rawBefore);
  env.window.close();
});

test('treino completo finaliza sem pedir confirmação', async () => {
  const env = await bootWithSample();
  cardFor(env.document, 2).click();
  markPositions(env.document, [0, 1, 2, 3, 4, 5, 6, 7]);
  finishButton(env.document).click();
  assert.equal(env.document.querySelector('.overlay'), null);
  assert.equal(env.window.location.hash, '#/concluido');
  assert.match(env.document.querySelector('.finished').textContent, /8 de 8 feitos/);
  env.window.close();
});

test('cancelar a finalização mantém a sessão em andamento', async () => {
  const env = await bootWithSample();
  cardFor(env.document, 0).click();
  markPositions(env.document, [1]);
  finishButton(env.document).click();
  assert.match(await answerDialog(env.document, 'cancel'), /Faltam 6 exercícios/);
  assert.equal(env.window.location.hash, '#/treino/0');
  assert.deepEqual(persisted(env).activeSession.done, [1]);
  assert.deepEqual(persisted(env).history, []);
  env.window.close();
});

test('desmarcar tudo desabilita "Finalizar treino" e não deixa sessão em andamento', async () => {
  const env = await bootWithSample();
  cardFor(env.document, 0).click();
  markPositions(env.document, [3]);
  assert.equal(finishButton(env.document).disabled, false);
  markPositions(env.document, [3]);
  assert.equal(finishButton(env.document).disabled, true);
  assert.equal(persisted(env).activeSession, null);
  assert.deepEqual(persisted(env).history, []);
  env.window.close();
});

test('marcar outro treino com sessão em andamento pede para descartar', async () => {
  const env = await bootWithSample();
  cardFor(env.document, 0).click();
  markPositions(env.document, [0, 1]);
  await goBackTo(env, '#/');
  cardFor(env.document, 3).click();
  assert.match(env.document.querySelector('.note').textContent, /Dia 1 — Superiores A” está em andamento/);

  checkboxes(env.document)[2].click();
  assert.match(await answerDialog(env.document, 'cancel'), /Dia 1 — Superiores A” está em andamento \(2\/7\)/);
  assert.equal(checkedStates(env.document)[2], false);
  assert.equal(persisted(env).activeSession.workoutIndex, 0);

  checkboxes(env.document)[2].click();
  await answerDialog(env.document, 'confirm');
  await waitFor(() => checkedStates(env.document)[2]);
  assert.deepEqual(
    { workoutIndex: persisted(env).activeSession.workoutIndex, done: persisted(env).activeSession.done },
    { workoutIndex: 3, done: [2] },
  );
  assert.ok(env.document.querySelector('.note').hidden);
  env.window.close();
});

test('reimportar o mesmo arquivo não altera nada', async () => {
  const env = await bootWithSample();
  cardFor(env.document, 0).click();
  markPositions(env.document, [0]);
  await goBackTo(env, '#/');
  const rawBefore = env.rawState();
  await importAndWait(env.window, readSample());
  assert.match(noticeText(env.document), /Este plano já está carregado\. Nada foi alterado\./);
  assert.equal(env.document.querySelector('.overlay'), null);
  assert.equal(env.rawState(), rawBefore);
  env.window.close();
});

test('reimportar conteúdo diferente pede confirmação, substitui o plano, preserva histórico e descarta sessão', async () => {
  const env = await bootWithSample();
  cardFor(env.document, 0).click();
  markPositions(env.document, [0, 1, 2, 3, 4, 5, 6]);
  finishButton(env.document).click();
  await goBackTo(env, '#/');
  cardFor(env.document, 1).click();
  markPositions(env.document, [0]);
  await goBackTo(env, '#/');

  const changed = readSample().replace('<tr><td>Rosca direta barra W</td><td>2</td><td>10–12</td></tr>', '');
  const rawBefore = env.rawState();
  selectFile(env.window, changed);
  assert.match(await answerDialog(env.document, 'cancel'), /O histórico será mantido\. O treino em andamento será descartado\./);
  assert.equal(env.rawState(), rawBefore);

  selectFile(env.window, changed);
  const message = await answerDialog(env.document, 'confirm');
  assert.match(message, /4 treinos e 28 exercícios/);
  await waitFor(() => /carregado/.test(noticeText(env.document)));
  const state = persisted(env);
  assert.equal(planOf(state).workouts[0].exercises.length, 6);
  assert.notEqual(planOf(state).sourceHash, JSON.parse(rawBefore).plans[0].sourceHash);
  assert.equal(state.activeSession, null);
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].workoutName, 'Dia 1 — Superiores A');
  assert.doesNotMatch(cardFor(env.document, 0).textContent, /Concluído hoje/);
  env.window.close();
});

test('arquivo inválido exibe bloco e linha e não grava nada', async () => {
  const env = bootApp();
  const invalid = readSample().replace(
    '<tr><td>Cadeira extensora</td><td>2</td><td>12–15</td></tr>',
    '<tr><td>Cadeira extensora</td><td>2</td><td>12–15</td><td>extra</td></tr>',
  );
  await importAndWait(env.window, invalid);
  assert.match(
    noticeText(env.document),
    /Não foi possível importar o arquivo\. Bloco 2 \(Dia 2 — Inferiores A\), linha 3: esperadas 3 colunas .* Nenhum dado foi alterado\./,
  );
  assert.equal(env.rawState(), null);
  assert.ok(env.document.querySelector('.empty'));
  env.window.close();
});

test('arquivo que não é UTF-8 é rejeitado sem gravar', async () => {
  const env = await bootWithSample();
  const rawBefore = env.rawState();
  await importAndWait(env.window, new Uint8Array([0x3c, 0x68, 0xff, 0xfe, 0x3e]));
  assert.match(noticeText(env.document), /não está codificado em UTF-8/);
  assert.equal(env.rawState(), rawBefore);
  env.window.close();
});

const isOwnLogo = (node) =>
  node.tagName === 'IMG' && node.getAttribute('src') === 'konglift_logo.png' && Boolean(node.closest('.topbar, .empty'));
const foreignNodes = (root) => [...root.querySelectorAll('img, script, b')].filter((node) => !isOwnLogo(node));

test('conteúdo hostil é exibido como texto e nenhum script executa', async () => {
  const env = bootApp();
  await importAndWait(env.window, readHostile());
  assert.equal(env.window.__pwned, undefined);
  const root = env.document.getElementById('app');
  assert.deepEqual(foreignNodes(root), []);
  assert.equal(cardFor(env.document, 0).querySelector('.card-title').textContent, 'Dia <b>1</b>');
  cardFor(env.document, 0).click();
  const names = [...env.document.querySelectorAll('.exercise-name')].map((node) => node.textContent);
  assert.deepEqual(names, ['<img src=x onerror="window.__pwned=\'texto\'">', 'Remada']);
  assert.deepEqual(foreignNodes(root), []);
  assert.equal(env.window.__pwned, undefined);
  env.window.close();
});

for (const [description, raw, reason] of [
  ['JSON corrompido', '{"schemaVersion":1,"plan":', /não é JSON válido/],
  ['schemaVersion desconhecido', JSON.stringify({ schemaVersion: 99, plan: null, activeSession: null, history: [] }), /schemaVersion desconhecido \(99\)/],
]) {
  test(`${description}: mostra erro, preserva o dado bruto e não sobrescreve`, async () => {
    const env = bootApp({ raw });
    assert.equal(env.loaded.status, 'corrupted');
    const errorCard = env.document.querySelector('.error-card');
    assert.match(errorCard.textContent, reason);
    assert.equal(errorCard.querySelector('textarea').value, raw);
    assert.equal(env.document.querySelector('[data-action="import"]'), null);
    selectFile(env.window, readSample());
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(env.rawState(), raw);
    env.window.close();
  });
}

test('recomeçar após erro guarda cópia do dado bruto antes de liberar o app', async () => {
  const raw = '{"quebrado":';
  const clock = createClock();
  const env = bootApp({ raw, clock });
  env.document.querySelector('[data-action="archive"]').click();
  assert.match(await answerDialog(env.document, 'confirm'), /cópia de segurança/);
  await waitFor(() => env.document.querySelector('.empty'));
  assert.equal(env.window.localStorage.getItem(`${BACKUP_KEY_PREFIX}${clock.now()}`), raw);
  assert.equal(env.window.localStorage.getItem(STORAGE_KEY), null);
  await importAndWait(env.window, readSample());
  assert.equal(planOf(persisted(env)).workouts.length, 4);
  env.window.close();
});

test('voltar navega entre as telas antes de sair', async () => {
  const env = await bootWithSample();
  assert.equal(env.window.history.state.depth, 0);

  env.document.querySelector('[data-action="history"]').click();
  assert.equal(env.window.location.hash, '#/historico');
  await goBackTo(env, '#/');
  assert.equal(env.document.querySelectorAll('.workout-card').length, 4);

  cardFor(env.document, 2).click();
  env.document.querySelector('.topbar .icon-btn').click();
  await waitFor(() => env.window.location.hash === '#/');
  assert.equal(env.window.history.state.depth, 0);
  env.window.close();
});

test('plano sem ciclo: "Concluído hoje" desaparece no dia seguinte', async () => {
  const clock = createClock(new Date(2026, 11, 29, 22, 0).getTime());
  const env = bootApp({ clock });
  await importAndWait(env.window, readSampleWithoutCycle());
  assert.equal(planOf(persisted(env)).cycle, null);
  assert.equal(env.document.querySelector('.cycle-card'), null);
  cardFor(env.document, 0).click();
  markPositions(env.document, [0]);
  finishButton(env.document).click();
  await answerDialog(env.document, 'confirm');
  await waitFor(() => env.window.location.hash === '#/concluido');
  await goBackTo(env, '#/');
  assert.match(cardFor(env.document, 0).textContent, /Concluído hoje · 1\/7/);
  clock.current = new Date(2026, 11, 30, 0, 10).getTime();
  env.document.querySelector('[data-action="history"]').click();
  await goBackTo(env, '#/');
  assert.doesNotMatch(cardFor(env.document, 0).textContent, /Concluído hoje/);
  env.window.close();
});

test('formatação de duração arredonda para o minuto mais próximo', () => {
  assert.equal(formatDuration(29_999), 'menos de 1 min');
  assert.equal(formatDuration(30_000), '1 min');
  assert.equal(formatDuration(4 * 60000 + 29_999), '4 min');
  assert.equal(formatDuration(4 * 60000 + 45_000), '5 min');
  assert.equal(formatDuration(42 * 60000), '42 min');
  assert.equal(formatDuration(59 * 60000 + 30_000), '1 h 00 min');
  assert.equal(formatDuration(65 * 60000), '1 h 05 min');
});

test('ponte Android: marcações vão para o arquivo e o app é recriado a partir dele', async () => {
  const bridge = createFakeBridge();
  const clock = createClock();
  const first = bootApp({ bridge, clock });
  await importAndWait(first.window, readSample());
  cardFor(first.document, 3).click();
  markPositions(first.document, [1, 6]);
  assert.deepEqual(JSON.parse(bridge.content).activeSession.done, [1, 6]);
  assert.equal(first.window.localStorage.length, 0);
  first.window.close();

  const second = bootApp({ bridge, clock });
  assert.equal(second.window.location.hash, '#/treino/3');
  assert.deepEqual(checkedStates(second.document), [false, true, false, false, false, false, true]);
  second.window.close();
});

test('ponte Android: save false não altera tela nem estado e mostra erro', async () => {
  const bridge = createFakeBridge();
  const env = await bootWithSample({ bridge });
  cardFor(env.document, 0).click();
  const before = bridge.content;
  bridge.failSaves = true;
  checkboxes(env.document)[0].click();
  assert.equal(checkedStates(env.document)[0], false);
  assert.match(env.document.querySelector('.progress-text').textContent, /^0 de 7 feitos/);
  assert.match(noticeText(env.document), /Não foi possível gravar os dados no aparelho\./);
  assert.equal(bridge.content, before);
  env.window.close();
});

test('ponte Android: falha de leitura impede o início sem gravar nada', () => {
  const bridge = createFakeBridge({ content: 'dado existente', failLoad: true });
  assert.throws(() => bootApp({ bridge }), { name: 'StorageUnavailableError' });
  assert.equal(bridge.content, 'dado existente');
});

test('voltar do sistema: com diálogo aberto fecha só o diálogo e permanece na tela', async () => {
  const env = await bootWithSample();
  cardFor(env.document, 0).click();
  markPositions(env.document, [0]);
  finishButton(env.document).click();
  await waitFor(() => env.document.querySelector('.overlay'));
  assert.equal(env.app.handleBack(), true);
  assert.equal(env.document.querySelector('.overlay'), null);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(env.window.location.hash, '#/treino/0');
  assert.deepEqual(persisted(env).history, []);
  assert.deepEqual(persisted(env).activeSession.done, [0]);
  env.window.close();
});

test('voltar do sistema: navega entre telas e só libera a saída na tela inicial', async () => {
  const env = await bootWithSample();
  cardFor(env.document, 1).click();
  assert.equal(env.app.handleBack(), true);
  await waitFor(() => env.window.location.hash === '#/');
  env.document.querySelector('[data-action="history"]').click();
  assert.equal(env.app.handleBack(), true);
  await waitFor(() => env.window.location.hash === '#/');
  assert.equal(env.app.handleBack(), false);
  assert.equal(env.window.location.hash, '#/');
  env.window.close();
});

test('voltar do sistema: após retomada, primeiro volta ao início e depois sai', async () => {
  const first = await bootWithSample();
  cardFor(first.document, 2).click();
  markPositions(first.document, [0]);
  const raw = first.rawState();
  first.window.close();
  const second = bootApp({ raw });
  assert.equal(second.window.location.hash, '#/treino/2');
  assert.equal(second.app.handleBack(), true);
  await waitFor(() => second.window.location.hash === '#/');
  assert.equal(second.app.handleBack(), false);
  second.window.close();
});

test('voltar do sistema: na tela de erro de dados, diálogo fecha e depois sai', async () => {
  const env = bootApp({ raw: '{quebrado' });
  env.document.querySelector('[data-action="archive"]').click();
  await waitFor(() => env.document.querySelector('.overlay'));
  assert.equal(env.app.handleBack(), true);
  assert.equal(env.document.querySelector('.overlay'), null);
  assert.ok(env.document.querySelector('.error-card'));
  assert.equal(env.app.handleBack(), false);
  assert.equal(env.rawState(), '{quebrado');
  env.window.close();
});

const cycleCardText = (document) => document.querySelector('.cycle-card')?.textContent ?? '';
const clickAction = (document, action) => document.querySelector(`[data-action="${action}"]`).click();

async function finishFirstExercise(env, workoutIndex) {
  cardFor(env.document, workoutIndex).click();
  markPositions(env.document, [0]);
  finishButton(env.document).click();
  await answerDialog(env.document, 'confirm');
  await waitFor(() => env.window.location.hash === '#/concluido');
  [...env.document.querySelectorAll('.finished ~ .btn')].at(-1).click();
  await waitFor(() => env.window.location.hash === '#/');
}

test('ciclo: pendente até o primeiro treino, depois semana 1 de 6 com esforço e contagem', async () => {
  const env = await bootWithSample();
  assert.match(cycleCardText(env.document), /Ciclo de 6 semanas: começa no seu primeiro treino/);
  cardFor(env.document, 0).click();
  assert.equal(env.document.querySelector('.week-effort').textContent, 'Semana 1 de 6 · 3–4 RIR');
  await goBackTo(env, '#/');

  await finishFirstExercise(env, 0);
  const text = cycleCardText(env.document);
  assert.match(text, /Semana 1 de 6/);
  assert.match(text, /3–4 RIR/);
  assert.match(text, /Finalize cada série sentindo/);
  assert.match(text, /Treinos nesta semana: 1 de 4/);
  assert.match(text, /O que é RIR\?/);
  assert.ok(env.document.querySelector('[data-action="cycle-prev"]').disabled);
  assert.equal(planOf(persisted(env)).cycleStart, '2026-12-29');

  clickAction(env.document, 'history');
  assert.match(env.document.querySelector('.history-item .meta').textContent, /· Semana 1$/);
  env.window.close();
});

test('ciclo: ajuste manual com confirmação até a semana 6, conclusão e novo ciclo', async () => {
  const env = await bootWithSample();
  await finishFirstExercise(env, 0);

  clickAction(env.document, 'cycle-next');
  assert.match(await answerDialog(env.document, 'cancel'), /adiantado em 7 dias.*semana 2 de 6/);
  assert.match(cycleCardText(env.document), /Semana 1 de 6/);

  for (let week = 2; week <= 6; week += 1) {
    clickAction(env.document, 'cycle-next');
    await answerDialog(env.document, 'confirm');
    await waitFor(() => cycleCardText(env.document).includes(`Semana ${week} de 6`), { message: `semana ${week}` });
  }
  assert.match(cycleCardText(env.document), /1–2 RIR/);
  assert.match(cycleCardText(env.document), /Treinos nesta semana: 0 de 4/);

  clickAction(env.document, 'cycle-next');
  assert.match(await answerDialog(env.document, 'confirm'), /marca o ciclo de 6 semanas como concluído/);
  await waitFor(() => cycleCardText(env.document).includes('Ciclo de 6 semanas concluído'));
  assert.equal(env.document.querySelector('[data-action="cycle-next"]'), null);
  cardFor(env.document, 1).click();
  assert.equal(env.document.querySelector('.week-effort'), null);
  await goBackTo(env, '#/');

  clickAction(env.document, 'cycle-restart');
  assert.match(await answerDialog(env.document, 'confirm'), /histórico é preservado/);
  await waitFor(() => cycleCardText(env.document).includes('começa no seu primeiro treino'));
  assert.equal(planOf(persisted(env)).cycleStart, null);
  assert.equal(persisted(env).history.length, 1);
  env.window.close();
});

test('reimportar o mesmo arquivo gerado por parser anterior atualiza o plano e preserva sessão e histórico', async () => {
  const fresh = await bootWithSample();
  const current = persisted(fresh);
  fresh.window.close();
  const legacy = {
    schemaVersion: 1,
    plan: { hash: planOf(current).sourceHash, importedAt: 1, title: planOf(current).title, subtitle: planOf(current).subtitle, workouts: planOf(current).workouts },
    activeSession: { planHash: planOf(current).sourceHash, workoutIndex: 2, startedAt: 5, done: [1, 3] },
    history: [{ planHash: planOf(current).sourceHash, workoutIndex: 0, workoutName: 'Dia 1 — Superiores A', done: 7, total: 7, startedAt: 2, finishedAt: 3 }],
  };
  const env = bootApp({ raw: JSON.stringify(legacy) });
  await goBackTo(env, '#/');
  assert.equal(env.document.querySelector('.cycle-card'), null);

  await importAndWait(env.window, readSample());
  assert.match(noticeText(env.document), /Plano atualizado/);
  const state = persisted(env);
  assert.equal(state.schemaVersion, 3);
  assert.equal(planOf(state).parserVersion, 2);
  assert.equal(planOf(state).cycle.weeks, 6);
  const { planHash, ...legacySession } = legacy.activeSession;
  assert.equal(planHash, planOf(state).sourceHash);
  assert.deepEqual(state.activeSession, { ...legacySession, planId: state.activePlanId, exercises: [] });
  assert.deepEqual(state.history, [{ ...legacy.history[0], cycleWeek: null, planId: state.activePlanId, exercises: null }]);
  assert.equal(planOf(state).cycleStart, null);
  assert.match(cycleCardText(env.document), /começa no seu primeiro treino/);

  const rawBefore = env.rawState();
  await importAndWait(env.window, readSample());
  assert.match(noticeText(env.document), /já está carregado/);
  assert.equal(env.rawState(), rawBefore);
  env.window.close();
});

test('tabela de progressão inválida faz a importação inteira falhar sem gravar', async () => {
  const env = bootApp();
  const invalid = readSample().replace('Semanas 3–4', 'Semanas 4–5');
  await importAndWait(env.window, invalid);
  assert.match(noticeText(env.document), /Tabela de progressão, linha 2: falta a semana 3/);
  assert.equal(env.rawState(), null);
  env.window.close();
});

const badgeOf = (document, index) => cardFor(document, index).querySelector('.badge-done')?.textContent ?? null;
const badges = (document) => [0, 1, 2, 3].map((index) => badgeOf(document, index));

async function finishPositions(env, workoutIndex, positions) {
  cardFor(env.document, workoutIndex).click();
  markPositions(env.document, positions);
  finishButton(env.document).click();
  await answerDialog(env.document, 'confirm');
  await waitFor(() => env.window.location.hash === '#/concluido');
  await goBackTo(env, '#/');
}

async function shiftWeek(env, action) {
  clickAction(env.document, action);
  await answerDialog(env.document, 'confirm');
  await waitFor(() => !env.document.querySelector('.overlay'));
}

test('selos com ciclo: só na semana corrente, somem ao mudar de semana e voltam ao retornar', async () => {
  const env = await bootWithSample();
  await finishPositions(env, 1, [0, 1]);
  assert.deepEqual(badges(env.document), [null, 'Concluído nesta semana · 2/7', null, null]);
  assert.match(cycleCardText(env.document), /Treinos nesta semana: 1 de 4/);
  const history = env.rawState() && persisted(env).history;

  await shiftWeek(env, 'cycle-next');
  assert.deepEqual(badges(env.document), [null, null, null, null]);
  assert.match(cycleCardText(env.document), /Semana 2 de 6[\s\S]*Treinos nesta semana: 0 de 4/);
  assert.deepEqual(persisted(env).history, history);

  await shiftWeek(env, 'cycle-prev');
  assert.deepEqual(badges(env.document), [null, 'Concluído nesta semana · 2/7', null, null]);
  assert.match(cycleCardText(env.document), /Semana 1 de 6[\s\S]*Treinos nesta semana: 1 de 4/);
  assert.deepEqual(persisted(env).history, history);
  env.window.close();
});

test('selos com ciclo: concluído e novo ciclo pendente ficam sem selo, histórico intacto', async () => {
  const clock = createClock();
  const env = await bootWithSample({ clock });
  await finishPositions(env, 0, [0]);
  clock.advanceMinutes(5);
  const history = persisted(env).history;
  for (let week = 2; week <= 7; week += 1) await shiftWeek(env, 'cycle-next');
  assert.match(cycleCardText(env.document), /Ciclo de 6 semanas concluído/);
  assert.deepEqual(badges(env.document), [null, null, null, null]);

  clickAction(env.document, 'cycle-restart');
  await answerDialog(env.document, 'confirm');
  await waitFor(() => cycleCardText(env.document).includes('começa no seu primeiro treino'));
  assert.deepEqual(badges(env.document), [null, null, null, null]);
  assert.deepEqual(persisted(env).history, history);

  clock.advanceMinutes(5);
  await finishPositions(env, 2, [0]);
  assert.deepEqual(badges(env.document), [null, null, 'Concluído nesta semana · 1/8', null]);
  assert.match(cycleCardText(env.document), /Semana 1 de 6[\s\S]*Treinos nesta semana: 1 de 4/);
  assert.equal(persisted(env).history.length, 2);
  env.window.close();
});

test('selos com ciclo: duas sessões na semana mostram a mais completa; em empate, a mais recente', async () => {
  const clock = createClock();
  const env = await bootWithSample({ clock });
  await finishPositions(env, 0, [0, 1, 2]);
  clock.advanceMinutes(60);
  await finishPositions(env, 0, [0]);
  assert.equal(badgeOf(env.document, 0), 'Concluído nesta semana · 3/7');
  clock.advanceMinutes(60);
  await finishPositions(env, 0, [3, 4, 5]);
  const state = persisted(env);
  assert.deepEqual(state.history.map((entry) => [entry.done, entry.cycleWeek]), [[3, 1], [1, 1], [3, 1]]);
  assert.equal(badgeOf(env.document, 0), 'Concluído nesta semana · 3/7');
  env.window.close();
});

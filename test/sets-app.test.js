import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STORAGE_KEY, StorageLimitError } from '../app/src/main/assets/storage.js';
import { createBridgeUpdateIO, createBrowserUpdateIO, RELEASES_URL } from '../app/src/main/assets/updates.js';
import { APP_VERSION } from '../app/src/main/assets/backup.js';
import {
  bootApp,
  createClock,
  createFakeUpdateIO,
  readSample,
  waitFor,
  answerDialog,
  noticeText,
  cardFor,
  checkboxes,
  importAndWait,
  createFakeBridge,
} from './helpers.js';

const exerciseItem = (document, position) => document.querySelectorAll('.exercise-list > .exercise')[position];
const setsToggle = (document, position) => exerciseItem(document, position).querySelector('[data-action="sets"]');
const panel = (document, position) => exerciseItem(document, position).querySelector('.sets-panel');
const field = (document, position, name) => panel(document, position).querySelector(`[data-field="${name}"]`);
const savedRows = (document, position) =>
  [...panel(document, position).querySelectorAll('.set-saved .set-value')].map((node) => node.textContent);
const persisted = (env) => env.persisted();

function openSets(document, position) {
  if (setsToggle(document, position).getAttribute('aria-expanded') !== 'true') setsToggle(document, position).click();
  return panel(document, position);
}

function typeSet(document, position, load, reps) {
  openSets(document, position);
  field(document, position, 'load').value = load;
  field(document, position, 'reps').value = reps;
  panel(document, position).querySelector('[data-action="confirm-set"]').click();
}

async function bootOnWorkout(workoutIndex, options = {}) {
  const env = bootApp(options);
  await importAndWait(env.window, readSample());
  cardFor(env.document, workoutIndex).click();
  return env;
}

async function goHome(env) {
  env.window.history.back();
  await waitFor(() => env.window.location.hash === '#/');
}

async function finishWorkout(env) {
  env.document.querySelector('[data-action="finish"]').click();
  if (await waitFor(() => env.document.querySelector('.overlay') || env.window.location.hash === '#/concluido')) {
    if (env.document.querySelector('.overlay')) await answerDialog(env.document, 'confirm');
  }
  await waitFor(() => env.window.location.hash === '#/concluido');
}

test('séries: número inicial vem do plano, painel abre e fecha e só a próxima série tem campos', async () => {
  const env = await bootOnWorkout(1);
  assert.equal(setsToggle(env.document, 0).textContent, 'Séries 0/3');
  assert.equal(setsToggle(env.document, 2).textContent, 'Séries 0/2');
  assert.ok(panel(env.document, 0).hidden);
  openSets(env.document, 0);
  assert.equal(panel(env.document, 0).hidden, false);
  assert.equal(setsToggle(env.document, 0).getAttribute('aria-expanded'), 'true');
  assert.equal(panel(env.document, 0).querySelectorAll('.set-entry').length, 1);
  assert.equal(panel(env.document, 0).querySelectorAll('.set-pending').length, 2);
  assert.equal(field(env.document, 0, 'load').getAttribute('inputmode'), 'decimal');
  assert.equal(field(env.document, 0, 'reps').getAttribute('inputmode'), 'numeric');
  assert.equal(panel(env.document, 0).querySelector('.last-execution'), null);
  assert.doesNotMatch(panel(env.document, 0).textContent, /null|undefined/);
  assert.equal(panel(env.document, 0).firstElementChild.className, 'set-list');
  setsToggle(env.document, 0).click();
  assert.ok(panel(env.document, 0).hidden);
  assert.equal(persisted(env).activeSession, null, 'abrir o painel não grava nada');
  env.window.close();
});

test('confirmar série com vírgula grava em gramas, inicia a sessão e não marca o exercício', async () => {
  const clock = createClock();
  const env = await bootOnWorkout(1, { clock });
  clock.advanceMinutes(3);
  typeSet(env.document, 0, '42,5', '10');
  assert.deepEqual(savedRows(env.document, 0), ['42,5 kg × 10']);
  const { activeSession } = persisted(env);
  assert.equal(activeSession.startedAt, clock.now());
  assert.deepEqual(activeSession.done, []);
  assert.deepEqual(activeSession.exercises, [{ position: 0, planned: 3, sets: [{ loadGrams: 42500, reps: 10, at: clock.now() }] }]);
  assert.equal(checkboxes(env.document)[0].checked, false);
  assert.equal(setsToggle(env.document, 0).textContent, 'Séries 1/3');
  assert.match(env.document.querySelector('.progress-text').textContent, /^0 de 7 feitos · iniciado às 08:03 · 1 série$/);
  assert.equal(env.document.querySelector('[data-action="finish"]').disabled, false);
  assert.equal(env.document.activeElement, field(env.document, 0, 'load'), 'foco vai para a próxima série');
  typeSet(env.document, 0, '45.25', '8');
  typeSet(env.document, 0, '', '12');
  assert.deepEqual(savedRows(env.document, 0), ['42,5 kg × 10', '45,25 kg × 8', 'peso do corpo × 12']);
  env.window.close();
});

test('valores inválidos mostram o erro no painel e não gravam nada', async () => {
  const env = await bootOnWorkout(1);
  const before = env.rawState();
  for (const [load, reps, message] of [
    ['40', '', /Repetições obrigatórias/],
    ['40', '0', /Repetições obrigatórias/],
    ['40', '1000', /Repetições obrigatórias/],
    ['1000', '8', /Carga inválida/],
    ['42,555', '8', /Carga inválida/],
    ['abc', '8', /Carga inválida/],
  ]) {
    typeSet(env.document, 0, load, reps);
    const error = panel(env.document, 0).querySelector('.set-error');
    assert.equal(error.hidden, false, `${load}/${reps}`);
    assert.match(error.textContent, message);
    assert.equal(env.rawState(), before);
  }
  assert.equal(field(env.document, 0, 'load').value, 'abc', 'o que foi digitado continua no campo');
  env.window.close();
});

test('Enter na carga vai para repetições e Enter nas repetições confirma', async () => {
  const env = await bootOnWorkout(1);
  openSets(env.document, 0);
  field(env.document, 0, 'load').value = '50';
  field(env.document, 0, 'load').dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Enter' }));
  assert.equal(env.document.activeElement, field(env.document, 0, 'reps'));
  field(env.document, 0, 'reps').value = '6';
  field(env.document, 0, 'reps').dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Enter' }));
  assert.deepEqual(savedRows(env.document, 0), ['50 kg × 6']);
  env.window.close();
});

test('confirmar todas as séries previstas marca o exercício; desmarcar não apaga as séries', async () => {
  const env = await bootOnWorkout(1);
  typeSet(env.document, 2, '30', '12');
  assert.equal(checkboxes(env.document)[2].checked, false);
  typeSet(env.document, 2, '30', '11');
  assert.equal(checkboxes(env.document)[2].checked, true);
  assert.ok(exerciseItem(env.document, 2).classList.contains('done'));
  assert.equal(panel(env.document, 2).querySelector('.set-entry'), null, 'sem campos após completar o previsto');
  checkboxes(env.document)[2].click();
  assert.equal(checkboxes(env.document)[2].checked, false);
  assert.deepEqual(savedRows(env.document, 2), ['30 kg × 12', '30 kg × 11']);
  assert.equal(persisted(env).activeSession.exercises[0].sets.length, 2);
  env.window.close();
});

test('marcação manual sem cargas continua funcionando e finaliza sem séries', async () => {
  const env = await bootOnWorkout(0);
  checkboxes(env.document)[1].click();
  await finishWorkout(env);
  const [entry] = persisted(env).history;
  assert.equal(entry.done, 1);
  assert.ok(entry.exercises.every((exercise) => exercise.sets.length === 0));
  assert.doesNotMatch(env.document.querySelector('.finished').textContent, /Séries/);
  env.window.close();
});

test('remover série pede confirmação; sem marcações nem séries a sessão é descartada', async () => {
  const env = await bootOnWorkout(1);
  typeSet(env.document, 0, '60', '8');
  const removeButton = () => panel(env.document, 0).querySelector('[data-action="remove-set"]');
  removeButton().click();
  assert.match(await answerDialog(env.document, 'cancel'), /^Série 1 de “Agachamento livre”: 60 kg × 8\. Esta série registrada será apagada\.$/);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(savedRows(env.document, 0), ['60 kg × 8']);
  assert.equal(persisted(env).activeSession.exercises[0].sets.length, 1);
  removeButton().click();
  await answerDialog(env.document, 'confirm');
  await waitFor(() => savedRows(env.document, 0).length === 0);
  assert.equal(persisted(env).activeSession, null);
  assert.equal(env.document.querySelector('[data-action="finish"]').disabled, true);
  assert.match(env.document.querySelector('.progress-text').textContent, /^0 de 7 feitos$/);
  env.window.close();
});

test('adicionar e remover séries previstas; não dá para prever menos que as registradas', async () => {
  const env = await bootOnWorkout(1);
  openSets(env.document, 2);
  const more = () => panel(env.document, 2).querySelector('[data-action="more-sets"]');
  const fewer = () => panel(env.document, 2).querySelector('[data-action="fewer-sets"]');
  more().click();
  assert.equal(setsToggle(env.document, 2).textContent, 'Séries 0/3');
  assert.equal(persisted(env).activeSession, null, 'ajuste sem sessão não grava');
  typeSet(env.document, 2, '20', '15');
  assert.equal(persisted(env).activeSession.exercises[0].planned, 3);
  more().click();
  assert.equal(persisted(env).activeSession.exercises[0].planned, 4);
  for (let i = 0; i < 3; i += 1) fewer().click();
  assert.equal(setsToggle(env.document, 2).textContent, 'Séries 1/1');
  assert.ok(fewer().disabled);
  for (let i = 0; i < 25; i += 1) if (!more().disabled) more().click();
  assert.equal(setsToggle(env.document, 2).textContent, 'Séries 1/20');
  env.window.close();
});

test('última execução do mesmo exercício aparece como sugestão distinta e só vira valor ao usar e confirmar', async () => {
  const clock = createClock();
  const env = await bootOnWorkout(1, { clock });
  typeSet(env.document, 2, '42,5', '10');
  typeSet(env.document, 2, '40', '12');
  await finishWorkout(env);
  await goHome(env);
  clock.advanceMinutes(60 * 24);
  cardFor(env.document, 3).click();
  openSets(env.document, 4);
  const last = panel(env.document, 4).querySelector('.last-execution');
  assert.equal(last.textContent, 'Última vez (29/12/2026): 42,5 kg × 10 · 40 kg × 12');
  assert.equal(field(env.document, 4, 'load').value, '');
  assert.equal(field(env.document, 4, 'load').placeholder, '42,5');
  assert.equal(field(env.document, 4, 'reps').placeholder, '10');
  assert.equal(persisted(env).activeSession, null);
  panel(env.document, 4).querySelector('[data-action="use-suggestion"]').click();
  assert.deepEqual([field(env.document, 4, 'load').value, field(env.document, 4, 'reps').value], ['42,5', '10']);
  assert.equal(persisted(env).activeSession, null, 'usar a sugestão não grava');
  panel(env.document, 4).querySelector('[data-action="confirm-set"]').click();
  assert.deepEqual(savedRows(env.document, 4), ['42,5 kg × 10']);
  assert.equal(field(env.document, 4, 'load').placeholder, '40', 'segunda série sugere a segunda da última vez');
  assert.match(panel(env.document, 4).querySelector('[data-action="use-suggestion"]').textContent, /40 kg × 12/);
  env.window.close();
});

test('séries sobrevivem ao fechar e reabrir o app e finalizar só com séries é permitido', async () => {
  const clock = createClock();
  const first = await bootOnWorkout(1, { clock });
  typeSet(first.document, 1, '100', '10');
  const entries = first.entries();
  first.window.close();
  const second = bootApp({ entries, clock });
  assert.equal(second.window.location.hash, '#/treino/1');
  assert.equal(setsToggle(second.document, 1).textContent, 'Séries 1/3');
  openSets(second.document, 1);
  assert.deepEqual(savedRows(second.document, 1), ['100 kg × 10']);
  clock.advanceMinutes(30);
  await finishWorkout(second);
  assert.match(second.document.querySelector('.finished').textContent, /Séries1 registrada/);
  const [entry] = persisted(second).history;
  assert.equal(entry.done, 0);
  assert.deepEqual(entry.exercises[1].sets, [{ loadGrams: 100000, reps: 10, at: clock.now() - 30 * 60000 }]);
  second.window.close();
});

test('registrar série em outro treino pede para descartar o em andamento, citando as séries', async () => {
  const env = await bootOnWorkout(0);
  typeSet(env.document, 0, '50', '8');
  checkboxes(env.document)[3].click();
  await goHome(env);
  cardFor(env.document, 2).click();
  openSets(env.document, 0);
  field(env.document, 0, 'load').value = '30';
  field(env.document, 0, 'reps').value = '10';
  panel(env.document, 0).querySelector('[data-action="confirm-set"]').click();
  assert.match(await answerDialog(env.document, 'cancel'), /\(1\/7, 1 série registrada\)/);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(persisted(env).activeSession.workoutIndex, 0);
  panel(env.document, 0).querySelector('[data-action="confirm-set"]').click();
  await answerDialog(env.document, 'confirm');
  await waitFor(() => savedRows(env.document, 0).length === 1);
  assert.equal(persisted(env).activeSession.workoutIndex, 2);
  env.window.close();
});

test('detalhe da sessão no histórico: exercícios, séries, cargas e repetições', async () => {
  const env = await bootOnWorkout(1);
  typeSet(env.document, 0, '80', '8');
  typeSet(env.document, 0, '', '15');
  checkboxes(env.document)[3].click();
  await finishWorkout(env);
  await goHome(env);
  env.document.querySelector('[data-action="history"]').click();
  env.document.querySelector('.history-item').click();
  assert.equal(env.window.location.hash, '#/historico/0');
  const text = env.document.querySelector('#app').textContent;
  assert.match(text, /Dia 2 — Inferiores A/);
  assert.match(text, /Exercícios1 de 7 feitos/);
  assert.match(text, /Séries2/);
  const exercises = [...env.document.querySelectorAll('.detail-exercise')];
  assert.equal(exercises.length, 7);
  assert.equal(exercises[0].querySelector('.exercise-name').textContent, 'Agachamento livre');
  assert.deepEqual([...exercises[0].querySelectorAll('.detail-sets li')].map((li) => li.textContent), ['Série 1: 80 kg × 8', 'Série 2: peso do corpo × 15']);
  assert.match(exercises[0].textContent, /Não marcado/);
  assert.ok(exercises[3].classList.contains('done'));
  assert.match(exercises[3].textContent, /FeitoSem séries registradas/);
  env.window.history.back();
  await waitFor(() => env.window.location.hash === '#/historico');
  env.window.close();
});

test('sessão antiga, sem cargas, aparece no detalhe como sem detalhes', async () => {
  const raw = readFileSync(new URL('./fixtures/compat/estado_1.1.0.json', import.meta.url), 'utf8');
  const env = bootApp({ raw });
  env.window.location.hash = '#/historico/0';
  await waitFor(() => env.document.querySelector('[data-section="no-details"]'));
  assert.match(env.document.querySelector('[data-section="no-details"]').textContent, /antes da versão 1\.2\.0/);
  assert.equal(env.document.querySelector('.detail-exercise'), null);
  env.window.location.hash = '#/historico/99';
  await waitFor(() => env.document.querySelector('.history-list'));
  env.window.close();
});

test('aviso de limite aparece na tela inicial e no backup ao passar de 80%', async () => {
  let usage = { stateBytes: 1000, historyBytes: 1000, maxStateBytes: 1048576, maxHistoryBytes: 8388608, nearLimit: false };
  const env = bootApp({ wrapStorage: (storage) => ({ ...storage, usage: () => usage }) });
  await importAndWait(env.window, readSample());
  assert.equal(env.document.querySelector('[data-section="limit"]'), null);
  usage = { ...usage, historyBytes: 7000000, nearLimit: true };
  env.window.location.hash = '#/backup';
  await waitFor(() => env.window.location.hash === '#/backup' && env.document.querySelector('[data-section="current"]'));
  assert.match(env.document.querySelector('[data-section="current"]').textContent, /Espaço usado84% do limite/);
  env.window.history.back();
  await waitFor(() => env.document.querySelector('[data-section="limit"]'));
  assert.match(env.document.querySelector('[data-section="limit"]').textContent, /ocupam 84% do limite\. Exporte um backup/);
  env.window.close();
});

test('limite atingido: a série não é gravada, o aviso explica e a tela não muda', async () => {
  let blocked = false;
  const env = await bootOnWorkout(1, {
    wrapStorage: (storage) => ({
      ...storage,
      save(state) {
        if (blocked) throw new StorageLimitError('O histórico atingiu o limite de 8 MB. Exporte um backup; nada foi gravado.');
        storage.save(state);
      },
    }),
  });
  blocked = true;
  const before = env.rawState();
  typeSet(env.document, 0, '40', '10');
  assert.match(noticeText(env.document), /limite de 8 MB/);
  assert.equal(env.rawState(), before);
  assert.deepEqual(savedRows(env.document, 0), []);
  assert.equal(field(env.document, 0, 'reps').value, '10', 'o digitado não se perde');
  env.window.close();
});

test('versão instalada e "Verificar atualizações"; sem navegador avisa o usuário', async () => {
  const updateIO = createFakeUpdateIO({ version: '1.2.0' });
  const env = bootApp({ updateIO });
  const info = () => env.document.querySelector('[data-section="app-info"]');
  assert.match(info().textContent, /^KongLift 1\.2\.0Verificar atualizações$/);
  info().querySelector('[data-action="check-updates"]').click();
  assert.equal(updateIO.opened, 1);
  assert.equal(env.document.getElementById('notice').hidden, true);
  updateIO.opens = false;
  info().querySelector('[data-action="check-updates"]').click();
  assert.match(noticeText(env.document), /Nenhum navegador disponível/);
  await importAndWait(env.window, readSample());
  assert.ok(info(), 'também aparece com plano carregado');
  env.window.close();
});

test('adaptador nativo de atualização: sem argumentos para a ponte, versão do pacote e falhas tratadas', () => {
  const calls = [];
  const bridge = {
    installedVersion: (...args) => (calls.push(['installedVersion', args.length]), '1.2.0'),
    openReleasesPage: (...args) => (calls.push(['openReleasesPage', args.length]), false),
  };
  const io = createBridgeUpdateIO(bridge);
  assert.equal(io.installedVersion(), '1.2.0');
  assert.equal(io.openReleases(), false);
  assert.deepEqual(calls, [['installedVersion', 0], ['openReleasesPage', 0]]);
  const broken = createBridgeUpdateIO({
    installedVersion: () => {
      throw new Error('ponte antiga');
    },
    openReleasesPage: () => 'sim',
  });
  assert.equal(broken.installedVersion(), APP_VERSION);
  assert.equal(broken.openReleases(), false);
});

test('adaptador de navegador abre a página de versões em nova aba sem expor a janela', () => {
  const opened = [];
  const io = createBrowserUpdateIO({ open: (...args) => (opened.push(args), null) });
  assert.equal(io.installedVersion(), APP_VERSION);
  assert.equal(io.openReleases(), true);
  assert.deepEqual(opened, [[RELEASES_URL, '_blank', 'noopener,noreferrer']]);
  assert.equal(RELEASES_URL, 'https://github.com/EsdrasZero/KongLift/releases/latest');
  assert.equal(createBrowserUpdateIO({ open: () => { throw new Error('bloqueado'); } }).openReleases(), false);
});

test('ponte Android: séries vão para o arquivo de estado e o histórico para arquivo próprio', async () => {
  const bridge = createFakeBridge();
  const env = await bootOnWorkout(1, { bridge });
  typeSet(env.document, 0, '70', '6');
  assert.deepEqual(JSON.parse(bridge.content).activeSession.exercises[0].sets.map((set) => set.loadGrams), [70000]);
  assert.equal(bridge.histories.size, 0);
  await finishWorkout(env);
  assert.equal(bridge.histories.size, 1);
  assert.equal(env.window.localStorage.getItem(STORAGE_KEY), null);
  env.window.close();
});

test('enquanto digita uma série a barra "Finalizar treino" some e a linha em edição é trazida à vista', async () => {
  const env = await bootOnWorkout(1);
  openSets(env.document, 0);
  const scrolled = [];
  const row = panel(env.document, 0).querySelector('.set-entry');
  row.scrollIntoView = (options) => scrolled.push(options);
  field(env.document, 0, 'load').focus();
  assert.ok(env.document.body.classList.contains('typing'));
  env.window.dispatchEvent(new env.window.Event('resize'));
  assert.deepEqual(scrolled, [{ block: 'nearest' }, { block: 'nearest' }]);
  field(env.document, 0, 'reps').focus();
  assert.ok(env.document.body.classList.contains('typing'));
  field(env.document, 0, 'reps').blur();
  assert.equal(env.document.body.classList.contains('typing'), false);
  env.window.close();
});

function resizeViewport(window, width, height) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
  window.dispatchEvent(new window.Event('resize'));
}

test('fechar o teclado (a área visível volta a crescer) tira o foco do campo e devolve a barra "Finalizar treino"', async () => {
  const env = await bootOnWorkout(1);
  resizeViewport(env.window, 412, 840);
  openSets(env.document, 0);
  const load = field(env.document, 0, 'load');
  load.focus();
  load.value = '42,5';
  resizeViewport(env.window, 412, 530);
  assert.equal(env.document.activeElement, load, 'abrir o teclado mantém o foco');
  assert.ok(env.document.body.classList.contains('typing'));
  resizeViewport(env.window, 412, 840);
  assert.notEqual(env.document.activeElement, load);
  assert.equal(env.document.body.classList.contains('typing'), false);
  assert.equal(load.value, '42,5', 'o que foi digitado continua no campo');
  assert.equal(savedRows(env.document, 0).length, 0, 'nada é confirmado sozinho');
  env.window.close();
});

test('girar a tela ou mudanças pequenas de altura não tiram o foco do campo', async () => {
  const env = await bootOnWorkout(1);
  resizeViewport(env.window, 412, 530);
  openSets(env.document, 0);
  const load = field(env.document, 0, 'load');
  load.focus();
  resizeViewport(env.window, 865, 126);
  resizeViewport(env.window, 412, 530);
  assert.equal(env.document.activeElement, load, 'mudança de largura é rotação, não teclado fechando');
  resizeViewport(env.window, 412, 600);
  assert.equal(env.document.activeElement, load, 'faixa de sugestões do teclado não conta como fechar');
  assert.ok(env.document.body.classList.contains('typing'));
  env.window.close();
});

test('em paisagem com teclado: Confirmar fica na mesma linha dos campos e a barra superior some enquanto digita', () => {
  const css = readFileSync(new URL('../app/src/main/assets/style.css', import.meta.url), 'utf8');
  const block = (query) => {
    const start = css.indexOf(`@media (${query}) {`);
    assert.ok(start >= 0, `@media (${query}) ausente`);
    return css.slice(start, css.indexOf('\n}', start));
  };
  assert.match(block('min-width: 560px'), /\.set-confirm \{ flex: 0 0 auto; \}/);
  assert.match(block('max-height: 360px'), /\.typing \.topbar \{ display: none; \}/);
  assert.match(block('max-height: 360px'), /\.typing \.set-entry \{ scroll-margin: 8px 0; \}/);
});

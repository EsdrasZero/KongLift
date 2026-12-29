import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { parsePlan } from '../app/src/main/assets/parser.js';
import {
  createEmptyState,
  replacePlan,
  toggleExercise,
  discardActiveSession,
  finishActiveSession,
  latestCompletionToday,
  findSchemaProblem,
  SessionConflictError,
  activePlan,
  recordSet,
  removeSet,
  setPlannedSets,
  exerciseKey,
  parseLoad,
  parseReps,
  formatLoad,
  loadInputValue,
  initialSetCount,
  lastExecution,
  sessionSetCount,
  SetInputError,
} from '../app/src/main/assets/state.js';
import { readSample } from './helpers.js';

const { DOMParser } = new JSDOM('').window;
const samplePlan = parsePlan(readSample(), DOMParser);
const at = (hour, minute = 0, day = 29) => new Date(2026, 11, day, hour, minute).getTime();
const loaded = () => replacePlan(createEmptyState(), samplePlan, 'hash-a', at(7));

test('sessão começa na primeira marcação', () => {
  const state = toggleExercise(loaded(), 1, 2, at(8, 5));
  assert.deepEqual(state.activeSession, { planId: state.activePlanId, workoutIndex: 1, startedAt: at(8, 5), done: [2], exercises: [] });
  assert.equal(findSchemaProblem(state), null);
});

test('marcar mantém as posições ordenadas e desmarcar remove', () => {
  let state = loaded();
  for (const position of [4, 0, 2]) state = toggleExercise(state, 0, position, at(8));
  assert.deepEqual(state.activeSession.done, [0, 2, 4]);
  state = toggleExercise(state, 0, 2, at(8, 10));
  assert.deepEqual(state.activeSession.done, [0, 4]);
  assert.equal(state.activeSession.startedAt, at(8));
});

test('desmarcar o último exercício encerra a sessão sem registrar histórico', () => {
  let state = toggleExercise(loaded(), 0, 3, at(8));
  state = toggleExercise(state, 0, 3, at(8, 1));
  assert.equal(state.activeSession, null);
  assert.deepEqual(state.history, []);
});

test('marcar outro treino com sessão ativa é conflito', () => {
  const state = toggleExercise(loaded(), 0, 0, at(8));
  assert.throws(() => toggleExercise(state, 1, 0, at(8)), SessionConflictError);
  assert.equal(toggleExercise(discardActiveSession(state), 1, 0, at(8)).activeSession.workoutIndex, 1);
});

test('posição inexistente é rejeitada', () => {
  assert.throws(() => toggleExercise(loaded(), 0, 7, at(8)), RangeError);
  assert.throws(() => toggleExercise(loaded(), 9, 0, at(8)), RangeError);
});

test('finalizar grava retrato independente do plano', () => {
  let state = loaded();
  for (const position of [0, 1, 2, 3, 4]) state = toggleExercise(state, 1, position, at(8));
  state = finishActiveSession(state, at(8, 52));
  assert.equal(state.activeSession, null);
  const [entry] = state.history;
  assert.deepEqual(
    { ...entry, exercises: undefined },
    { planId: state.activePlanId, planHash: 'hash-a', workoutIndex: 1, workoutName: 'Dia 2 — Inferiores A', done: 5, total: 7, startedAt: at(8), finishedAt: at(8, 52), cycleWeek: 1, exercises: undefined },
  );
  assert.deepEqual(
    entry.exercises.map(({ position, name, done, sets }) => [position, name, done, sets.length]),
    samplePlan.workouts[1].exercises.map((exercise, position) => [position, exercise.name, position <= 4, 0]),
  );
  const replaced = replacePlan(state, { parserVersion: 2, title: 'Outro', subtitle: '', workouts: [samplePlan.workouts[3]], cycle: null }, 'hash-b', at(9));
  assert.deepEqual(replaced.history, state.history);
  assert.equal(findSchemaProblem(replaced), null);
});

test('finalizar sem marcações é rejeitado', () => {
  assert.throws(() => finishActiveSession(loaded(), at(9)));
});

test('substituir plano descarta sessão e preserva histórico', () => {
  let state = toggleExercise(loaded(), 2, 0, at(8));
  state = finishActiveSession(state, at(8, 30));
  state = toggleExercise(state, 3, 1, at(9));
  const replaced = replacePlan(state, samplePlan, 'hash-b', at(10));
  assert.equal(replaced.activeSession, null);
  assert.equal(replaced.history.length, 1);
  assert.equal(activePlan(replaced).sourceHash, 'hash-b');
  assert.equal(replaced.plans.length, 1);
});

test('"concluído hoje" usa a data local e o plano vigente', () => {
  let state = toggleExercise(loaded(), 0, 0, at(23, 0));
  state = finishActiveSession(state, at(23, 50));
  assert.equal(latestCompletionToday(state, 0, at(23, 59)).done, 1);
  assert.equal(latestCompletionToday(state, 0, at(0, 5, 30)), null);
  assert.equal(latestCompletionToday(state, 1, at(23, 59)), null);
  const otherPlan = replacePlan(state, samplePlan, 'hash-b', at(23, 55));
  assert.equal(latestCompletionToday(otherPlan, 0, at(23, 59)), null);
});

test('validação de esquema detecta inconsistências', () => {
  const valid = toggleExercise(loaded(), 0, 0, at(8));
  assert.equal(findSchemaProblem(valid), null);
  assert.match(findSchemaProblem({ ...valid, schemaVersion: 4 }), /schemaVersion desconhecido \(4\)/);
  assert.match(findSchemaProblem({ ...valid, schemaVersion: undefined }), /schemaVersion desconhecido/);
  assert.match(findSchemaProblem([]), /não é um objeto/);
  assert.match(findSchemaProblem({ ...valid, activeSession: { ...valid.activeSession, done: [99] } }), /sessão/);
  assert.match(findSchemaProblem({ ...valid, activeSession: { ...valid.activeSession, planId: 'x' } }), /sessão/);
  assert.match(findSchemaProblem({ ...valid, history: {} }), /histórico/);
  assert.match(findSchemaProblem({ ...valid, plans: [{ ...valid.plans[0], workouts: [] }] }), /plano/);
  assert.match(findSchemaProblem({ ...valid, plans: [valid.plans[0], valid.plans[0]] }), /repetido/);
  assert.match(findSchemaProblem({ ...valid, activePlanId: 'outro' }), /plano ativo/);
  assert.match(findSchemaProblem({ ...createEmptyState(), activePlanId: 'x' }), /plano ativo/);
  const withSet = recordSet(valid, 0, 1, { loadGrams: 40000, reps: 8 }, 3, at(8, 5));
  assert.equal(findSchemaProblem(withSet), null);
  const badSet = (set) => ({ ...withSet, activeSession: { ...withSet.activeSession, exercises: [{ position: 1, planned: 3, sets: [set] }] } });
  for (const set of [
    { loadGrams: 1000000, reps: 8, at: 1 },
    { loadGrams: 1.5, reps: 8, at: 1 },
    { loadGrams: -1, reps: 8, at: 1 },
    { loadGrams: null, reps: 0, at: 1 },
    { loadGrams: null, reps: 1000, at: 1 },
    { loadGrams: null, reps: 8 },
  ]) {
    assert.match(findSchemaProblem(badSet(set)), /sessão/, JSON.stringify(set));
  }
  assert.equal(findSchemaProblem(badSet({ loadGrams: null, reps: 999, at: 1 })), null);
  assert.equal(findSchemaProblem(badSet({ loadGrams: 999990, reps: 1, at: 1 })), null);
});

test('chave do exercício: sem acentos, minúscula e espaços normalizados', () => {
  assert.equal(exerciseKey('Elevação  Lateral '), 'elevacao lateral');
  assert.equal(exerciseKey('\tLeg Press 45°\n'), 'leg press 45°');
  assert.equal(exerciseKey('Tríceps francês na polia'), exerciseKey('TRICEPS   FRANCES NA POLIA'));
  assert.equal(exerciseKey('Elevac\u0327a\u0303o lateral'), exerciseKey('Elevação lateral'));
  assert.notEqual(exerciseKey('Rosca direta'), exerciseKey('Rosca martelo'));
});

test('carga: vírgula ou ponto, até duas casas, de 0 a 999,99 kg, vazia é peso do corpo', () => {
  for (const [text, grams] of [
    ['', null],
    ['   ', null],
    ['0', 0],
    ['42,5', 42500],
    ['42.5', 42500],
    ['42,50', 42500],
    ['2,05', 2050],
    [' 7 ', 7000],
    ['999,99', 999990],
    ['0,01', 10],
  ]) {
    assert.equal(parseLoad(text), grams, JSON.stringify(text));
  }
  for (const text of ['1000', '-1', '42,555', '42,', ',5', '4 2', '1e2', '42kg', '0x10', '١٢']) {
    assert.throws(() => parseLoad(text), SetInputError, text);
  }
});

test('repetições: obrigatórias, inteiras, de 1 a 999', () => {
  assert.deepEqual(['1', '12', ' 999 '].map(parseReps), [1, 12, 999]);
  for (const text of ['', '0', '1000', '8,5', '-3', 'oito', '1e1']) assert.throws(() => parseReps(text), SetInputError, text);
});

test('exibição da carga', () => {
  assert.deepEqual(
    [null, 0, 10, 2050, 42500, 100000, 999990].map(formatLoad),
    ['peso do corpo', '0 kg', '0,01 kg', '2,05 kg', '42,5 kg', '100 kg', '999,99 kg'],
  );
  assert.deepEqual([null, 42500, 2050].map(loadInputValue), ['', '42,5', '2,05']);
  for (const grams of [0, 10, 2050, 42500, 999990]) assert.equal(parseLoad(loadInputValue(grams)), grams);
});

test('séries iniciais: maior inteiro do texto, 1 sem número, teto de 20', () => {
  assert.deepEqual(['3', '3-4', '2–3', '4 x', 'até a falha', '', '0', '50'].map(initialSetCount), [3, 4, 3, 4, 1, 1, 1, 20]);
});

test('sessão começa na primeira série registrada, sem marcar o exercício', () => {
  const state = recordSet(loaded(), 1, 0, { loadGrams: 60000, reps: 8 }, 3, at(8, 5));
  assert.deepEqual(state.activeSession, {
    planId: state.activePlanId,
    workoutIndex: 1,
    startedAt: at(8, 5),
    done: [],
    exercises: [{ position: 0, planned: 3, sets: [{ loadGrams: 60000, reps: 8, at: at(8, 5) }] }],
  });
  assert.equal(findSchemaProblem(state), null);
});

test('confirmar todas as séries previstas marca o exercício; séries extras aumentam o previsto', () => {
  let state = loaded();
  state = recordSet(state, 0, 2, { loadGrams: 40000, reps: 10 }, 2, at(8));
  assert.deepEqual(state.activeSession.done, []);
  state = recordSet(state, 0, 2, { loadGrams: 40000, reps: 9 }, 2, at(8, 3));
  assert.deepEqual(state.activeSession.done, [2]);
  state = recordSet(state, 0, 2, { loadGrams: 35000, reps: 12 }, 2, at(8, 6));
  assert.deepEqual([state.activeSession.exercises[0].planned, state.activeSession.exercises[0].sets.length], [3, 3]);
});

test('desmarcar não apaga séries e a sessão só some sem marcações nem séries', () => {
  let state = recordSet(loaded(), 0, 0, { loadGrams: null, reps: 15 }, 1, at(8));
  assert.deepEqual(state.activeSession.done, [0]);
  state = toggleExercise(state, 0, 0, at(8, 1));
  assert.deepEqual([state.activeSession.done, sessionSetCount(state.activeSession)], [[], 1]);
  state = removeSet(state, 0, 0, 0);
  assert.equal(state.activeSession, null);

  state = toggleExercise(loaded(), 0, 3, at(9));
  state = recordSet(state, 0, 1, { loadGrams: 10000, reps: 10 }, 3, at(9, 1));
  state = removeSet(state, 0, 1, 0);
  assert.deepEqual([state.activeSession.done, state.activeSession.exercises], [[3], [{ position: 1, planned: 3, sets: [] }]]);
});

test('remover série: só a indicada, índice inválido rejeitado', () => {
  let state = loaded();
  for (const reps of [10, 9, 8]) state = recordSet(state, 0, 4, { loadGrams: 8000, reps }, 3, at(8, reps));
  state = removeSet(state, 0, 4, 1);
  assert.deepEqual(state.activeSession.exercises[0].sets.map((set) => set.reps), [10, 8]);
  assert.deepEqual(state.activeSession.done, [4], 'remover não desmarca');
  assert.throws(() => removeSet(state, 0, 4, 2), RangeError);
  assert.throws(() => removeSet(state, 0, 5, 0), RangeError);
  assert.throws(() => removeSet(state, 1, 4, 0), RangeError);
});

test('número de séries previsto: ajustável, nunca abaixo das registradas', () => {
  let state = recordSet(loaded(), 0, 0, { loadGrams: 50000, reps: 8 }, 3, at(8));
  state = setPlannedSets(state, 0, 0, 5);
  assert.equal(state.activeSession.exercises[0].planned, 5);
  assert.throws(() => setPlannedSets(state, 0, 0, 0), RangeError);
  assert.throws(() => setPlannedSets(state, 0, 0, 21), RangeError);
  state = recordSet(state, 0, 0, { loadGrams: 50000, reps: 8 }, 5, at(8, 2));
  assert.throws(() => setPlannedSets(state, 0, 0, 1), /Remova as séries/);
  assert.equal(setPlannedSets(state, 0, 0, 2).activeSession.done.length, 0);
  assert.equal(setPlannedSets(loaded(), 0, 0, 4).activeSession, null);
});

test('série inválida, outro treino e limite de séries são rejeitados', () => {
  const state = recordSet(loaded(), 0, 0, { loadGrams: 1000, reps: 5 }, 3, at(8));
  assert.throws(() => recordSet(state, 0, 0, { loadGrams: 1000000, reps: 5 }, 3, at(8)), SetInputError);
  assert.throws(() => recordSet(state, 0, 0, { loadGrams: 1000, reps: 0 }, 3, at(8)), SetInputError);
  assert.throws(() => recordSet(state, 0, 0, { loadGrams: 1.5, reps: 5 }, 3, at(8)), SetInputError);
  assert.throws(() => recordSet(state, 1, 0, { loadGrams: 1000, reps: 5 }, 3, at(8)), SessionConflictError);
  assert.throws(() => recordSet(state, 0, 9, { loadGrams: 1000, reps: 5 }, 3, at(8)), RangeError);
  let full = loaded();
  for (let i = 0; i < 20; i += 1) full = recordSet(full, 0, 0, { loadGrams: null, reps: 1 }, 20, at(8, i));
  assert.throws(() => recordSet(full, 0, 0, { loadGrams: null, reps: 1 }, 20, at(9)), /Limite de séries/);
});

test('finalizar com séries e sem marcações grava cargas, nome e chave de todos os exercícios', () => {
  let state = recordSet(loaded(), 1, 1, { loadGrams: 120000, reps: 10 }, 3, at(8));
  state = finishActiveSession(state, at(8, 40));
  const [entry] = state.history;
  assert.equal(entry.done, 0);
  assert.equal(entry.exercises.length, 7);
  assert.deepEqual(entry.exercises[1], {
    position: 1,
    key: 'leg press 45°',
    name: 'Leg press 45°',
    done: false,
    sets: [{ loadGrams: 120000, reps: 10, at: at(8) }],
  });
  assert.equal(findSchemaProblem(state), null);
});

test('última execução: pela chave, entre treinos e planos, ignorando sessões sem cargas', () => {
  let state = loaded();
  assert.equal(lastExecution(state, exerciseKey('Cadeira extensora')), null);
  state = recordSet(state, 1, 2, { loadGrams: 30000, reps: 12 }, 2, at(8));
  state = finishActiveSession(state, at(8, 30));
  state = finishActiveSession(toggleExercise(state, 3, 4, at(9)), at(9, 30));
  const fromDay2 = lastExecution(state, exerciseKey('Cadeira extensora'));
  assert.deepEqual([fromDay2.finishedAt, fromDay2.sets.map((set) => set.loadGrams)], [at(8, 30), [30000]]);
  state = recordSet(state, 3, 4, { loadGrams: 32500, reps: 12 }, 2, at(10));
  state = finishActiveSession(state, at(10, 30));
  assert.deepEqual(lastExecution(state, 'cadeira extensora').sets.map((set) => set.loadGrams), [32500]);
  const replaced = replacePlan(state, samplePlan, 'hash-b', at(11));
  assert.equal(lastExecution(replaced, 'cadeira extensora').finishedAt, at(10, 30));
  const legacy = { ...state, history: [...state.history, { ...state.history[0], exercises: null, finishedAt: at(12) }] };
  assert.equal(lastExecution(legacy, 'cadeira extensora').finishedAt, at(10, 30));
});

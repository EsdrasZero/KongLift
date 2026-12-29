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
} from '../app/src/main/assets/state.js';
import { readSample } from './helpers.js';

const { DOMParser } = new JSDOM('').window;
const samplePlan = parsePlan(readSample(), DOMParser);
const at = (hour, minute = 0, day = 29) => new Date(2026, 11, day, hour, minute).getTime();
const loaded = () => replacePlan(createEmptyState(), samplePlan, 'hash-a', at(7));

test('sessão começa na primeira marcação', () => {
  const state = toggleExercise(loaded(), 1, 2, at(8, 5));
  assert.deepEqual(state.activeSession, { planHash: 'hash-a', workoutIndex: 1, startedAt: at(8, 5), done: [2] });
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
  assert.deepEqual(state.history, [
    { planHash: 'hash-a', workoutIndex: 1, workoutName: 'Dia 2 — Inferiores A', done: 5, total: 7, startedAt: at(8), finishedAt: at(8, 52), cycleWeek: 1 },
  ]);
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
  assert.equal(replaced.plan.hash, 'hash-b');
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
  assert.match(findSchemaProblem({ ...valid, schemaVersion: 3 }), /schemaVersion desconhecido \(3\)/);
  assert.match(findSchemaProblem({ ...valid, schemaVersion: undefined }), /schemaVersion desconhecido/);
  assert.match(findSchemaProblem([]), /não é um objeto/);
  assert.match(findSchemaProblem({ ...valid, activeSession: { ...valid.activeSession, done: [99] } }), /sessão/);
  assert.match(findSchemaProblem({ ...valid, activeSession: { ...valid.activeSession, planHash: 'x' } }), /sessão/);
  assert.match(findSchemaProblem({ ...valid, history: {} }), /histórico/);
  assert.match(findSchemaProblem({ ...valid, plan: { ...valid.plan, workouts: [] } }), /plano/);
});

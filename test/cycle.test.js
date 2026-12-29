import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { parsePlan } from '../app/src/main/assets/parser.js';
import { addDays, bestCompletionInCycleWeek, calendarDate, cycleStatus, isCalendarDate, weekNumber } from '../app/src/main/assets/cycle.js';
import {
  createEmptyState,
  findSchemaProblem,
  finishActiveSession,
  migrateState,
  refreshPlan,
  replacePlan,
  restartCycle,
  shiftCycleWeek,
  toggleExercise,
  activePlan,
} from '../app/src/main/assets/state.js';
import { readSample } from './helpers.js';

const { DOMParser } = new JSDOM('').window;
const samplePlan = parsePlan(readSample(), DOMParser);
const local = (year, month, day, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime();
const weekAt = (start, timestamp) => weekNumber(start, calendarDate(timestamp));

function finishWorkout(state, workoutIndex, timestamp) {
  return finishActiveSession(toggleExercise(state, workoutIndex, 0, timestamp - 60000), timestamp);
}

const withPlan = (state, patch) => ({ ...state, plans: state.plans.map((plan) => (plan.id === state.activePlanId ? { ...plan, ...patch } : plan)) });

const loaded = (plan = samplePlan) => replacePlan(createEmptyState(), plan, 'hash-a', local(2026, 12, 1));

test('data de calendário usa o fuso local e é validada', () => {
  assert.equal(calendarDate(local(2026, 1, 5, 0, 0)), '2026-01-05');
  assert.equal(calendarDate(local(2026, 1, 5, 23, 59)), '2026-01-05');
  assert.ok(isCalendarDate('2028-02-29'));
  assert.ok(!isCalendarDate('2027-02-29'));
  assert.ok(!isCalendarDate('2026-1-5'));
  assert.equal(addDays('2026-12-29', 7), '2027-01-05');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
});

test('semana vira à meia-noite local do sétimo dia', () => {
  assert.equal(weekAt('2026-12-01', local(2026, 12, 7, 23, 59)), 1);
  assert.equal(weekAt('2026-12-01', local(2026, 12, 8, 0, 0)), 2);
  assert.equal(weekAt('2026-12-01', local(2026, 12, 1, 0, 0)), 1);
});

test('semana atravessa virada de mês, de ano e fevereiro bissexto', () => {
  assert.equal(weekAt('2026-01-28', local(2026, 2, 3)), 1);
  assert.equal(weekAt('2026-01-28', local(2026, 2, 4)), 2);
  assert.equal(weekAt('2026-12-29', local(2027, 1, 4)), 1);
  assert.equal(weekAt('2026-12-29', local(2027, 1, 5)), 2);
  assert.equal(weekAt('2028-02-25', local(2028, 3, 2)), 1);
  assert.equal(weekAt('2028-02-25', local(2028, 3, 3)), 2);
  assert.equal(weekAt('2027-02-25', local(2027, 3, 4)), 2);
  assert.equal(weekAt('2026-12-01', local(2027, 1, 12)), 7);
});

test('semana não depende de milissegundos na troca de horário de verão', () => {
  const previous = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    assert.equal(new Date(2026, 2, 12).getTimezoneOffset() !== new Date(2026, 2, 5).getTimezoneOffset(), true);
    assert.equal(weekAt('2026-03-05', local(2026, 3, 12, 0, 30)), 2);
    assert.equal(weekAt('2026-10-29', local(2026, 11, 5, 0, 30)), 2);
    assert.equal(weekAt('2026-10-29', local(2026, 11, 4, 23, 30)), 1);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('antes da primeira sessão o ciclo fica pendente', () => {
  assert.deepEqual(cycleStatus(loaded(), local(2026, 12, 2)).kind, 'pending');
  assert.equal(cycleStatus(loaded(), local(2026, 12, 2)).phase.effort, '3–4 RIR');
});

test('primeira sessão finalizada inicia o ciclo na data local e grava a semana', () => {
  let state = finishWorkout(loaded(), 0, local(2026, 12, 29, 23, 50));
  assert.equal(activePlan(state).cycleStart, '2026-12-29');
  assert.equal(state.history[0].cycleWeek, 1);
  state = finishWorkout(state, 1, local(2027, 1, 5, 0, 10));
  assert.equal(activePlan(state).cycleStart, '2026-12-29');
  assert.equal(state.history[1].cycleWeek, 2);
  assert.equal(findSchemaProblem(state), null);
});

test('treinos nesta semana conta treinos distintos da semana corrente do ciclo', () => {
  let state = finishWorkout(loaded(), 0, local(2026, 12, 1, 9));
  state = finishWorkout(state, 0, local(2026, 12, 2, 9));
  state = finishWorkout(state, 2, local(2026, 12, 3, 9));
  let status = cycleStatus(state, local(2026, 12, 7, 20));
  assert.deepEqual([status.kind, status.week, status.trainedThisWeek, status.workoutsInPlan], ['active', 1, 2, 4]);
  assert.equal(status.phase.effort, '3–4 RIR');
  status = cycleStatus(state, local(2026, 12, 8, 6));
  assert.deepEqual([status.week, status.trainedThisWeek], [2, 0]);
  status = cycleStatus(state, local(2026, 12, 15, 6));
  assert.deepEqual([status.week, status.phase.effort], [3, '2–3 RIR']);
});

test('contagem da semana segue a semana gravada na sessão, também após ajuste manual e novo ciclo', () => {
  const today = local(2026, 12, 1, 10);
  let state = finishWorkout(loaded(), 0, today);
  assert.equal(cycleStatus(state, today).trainedThisWeek, 1);
  state = shiftCycleWeek(state, 1, today);
  assert.deepEqual([cycleStatus(state, today).week, cycleStatus(state, today).trainedThisWeek], [2, 0]);
  state = finishWorkout(state, 1, today + 3600000);
  assert.deepEqual([state.history.at(-1).cycleWeek, cycleStatus(state, today).trainedThisWeek], [2, 1]);
  const afterEnd = local(2027, 2, 1, 10);
  assert.equal(cycleStatus(state, afterEnd).kind, 'finished');
  state = finishWorkout(state, 3, afterEnd);
  assert.equal(state.history.at(-1).cycleWeek, null);
  state = restartCycle(state, afterEnd);
  state = finishWorkout(state, 2, afterEnd + 3600000);
  assert.deepEqual([cycleStatus(state, afterEnd).week, cycleStatus(state, afterEnd).trainedThisWeek], [1, 1]);
});

test('novo ciclo não conta sessões do ciclo anterior, mesmo no mesmo dia e na mesma semana numérica', () => {
  const today = local(2026, 12, 29, 9);
  let state = finishWorkout(loaded(), 0, today);
  assert.equal(activePlan(state).cycleStartedAt, today);
  for (let step = 0; step < 6; step += 1) state = shiftCycleWeek(state, 1, today);
  state = restartCycle(state, today + 60000);
  assert.deepEqual([activePlan(state).cycleStart, activePlan(state).cycleStartedAt], [null, null]);
  state = finishWorkout(state, 1, today + 3 * 60000);
  assert.deepEqual([activePlan(state).cycleStart, activePlan(state).cycleStartedAt], ['2026-12-29', today + 3 * 60000]);
  assert.deepEqual(state.history.map((entry) => entry.cycleWeek), [1, 1]);
  const status = cycleStatus(state, today + 4 * 60000);
  assert.deepEqual([status.week, status.trainedThisWeek], [1, 1]);
});

test('sessões de outro plano não contam na semana', () => {
  let state = finishWorkout(loaded(), 0, local(2026, 12, 1, 9));
  state = { ...state, history: state.history.map((entry) => ({ ...entry, planId: 'outro' })) };
  assert.equal(cycleStatus(state, local(2026, 12, 2)).trainedThisWeek, 0);
});

test('ajuste manual desloca o início em 7 dias dentro dos limites', () => {
  const today = local(2026, 12, 1, 10);
  let state = finishWorkout(loaded(), 0, today);
  assert.throws(() => shiftCycleWeek(state, -1, today), RangeError);
  for (let week = 2; week <= 6; week += 1) {
    state = shiftCycleWeek(state, 1, today);
    assert.equal(cycleStatus(state, today).week, week);
  }
  assert.equal(activePlan(state).cycleStart, '2026-10-27');
  state = shiftCycleWeek(state, -1, today);
  assert.equal(cycleStatus(state, today).week, 5);
  assert.equal(activePlan(state).cycleStart, '2026-11-03');
});

test('avançar além da última semana conclui o ciclo; voltar retorna à última semana', () => {
  const today = local(2026, 12, 1, 10);
  let state = finishWorkout(loaded(), 0, today);
  for (let step = 0; step < 6; step += 1) state = shiftCycleWeek(state, 1, today);
  assert.deepEqual(cycleStatus(state, today).kind, 'finished');
  assert.throws(() => shiftCycleWeek(state, 1, today), RangeError);
  state = shiftCycleWeek(state, -1, today);
  assert.deepEqual([cycleStatus(state, today).kind, cycleStatus(state, today).week], ['active', 6]);
});

test('passagem do tempo também conclui o ciclo e voltar vai direto à semana final', () => {
  const state = finishWorkout(loaded(), 0, local(2026, 1, 1));
  const later = local(2026, 6, 1);
  assert.equal(cycleStatus(state, later).kind, 'finished');
  const back = shiftCycleWeek(state, -1, later);
  assert.equal(cycleStatus(back, later).week, 6);
  const boundary = weekNumber('2026-01-01', activePlan(back).cycleStart);
  assert.equal(weekNumber('2026-01-01', addDays(activePlan(back).cycleStart, -1)), boundary - 1, 'início deslocado em múltiplo de 7 dias');
});

test('sessão feita após o fim do ciclo não recebe semana', () => {
  let state = finishWorkout(loaded(), 0, local(2026, 1, 1));
  state = finishWorkout(state, 1, local(2026, 6, 1));
  assert.equal(state.history[1].cycleWeek, null);
});

test('iniciar novo ciclo zera o início, preserva o histórico e só vale após o fim', () => {
  const today = local(2026, 12, 1, 10);
  let state = finishWorkout(loaded(), 0, today);
  assert.throws(() => restartCycle(state, today), RangeError);
  for (let step = 0; step < 6; step += 1) state = shiftCycleWeek(state, 1, today);
  const restarted = restartCycle(state, today);
  assert.equal(activePlan(restarted).cycleStart, null);
  assert.deepEqual(restarted.history, state.history);
  assert.equal(cycleStatus(restarted, today).kind, 'pending');
  const next = finishWorkout(restarted, 1, local(2026, 12, 3));
  assert.equal(activePlan(next).cycleStart, '2026-12-03');
  assert.equal(next.history.at(-1).cycleWeek, 1);
});

test('trocar de plano zera o ciclo', () => {
  const state = finishWorkout(loaded(), 0, local(2026, 12, 1));
  const replaced = replacePlan(state, samplePlan, 'hash-b', local(2026, 12, 2));
  assert.deepEqual([activePlan(replaced).cycleStart, activePlan(replaced).cycleStartedAt], [null, null]);
  assert.equal(cycleStatus(replaced, local(2026, 12, 2)).kind, 'pending');
});

test('plano sem ciclo não inicia ciclo nem grava semana', () => {
  const plan = { ...samplePlan, cycle: null };
  const state = finishWorkout(loaded(plan), 0, local(2026, 12, 1));
  assert.equal(activePlan(state).cycleStart, null);
  assert.equal(state.history[0].cycleWeek, null);
  assert.equal(cycleStatus(state, local(2026, 12, 1)), null);
  assert.equal(findSchemaProblem(state), null);
});

test('migração v1 → v3: plano sem ciclo, início nulo, histórico sem semana e sem cargas', () => {
  const v1 = {
    schemaVersion: 1,
    plan: { hash: 'hash-a', importedAt: 1, title: 'T', subtitle: '', workouts: samplePlan.workouts },
    activeSession: { planHash: 'hash-a', workoutIndex: 0, startedAt: 2, done: [1] },
    history: [{ planHash: 'hash-a', workoutIndex: 1, workoutName: 'X', done: 1, total: 7, startedAt: 3, finishedAt: 4 }],
  };
  const migrated = migrateState(v1);
  assert.equal(findSchemaProblem(migrated), null);
  assert.equal(migrated.schemaVersion, 3);
  const plan = activePlan(migrated);
  assert.deepEqual([plan.sourceHash, plan.parserVersion, plan.cycle, plan.cycleStart, plan.cycleStartedAt], ['hash-a', 1, null, null, null]);
  assert.deepEqual([migrated.history[0].cycleWeek, migrated.history[0].exercises, migrated.history[0].planId], [null, null, plan.id]);
  assert.deepEqual(migrated.activeSession, { planId: plan.id, workoutIndex: 0, startedAt: 2, done: [1], exercises: [] });
  assert.equal(migrateState(migrated), migrated);
  assert.throws(() => migrateState({ ...v1, history: 'x' }), /histórico/);
});

test('reimportar com parser novo preserva sessão, histórico e início do ciclo', () => {
  let state = finishWorkout(loaded(), 0, local(2026, 12, 1));
  state = toggleExercise(state, 2, 3, local(2026, 12, 2));
  const older = withPlan(state, { parserVersion: 1 });
  const refreshed = refreshPlan(older, samplePlan);
  const plan = activePlan(refreshed);
  assert.deepEqual([plan.id, plan.sourceHash, plan.parserVersion], [activePlan(state).id, 'hash-a', samplePlan.parserVersion]);
  assert.deepEqual(
    [refreshed.activeSession, refreshed.history, plan.cycleStart, plan.cycleStartedAt],
    [state.activeSession, state.history, activePlan(state).cycleStart, activePlan(state).cycleStartedAt],
  );
  assert.equal(findSchemaProblem(refreshed), null);
  const withoutCycle = refreshPlan(state, { ...samplePlan, cycle: null });
  assert.deepEqual([activePlan(withoutCycle).cycleStart, activePlan(withoutCycle).cycleStartedAt], [null, null]);
  assert.equal(findSchemaProblem(withoutCycle), null);
});

test('esquema rejeita início de ciclo inválido ou sem ciclo no plano', () => {
  const state = finishWorkout(loaded(), 0, local(2026, 12, 1));
  const plan = activePlan(state);
  assert.match(findSchemaProblem(withPlan(state, { cycleStart: '2026-13-01' })), /plano/);
  assert.match(findSchemaProblem(withPlan(state, { cycleStart: undefined })), /plano/);
  assert.match(findSchemaProblem(withPlan(state, { cycle: null })), /plano/);
  assert.match(findSchemaProblem({ ...state, history: [{ ...state.history[0], cycleWeek: 0 }] }), /histórico/);
  assert.match(findSchemaProblem(withPlan(state, { cycleStartedAt: null })), /plano/);
  assert.match(findSchemaProblem(withPlan(state, { cycleStart: null })), /plano/);
  const brokenPhases = { ...plan.cycle, phases: [plan.cycle.phases[0], plan.cycle.phases[2]] };
  assert.match(findSchemaProblem(withPlan(state, { cycle: brokenPhases })), /plano/);
});

test('selo da semana: sessão mais completa; em empate, a mais recente; só da semana e do ciclo atuais', () => {
  const t = local(2026, 12, 1, 9);
  let state = finishWorkout(loaded(), 0, t);
  const mark = (s, positions, at) =>
    finishActiveSession(positions.reduce((acc, position) => toggleExercise(acc, 0, position, at - 1000), s), at);
  state = mark(state, [0, 1, 2], t + 60000);
  state = mark(state, [0], t + 120000);
  assert.equal(bestCompletionInCycleWeek(state, 0, 1), state.history[1]);
  state = mark(state, [3, 4, 5], t + 180000);
  assert.equal(bestCompletionInCycleWeek(state, 0, 1), state.history[3]);
  assert.equal(bestCompletionInCycleWeek(state, 1, 1), null);
  assert.equal(bestCompletionInCycleWeek(state, 0, 2), null);
  const restarted = withPlan(state, { cycleStart: '2026-12-01', cycleStartedAt: t + 240000 });
  assert.equal(bestCompletionInCycleWeek(restarted, 0, 1), null);
  assert.equal(bestCompletionInCycleWeek({ ...state, history: state.history.map((e) => ({ ...e, planId: 'outro' })) }, 0, 1), null);
});

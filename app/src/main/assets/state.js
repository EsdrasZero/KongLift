import { addDays, calendarDate, cycleWeekAt, isCalendarDate, weekNumber } from './cycle.js';

export const SCHEMA_VERSION = 2;

export class SessionConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SessionConflictError';
  }
}

export function createEmptyState() {
  return { schemaVersion: SCHEMA_VERSION, plan: null, activeSession: null, history: [], cycleStart: null, cycleStartedAt: null };
}

export function migrateState(value) {
  if (!isObject(value) || value.schemaVersion !== 1) return value;
  return {
    ...value,
    schemaVersion: SCHEMA_VERSION,
    plan: isObject(value.plan) ? { ...value.plan, parserVersion: 1, cycle: null } : value.plan,
    history: Array.isArray(value.history)
      ? value.history.map((entry) => (isObject(entry) ? { ...entry, cycleWeek: null } : entry))
      : value.history,
    cycleStart: null,
    cycleStartedAt: null,
  };
}

export function replacePlan(state, parsedPlan, hash, now) {
  return { ...state, plan: { hash, importedAt: now, ...parsedPlan }, activeSession: null, cycleStart: null, cycleStartedAt: null };
}

export function refreshPlan(state, parsedPlan) {
  return {
    ...state,
    plan: { hash: state.plan.hash, importedAt: state.plan.importedAt, ...parsedPlan },
    cycleStart: parsedPlan.cycle ? state.cycleStart : null,
    cycleStartedAt: parsedPlan.cycle ? state.cycleStartedAt : null,
  };
}

export function shiftCycleWeek(state, step, now) {
  const cycle = state.plan?.cycle;
  if (!cycle || !state.cycleStart) throw new RangeError('O ciclo ainda não começou.');
  if (step !== 1 && step !== -1) throw new RangeError(`Deslocamento inválido: ${step}.`);
  const rawWeek = weekNumber(state.cycleStart, calendarDate(now));
  const target = Math.min(Math.max(rawWeek, 1), cycle.weeks + 1) + step;
  if (target < 1 || target > cycle.weeks + 1) throw new RangeError(`Semana ${target} fora do ciclo de ${cycle.weeks}.`);
  return { ...state, cycleStart: addDays(state.cycleStart, 7 * (rawWeek - target)) };
}

export function restartCycle(state, now) {
  const week = cycleWeekAt(state, now);
  if (week === null || week <= state.plan.cycle.weeks) throw new RangeError('O ciclo atual ainda não terminou.');
  return { ...state, cycleStart: null, cycleStartedAt: null };
}

export function toggleExercise(state, workoutIndex, position, now) {
  const workout = state.plan?.workouts[workoutIndex];
  if (!workout || !isIndex(position, workout.exercises.length)) {
    throw new RangeError(`Exercício inexistente: treino ${workoutIndex}, posição ${position}.`);
  }
  const session = state.activeSession;
  if (session && session.workoutIndex !== workoutIndex) {
    throw new SessionConflictError('Outro treino está em andamento.');
  }
  if (!session) {
    return {
      ...state,
      activeSession: { planHash: state.plan.hash, workoutIndex, startedAt: now, done: [position] },
    };
  }
  const done = session.done.includes(position)
    ? session.done.filter((marked) => marked !== position)
    : [...session.done, position].sort((a, b) => a - b);
  return { ...state, activeSession: done.length > 0 ? { ...session, done } : null };
}

export function discardActiveSession(state) {
  return { ...state, activeSession: null };
}

export function finishActiveSession(state, now) {
  const session = state.activeSession;
  if (!session || session.done.length === 0) {
    throw new Error('Não há exercícios marcados para finalizar.');
  }
  const workout = state.plan.workouts[session.workoutIndex];
  const cycle = state.plan.cycle;
  const starting = Boolean(cycle) && !state.cycleStart;
  const started = starting ? { ...state, cycleStart: calendarDate(now), cycleStartedAt: now } : state;
  const week = cycleWeekAt(started, now);
  const entry = {
    planHash: session.planHash,
    workoutIndex: session.workoutIndex,
    workoutName: workout.name,
    done: session.done.length,
    total: workout.exercises.length,
    startedAt: session.startedAt,
    finishedAt: now,
    cycleWeek: week !== null && week <= cycle.weeks ? week : null,
  };
  return { ...started, activeSession: null, history: [...state.history, entry] };
}

export function localDateKey(timestamp) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function latestCompletionToday(state, workoutIndex, now) {
  const today = localDateKey(now);
  for (let i = state.history.length - 1; i >= 0; i -= 1) {
    const entry = state.history[i];
    if (
      entry.planHash === state.plan?.hash &&
      entry.workoutIndex === workoutIndex &&
      localDateKey(entry.finishedAt) === today
    ) {
      return entry;
    }
  }
  return null;
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value) => typeof value === 'string';
const isFilledText = (value) => isText(value) && value.length > 0;
const isTimestamp = (value) => Number.isFinite(value);
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isIndex = (value, length) => isCount(value) && value < length;
const isNonEmptyArray = (value) => Array.isArray(value) && value.length > 0;

const isValidExercise = (exercise) =>
  isObject(exercise) && isFilledText(exercise.name) && isFilledText(exercise.sets) && isFilledText(exercise.reps);

const isValidWorkout = (workout) =>
  isObject(workout) &&
  isFilledText(workout.name) &&
  isText(workout.tag) &&
  isText(workout.focus) &&
  isNonEmptyArray(workout.exercises) &&
  workout.exercises.every(isValidExercise);

const isValidPhase = (phase, index, phases) =>
  isObject(phase) &&
  Number.isInteger(phase.from) &&
  Number.isInteger(phase.to) &&
  phase.from <= phase.to &&
  phase.from === (index === 0 ? 1 : phases[index - 1].to + 1) &&
  isFilledText(phase.effort) &&
  isFilledText(phase.guidance);

const isValidCycle = (cycle) =>
  isObject(cycle) &&
  isNonEmptyArray(cycle.phases) &&
  cycle.phases.every(isValidPhase) &&
  cycle.weeks === cycle.phases.at(-1).to &&
  Array.isArray(cycle.help) &&
  cycle.help.every(isText);

const isValidPlan = (plan) =>
  isObject(plan) &&
  isFilledText(plan.hash) &&
  Number.isInteger(plan.parserVersion) &&
  plan.parserVersion >= 1 &&
  (plan.cycle === null || isValidCycle(plan.cycle)) &&
  isText(plan.title) &&
  isText(plan.subtitle) &&
  isTimestamp(plan.importedAt) &&
  isNonEmptyArray(plan.workouts) &&
  plan.workouts.every(isValidWorkout);

function isValidSession(session, plan) {
  if (!isObject(session) || !plan || session.planHash !== plan.hash) return false;
  if (!isIndex(session.workoutIndex, plan.workouts.length) || !isTimestamp(session.startedAt)) return false;
  const total = plan.workouts[session.workoutIndex].exercises.length;
  return (
    isNonEmptyArray(session.done) &&
    session.done.every((position) => isIndex(position, total)) &&
    new Set(session.done).size === session.done.length
  );
}

const isValidHistoryEntry = (entry) =>
  isObject(entry) &&
  isFilledText(entry.planHash) &&
  isCount(entry.workoutIndex) &&
  isText(entry.workoutName) &&
  isCount(entry.done) &&
  isCount(entry.total) &&
  entry.done <= entry.total &&
  isTimestamp(entry.startedAt) &&
  isTimestamp(entry.finishedAt) &&
  entry.finishedAt >= entry.startedAt &&
  (entry.cycleWeek === null || (Number.isInteger(entry.cycleWeek) && entry.cycleWeek >= 1));

export function findSchemaProblem(value) {
  if (!isObject(value)) return 'o conteúdo não é um objeto JSON';
  if (value.schemaVersion !== SCHEMA_VERSION) {
    return `schemaVersion desconhecido (${JSON.stringify(value.schemaVersion) ?? 'ausente'})`;
  }
  if (value.plan !== null && !isValidPlan(value.plan)) return 'plano em formato inválido';
  if (value.activeSession !== null && !isValidSession(value.activeSession, value.plan)) {
    return 'sessão em andamento em formato inválido';
  }
  if (!Array.isArray(value.history) || !value.history.every(isValidHistoryEntry)) {
    return 'histórico em formato inválido';
  }
  if (value.cycleStart !== null && !(isCalendarDate(value.cycleStart) && value.plan?.cycle)) {
    return 'início do ciclo em formato inválido';
  }
  if (value.cycleStart === null ? value.cycleStartedAt !== null : !isTimestamp(value.cycleStartedAt)) {
    return 'instante de início do ciclo em formato inválido';
  }
  return null;
}

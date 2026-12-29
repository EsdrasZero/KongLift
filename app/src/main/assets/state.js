export const SCHEMA_VERSION = 1;

export class SessionConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SessionConflictError';
  }
}

export function createEmptyState() {
  return { schemaVersion: SCHEMA_VERSION, plan: null, activeSession: null, history: [] };
}

export function replacePlan(state, parsedPlan, hash, now) {
  return { ...state, plan: { hash, importedAt: now, ...parsedPlan }, activeSession: null };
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
  const entry = {
    planHash: session.planHash,
    workoutIndex: session.workoutIndex,
    workoutName: workout.name,
    done: session.done.length,
    total: workout.exercises.length,
    startedAt: session.startedAt,
    finishedAt: now,
  };
  return { ...state, activeSession: null, history: [...state.history, entry] };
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

const isValidPlan = (plan) =>
  isObject(plan) &&
  isFilledText(plan.hash) &&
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
  entry.finishedAt >= entry.startedAt;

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
  return null;
}

import { addDays, calendarDate, cycleWeekOf, isCalendarDate, weekNumber } from './cycle.js';
import { activePlan, planIdFor } from './plans.js';

export { activePlan, planIdFor };

export const SCHEMA_VERSION = 3;
export const MAX_LOAD_GRAMS = 999_990;
export const MAX_REPS = 999;
export const MAX_SETS_PER_EXERCISE = 20;

export class SessionConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SessionConflictError';
  }
}

export class SetInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SetInputError';
  }
}

export class MigrationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MigrationError';
  }
}

export function createEmptyState() {
  return { schemaVersion: SCHEMA_VERSION, plans: [], activePlanId: null, activeSession: null, history: [] };
}

export function exerciseKey(name) {
  return name.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

export function initialSetCount(setsText) {
  const numbers = (String(setsText).match(/\d+/g) ?? []).map(Number).filter((value) => value > 0);
  return numbers.length > 0 ? Math.min(Math.max(...numbers), MAX_SETS_PER_EXERCISE) : 1;
}

const LOAD_PATTERN = /^(\d{1,3})(?:[.,](\d{1,2}))?$/;
const REPS_PATTERN = /^\d{1,3}$/;

export function parseLoad(text) {
  const value = String(text ?? '').trim();
  if (value === '') return null;
  const match = LOAD_PATTERN.exec(value);
  if (!match) {
    throw new SetInputError('Carga inválida: use de 0 a 999,99 kg, com vírgula ou ponto e até duas casas decimais.');
  }
  return Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(2, '0')) * 10;
}

export function parseReps(text) {
  const value = String(text ?? '').trim();
  const reps = REPS_PATTERN.test(value) ? Number(value) : NaN;
  if (!(reps >= 1 && reps <= MAX_REPS)) throw new SetInputError('Repetições obrigatórias: de 1 a 999.');
  return reps;
}

export function formatLoad(loadGrams) {
  if (loadGrams === null) return 'peso do corpo';
  const kilos = Math.floor(loadGrams / 1000);
  const fraction = String(Math.round((loadGrams % 1000) / 10)).padStart(2, '0').replace(/0+$/, '');
  return `${kilos}${fraction ? `,${fraction}` : ''} kg`;
}

export function loadInputValue(loadGrams) {
  return loadGrams === null ? '' : formatLoad(loadGrams).replace(' kg', '');
}

function migrateV1(value) {
  return {
    ...value,
    schemaVersion: 2,
    plan: isObject(value.plan) ? { ...value.plan, parserVersion: 1, cycle: null } : value.plan,
    history: Array.isArray(value.history)
      ? value.history.map((entry) => (isObject(entry) ? { ...entry, cycleWeek: null } : entry))
      : value.history,
    cycleStart: null,
    cycleStartedAt: null,
  };
}

function migrateV2(value) {
  const problem = findV2Problem(value);
  if (problem) throw new MigrationError(`o estado salvo pela versão anterior é inválido: ${problem}`);
  const { plan, activeSession, history, cycleStart, cycleStartedAt } = value;
  const id = plan ? planIdFor(plan.hash, plan.importedAt) : null;
  const planRecord = plan && {
    id,
    sourceHash: plan.hash,
    importedAt: plan.importedAt,
    parserVersion: plan.parserVersion,
    title: plan.title,
    subtitle: plan.subtitle,
    workouts: plan.workouts,
    cycle: plan.cycle,
    cycleStart,
    cycleStartedAt,
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    plans: planRecord ? [planRecord] : [],
    activePlanId: id,
    activeSession: activeSession && {
      planId: id,
      workoutIndex: activeSession.workoutIndex,
      startedAt: activeSession.startedAt,
      done: activeSession.done,
      exercises: [],
    },
    history: history.map((entry) => ({
      planId: plan && entry.planHash === plan.hash ? id : null,
      planHash: entry.planHash,
      workoutIndex: entry.workoutIndex,
      workoutName: entry.workoutName,
      done: entry.done,
      total: entry.total,
      startedAt: entry.startedAt,
      finishedAt: entry.finishedAt,
      cycleWeek: entry.cycleWeek,
      exercises: null,
    })),
  };
}

export function migrateState(value) {
  if (!isObject(value)) return value;
  let current = value;
  if (current.schemaVersion === 1) current = migrateV1(current);
  if (current.schemaVersion === 2) current = migrateV2(current);
  return current;
}

function updateActivePlan(state, update) {
  return { ...state, plans: state.plans.map((plan) => (plan.id === state.activePlanId ? update(plan) : plan)) };
}

export function replacePlan(state, parsedPlan, hash, now) {
  const plan = { id: planIdFor(hash, now), sourceHash: hash, importedAt: now, ...parsedPlan, cycleStart: null, cycleStartedAt: null };
  return { ...state, plans: [plan], activePlanId: plan.id, activeSession: null };
}

export function refreshPlan(state, parsedPlan) {
  return updateActivePlan(state, (plan) => ({
    id: plan.id,
    sourceHash: plan.sourceHash,
    importedAt: plan.importedAt,
    ...parsedPlan,
    cycleStart: parsedPlan.cycle ? plan.cycleStart : null,
    cycleStartedAt: parsedPlan.cycle ? plan.cycleStartedAt : null,
  }));
}

export function shiftCycleWeek(state, step, now) {
  const plan = activePlan(state);
  const cycle = plan?.cycle;
  if (!cycle || !plan.cycleStart) throw new RangeError('O ciclo ainda não começou.');
  if (step !== 1 && step !== -1) throw new RangeError(`Deslocamento inválido: ${step}.`);
  const rawWeek = weekNumber(plan.cycleStart, calendarDate(now));
  const target = Math.min(Math.max(rawWeek, 1), cycle.weeks + 1) + step;
  if (target < 1 || target > cycle.weeks + 1) throw new RangeError(`Semana ${target} fora do ciclo de ${cycle.weeks}.`);
  return updateActivePlan(state, (current) => ({ ...current, cycleStart: addDays(current.cycleStart, 7 * (rawWeek - target)) }));
}

export function restartCycle(state, now) {
  const plan = activePlan(state);
  const week = cycleWeekOf(plan, now);
  if (week === null || week <= plan.cycle.weeks) throw new RangeError('O ciclo atual ainda não terminou.');
  return updateActivePlan(state, (current) => ({ ...current, cycleStart: null, cycleStartedAt: null }));
}

function requireExercise(state, workoutIndex, position) {
  const workout = activePlan(state)?.workouts[workoutIndex];
  if (!workout || !isIndex(position, workout.exercises.length)) {
    throw new RangeError(`Exercício inexistente: treino ${workoutIndex}, posição ${position}.`);
  }
  return workout;
}

function sessionFor(state, workoutIndex, now) {
  const session = state.activeSession;
  if (session && session.workoutIndex !== workoutIndex) throw new SessionConflictError('Outro treino está em andamento.');
  return session ?? { planId: state.activePlanId, workoutIndex, startedAt: now, done: [], exercises: [] };
}

function settleSession(session) {
  const exercises = session.exercises.filter((exercise) => exercise.sets.length > 0 || exercise.planned !== null);
  const hasSets = exercises.some((exercise) => exercise.sets.length > 0);
  return session.done.length > 0 || hasSets ? { ...session, exercises } : null;
}

const sortedPositions = (positions) => [...positions].sort((a, b) => a - b);

export const exerciseLog = (session, position) =>
  session?.exercises.find((exercise) => exercise.position === position) ?? null;

function withExercise(session, position, update) {
  const current = exerciseLog(session, position) ?? { position, planned: null, sets: [] };
  const others = session.exercises.filter((exercise) => exercise.position !== position);
  return { ...session, exercises: [...others, update(current)].sort((a, b) => a.position - b.position) };
}

export function toggleExercise(state, workoutIndex, position, now) {
  requireExercise(state, workoutIndex, position);
  const session = sessionFor(state, workoutIndex, now);
  const done = session.done.includes(position)
    ? session.done.filter((marked) => marked !== position)
    : sortedPositions([...session.done, position]);
  return { ...state, activeSession: settleSession({ ...session, done }) };
}

function checkPlanned(planned) {
  if (!Number.isInteger(planned) || planned < 1 || planned > MAX_SETS_PER_EXERCISE) {
    throw new RangeError(`Número de séries inválido: ${planned}.`);
  }
}

export function recordSet(state, workoutIndex, position, { loadGrams, reps }, planned, now) {
  requireExercise(state, workoutIndex, position);
  checkPlanned(planned);
  const set = { loadGrams, reps, at: now };
  if (!isValidSet(set)) throw new SetInputError('Série inválida.');
  const session = sessionFor(state, workoutIndex, now);
  const current = exerciseLog(session, position);
  if ((current?.sets.length ?? 0) >= MAX_SETS_PER_EXERCISE) throw new RangeError('Limite de séries do exercício atingido.');
  const updated = withExercise(session, position, (exercise) => ({
    ...exercise,
    planned: Math.max(planned, exercise.sets.length + 1),
    sets: [...exercise.sets, set],
  }));
  const log = exerciseLog(updated, position);
  const done =
    log.sets.length >= log.planned && !updated.done.includes(position) ? sortedPositions([...updated.done, position]) : updated.done;
  return { ...state, activeSession: settleSession({ ...updated, done }) };
}

export function removeSet(state, workoutIndex, position, setIndex) {
  requireExercise(state, workoutIndex, position);
  const session = state.activeSession;
  const log = session?.workoutIndex === workoutIndex ? exerciseLog(session, position) : null;
  if (!log || !isIndex(setIndex, log.sets.length)) throw new RangeError(`Série inexistente: ${setIndex}.`);
  const updated = withExercise(session, position, (exercise) => ({
    ...exercise,
    sets: exercise.sets.filter((_, index) => index !== setIndex),
  }));
  return { ...state, activeSession: settleSession(updated) };
}

export function setPlannedSets(state, workoutIndex, position, planned) {
  requireExercise(state, workoutIndex, position);
  checkPlanned(planned);
  const session = state.activeSession;
  if (!session || session.workoutIndex !== workoutIndex) return state;
  const confirmed = exerciseLog(session, position)?.sets.length ?? 0;
  if (planned < confirmed) throw new RangeError('Remova as séries registradas antes de diminuir o número de séries.');
  return { ...state, activeSession: settleSession(withExercise(session, position, (exercise) => ({ ...exercise, planned }))) };
}

export function discardActiveSession(state) {
  return { ...state, activeSession: null };
}

export const sessionSetCount = (session) =>
  session ? session.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0) : 0;

export function finishActiveSession(state, now) {
  const session = state.activeSession;
  if (!session || (session.done.length === 0 && sessionSetCount(session) === 0)) {
    throw new Error('Não há exercícios marcados nem séries registradas para finalizar.');
  }
  const plan = activePlan(state);
  const workout = plan.workouts[session.workoutIndex];
  const starting = Boolean(plan.cycle) && !plan.cycleStart;
  const started = starting
    ? updateActivePlan(state, (current) => ({ ...current, cycleStart: calendarDate(now), cycleStartedAt: now }))
    : state;
  const week = cycleWeekOf(activePlan(started), now);
  const entry = {
    planId: plan.id,
    planHash: plan.sourceHash,
    workoutIndex: session.workoutIndex,
    workoutName: workout.name,
    done: session.done.length,
    total: workout.exercises.length,
    startedAt: session.startedAt,
    finishedAt: now,
    cycleWeek: week !== null && week <= plan.cycle.weeks ? week : null,
    exercises: workout.exercises.map((exercise, position) => ({
      position,
      key: exerciseKey(exercise.name),
      name: exercise.name,
      done: session.done.includes(position),
      sets: exerciseLog(session, position)?.sets ?? [],
    })),
  };
  return { ...started, activeSession: null, history: [...state.history, entry] };
}

export function lastExecution(state, key) {
  for (let i = state.history.length - 1; i >= 0; i -= 1) {
    const entry = state.history[i];
    const exercise = entry.exercises?.find((candidate) => candidate.key === key && candidate.sets.length > 0);
    if (exercise) return { finishedAt: entry.finishedAt, name: exercise.name, sets: exercise.sets };
  }
  return null;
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
      entry.planId === state.activePlanId &&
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
const isUniqueList = (values) => new Set(values).size === values.length;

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

const isValidPlanContent = (plan) =>
  Number.isInteger(plan.parserVersion) &&
  plan.parserVersion >= 1 &&
  (plan.cycle === null || isValidCycle(plan.cycle)) &&
  isText(plan.title) &&
  isText(plan.subtitle) &&
  isTimestamp(plan.importedAt) &&
  isNonEmptyArray(plan.workouts) &&
  plan.workouts.every(isValidWorkout);

const isValidCycleProgress = (cycleStart, cycleStartedAt, cycle) =>
  (cycleStart === null ? cycleStartedAt === null : isCalendarDate(cycleStart) && Boolean(cycle) && isTimestamp(cycleStartedAt));

const isValidPlanRecord = (plan) =>
  isObject(plan) &&
  isFilledText(plan.id) &&
  isFilledText(plan.sourceHash) &&
  isValidPlanContent(plan) &&
  isValidCycleProgress(plan.cycleStart, plan.cycleStartedAt, plan.cycle);

export const isValidSet = (set) =>
  isObject(set) &&
  (set.loadGrams === null || (Number.isInteger(set.loadGrams) && set.loadGrams >= 0 && set.loadGrams <= MAX_LOAD_GRAMS)) &&
  Number.isInteger(set.reps) &&
  set.reps >= 1 &&
  set.reps <= MAX_REPS &&
  isTimestamp(set.at);

const isValidSetList = (sets) => Array.isArray(sets) && sets.length <= MAX_SETS_PER_EXERCISE && sets.every(isValidSet);

function isValidSession(session, plan) {
  if (!isObject(session) || !plan || session.planId !== plan.id) return false;
  if (!isIndex(session.workoutIndex, plan.workouts.length) || !isTimestamp(session.startedAt)) return false;
  const total = plan.workouts[session.workoutIndex].exercises.length;
  if (!Array.isArray(session.done) || !session.done.every((position) => isIndex(position, total)) || !isUniqueList(session.done)) {
    return false;
  }
  if (!Array.isArray(session.exercises)) return false;
  const exercisesValid = session.exercises.every(
    (exercise) =>
      isObject(exercise) &&
      isIndex(exercise.position, total) &&
      (exercise.planned === null || (Number.isInteger(exercise.planned) && exercise.planned >= 1 && exercise.planned <= MAX_SETS_PER_EXERCISE)) &&
      isValidSetList(exercise.sets),
  );
  return (
    exercisesValid &&
    isUniqueList(session.exercises.map((exercise) => exercise.position)) &&
    (session.done.length > 0 || sessionSetCount(session) > 0)
  );
}

const isValidLoggedExercise = (exercise) =>
  isObject(exercise) &&
  isCount(exercise.position) &&
  isFilledText(exercise.key) &&
  isText(exercise.name) &&
  typeof exercise.done === 'boolean' &&
  isValidSetList(exercise.sets);

const isValidHistoryBase = (entry) =>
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

const isValidHistoryEntry = (entry) =>
  isValidHistoryBase(entry) &&
  (entry.planId === null || isFilledText(entry.planId)) &&
  (entry.exercises === null || (Array.isArray(entry.exercises) && entry.exercises.every(isValidLoggedExercise)));

function findV2Problem(value) {
  const plan = value.plan;
  if (plan !== null && !(isObject(plan) && isFilledText(plan.hash) && isValidPlanContent(plan))) return 'plano em formato inválido';
  const session = value.activeSession;
  if (session !== null) {
    const total = isObject(session) && plan ? plan.workouts[session.workoutIndex]?.exercises.length : undefined;
    const valid =
      total !== undefined &&
      session.planHash === plan.hash &&
      isTimestamp(session.startedAt) &&
      isNonEmptyArray(session.done) &&
      session.done.every((position) => isIndex(position, total)) &&
      isUniqueList(session.done);
    if (!valid) return 'sessão em andamento em formato inválido';
  }
  if (!Array.isArray(value.history) || !value.history.every(isValidHistoryBase)) return 'histórico em formato inválido';
  if (!isValidCycleProgress(value.cycleStart, value.cycleStartedAt, plan?.cycle)) return 'início do ciclo em formato inválido';
  return null;
}

export function findSchemaProblem(value) {
  if (!isObject(value)) return 'o conteúdo não é um objeto JSON';
  if (value.schemaVersion !== SCHEMA_VERSION) {
    return `schemaVersion desconhecido (${JSON.stringify(value.schemaVersion) ?? 'ausente'})`;
  }
  if (!Array.isArray(value.plans) || !value.plans.every(isValidPlanRecord)) return 'plano em formato inválido';
  if (!isUniqueList(value.plans.map((plan) => plan.id))) return 'planos com identificador repetido';
  const plan = value.plans.find((candidate) => candidate.id === value.activePlanId) ?? null;
  if (value.plans.length === 0 ? value.activePlanId !== null : !plan) return 'plano ativo inválido';
  if (value.activeSession !== null && !isValidSession(value.activeSession, plan)) {
    return 'sessão em andamento em formato inválido';
  }
  if (!Array.isArray(value.history) || !value.history.every(isValidHistoryEntry)) {
    return 'histórico em formato inválido';
  }
  return null;
}

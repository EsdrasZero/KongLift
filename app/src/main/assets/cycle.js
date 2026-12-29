import { activePlan } from './plans.js';

const DAY_MS = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (value) => String(value).padStart(2, '0');

export function calendarDate(timestamp) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isCalendarDate(value) {
  const match = typeof value === 'string' ? DATE_PATTERN.exec(value) : null;
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function dayNumber(date) {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

export function addDays(date, days) {
  const shifted = new Date((dayNumber(date) + days) * DAY_MS);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

export function weekNumber(startDate, date) {
  return Math.floor((dayNumber(date) - dayNumber(startDate)) / 7) + 1;
}

export function phaseFor(cycle, week) {
  return cycle.phases.find((phase) => week >= phase.from && week <= phase.to) ?? null;
}

export function cycleWeekOf(plan, timestamp) {
  if (!plan?.cycle || !plan.cycleStart) return null;
  return Math.max(1, weekNumber(plan.cycleStart, calendarDate(timestamp)));
}

export const cycleWeekAt = (state, timestamp) => cycleWeekOf(activePlan(state), timestamp);

function entriesInCycleWeek(state, week) {
  const plan = activePlan(state);
  return state.history.filter(
    (entry) => entry.planId === plan.id && entry.cycleWeek === week && entry.finishedAt >= plan.cycleStartedAt,
  );
}

export function bestCompletionInCycleWeek(state, workoutIndex, week) {
  let best = null;
  for (const entry of entriesInCycleWeek(state, week)) {
    if (entry.workoutIndex !== workoutIndex) continue;
    if (!best || entry.done > best.done || (entry.done === best.done && entry.finishedAt >= best.finishedAt)) best = entry;
  }
  return best;
}

export function cycleStatus(state, now) {
  const plan = activePlan(state);
  const cycle = plan?.cycle;
  if (!cycle) return null;
  if (!plan.cycleStart) return { kind: 'pending', weeks: cycle.weeks, phase: phaseFor(cycle, 1), help: cycle.help };
  const week = cycleWeekAt(state, now);
  if (week > cycle.weeks) return { kind: 'finished', weeks: cycle.weeks, week, help: cycle.help };
  const trained = new Set(entriesInCycleWeek(state, week).map((entry) => entry.workoutIndex));
  return {
    kind: 'active',
    weeks: cycle.weeks,
    week,
    phase: phaseFor(cycle, week),
    help: cycle.help,
    trainedThisWeek: trained.size,
    workoutsInPlan: plan.workouts.length,
  };
}

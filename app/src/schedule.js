import { join } from 'node:path';
import { readJson, writeJson } from './json-file.js';

/**
 * A slot is a scheduled start of one job kind (docs/DOMAIN.md 5.3). The slot names are the
 * athlete's settings vocabulary; the job kind they start is `job`.
 * @typedef {'research' | 'morning' | 'evening' | 'weekly'} SlotName
 *
 * A slot without a `weekday` is daily.
 * @typedef {{ enabled: boolean, time: string, weekday?: number, job: import('./jobs.js').JobKind }} Slot
 *
 * `graceMinutes`: how long after its time a slot may still start. A tick that comes later than
 * that skips the slot for the day instead of delivering a morning plan at night.
 * @typedef {{ timezone: string, graceMinutes: number, slots: Record<SlotName, Slot>, notify: { url: string } | null }} Schedule
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** @type {Schedule} */
export const DEFAULT_SCHEDULE = {
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  graceMinutes: 180,
  slots: {
    research: { enabled: true, time: '05:00', job: 'research' },
    morning: { enabled: true, time: '06:30', job: 'plan' },
    evening: { enabled: true, time: '20:00', job: 'evening' },
    weekly: { enabled: true, weekday: 0, time: '18:00', job: 'weekly' },
  },
  notify: null,
};

/** Both arguments may be partial, so the same function also merges a patch into a saved override. */
export function mergeSchedule(base, override) {
  const slots = { ...base.slots };
  for (const [name, patch] of Object.entries(override.slots ?? {})) {
    slots[name] = { ...slots[name], ...patch };
  }
  return { ...base, ...override, slots };
}

/** The sv-SE locale formats as `YYYY-MM-DD HH:MM:SS`. */
function localClock(now, timeZone) {
  const [date, time] = now.toLocaleString('sv-SE', { timeZone }).split(' ');
  return { date, time: time.slice(0, 5) };
}

/** @returns {string} `YYYY-MM-DD` */
export function localDate(now, timeZone) {
  return localClock(now, timeZone).date;
}

/** @param {string} date `YYYY-MM-DD` */
export function addDays(date, days) {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * An ISO 8601 week belongs to the year that holds its Thursday.
 * @param {string} date `YYYY-MM-DD`
 * @returns {string} `YYYY-Www`
 */
export function isoWeekId(date) {
  const daysAfterMonday = (new Date(date).getUTCDay() + 6) % 7;
  const thursday = new Date(addDays(date, 3 - daysAfterMonday));
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS / 7) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/**
 * The ISO week after the one holding `date`. The weekly consultation on any day of a week
 * plans the next one.
 * @param {string} date `YYYY-MM-DD`
 */
export function nextWeekId(date) {
  const daysAfterMonday = (new Date(date).getUTCDay() + 6) % 7;
  return isoWeekId(addDays(date, 7 - daysAfterMonday));
}

/** @param {string} clock `HH:MM` */
const minutesOf = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

/**
 * Slots whose time has come today, within the grace window, and whose job has not started
 * today. Earliest first.
 * @param {Schedule} schedule
 * @param {Date} now
 * @param {{ on: string, kind: string }[]} existingJobs jobs with the local date they were created on
 * @returns {{ date: string, slot: SlotName, job: string }[]}
 */
export function dueSlots(schedule, now, existingJobs) {
  const { date, time } = localClock(now, schedule.timezone);
  const minutes = minutesOf(time);
  const weekday = new Date(date).getUTCDay();
  const started = new Set(existingJobs.filter((job) => job.on === date).map((job) => job.kind));
  const inWindow = (slot) => minutesOf(slot.time) <= minutes && minutes < minutesOf(slot.time) + schedule.graceMinutes;
  return Object.entries(schedule.slots)
    .filter(([, slot]) => slot.enabled && slot.time && inWindow(slot) && !started.has(slot.job))
    .filter(([, slot]) => slot.weekday === undefined || slot.weekday === weekday)
    .sort(([, a], [, b]) => a.time.localeCompare(b.time))
    .map(([name, slot]) => ({ date, slot: name, job: slot.job }));
}

/** The file holds only the items that differ from DEFAULT_SCHEDULE. */
export function openSchedule(workspaceRoot) {
  const file = join(workspaceRoot, 'coaching', 'app', 'schedule.json');
  const readOverride = () => readJson(file) ?? {};
  /** @returns {Schedule} */
  const get = () => mergeSchedule(DEFAULT_SCHEDULE, readOverride());
  return {
    get,
    update(patch) {
      writeJson(file, mergeSchedule(readOverride(), patch));
      return get();
    },
  };
}

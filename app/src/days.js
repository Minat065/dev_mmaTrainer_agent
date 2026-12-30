import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { assertContract, DATE, RECORD_KINDS } from './contracts.js';
import { decideGate, parseBand } from './gate.js';
import { readJson, readText, writeJson } from './json-file.js';
import { addDays, localDate } from './schedule.js';

/**
 * One file per day under `coaching/days/`. The coach (skill) owns `plan`; the app owns `records`.
 * docs/DOMAIN.md 5.1.
 * @typedef {{ date: string, plan: object | null, records: { morning: object | null, evening: object | null, strength: object[], deviation: object | null } }} Day
 */

export class InvalidDateError extends Error {}

const emptyDay = (date) => ({ date, plan: null, records: { morning: null, evening: null, strength: [], deviation: null } });

export function openDays(workspaceRoot, { now = () => new Date(), timezone }) {
  const directory = join(workspaceRoot, 'coaching', 'days');
  const file = (date) => join(directory, `${date}.json`);

  function requireDate(date) {
    if (!DATE.test(date) || Number.isNaN(Date.parse(date))) throw new InvalidDateError(`日付が正しくありません: ${date}`);
    return date;
  }

  /** @returns {Day} an empty day when the file does not exist */
  const read = (date) => readJson(file(requireDate(date))) ?? emptyDay(date);
  const save = (day) => (writeJson(file(day.date), day), day);
  const today = () => localDate(now(), timezone);

  /** @returns {string[]} dates that have a file, oldest first */
  function dates() {
    mkdirSync(directory, { recursive: true });
    return readdirSync(directory)
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .map((name) => name.slice(0, 10))
      .sort();
  }

  const band = () => parseBand(readText(join(workspaceRoot, 'profile.md')));

  /** The coach's plan for the day, validated. Replaces the previous plan (a reduced plan replaces the full one). */
  function writePlan(date, plan) {
    const day = read(date);
    return save({ ...day, plan: assertContract('plan', plan) });
  }

  /**
   * The morning gate of `date` (docs/DOMAIN.md 5.4), or null before the morning record.
   * @returns {import('./gate.js').GateResult | null}
   */
  function gate(date) {
    const { morning } = read(date).records;
    if (!morning) return null;
    return decideGate({ morning, previousMorning: read(addDays(date, -1)).records.morning, band: band() });
  }

  /**
   * The athlete's record, validated and saved at once. The last value wins. docs/DOMAIN.md DM-3.
   * A record entered on a later local date than `date` is marked `late`. A passed morning gate
   * marks the plan 通過; a failed one leaves the plan to the reduce job.
   * @param {'morning' | 'evening' | 'strength' | 'deviation'} kind
   * @returns {{ day: Day, gate: import('./gate.js').GateResult | null }}
   */
  function record(date, kind, payload) {
    if (!RECORD_KINDS.includes(kind)) throw new InvalidDateError(`記録の種類が正しくありません: ${kind}`);
    const day = read(date);
    const stamp = { at: now().toISOString(), late: today() !== date };
    const value = assertContract(kind, payload);
    const records = { ...day.records };
    if (kind === 'strength') records.strength = [...records.strength, ...value.map((entry) => ({ ...entry, ...stamp }))];
    else records[kind] = { ...value, ...stamp };
    const result = kind === 'morning'
      ? decideGate({ morning: records.morning, previousMorning: read(addDays(date, -1)).records.morning, band: band() })
      : null;
    const undecided = day.plan?.gate.state === '未判定';
    const plan = result?.state === '通過' && undecided ? { ...day.plan, gate: { state: '通過', reason: '' } } : day.plan;
    return { day: save({ ...day, plan, records }), gate: result };
  }

  return { read, dates, today, writePlan, record, gate, band };
}

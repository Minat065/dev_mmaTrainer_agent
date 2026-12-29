import { addDays, isoWeekId, localDate } from './schedule.js';

const HISTORY_DAYS = 7;

/** What both front doors show: the page through `GET /api/state`, the relay command through its report. */
export function buildState({ store, engine, schedule, workspace, now = () => new Date() }) {
  const at = now();
  const currentSchedule = schedule.get();
  const today = localDate(at, currentSchedule.timezone);
  const weekId = isoWeekId(today);
  return {
    now: at.toISOString(),
    today,
    engine: { kind: engine.kind, busy: store.running() !== undefined },
    schedule: currentSchedule,
    open: store.open() ?? null,
    runs: store.list().filter((run) => run.date >= addDays(today, -HISTORY_DAYS)),
    week: { id: weekId, status: workspace.weekStatus(weekId), exists: workspace.readWeek(weekId) !== null },
  };
}

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ContractError } from '../src/contracts.js';
import { InvalidDateError, openDays } from '../src/days.js';
import { openJobs } from '../src/jobs.js';
import { openWeeks, UnknownDecisionError, UnknownWeekError } from '../src/weeks.js';
import { manualClock, temporaryWorkspace } from './support.js';

const APP_DIR = join(import.meta.dirname, '..');
const fixture = (name) => JSON.parse(readFileSync(join(APP_DIR, 'fixtures', name), 'utf8'));
const morning = (fields) => ({
  sleepHours: 7, weightKg: 70, restingHr: 55, condition: '問題なし', symptomTrend: null, confirmedTraining: '予定どおり', ...fields,
});

function setUp(t, at = '2026-01-15T06:40:00Z') {
  const root = temporaryWorkspace(t);
  const now = manualClock(at);
  return { root, now, days: openDays(root, { now, timezone: 'UTC' }), weeks: openWeeks(root, { now }), jobs: openJobs(root, { now }) };
}

test('a day starts empty, takes a validated plan, and a later plan replaces it', (t) => {
  const { days } = setUp(t);
  assert.deepEqual(days.read('2026-01-15'), { date: '2026-01-15', plan: null, records: { morning: null, evening: null, strength: [], deviation: null } });
  const plan = fixture('day.plan.json');
  days.writePlan('2026-01-15', plan);
  assert.equal(days.read('2026-01-15').plan.items.length, plan.items.length);
  assert.throws(() => days.writePlan('2026-01-15', { ...plan, items: [] }), ContractError);
  assert.equal(days.read('2026-01-15').plan.items.length, plan.items.length, 'a rejected plan does not overwrite the saved one');
  assert.deepEqual(days.dates(), ['2026-01-15']);
});

test('a record is saved with its time, the last value wins, and a record entered the next day is late', (t) => {
  const { days, now } = setUp(t);
  const first = days.record('2026-01-15', 'morning', morning({ sleepHours: 6 }));
  assert.equal(first.day.records.morning.sleepHours, 6);
  assert.equal(first.day.records.morning.late, false);
  assert.equal(first.day.records.morning.at, '2026-01-15T06:40:00.000Z');
  now.set('2026-01-16T08:00:00Z');
  const second = days.record('2026-01-15', 'morning', morning({ sleepHours: 7 }));
  assert.equal(second.day.records.morning.sleepHours, 7);
  assert.equal(second.day.records.morning.late, true);
  assert.throws(() => days.record('2026-01-15', 'morning', { condition: '問題なし' }), ContractError);
  assert.throws(() => days.record('2026-13-40', 'morning', morning()), InvalidDateError);
  assert.throws(() => days.record('2026-01-15', 'lunch', morning()), InvalidDateError);
});

test('strength entries append; evening and deviation records return no gate', (t) => {
  const { days } = setUp(t);
  days.record('2026-01-15', 'strength', [{ exercise: '〔種目 A〕', weightKg: 60, reps: [5, 5, 5] }]);
  const { day, gate } = days.record('2026-01-15', 'strength', [{ exercise: '〔種目 B〕', weightKg: 40, reps: [5, 4] }]);
  assert.equal(day.records.strength.length, 2);
  assert.equal(gate, null);
  assert.equal(days.record('2026-01-15', 'evening', { done: [], notDone: [], food: '献立どおり', fatigue: '普通', bedtime: '' }).gate, null);
  assert.equal(days.record('2026-01-15', 'deviation', { kind: '回復日', reason: '〔理由〕' }).gate, null);
});

test('the morning record decides the gate from the profile band and the previous morning', (t) => {
  const { root, days } = setUp(t);
  assert.equal(days.record('2026-01-15', 'morning', morning({ restingHr: 80 })).gate.state, '通過', 'no band in profile: heart rate undecided');
  writeFileSync(join(root, 'profile.md'), '# 選手プロファイル\n- 安静時心拍の通常帯（朝、起床直後。未測定なら「未測定」）: 50-60\n');
  assert.equal(days.record('2026-01-15', 'morning', morning({ restingHr: 80 })).gate.state, '不通過');
  assert.equal(days.record('2026-01-15', 'morning', morning({ restingHr: 55 })).gate.state, '通過');
  days.record('2026-01-15', 'morning', morning({ condition: '関節の警告', symptomTrend: '新規' }));
  const improving = days.record('2026-01-16', 'morning', morning({ condition: '関節の警告', symptomTrend: '改善' }));
  assert.equal(improving.gate.state, '通過');
  assert.equal(improving.gate.symptoms, '改善');
});

test('a week is written by the coach and answered by the athlete; only agreement confirms the list', (t) => {
  const { weeks } = setUp(t);
  assert.equal(weeks.read('2026-W03'), null);
  assert.throws(() => weeks.decide('2026-W03', 'list', 'agree'), UnknownWeekError);
  assert.throws(() => weeks.read('W3'), UnknownWeekError);
  weeks.write(fixture('week.json'));
  assert.equal(weeks.pending('2026-W03').length, 2);

  const changed = weeks.decide('2026-W03', 'list', 'change', '〔品目〕を〔数量〕に');
  assert.equal(changed.list.status, '下書き', 'a change request leaves the status to the coach');
  assert.equal(changed.decisions[0].state, '変更要求');
  assert.equal(changed.decisions[0].answer, '〔品目〕を〔数量〕に');
  assert.equal(changed.decisions[0].answeredAt, '2026-01-15T06:40:00.000Z');

  const agreed = weeks.decide('2026-W03', 'list', 'agree');
  assert.equal(agreed.list.status, '確定');
  assert.equal(weeks.pending('2026-W03').length, 1);
  assert.throws(() => weeks.decide('2026-W03', 'proposal-9', 'agree'), UnknownDecisionError);

  const bought = weeks.markBought('2026-W03', 0, true);
  assert.equal(bought.list.items[0].bought, true);
  assert.equal(bought.list.items[1].bought, false);
});

test('jobs: scheduled kinds once per day, event kinds coalesce while queued, interrupted runs fail', (t) => {
  const { jobs, now } = setUp(t);
  const plan = jobs.enqueue('plan', '2026-01-15', 'schedule');
  assert.equal(plan.id, '2026-01-15-plan');
  jobs.setStatus(plan.id, 'done');
  assert.equal(jobs.enqueue('plan', '2026-01-15', 'schedule').id, plan.id, 'a scheduled kind never repeats on a day');

  const reduce = jobs.enqueue('reduce', '2026-01-15', 'morning record');
  assert.equal(jobs.enqueue('reduce', '2026-01-15', 'morning record again').id, reduce.id, 'a second event while queued adds nothing');
  jobs.setStatus(reduce.id, 'running');
  now.set('2026-01-15T07:00:00Z');
  const again = jobs.enqueue('reduce', '2026-01-15', 'morning record after start');
  assert.equal(again.id, '2026-01-15-reduce-2', 'an event after the first job started makes a new job');

  jobs.failInterrupted();
  assert.equal(jobs.get(reduce.id).status, 'failed');
  assert.equal(jobs.get(reduce.id).error, '再起動で中断');
  assert.equal(jobs.get(again.id).status, 'queued');
  assert.deepEqual(jobs.queued().map((job) => job.id), [again.id]);
  assert.deepEqual(jobs.list().map((job) => job.id), [plan.id, reduce.id, again.id]);
});

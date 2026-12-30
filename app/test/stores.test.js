import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ContractError } from '../src/contracts.js';
import { InvalidDateError, openDays } from '../src/days.js';
import { openJobs } from '../src/jobs.js';
import { openWeeks, UnknownDecisionError, UnknownWeekError } from '../src/weeks.js';
import { fixture, manualClock, storedWeek, temporaryWorkspace } from './support.js';

const morning = (fields) => ({
  sleepHours: 7, weightKg: 70, restingHr: 55, condition: '問題なし', symptomTrend: null, confirmedTraining: '予定どおり', ...fields,
});

function setUp(t, at = '2026-01-15T06:40:00Z') {
  const root = temporaryWorkspace(t);
  const now = manualClock(at);
  const days = openDays(root, { now, timezone: 'UTC' });
  return { root, now, days, weeks: openWeeks(root, { now }), jobs: openJobs(root, { now, today: days.today }) };
}

test('a day starts empty, takes a validated plan, and a later plan replaces it', (t) => {
  const { days } = setUp(t);
  assert.deepEqual(days.read('2026-01-15'), { date: '2026-01-15', plan: null, records: { morning: null, evening: null, strength: [], deviation: null } });
  const plan = fixture('plan.json');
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
  assert.equal(days.gate('2026-01-15'), null, 'no gate before the morning record');
  assert.equal(days.record('2026-01-15', 'morning', morning({ restingHr: 80 })).gate.state, '通過', 'no band in profile: heart rate undecided');
  writeFileSync(join(root, 'profile.md'), '# 選手プロファイル\n- 安静時心拍の通常帯（朝、起床直後。未測定なら「未測定」）: 50-60\n');
  assert.equal(days.record('2026-01-15', 'morning', morning({ restingHr: 80 })).gate.state, '不通過');
  assert.equal(days.gate('2026-01-15').state, '不通過');
  assert.equal(days.record('2026-01-15', 'morning', morning({ restingHr: 55 })).gate.state, '通過');
  days.record('2026-01-15', 'morning', morning({ condition: '関節の警告', symptomTrend: '新規' }));
  const improving = days.record('2026-01-16', 'morning', morning({ condition: '関節の警告', symptomTrend: '改善' }));
  assert.equal(improving.gate.state, '通過');
  assert.equal(improving.gate.symptoms, '改善');
});

test('a passed gate marks an undecided plan 通過; a failed gate and a reduced plan are left to the coach', (t) => {
  const { root, days } = setUp(t);
  writeFileSync(join(root, 'profile.md'), '- 安静時心拍の通常帯: 50-60\n');
  days.writePlan('2026-01-15', fixture('plan.json'));
  days.record('2026-01-15', 'morning', morning({ restingHr: 80 }));
  assert.equal(days.read('2026-01-15').plan.gate.state, '未判定', 'the reduce job rewrites the plan');
  days.record('2026-01-15', 'morning', morning({ restingHr: 55 }));
  assert.equal(days.read('2026-01-15').plan.gate.state, '通過');
  days.writePlan('2026-01-15', fixture('reduce.json'));
  days.record('2026-01-15', 'morning', morning({ restingHr: 55 }));
  assert.equal(days.read('2026-01-15').plan.gate.state, '縮小', 'a reduced plan keeps its content and label');
});

test('a week is written by the coach and answered by the athlete; only agreement confirms the list', (t) => {
  const { weeks } = setUp(t);
  assert.equal(weeks.read('2026-W03'), null);
  assert.throws(() => weeks.decide('2026-W03', 'list', 'agree'), UnknownWeekError);
  assert.throws(() => weeks.read('W3'), UnknownWeekError);
  weeks.write(storedWeek());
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

test('the coach draft is merged: bought marks and answers survive, a change request reopens, 確定 is refused', (t) => {
  const { weeks } = setUp(t);
  const first = weeks.writeDraft(fixture('weekly.json'));
  assert.deepEqual(first, storedWeek(), 'a first draft stores nothing decided and nothing bought');

  weeks.markBought('2026-W03', 1, true);
  weeks.decide('2026-W03', 'proposal-1', 'agree');
  weeks.decide('2026-W03', 'list', 'change', '〔品目〕を〔数量〕に');
  const revised = weeks.writeDraft(fixture('weekly-revise.json'));
  assert.equal(revised.list.status, '修正済み');
  assert.equal(revised.list.items[0].quantity, '〔変更後の数量〕');
  assert.equal(revised.list.items[1].bought, true, 'an item still on the list keeps its mark');
  assert.deepEqual(revised.decisions[0], { id: 'list', question: '修正した調達リストでよいか', state: '未決', answer: '', answeredAt: null });
  assert.equal(revised.decisions[1].state, '同意', 'an agreed decision stays agreed');
  assert.deepEqual(weeks.pending('2026-W03').map((d) => d.id), ['list']);

  const confirmed = fixture('weekly.json');
  confirmed.list.status = '確定';
  assert.throws(() => weeks.writeDraft(confirmed), ContractError);
  const otherWeek = { ...fixture('weekly.json'), week: '2026-W04', decisions: [] };
  assert.equal(weeks.writeDraft(otherWeek).decisions.length, 0);
});

test('jobs: the schedule starts a kind once per day; events coalesce while queued; interrupted runs fail', (t) => {
  const { jobs, now } = setUp(t);
  const plan = jobs.enqueue('plan', '2026-01-15', '予定 morning', { scheduled: true });
  assert.equal(plan.id, '2026-01-15-plan');
  assert.equal(plan.on, '2026-01-15');
  jobs.setStatus(plan.id, 'failed', { error: '〔理由〕' });
  assert.equal(jobs.enqueue('plan', '2026-01-15', '予定 morning', { scheduled: true }).id, plan.id, 'the schedule never repeats a kind on a day');
  assert.equal(jobs.enqueue('plan', '2026-01-15', '手動').id, '2026-01-15-plan-2', 'a manual start after a failure makes a new job');
  assert.equal(jobs.lastFailure('plan', '2026-01-15'), undefined, 'the last job is the queued one');

  const reduce = jobs.enqueue('reduce', '2026-01-15', '朝の記録');
  assert.equal(jobs.enqueue('reduce', '2026-01-15', '朝の記録 again').id, reduce.id, 'a second event while queued adds nothing');
  jobs.setStatus(reduce.id, 'running');
  now.set('2026-01-15T07:00:00Z');
  const again = jobs.enqueue('reduce', '2026-01-15', '朝の記録 after start');
  assert.equal(again.id, '2026-01-15-reduce-2', 'an event after the first job started makes a new job');
  assert.deepEqual(jobs.active('reduce', '2026-01-15').map((job) => job.id), [reduce.id, again.id]);

  jobs.failInterrupted();
  assert.equal(jobs.get(reduce.id).status, 'failed');
  assert.equal(jobs.get(reduce.id).error, '再起動で中断');
  assert.equal(jobs.get(again.id).status, 'queued');
  assert.deepEqual(jobs.queued().map((job) => job.id), ['2026-01-15-plan-2', again.id]);

  now.set('2026-01-16T20:00:00Z');
  const evening = jobs.enqueue('evening', '2026-01-16', 'evening の記録');
  jobs.setStatus(evening.id, 'done');
  assert.equal(jobs.enqueue('evening', '2026-01-16', '予定 evening', { scheduled: true }).id, evening.id, 'an event today counts as the day\'s scheduled start');
  assert.equal(jobs.enqueue('evening', '2026-01-16', 'evening の記録 again').id, `${evening.id}-2`, 'a later record runs the coach again');
});

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCoach, gateLines } from '../src/coach.js';
import { openDays } from '../src/days.js';
import { createEngine } from '../src/engine.js';
import { openJobs } from '../src/jobs.js';
import { openSchedule } from '../src/schedule.js';
import { openWeeks } from '../src/weeks.js';
import { APP_DIR, failure, fixture, manualClock, scriptedEngine, storedWeek, temporaryWorkspace } from './support.js';

const morning = (fields) => ({ sleepHours: 7, weightKg: 70, restingHr: 55, condition: '問題なし', symptomTrend: null, confirmedTraining: '予定どおり', ...fields });

function setUp(t, { engine = createEngine('fake', { fixturesDir: join(APP_DIR, 'fixtures') }), at = '2026-01-15T06:35:00Z' } = {}) {
  const root = temporaryWorkspace(t);
  const now = manualClock(at);
  const schedule = openSchedule(root);
  schedule.update({ timezone: 'UTC' });
  const days = openDays(root, { now, timezone: 'UTC' });
  const weeks = openWeeks(root, { now });
  const jobs = openJobs(root, { now, today: days.today });
  const coach = createCoach({ jobs, days, weeks, engine, schedule, now });
  t.mock.method(console, 'error', () => {});
  return { root, now, days, weeks, jobs, coach, schedule };
}

test('a tick queues the due slots in time order and runs them; the plan reply becomes the day\'s plan', async (t) => {
  const { coach, days, jobs } = setUp(t);
  const outcomes = await coach.tick();
  assert.deepEqual(outcomes.map(({ job, produced }) => [job.id, job.status, produced]), [
    ['2026-01-15-research', 'done', null],
    ['2026-01-15-plan', 'done', { plan: '2026-01-15' }],
  ]);
  assert.equal(days.read('2026-01-15').plan.items.length, fixture('plan.json').items.length);
  assert.deepEqual(await coach.tick(), [], 'a second tick has nothing to do');
  assert.equal(jobs.list().length, 2);
});

test('the schedule does not write a plan or a week that is already there', async (t) => {
  const { coach, days, weeks, jobs, now } = setUp(t, { at: '2026-01-18T06:35:00Z' });
  days.writePlan('2026-01-18', { ...fixture('plan.json'), basis: { week: '2026-W03', fromLastConfirmed: true } });
  weeks.write({ ...storedWeek(), week: '2026-W04' });
  const morningOutcomes = await coach.tick();
  assert.deepEqual(morningOutcomes.map(({ job }) => job.kind), ['research']);
  assert.equal(days.read('2026-01-18').plan.basis.fromLastConfirmed, true, 'the hand-started plan stands');
  now.set('2026-01-18T18:05:00Z');
  assert.deepEqual(await coach.tick(), [], 'Sunday: the weekly slot is skipped because next week is written');
  assert.deepEqual(jobs.list().map((job) => job.kind), ['research']);
});

test('the skill is told the date and the gate the app decided; without a morning record the gate is undecided', async (t) => {
  const engine = scriptedEngine(JSON.stringify(fixture('plan.json')));
  const { root, coach, days, jobs } = setUp(t, { engine });
  await coach.run(jobs.enqueue('plan', '2026-01-15', '手動'));
  assert.match(engine.inputs[0].prompt, /^\/coaching-daily-plan 朝 2026-01-15\n現在時刻: /);
  assert.match(engine.inputs[0].prompt, /\n朝の記録: なし\nゲート: 未判定（朝の記録がまだ無い）$/);
  assert.equal(engine.inputs[0].kind, 'plan');

  writeFileSync(join(root, 'profile.md'), '- 安静時心拍の通常帯: 50-60\n');
  days.record('2026-01-15', 'morning', morning({ restingHr: 80 }));
  await coach.run(jobs.enqueue('reduce', '2026-01-15', '朝の記録'));
  assert.match(engine.inputs[1].prompt, /^\/coaching-daily-plan 朝 縮小 2026-01-15\n/);
  assert.match(engine.inputs[1].prompt, /\n朝の記録: あり\nゲート: 不通過（安静時心拍が通常帯の外）$/);

  await coach.run(jobs.enqueue('evening', '2026-01-15', 'evening の記録'));
  assert.match(engine.inputs[2].prompt, /^\/coaching-daily-plan 夕 2026-01-15\n現在時刻: [^\n]+$/, 'no gate for the evening');
  await coach.run(jobs.enqueue('prescription', '2026-01-15', 'strength の記録'));
  assert.match(engine.inputs[3].prompt, /^\/coaching-strength-prescription 2026-01-15\n/);
  await coach.run(jobs.enqueue('weekly-revise', '2026-W03', 'list: 変更'));
  assert.match(engine.inputs[4].prompt, /^\/coaching-weekly-consultation 2026-W03 変更反映\n/);
  assert.deepEqual(gateLines(null), ['朝の記録: なし', 'ゲート: 未判定（朝の記録がまだ無い）']);
});

test('a reply that is not the plan contract fails the job and leaves the day as it was', async (t) => {
  const engine = scriptedEngine((input) => (input.kind === 'plan' ? '## 計画\n- 起床: 〔時刻〕' : JSON.stringify({ ...fixture('plan.json'), items: [] })));
  const { coach, days, jobs } = setUp(t, { engine });
  days.writePlan('2026-01-15', fixture('plan.json'));
  const prose = await coach.run(jobs.enqueue('plan', '2026-01-15', '手動'));
  assert.equal(prose.job.status, 'failed');
  assert.equal(prose.job.error, '返答に JSON が無い');
  const empty = await coach.run(jobs.enqueue('reduce', '2026-01-15', '朝の記録'));
  assert.equal(empty.job.status, 'failed');
  assert.match(empty.job.error, /今日の計画の形が正しくありません/);
  assert.match(empty.job.error, /items/);
  assert.equal(days.read('2026-01-15').plan.items.length, fixture('plan.json').items.length);
  assert.equal(jobs.lastFailure('reduce', '2026-01-15').id, empty.job.id);
});

test('an engine failure is recorded with its reason, and the next tick does not start the same slot again', async (t) => {
  const engine = { kind: 'fake', run: async () => failure('ログインが必要です') };
  const { coach, jobs } = setUp(t, { engine });
  const outcomes = await coach.tick();
  assert.deepEqual(outcomes.map(({ job }) => [job.id, job.status, job.error]), [
    ['2026-01-15-research', 'failed', 'ログインが必要です'],
    ['2026-01-15-plan', 'failed', 'ログインが必要です'],
  ]);
  assert.deepEqual(await coach.tick(), []);
  assert.equal(jobs.lastFailure('plan', '2026-01-15').error, 'ログインが必要です');
});

test('the weekly slot plans the next week, and a later draft is merged over the stored week', async (t) => {
  const engine = scriptedEngine((input) => (input.kind === 'weekly' ? JSON.stringify({ ...fixture('weekly.json'), week: '2026-W04' }) : fixture('research.md')));
  const { coach, weeks, jobs } = setUp(t, { engine, at: '2026-01-18T18:05:00Z' });

  const outcomes = await coach.tick();
  assert.deepEqual(outcomes.map(({ job, produced }) => [job.id, job.status, produced]), [
    ['2026-W04-weekly', 'done', { week: '2026-W04' }],
  ], 'Sunday 18:05 UTC: research and morning are past their window, evening is not due yet');
  assert.deepEqual(weeks.read('2026-W04'), { ...storedWeek(), week: '2026-W04' });

  weeks.decide('2026-W04', 'proposal-1', 'agree');
  await coach.run(jobs.enqueue('weekly', '2026-W04', '手動'));
  const week = weeks.read('2026-W04');
  assert.equal(week.list.status, '下書き');
  assert.equal(week.decisions[1].state, '同意', 'the athlete\'s earlier answer survives the coach\'s rewrite');
  assert.equal(week.decisions[0].state, '未決');
});

test('a week reply for another week fails the job', async (t) => {
  const engine = scriptedEngine(JSON.stringify(fixture('weekly.json')));
  const { coach, weeks, jobs } = setUp(t, { engine });
  const { job } = await coach.run(jobs.enqueue('weekly', '2026-W04', '手動'));
  assert.equal(job.status, 'failed');
  assert.match(job.error, /返答の週が違う: 2026-W03/);
  assert.equal(weeks.read('2026-W04'), null);
  assert.equal(weeks.read('2026-W03'), null);
});

test('a plan written while a notify url is set sends only a title', async (t) => {
  const posted = [];
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, init) => (posted.push([url, init.body]), { ok: true }));
  const { coach, jobs, schedule } = setUp(t);
  schedule.update({ notify: { url: 'http://localhost/topic' } });
  await coach.run(jobs.enqueue('plan', '2026-01-15', '手動'));
  await coach.run(jobs.enqueue('evening', '2026-01-15', '手動'));
  assert.deepEqual(posted, [['http://localhost/topic', '今日の指示が届きました']]);
  fetchMock.mock.restore();
});

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createEngine } from '../src/engine.js';
import { runRelay } from '../src/relay.js';
import { openSchedule } from '../src/schedule.js';
import { APP_DIR, emptyRecords, fixture, manualClock, storedWeek, temporaryWorkspace, writeCoachingFile } from './support.js';

const DATE = '2026-01-15';
const WEEK = '2026-W03';
const MORNING = JSON.stringify({ sleepHours: 7, weightKg: 70, restingHr: 55, condition: '問題なし', symptomTrend: null, confirmedTraining: '予定どおり' });

function setUp(t, at = '2026-01-15T06:40:00Z') {
  const root = temporaryWorkspace(t);
  openSchedule(root).update({ timezone: 'UTC' });
  const now = manualClock(at);
  const errors = t.mock.method(console, 'error', () => {});
  const engine = createEngine('fake', { fixturesDir: join(APP_DIR, 'fixtures') });
  const coaching = (path) => join(root, 'coaching', path);

  async function relay(args, { stdin } = {}) {
    let out = '';
    const stdout = { write: (text) => (out += text) };
    const firstError = errors.mock.callCount();
    const code = await runRelay(args, { workspaceRoot: root, engine, now, stdin, stdout });
    const err = errors.mock.calls.slice(firstError).map((call) => call.arguments.join(' ')).join('\n');
    return { code, out, err };
  }

  return {
    root,
    now,
    relay,
    day: () => JSON.parse(readFileSync(coaching(`days/${DATE}.json`), 'utf8')),
    week: () => JSON.parse(readFileSync(coaching(`weeks/${WEEK}.json`), 'utf8')),
    jobIds: () => (existsSync(coaching('app/jobs')) ? readdirSync(coaching('app/jobs')).map((n) => n.replace(/\.json$/, '')).sort() : []),
    writePlan: () => writeCoachingFile(root, `days/${DATE}.json`, { date: DATE, plan: fixture('plan.json'), records: emptyRecords() }),
    writeWeek: () => writeCoachingFile(root, `weeks/${WEEK}.json`, storedWeek()),
    writeProfile: (band) => writeFileSync(join(root, 'profile.md'), `# 選手プロファイル\n- 安静時心拍の通常帯（朝、起床直後。未測定なら「未測定」）: ${band}\n`),
  };
}

test('record morning saves the record, decides the gate, marks the plan, and prints the card, without calling the engine', async (t) => {
  const { relay, day, jobIds, writePlan, writeWeek } = setUp(t);
  writePlan();
  writeWeek();
  const { code, out } = await relay(['record', DATE, 'morning', MORNING]);
  assert.equal(code, 0, out);
  assert.equal(day().records.morning.sleepHours, 7);
  assert.equal(day().records.morning.late, false);
  assert.equal(day().plan.gate.state, '通過');
  assert.match(out, /^記録しました: 2026-01-15 morning$/m);
  assert.match(out, /^ゲート: 通過（安静時心拍の通常帯が profile\.md に無い。症状の方向だけで判定）$/m);
  assert.match(out, /^今日 1\/15（木）  ゲート: 通過$/m);
  assert.match(out, /朝の記録: 済   夕の記録: 未   決めること: 2 件/);
  assert.deepEqual(jobIds(), [], 'a passed gate queues nothing');
});

test('a failed gate with a plan queues one reduce job; a repeated record does not queue a second; the next tick writes the reduced plan', async (t) => {
  const { relay, day, jobIds, writePlan, writeProfile } = setUp(t);
  writePlan();
  writeProfile('50-60');
  const high = JSON.stringify({ ...JSON.parse(MORNING), restingHr: 80 });
  const first = await relay(['record', DATE, 'morning', high]);
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^ゲート: 不通過（安静時心拍が通常帯の外）$/m);
  assert.match(first.out, /^縮小の組み直しを積みました: 2026-01-15-reduce$/m);
  assert.match(first.out, /朝の記録の判定: 不通過（安静時心拍が通常帯の外）。縮小の組み直しを待っています/);
  await relay(['record', DATE, 'morning', high]);
  assert.deepEqual(jobIds(), ['2026-01-15-reduce']);
  assert.match((await relay(['card'])).out, /縮小の組み直しを待っています/, 'the card keeps saying so until the coach answers');

  const tick = await relay(['tick']);
  assert.equal(tick.code, 0, tick.err);
  assert.match(tick.out, /^今日 1\/15（木）  ゲート: 縮小（〔ゲートの理由〕）$/m);
  assert.match(tick.out, /^縮小の 3 点  コスト: 〔コスト〕/m);
  assert.doesNotMatch(tick.out, /組み直しを待っています/);
  assert.equal(day().plan.gate.state, '縮小');
});

test('a failed gate before the plan arrives queues nothing: the plan job reads the gate itself', async (t) => {
  const { relay, jobIds, writeProfile } = setUp(t);
  writeProfile('50-60');
  const { out } = await relay(['record', DATE, 'morning', JSON.stringify({ ...JSON.parse(MORNING), restingHr: 80 })]);
  assert.match(out, /^ゲート: 不通過/m);
  assert.doesNotMatch(out, /組み直し/);
  assert.deepEqual(jobIds(), []);
});

test('evening and strength records queue the coach follow-up; a record from stdin works; the next day is late', async (t) => {
  const { relay, day, jobIds, now } = setUp(t);
  const evening = JSON.stringify({ done: ['meal-1'], notDone: ['training-1'], food: '差分あり', foodNote: '〔差分〕', fatigue: '重い', bedtime: '23:30' });
  const { code, out } = await relay(['record', DATE, 'evening', '-'], { stdin: Readable.from([evening]) });
  assert.equal(code, 0, out);
  assert.match(out, /^コーチの処理を積みました: 2026-01-15-evening$/m);
  now.set('2026-01-16T10:00:00Z');
  const strength = await relay(['record', DATE, 'strength', JSON.stringify([{ exercise: '〔種目 A〕', weightKg: 60, reps: [5, 5, 4], feel: '〔一言〕' }])]);
  assert.equal(strength.code, 0, strength.err);
  assert.match(strength.out, /^記録しました: 2026-01-15 strength（遅れて記録）$/m);
  assert.equal(day().records.strength[0].late, true);
  assert.deepEqual(jobIds(), ['2026-01-15-evening', '2026-01-15-prescription']);
  const tick = await relay(['tick']);
  assert.equal(tick.out, '完了: 2026-01-15-evening\n完了: 2026-01-15-prescription\n', 'past the morning window, nothing else is due');
});

test('a malformed record is refused with exit code 2 and the reasons, and nothing is saved', async (t) => {
  const { relay, root } = setUp(t);
  const bad = await relay(['record', DATE, 'morning', JSON.stringify({ ...JSON.parse(MORNING), condition: '関節の警告' })]);
  assert.equal(bad.code, 2);
  assert.match(bad.err, /朝の記録の形が正しくありません/);
  assert.match(bad.err, /symptomTrend/);
  assert.equal(existsSync(join(root, 'coaching', 'days', `${DATE}.json`)), false);

  assert.equal((await relay(['record', DATE, 'lunch', MORNING])).code, 2);
  assert.equal((await relay(['record', '2026-1-5', 'morning', MORNING])).code, 2);
  const notJson = await relay(['record', DATE, 'morning', '睡眠7h 体重70']);
  assert.equal(notJson.code, 2);
  assert.match(notJson.err, /JSON/);
});

test('decide agree confirms the list; decide change queues the revision, and the next tick brings the revised list back as 未決', async (t) => {
  const { relay, week, jobIds, writeWeek } = setUp(t);
  assert.equal((await relay(['decide', WEEK, 'list', 'agree'])).code, 2, 'no week written yet');
  writeWeek();
  const change = await relay(['decide', WEEK, 'list', 'change', '〔品目〕を〔数量〕に']);
  assert.equal(change.code, 0, change.err);
  assert.equal(week().list.status, '下書き');
  assert.equal(week().decisions[0].state, '変更要求');
  assert.match(change.out, /^変更の反映を積みました: 2026-W03-weekly-revise$/m);
  assert.match(change.out, /決めること: proposal-1（〔提案〕を採用するか）/);

  const tick = await relay(['tick']);
  assert.equal(tick.code, 0, tick.err);
  assert.match(tick.out, /^今週 2026-W03  調達リスト: 修正済み$/m);
  assert.match(tick.out, /^ {2}list {2}修正した調達リストでよいか$/m);
  assert.equal(week().list.items[0].quantity, '〔変更後の数量〕');

  const agree = await relay(['decide', WEEK, 'list', 'agree']);
  assert.equal(agree.code, 0, agree.err);
  assert.equal(week().list.status, '確定');
  assert.match(agree.out, /^決定を記録しました: 2026-W03 list → 同意（調達リスト: 確定）$/m);

  assert.equal((await relay(['decide', WEEK, 'proposal-9', 'agree'])).code, 2);
  assert.equal((await relay(['decide', WEEK, 'list', 'maybe'])).code, 2);
  assert.equal((await relay(['decide', WEEK, 'list', 'change'])).code, 2);
  assert.deepEqual(jobIds(), ['2026-01-15-plan', '2026-01-15-research', '2026-W03-weekly-revise'], 'the tick also ran the morning slots');
});

test('card prints today by default, names a failed plan job, and status lists the gaps', async (t) => {
  const { root, relay, writePlan, writeWeek } = setUp(t);
  const empty = await relay(['card']);
  assert.equal(empty.code, 0);
  assert.match(empty.out, /^今日 1\/15（木）\n今日の指示が届いていません。理由: 予定の時刻がまだ来ていない、または見送られた/);

  const failedJob = { id: `${DATE}-plan`, kind: 'plan', date: DATE, on: DATE, trigger: '予定 morning', status: 'failed', sessionId: null, error: '再起動で中断', createdAt: '2026-01-15T05:00:00.000Z', updatedAt: '2026-01-15T05:01:00.000Z' };
  writeCoachingFile(root, `app/jobs/${failedJob.id}.json`, failedJob);
  assert.match((await relay(['card'])).out, /今日の指示が届いていません。理由: 再起動で中断/);

  writePlan();
  writeWeek();
  const card = await relay(['card', DATE]);
  assert.match(card.out, /^06:00 起床$/m);
  assert.match(card.out, /決めること: 2 件（この調達リストでよいか、〔提案〕を採用するか）$/m);
  assert.match((await relay(['week'])).out, /^今週 2026-W03  調達リスト: 下書き$/m);
  assert.match((await relay(['week', '2026-W04'])).out, /^今週 2026-W04  まだ書かれていません$/m);

  const status = await relay(['status']);
  assert.equal(status.code, 0);
  assert.match(status.out, /^今週 {9}2026-W03 調達リスト: 下書き$/m);
  assert.match(status.out, /^今日の指示 {6}あり$/m);
  assert.match(status.out, /^記録の抜け {6}2026-01-15（朝、夕） 2026-01-14（朝、夕）/m);
  assert.match(status.out, /^決めること {6}2 件$/m);
  assert.match(status.out, /^待ちのジョブ {5}なし$/m);
  assert.match(status.out, /^ {2}2026-01-15-plan {2}failed {3}理由: 再起動で中断$/m);
  assert.doesNotMatch(status.out, /〔品目〕/, 'status never prints plan text');
});

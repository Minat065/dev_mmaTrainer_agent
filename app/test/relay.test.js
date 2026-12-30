import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createEngine } from '../src/engine.js';
import { runRelay } from '../src/relay.js';
import { openSchedule } from '../src/schedule.js';
import { APP_DIR, failure, heldEngine, manualClock, success, temporaryWorkspace, waitFor, writeCoachingFile } from './support.js';

const PLAN_ID = '2026-12-29-plan';
const RESEARCH_ID = '2026-12-29-research';
const CARD_HEAD = /^今日 12\/29（火）  ゲート: 未判定（朝の記録で確定）$/m;

const fakeEngine = () => createEngine('fake', { fixturesDir: join(APP_DIR, 'fixtures') });

function setUp(t, { engine = fakeEngine(), at = '2026-12-29T06:30:00Z' } = {}) {
  const root = temporaryWorkspace(t);
  openSchedule(root).update({ timezone: 'UTC' });
  const now = manualClock(at);
  const errors = t.mock.method(console, 'error', () => {});
  const appFile = (name) => join(root, 'coaching', 'app', name);
  const readJson = (name) => JSON.parse(readFileSync(appFile(name), 'utf8'));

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
    job: (id) => readJson(`jobs/${id}.json`),
    jobFiles: () => (existsSync(appFile('jobs')) ? readdirSync(appFile('jobs')).sort() : []),
    lockExists: () => existsSync(appFile('relay.lock')),
    writeLock: (content) => writeCoachingFile(root, 'app/relay.lock', content),
    writeJob: (job) => writeCoachingFile(root, `app/jobs/${job.id}.json`, job),
  };
}

const savedJob = (fields) => ({
  id: '2026-12-28-evening',
  kind: 'evening',
  date: '2026-12-28',
  on: '2026-12-28',
  trigger: '予定 evening',
  status: 'running',
  sessionId: null,
  error: null,
  createdAt: '2026-12-28T20:00:00.000Z',
  updatedAt: '2026-12-28T20:00:00.000Z',
  ...fields,
});

function deadPid() {
  const { pid } = spawnSync(process.execPath, ['--version']);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  return String(pid);
}

test('tick runs the due jobs and prints the card for the plan, and nothing for research', async (t) => {
  const { relay, job, lockExists } = setUp(t);
  const { code, out } = await relay(['tick']);
  assert.equal(code, 0);
  assert.equal(job(RESEARCH_ID).status, 'done');
  assert.equal(job(PLAN_ID).status, 'done');
  assert.match(out, /^完了: 2026-12-29-research$/m);
  assert.match(out, CARD_HEAD);
  assert.match(out, /^06:00 起床$/m);
  assert.doesNotMatch(out, /ローテーション|見本の返答/, 'the research reply is never printed');
  assert.equal(lockExists(), false);
});

test('a second tick starts nothing and prints nothing', async (t) => {
  const { relay, jobFiles } = setUp(t);
  await relay(['tick']);
  const before = jobFiles();
  const { code, out } = await relay(['tick']);
  assert.equal(code, 0);
  assert.equal(out, '');
  assert.deepEqual(jobFiles(), before);
});

test('start runs one job now; the schedule does not start the same kind again that day', async (t) => {
  const { relay, now, jobFiles } = setUp(t, { at: '2026-12-29T04:00:00Z' });
  const { code, out } = await relay(['start', 'plan']);
  assert.equal(code, 0);
  assert.match(out, /^積みました: 2026-12-29-plan$/m);
  assert.match(out, CARD_HEAD);

  now.set('2026-12-29T06:30:00Z');
  const tick = await relay(['tick']);
  assert.match(tick.out, /^完了: 2026-12-29-research\n$/, 'only research is still due');
  assert.deepEqual(jobFiles(), [`${PLAN_ID}.json`, `${RESEARCH_ID}.json`]);
});

test('start takes a date or a week, and the weekly kinds default to next week', async (t) => {
  const { relay, job } = setUp(t);
  assert.equal((await relay(['start', 'evening', '2026-12-28'])).code, 0);
  assert.equal(job('2026-12-28-evening').status, 'done');
  const weekly = await relay(['start', 'weekly']);
  assert.equal(weekly.code, 0);
  assert.match(weekly.out, /^積みました: 2027-W01-weekly$/m);
  assert.match(weekly.out, /^失敗: 2027-W01-weekly\n {2}返答の週が違う: 2026-W03（求めた週: 2027-W01）$/m, 'the fixture is for another week');
  assert.equal((await relay(['start', 'weekly', '2026-W03'])).code, 0);
  assert.match((await relay(['week', '2026-W03'])).out, /^今週 2026-W03  調達リスト: 下書き$/m);
});

test('a failed job is reported with its reason, and the card says the plan did not arrive', async (t) => {
  const engine = { kind: 'fake', run: async () => failure('ログインが必要です') };
  const { relay } = setUp(t, { engine });
  const { code, out } = await relay(['start', 'plan']);
  assert.equal(code, 0);
  assert.match(out, /^失敗: 2026-12-29-plan\n {2}ログインが必要です$/m);
  assert.match((await relay(['card'])).out, /今日の指示が届いていません。理由: ログインが必要です/);
  assert.match((await relay(['status'])).out, /^今日の指示 {6}未着（ログインが必要です）$/m);
});

test('a lock with a live holder stops every command that writes', async (t) => {
  const { relay, jobFiles, lockExists, writeLock } = setUp(t);
  writeLock(String(process.pid));
  for (const args of [['tick'], ['start', 'plan'], ['record', '2026-12-29', 'deviation', '{"kind":"回復日","reason":""}'], ['decide', '2026-W53', 'list', 'agree']]) {
    const { code, out, err } = await relay(args);
    assert.equal(code, 3, args[0]);
    assert.equal(out, '');
    assert.equal(err, `別の中継コマンドが作業中です（pid ${process.pid}）`);
  }
  assert.deepEqual(jobFiles(), []);
  assert.equal(lockExists(), true);
  assert.equal((await relay(['card'])).code, 0, 'reading does not take the lock');
});

test('a second command during a job is refused, and the job still finishes', async (t) => {
  const engine = heldEngine();
  const { relay, job } = setUp(t, { engine, at: '2026-12-29T04:00:00Z' });
  const first = relay(['start', 'plan']);
  await waitFor(() => engine.turns.length === 1, 'the plan job');
  assert.equal((await relay(['tick'])).code, 3);
  assert.equal(job(PLAN_ID).status, 'running');
  engine.turns[0].finish(success(JSON.stringify(JSON.parse(readFileSync(join(APP_DIR, 'fixtures', 'plan.json'), 'utf8')))));
  assert.equal((await first).code, 0);
  assert.equal(job(PLAN_ID).status, 'done');
});

for (const [holder, content] of [
  ['a dead holder', deadPid],
  ['a live pid from an earlier boot', () => `${process.pid} 00000000-0000-0000-0000-000000000000`],
  ['no content', () => ''],
]) {
  test(`a lock with ${holder} is taken over, and the job it left behind fails`, async (t) => {
    const { relay, job, lockExists, writeLock, writeJob } = setUp(t);
    writeJob(savedJob({ status: 'running' }));
    writeLock(content());
    const { code, out } = await relay(['tick']);
    assert.equal(code, 0);
    assert.match(out, CARD_HEAD);
    assert.equal(job('2026-12-28-evening').status, 'failed');
    assert.equal(job('2026-12-28-evening').error, '再起動で中断');
    assert.equal(lockExists(), false);
  });
}

test('a usage error exits 2 with the usage lines and changes nothing', async (t) => {
  const { relay, jobFiles } = setUp(t);
  for (const args of [
    [],
    ['noon'],
    ['constructor'],
    ['--help'],
    ['start'],
    ['start', 'morning'],
    ['start', 'plan', '2026-W53'],
    ['start', 'weekly', '2026-12-29'],
    ['reply', PLAN_ID, '返事'],
    ['inbox'],
    ['tick', '--peek'],
    ['tick', '--engine', 'other'],
    ['tick', '--engine', 'claude', '--workspace', '/tmp'],
  ]) {
    const { code, out, err } = await relay(args);
    assert.equal(code, 2, args.join(' '));
    assert.equal(out, '');
    assert.match(err, /\n使い方: .+/);
  }
  assert.deepEqual(jobFiles(), []);
});

test('status prints the state without any plan or list text', async (t) => {
  const { relay, now } = setUp(t, { at: '2026-12-29T04:00:00Z' });
  await relay(['start', 'plan']);
  now.set('2026-12-29T05:00:00Z');
  await relay(['tick']);
  const { code, out } = await relay(['status']);
  assert.equal(code, 0);
  assert.match(out, /^作業場所 {7}\S*coaching-app-test-/);
  assert.deepEqual(out.split('\n').slice(1), [
    '時刻         2026-12-29T05:00:00.000Z (today=2026-12-29)',
    'エンジン       fake',
    '予定         UTC; research=05:00 morning=06:30 evening=20:00 weekly=0/18:00',
    '通知先        なし',
    '今週         2026-W53 未記入',
    '今日の指示      あり',
    '記録の抜け      2026-12-29（朝、夕） 2026-12-28（朝、夕） 2026-12-27（朝、夕） 2026-12-26（朝、夕） 2026-12-25（朝、夕） 2026-12-24（朝、夕） 2026-12-23（朝、夕）',
    '決めること      なし',
    '待ちのジョブ     なし',
    '直近の実行 (2)',
    '  2026-12-29-research  done   ',
    '  2026-12-29-plan  done   ',
    '',
  ]);
  assert.doesNotMatch(out, /〔/);
});

test('separate processes carry the state from tick to record', (t) => {
  const root = temporaryWorkspace(t);
  const relay = (args, input) =>
    spawnSync(process.execPath, ['src/relay.js', ...args, '--engine', 'fake', '--workspace', root], {
      cwd: APP_DIR,
      encoding: 'utf8',
      input,
    });
  const today = new Date().toISOString().slice(0, 10);
  const started = relay(['start', 'plan', today]);
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, /ゲート: 未判定（朝の記録で確定）/);

  const recorded = relay(['record', today, 'morning', '-'], '{"sleepHours":7,"weightKg":70,"restingHr":55,"condition":"問題なし","symptomTrend":null,"confirmedTraining":"予定どおり"}\n');
  assert.equal(recorded.status, 0, recorded.stderr);
  assert.match(recorded.stdout, /記録しました/);
  assert.match(recorded.stdout, /ゲート: 通過/);
  assert.equal(relay(['noon']).status, 2);
});

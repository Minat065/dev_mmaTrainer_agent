import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createEngine } from '../src/engine.js';
import { runRelay } from '../src/relay.js';
import { openSchedule } from '../src/schedule.js';
import { failure, heldEngine, manualClock, success, temporaryWorkspace, waitFor, writeCoachingFile } from './support.js';

const APP_DIR = join(import.meta.dirname, '..');
const MORNING_ID = '2026-12-29-morning';
const RESEARCH_ID = '2026-12-29-research';
const MORNING_BODY = /## 朝の問診/;
const RESEARCH_BODY = /ローテーション/;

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
    now,
    relay,
    run: (id) => readJson(`runs/${id}.json`),
    runFiles: () => (existsSync(appFile('runs')) ? readdirSync(appFile('runs')).sort() : []),
    delivered: () => (existsSync(appFile('relay.json')) ? readJson('relay.json').delivered : {}),
    lockExists: () => existsSync(appFile('relay.lock')),
    writeLock: (content) => writeCoachingFile(root, 'app/relay.lock', content),
    writeRun: (run) => writeCoachingFile(root, `app/runs/${run.id}.json`, JSON.stringify(run)),
  };
}

const savedRun = (fields) => ({
  id: '2026-12-28-evening',
  date: '2026-12-28',
  slot: 'evening',
  skill: 'coaching-daily-plan',
  args: '夕',
  status: 'running',
  sessionId: null,
  error: null,
  createdAt: '2026-12-28T20:00:00.000Z',
  updatedAt: '2026-12-28T20:00:00.000Z',
  messages: [],
  ...fields,
});

function deadPid() {
  const { pid } = spawnSync(process.execPath, ['--version']);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  return String(pid);
}

test('tick runs the due slots and delivers the morning post, but not the research post', async (t) => {
  const { relay, run, delivered, lockExists } = setUp(t);
  const { code, out } = await relay(['tick']);
  assert.equal(code, 0);
  assert.equal(run(RESEARCH_ID).status, 'closed');
  assert.equal(run(MORNING_ID).status, 'open');
  assert.match(out, /^届いたもの \(1\)$/m);
  assert.match(out, /^=== 2026-12-29-morning #1 朝の計画が届きました ===$/m);
  assert.match(out, MORNING_BODY);
  assert.match(run(RESEARCH_ID).messages[0].text, RESEARCH_BODY);
  assert.doesNotMatch(out, RESEARCH_BODY);
  assert.deepEqual(delivered(), { [MORNING_ID]: 1 });
  assert.equal(lockExists(), false);
});

test('a second tick starts nothing and delivers nothing', async (t) => {
  const { relay, runFiles } = setUp(t);
  await relay(['tick']);
  const before = runFiles();
  const { code, out } = await relay(['tick']);
  assert.equal(code, 0);
  assert.match(out, /届いたもの \(0\)\n$/);
  assert.deepEqual(runFiles(), before);
});

test('reply resumes the conversation and delivers only the new answer', async (t) => {
  const { relay, run, delivered } = setUp(t);
  await relay(['tick']);
  const { code, out } = await relay(['reply', MORNING_ID, '返事']);
  assert.equal(code, 0);
  assert.match(
    out,
    /^届いたもの \(1\)\n=== 2026-12-29-morning #3 返答が届きました ===\n記録しました。\n=== ここまで ===\n$/m,
  );
  assert.doesNotMatch(out, MORNING_BODY);
  assert.equal(run(MORNING_ID).status, 'open');
  assert.deepEqual(delivered(), { [MORNING_ID]: 3 });
});

test('reply with - takes the whole text from standard input', async (t) => {
  const { relay, run } = setUp(t);
  await relay(['tick']);
  const { code } = await relay(['reply', MORNING_ID, '-'], { stdin: Readable.from(['1. 「見本」\n', "2. 'A' $B\n"]) });
  assert.equal(code, 0);
  assert.equal(run(MORNING_ID).messages[1].text, "1. 「見本」\n2. 'A' $B");
});

test('start delivers the post of the slot, and the schedule does not start it again', async (t) => {
  const { relay, now, runFiles } = setUp(t, { at: '2026-12-29T04:00:00Z' });
  const { code, out } = await relay(['start', 'morning']);
  assert.equal(code, 0);
  assert.match(out, MORNING_BODY);

  now.set('2026-12-29T06:30:00Z');
  assert.match((await relay(['tick'])).out, /届いたもの \(0\)\n$/);
  assert.deepEqual(runFiles(), [`${MORNING_ID}.json`, `${RESEARCH_ID}.json`]);
});

test('a failed turn is reported with its reason', async (t) => {
  const engine = { kind: 'fake', run: async () => failure('ログインが必要です') };
  const { relay } = setUp(t, { engine });
  const { code, out } = await relay(['start', 'morning']);
  assert.equal(code, 0);
  assert.match(out, /2026-12-29-morning {2}failed .*理由: ログインが必要です/);
  assert.match(out, /届いたもの \(0\)\n$/);
});

test('inbox --peek leaves the post undelivered, and inbox delivers it once', async (t) => {
  const { relay, delivered, writeRun } = setUp(t);
  const post = { at: '2026-12-28T20:01:00.000Z', from: 'agent', text: '見本の投稿' };
  writeRun(savedRun({ status: 'open', messages: [post] }));

  assert.match((await relay(['inbox', '--peek'])).out, /見本の投稿/);
  assert.deepEqual(delivered(), {});
  assert.match((await relay(['inbox'])).out, /見本の投稿/);
  assert.deepEqual(delivered(), { '2026-12-28-evening': 1 });
  assert.match((await relay(['inbox'])).out, /届いたもの \(0\)\n$/);
});

test('a lock with a live holder stops every command that writes', async (t) => {
  const { relay, runFiles, delivered, lockExists, writeLock } = setUp(t);
  writeLock(String(process.pid));
  for (const args of [['tick'], ['start', 'morning'], ['reply', MORNING_ID, '返事'], ['inbox']]) {
    const { code, out, err } = await relay(args);
    assert.equal(code, 3, args[0]);
    assert.equal(out, '');
    assert.equal(err, `別の中継コマンドが作業中です（pid ${process.pid}）`);
  }
  assert.deepEqual(runFiles(), []);
  assert.deepEqual(delivered(), {});
  assert.equal(lockExists(), true);
});

test('a second command during a turn is refused, and the turn still finishes', async (t) => {
  const engine = heldEngine();
  const { relay, run } = setUp(t, { engine, at: '2026-12-29T04:00:00Z' });
  const first = relay(['start', 'morning']);
  await waitFor(() => engine.turns.length === 1, 'the morning turn');
  assert.equal((await relay(['tick'])).code, 3);
  assert.equal(run(MORNING_ID).status, 'running');
  engine.turns[0].finish(success('計画'));
  assert.equal((await first).code, 0);
  assert.equal(run(MORNING_ID).status, 'open');
});

for (const [holder, content] of [
  ['a dead holder', deadPid],
  ['a live pid from an earlier boot', () => `${process.pid} 00000000-0000-0000-0000-000000000000`],
  ['no content', () => ''],
]) {
  test(`a lock with ${holder} is taken over, and the run it left behind fails`, async (t) => {
    const { relay, run, lockExists, writeLock, writeRun } = setUp(t);
    writeRun(savedRun({ status: 'running' }));
    writeLock(content());
    const { code, out } = await relay(['tick']);
    assert.equal(code, 0);
    assert.match(out, MORNING_BODY);
    assert.equal(run('2026-12-28-evening').status, 'failed');
    assert.equal(run('2026-12-28-evening').error, '再起動で中断');
    assert.equal(lockExists(), false);
  });
}

test('a reply to a conversation that is not open exits 3, and to an unknown one exits 1', async (t) => {
  const { relay, run, lockExists } = setUp(t);
  await relay(['tick']);
  assert.equal((await relay(['reply', RESEARCH_ID, '返事'])).code, 3);
  assert.equal(run(RESEARCH_ID).messages.length, 1);
  assert.equal((await relay(['reply', '2000-01-01-morning', '返事'])).code, 1);
  assert.equal((await relay(['show', '2000-01-01-morning'])).code, 1);
  assert.equal(lockExists(), false);
});

test('a usage error exits 2 with the usage line and changes nothing', async (t) => {
  const { relay, runFiles } = setUp(t);
  for (const args of [
    [],
    ['noon'],
    ['constructor'],
    ['--help'],
    ['start'],
    ['start', 'noon'],
    ['reply', MORNING_ID],
    ['reply', MORNING_ID, ' '],
    ['reply', MORNING_ID, '引用符の', '無い返事'],
    ['tick', '--peek'],
    ['tick', '--engine', 'other'],
    ['tick', '--engine', 'claude', '--workspace', '/tmp'],
  ]) {
    const { code, out, err } = await relay(args);
    assert.equal(code, 2, args.join(' '));
    assert.equal(out, '');
    assert.match(err, /\n使い方: .+/);
  }
  assert.deepEqual(runFiles(), []);
});

test('status prints the state without any conversation text', async (t) => {
  const { relay, now } = setUp(t, { at: '2026-12-29T04:00:00Z' });
  await relay(['start', 'morning']);
  now.set('2026-12-29T05:00:00Z');
  await relay(['tick']);
  const { code, out } = await relay(['status']);
  assert.equal(code, 0);
  assert.match(out, /^作業場所 {7}\S*coaching-app-test-/);
  assert.deepEqual(out.split('\n').slice(1), [
    'サーバ時刻      2026-12-29T05:00:00.000Z (today=2026-12-29)',
    'エンジン       fake',
    '予定         UTC; research=05:00 morning=06:30 evening=20:00 weekly=0/18:00',
    '通知先        なし',
    '今週         2026-W53 未記入',
    '開いている会話    2026-12-29-morning  open     投稿 1',
    '直近の実行 (2)',
    '  2026-12-29-research  closed   投稿 1',
    '  2026-12-29-morning  open     投稿 1',
    '今日の指示      未着',
    '記録の抜け      2026-12-29（朝、夕） 2026-12-28（朝、夕） 2026-12-27（朝、夕） 2026-12-26（朝、夕） 2026-12-25（朝、夕） 2026-12-24（朝、夕） 2026-12-23（朝、夕）',
    '決めること      なし',
    '待ちのジョブ     なし',
    '',
  ]);
});

test('show prints every message with its sender and time', async (t) => {
  const { relay, now } = setUp(t);
  await relay(['tick']);
  now.set('2026-12-29T06:45:00Z');
  await relay(['reply', MORNING_ID, '返事']);
  const { code, out } = await relay(['show', MORNING_ID]);
  assert.equal(code, 0);
  assert.match(out, /^=== 2026-12-29-morning #1 エージェント 2026-12-29T06:30:00\.000Z ===$/m);
  assert.match(out, MORNING_BODY);
  assert.match(out, /^=== 2026-12-29-morning #2 選手 2026-12-29T06:45:00\.000Z ===\n返事\n=== ここまで ===$/m);
  assert.match(out, /^=== 2026-12-29-morning #3 エージェント 2026-12-29T06:45:00\.000Z ===\n記録しました。\n/m);
});

test('separate processes carry one conversation from start to reply', (t) => {
  const root = temporaryWorkspace(t);
  const relay = (args, input) =>
    spawnSync(process.execPath, ['src/relay.js', ...args, '--engine', 'fake', '--workspace', root], {
      cwd: APP_DIR,
      encoding: 'utf8',
      input,
    });
  const started = relay(['start', 'morning']);
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, MORNING_BODY);
  const [, id] = started.stdout.match(/^=== (\S+) #1 /m);

  const replied = relay(['reply', id, '-'], '返事\n');
  assert.equal(replied.status, 0, replied.stderr);
  assert.match(replied.stdout, /記録しました。/);
  assert.equal(relay(['noon']).status, 2);
});

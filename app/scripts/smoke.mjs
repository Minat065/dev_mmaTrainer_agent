// Starts the app with the fake engine in a temporary workspace and drives one morning
// conversation over HTTP, the way the page does. Prints what it saw and exits 1 on any mismatch.
// Usage: npm run smoke
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createEngine } from '../src/engine.js';
import { openRunStore } from '../src/runs.js';
import { openSchedule } from '../src/schedule.js';
import { createScheduler } from '../src/scheduler.js';
import { createServer } from '../src/server.js';
import { openWorkspace } from '../src/workspace.js';

const APP_DIR = resolve(import.meta.dirname, '..');
const workspaceRoot = mkdtempSync(join(tmpdir(), 'coaching-smoke-'));

const engine = createEngine('fake', { repoRoot: workspaceRoot, fixturesDir: join(APP_DIR, 'fixtures') });
const store = openRunStore(workspaceRoot);
const schedule = openSchedule(workspaceRoot);
const scheduler = createScheduler({ store, engine, schedule });
const server = createServer({ store, engine, scheduler, workspace: openWorkspace(workspaceRoot), schedule });
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

const step = (title, detail) => console.log(`\n# ${title}\n${detail}`);
const call = (method, path, body) =>
  fetch(base + path, {
    method,
    headers: body && { 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
const json = async (response) => ({ status: response.status, body: await response.json() });
const waitUntil = async (predicate) => {
  for (let tries = 0; tries < 200; tries += 1) {
    const { body } = await json(await call('GET', '/api/state'));
    if (predicate(body)) return body;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('state did not change in time');
};

try {
  const page = await call('GET', '/');
  const marked = await call('GET', '/vendor/marked.js');
  step('ページと資産', `GET / -> ${page.status} ${page.headers.get('content-type')}; GET /vendor/marked.js -> ${marked.status}`);
  assert.equal(page.status, 200);
  assert.equal(marked.status, 200);

  const initial = await json(await call('GET', '/api/state'));
  step('初期状態', `today=${initial.body.today} engine=${initial.body.engine.kind} open=${initial.body.open} week=${JSON.stringify(initial.body.week)}`);
  assert.equal(initial.body.open, null);

  const started = await json(await call('POST', '/api/runs', { slot: 'morning' }));
  step('今すぐ朝の計画', `POST /api/runs -> ${started.status} id=${started.body.id} status=${started.body.status}`);
  assert.equal(started.status, 201);

  const opened = await waitUntil((state) => state.open?.status === 'open');
  const firstPost = opened.open.messages[0].text;
  step('エージェントの投稿', `${opened.open.id} status=${opened.open.status}\n${firstPost.split('\n').slice(0, 4).join('\n')}\n...`);
  assert.match(firstPost, /朝の問診/);

  const replyText = '1. （睡眠） 2. （体重） 3. （体調） 4. （当日の確定練習）';
  const replied = await json(await call('POST', `/api/runs/${opened.open.id}/reply`, { text: replyText }));
  step('選手の返事', `POST reply -> ${replied.status} status=${replied.body.status} messages=${replied.body.messages.length}`);
  assert.equal(replied.status, 202);
  assert.equal(replied.body.status, 'running');

  const answered = await waitUntil((state) => state.open?.messages.length === 3);
  step('返事への応答', answered.open.messages.map((m) => `${m.from}: ${m.text.split('\n')[0]}`).join('\n'));
  assert.deepEqual(
    answered.open.messages.map((m) => m.from),
    ['agent', 'athlete', 'agent'],
  );

  const badSlot = await call('POST', '/api/runs', { slot: 'bogus' });
  const traversal = await call('GET', '/api/workspace/files?path=../profile.md');
  const missingWeek = await call('GET', `/api/workspace/weeks/${answered.week.id}`);
  const secondStart = await call('POST', '/api/runs', { slot: 'evening' });
  step(
    '境界の検証',
    `slot=bogus -> ${badSlot.status}; path=../profile.md -> ${traversal.status}; 未記入の週 -> ${missingWeek.status}; 会話が開いたまま夕を開始 -> ${secondStart.status}`,
  );
  assert.equal(badSlot.status, 400);
  assert.equal(traversal.status, 400);
  assert.equal(missingWeek.status, 404);
  assert.equal(secondStart.status, 201);

  const afterSecond = await waitUntil((state) => state.open?.slot === 'evening' && state.open.status === 'open');
  const morning = afterSecond.runs.find((run) => run.slot === 'morning');
  step('開いている会話は 1 本', `morning=${morning.status} evening=${afterSecond.open.status}`);
  assert.equal(morning.status, 'closed');

  const closed = await json(await call('POST', `/api/runs/${afterSecond.open.id}/close`));
  step('閉じる', `POST close -> ${closed.status} status=${closed.body.status}`);
  assert.equal(closed.body.status, 'closed');

  const runsDir = join(workspaceRoot, 'coaching', 'app', 'runs');
  const files = readdirSync(runsDir);
  const onDisk = JSON.parse(readFileSync(join(runsDir, files[0]), 'utf8'));
  step('ディスク上の記録', `${files.join(', ')}\n${files[0]}: status=${onDisk.status} messages=${onDisk.messages.length} sessionId=${onDisk.sessionId}`);
  assert.ok(files.every((name) => name.endsWith('.json')));

  console.log('\nOK: 偽エンジンで朝の会話の一連の流れが通りました');
} finally {
  server.close();
  rmSync(workspaceRoot, { recursive: true, force: true });
}

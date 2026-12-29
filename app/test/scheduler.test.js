import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { text as readBody } from 'node:stream/consumers';
import { ConflictError, openRunStore } from '../src/runs.js';
import { openSchedule } from '../src/schedule.js';
import { createScheduler } from '../src/scheduler.js';
import { failure, heldEngine, manualClock, success, temporaryWorkspace, waitFor } from './support.js';

const MORNING = '2026-12-29T06:30:00Z';

function setUp(t, { engine, at = MORNING, patch = {} }) {
  const root = temporaryWorkspace(t);
  const now = manualClock(at);
  const schedule = openSchedule(root);
  schedule.update({ timezone: 'UTC', ...patch });
  const store = openRunStore(root, { now });
  return { root, now, store, scheduler: createScheduler({ store, engine, schedule, now }) };
}

const immediateEngine = (result) => ({ kind: 'fake', run: async () => result });
const summary = (store) => store.list().map(({ id, status }) => [id, status]);

test('due slots run once per day, however often the scheduler ticks', async (t) => {
  const { store, scheduler, now } = setUp(t, { engine: immediateEngine(success('投稿')) });
  await scheduler.runOnce();
  await scheduler.runOnce();
  assert.deepEqual(summary(store), [
    ['2026-12-29-research', 'closed'],
    ['2026-12-29-morning', 'open'],
  ]);

  now.set('2026-12-30T06:29:00Z');
  await scheduler.runOnce();
  assert.deepEqual(summary(store).slice(2), [['2026-12-30-research', 'closed']]);
});

test('a slot started by hand is not started again by the schedule', async (t) => {
  const { store, scheduler, now } = setUp(t, {
    engine: immediateEngine(success('投稿')),
    at: '2026-12-29T04:00:00Z',
  });
  scheduler.startManual('morning');
  await waitFor(() => store.open(), 'the manual run to open');
  now.set(MORNING);
  await scheduler.runOnce();
  assert.deepEqual(
    summary(store).map(([id]) => id),
    ['2026-12-29-morning', '2026-12-29-research'],
  );
});

test('due slots run one at a time in order', async (t) => {
  const engine = heldEngine();
  const { store, scheduler } = setUp(t, { engine });
  const finished = scheduler.runOnce();
  await scheduler.runOnce();
  assert.equal(engine.turns.length, 1);
  assert.deepEqual(summary(store), [
    ['2026-12-29-research', 'running'],
    ['2026-12-29-morning', 'queued'],
  ]);

  engine.turns[0].finish(success('取り込み'));
  await waitFor(() => engine.turns.length === 2, 'the morning turn');
  assert.deepEqual(summary(store), [
    ['2026-12-29-research', 'closed'],
    ['2026-12-29-morning', 'running'],
  ]);
  engine.turns[1].finish(success('計画'));
  await finished;
  assert.equal(store.open().id, '2026-12-29-morning');
});

test('while the agent works, a manual start and a reply are refused', async (t) => {
  const engine = heldEngine();
  const { store, scheduler } = setUp(t, { engine, at: '2026-12-29T04:00:00Z' });
  const { id } = scheduler.startManual('morning');
  assert.throws(() => scheduler.startManual('strength'), ConflictError);
  assert.throws(() => scheduler.reply(id, '返事'), ConflictError);
  assert.equal(store.list().length, 1);
});

test('a reply resumes the session, then the queue continues', async (t) => {
  const engine = heldEngine();
  const { store, scheduler, now } = setUp(t, { engine, at: '2026-12-29T04:00:00Z' });
  const { id } = scheduler.startManual('morning');
  engine.turns[0].finish(success('計画', 'session-a'));
  await waitFor(() => store.open(), 'the morning run to open');

  scheduler.reply(id, '返事');
  assert.deepEqual(engine.turns[1].input, { prompt: '返事', resume: 'session-a' });

  now.set('2026-12-29T05:00:00Z');
  await scheduler.runOnce();
  assert.equal(store.get('2026-12-29-research').status, 'queued');

  engine.turns[1].finish(success('記録しました', 'session-a'));
  await waitFor(() => engine.turns.length === 3, 'the queued research turn');
  assert.deepEqual(
    store.get(id).messages.map(({ from, text }) => [from, text]),
    [
      ['agent', '計画'],
      ['athlete', '返事'],
      ['agent', '記録しました'],
    ],
  );
});

test('an engine error fails the run with its reason and does not stop the queue', async (t) => {
  const results = [failure('ログインが必要です'), success('計画')];
  const engine = { kind: 'fake', run: async () => results.shift() };
  const { store, scheduler } = setUp(t, { engine });
  await scheduler.runOnce();
  assert.deepEqual(summary(store), [
    ['2026-12-29-research', 'failed'],
    ['2026-12-29-morning', 'open'],
  ]);
  assert.equal(store.get('2026-12-29-research').error, 'ログインが必要です');
});

test('a notification carries only a title, and research sends none', async (t) => {
  const bodies = [];
  const target = http.createServer(async (request, response) => {
    bodies.push(await readBody(request));
    response.end();
  });
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));
  t.after(() => target.close());
  const url = `http://127.0.0.1:${target.address().port}/topic`;

  const { store, scheduler } = setUp(t, {
    engine: immediateEngine(success('投稿の本文')),
    patch: { notify: { url } },
  });
  await scheduler.runOnce();
  await waitFor(() => bodies.length === 1, 'the first notification');
  scheduler.reply('2026-12-29-morning', '返事');
  await waitFor(() => bodies.length === 2, 'the second notification');
  assert.equal(store.get('2026-12-29-research').status, 'closed');
  assert.deepEqual(bodies, ['朝の計画が届きました', '返答が届きました']);
});

test('an unreachable notification target does not fail the run', async (t) => {
  const { store, scheduler } = setUp(t, {
    engine: immediateEngine(success('投稿')),
    patch: { notify: { url: 'http://127.0.0.1:1/' } },
  });
  t.mock.method(console, 'error', () => {});
  await scheduler.runOnce();
  await waitFor(() => console.error.mock.callCount() === 1, 'the logged failure');
  assert.equal(store.open().id, '2026-12-29-morning');
});

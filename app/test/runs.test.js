import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConflictError, openRunStore } from '../src/runs.js';
import { manualClock, temporaryWorkspace } from './support.js';

const START = '2026-12-29T06:30:00.000Z';
const DATE = '2026-12-29';

function create(store, slot = 'morning') {
  return store.create({ date: DATE, slot, skill: 'some-skill', args: '' });
}

/** The events that bring a new run to each status. */
const PATHS = {
  queued: [],
  running: ['start'],
  open: ['start', 'respond'],
  closed: ['start', 'respond', 'close'],
  failed: ['start', 'fail'],
};

function runIn(store, status, slot) {
  const { id } = create(store, slot);
  for (const event of PATHS[status]) store.transition(id, event);
  assert.equal(store.get(id).status, status);
  return id;
}

const ROWS = [
  ['queued', 'start', 'running'],
  ['running', 'respond', 'open'],
  ['running', 'fail', 'failed'],
  ['running', 'interrupt', 'failed'],
  ['open', 'reply', 'running'],
  ['open', 'close', 'closed'],
];

for (const [from, event, to] of ROWS) {
  test(`${from} + ${event} -> ${to}`, (t) => {
    const store = openRunStore(temporaryWorkspace(t));
    const id = runIn(store, from);
    assert.equal(store.transition(id, event).status, to);
  });
}

test('a response opens every conversation slot and closes research', (t) => {
  const expected = { morning: 'open', evening: 'open', weekly: 'open', strength: 'open', research: 'closed' };
  for (const [slot, status] of Object.entries(expected)) {
    const store = openRunStore(temporaryWorkspace(t));
    assert.equal(store.transition(runIn(store, 'running', slot), 'respond').status, status, slot);
  }
});

test('every other event is refused and leaves the run unchanged', (t) => {
  const allowed = new Set(ROWS.map(([from, event]) => `${from} ${event}`));
  const events = ['start', 'respond', 'fail', 'interrupt', 'reply', 'close'];
  let refused = 0;
  for (const status of Object.keys(PATHS)) {
    for (const event of events.filter((name) => !allowed.has(`${status} ${name}`))) {
      const store = openRunStore(temporaryWorkspace(t));
      const id = runIn(store, status);
      const before = store.get(id);
      assert.throws(() => store.transition(id, event), ConflictError, `${status} + ${event}`);
      assert.deepEqual(store.get(id), before);
      refused += 1;
    }
  }
  assert.equal(refused, 24);
});

test('opening a run closes the one that was open', (t) => {
  const store = openRunStore(temporaryWorkspace(t));
  const morning = runIn(store, 'open', 'morning');
  const evening = runIn(store, 'open', 'evening');
  assert.equal(store.get(morning).status, 'closed');
  assert.equal(store.open().id, evening);
});

test('a second run cannot start while one is running', (t) => {
  const store = openRunStore(temporaryWorkspace(t));
  const morning = runIn(store, 'open', 'morning');
  runIn(store, 'running', 'evening');
  assert.throws(() => store.transition(create(store, 'strength').id, 'start'), ConflictError);
  assert.throws(() => store.transition(morning, 'reply'), ConflictError);
});

test('the first run of a slot takes the scheduled id, and repeats are numbered from 2', (t) => {
  const store = openRunStore(temporaryWorkspace(t));
  const ids = [create(store), create(store), create(store), create(store, 'evening')].map(({ id }) => id);
  assert.deepEqual(ids, [
    '2026-12-29-morning',
    '2026-12-29-morning-2',
    '2026-12-29-morning-3',
    '2026-12-29-evening',
  ]);
});

test('a run survives a restart with its session, messages and order', (t) => {
  const root = temporaryWorkspace(t);
  const now = manualClock(START);
  const store = openRunStore(root, { now });
  const { id } = create(store);
  store.transition(id, 'start');
  now.set('2026-12-29T06:31:00.000Z');
  store.transition(id, 'respond', { sessionId: 'session-1', message: { from: 'agent', text: '計画' } });
  now.set('2026-12-29T06:32:00.000Z');
  create(store, 'evening');

  const reopened = openRunStore(root, { now });
  assert.deepEqual(
    reopened.list().map((run) => run.id),
    ['2026-12-29-morning', '2026-12-29-evening'],
  );
  assert.deepEqual(reopened.get(id), {
    id: '2026-12-29-morning',
    date: DATE,
    slot: 'morning',
    skill: 'some-skill',
    args: '',
    status: 'open',
    sessionId: 'session-1',
    error: null,
    createdAt: START,
    updatedAt: '2026-12-29T06:31:00.000Z',
    messages: [{ at: '2026-12-29T06:31:00.000Z', from: 'agent', text: '計画' }],
  });
});

test('startup fails the run that a restart interrupted, and leaves the others', (t) => {
  const root = temporaryWorkspace(t);
  const before = openRunStore(root);
  const open = runIn(before, 'open', 'morning');
  const running = runIn(before, 'running', 'evening');
  const queued = create(before, 'weekly').id;

  const after = openRunStore(root);
  after.failInterrupted();
  after.failInterrupted();
  assert.equal(after.get(running).status, 'failed');
  assert.equal(after.get(running).error, '再起動で中断');
  assert.equal(after.get(open).status, 'open');
  assert.equal(after.nextQueued().id, queued);
});

test('a half-written temporary file from a crash is ignored', (t) => {
  const root = temporaryWorkspace(t);
  create(openRunStore(root));
  const directory = join(root, 'coaching/app/runs');
  writeFileSync(join(directory, '2026-12-29-evening.json.tmp'), '{"id": "2026-12');

  const reopened = openRunStore(root);
  assert.equal(reopened.list().length, 1);
  create(reopened, 'evening');
  assert.deepEqual(readdirSync(directory).sort(), ['2026-12-29-evening.json', '2026-12-29-morning.json']);
  assert.equal(JSON.parse(readFileSync(join(directory, '2026-12-29-evening.json'), 'utf8')).slot, 'evening');
});

test('an open run closes 24 hours after it was created, not before', (t) => {
  const now = manualClock(START);
  const store = openRunStore(temporaryWorkspace(t), { now });
  const id = runIn(store, 'open');
  now.set('2026-12-30T06:29:59.999Z');
  store.closeExpired();
  assert.equal(store.get(id).status, 'open');
  now.set('2026-12-30T06:30:00.000Z');
  store.closeExpired();
  assert.equal(store.get(id).status, 'closed');
});

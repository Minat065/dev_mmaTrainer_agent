import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createEngine } from '../src/engine.js';
import { openRunStore } from '../src/runs.js';
import { isoWeekId, openSchedule } from '../src/schedule.js';
import { createScheduler } from '../src/scheduler.js';
import { createServer } from '../src/server.js';
import { openWorkspace } from '../src/workspace.js';
import { heldEngine, success, temporaryWorkspace, waitFor, writeCoachingFile } from './support.js';

const fakeEngine = () => createEngine('fake', { fixturesDir: join(import.meta.dirname, '..', 'fixtures') });

async function startServer(t, engine = fakeEngine()) {
  const root = temporaryWorkspace(t);
  const store = openRunStore(root);
  const schedule = openSchedule(root);
  const scheduler = createScheduler({ store, engine, schedule });
  const server = createServer({ store, engine, scheduler, workspace: openWorkspace(root), schedule });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const response = await fetch(base + path, { method, body: body && JSON.stringify(body) });
    const isJson = response.headers.get('content-type').startsWith('application/json');
    return { status: response.status, body: isJson ? await response.json() : await response.text() };
  };
  return { root, base, call, state: async () => (await call('GET', '/api/state')).body };
}

test('a morning conversation goes from start to close and is on disk', async (t) => {
  const { root, call, state } = await startServer(t);

  const started = await call('POST', '/api/runs', { slot: 'morning' });
  assert.equal(started.status, 201);
  const { id, date } = started.body;
  assert.equal(id, `${date}-morning`);

  const first = await waitFor(async () => (await state()).open, 'the plan');
  assert.equal(first.id, id);
  assert.match(first.messages[0].text, /の計画（朝）/);

  const replied = await call('POST', `/api/runs/${id}/reply`, { text: '見本の返事' });
  assert.equal(replied.status, 202);
  assert.equal(replied.body.status, 'running');

  const second = await waitFor(async () => (await state()).open, 'the acknowledgement');
  assert.equal(second.messages.length, 3);

  const closed = await call('POST', `/api/runs/${id}/close`);
  assert.equal(closed.status, 200);
  assert.equal((await state()).open, null);

  const saved = JSON.parse(readFileSync(join(root, 'coaching/app/runs', `${id}.json`), 'utf8'));
  assert.deepEqual(saved, closed.body);
  assert.equal(saved.status, 'closed');
  assert.equal(saved.skill, 'coaching-daily-plan');
  assert.equal(saved.args, '朝');
  assert.equal(saved.sessionId, first.sessionId);
  assert.equal(saved.error, null);
  assert.deepEqual(
    saved.messages.map(({ from }) => from),
    ['agent', 'athlete', 'agent'],
  );
  assert.equal(saved.messages[1].text, '見本の返事');
});

test('the state has the shape of the API contract', async (t) => {
  const { state } = await startServer(t);
  const body = await state();
  assert.deepEqual(Object.keys(body), ['now', 'today', 'engine', 'schedule', 'open', 'runs', 'week']);
  assert.deepEqual(body.engine, { kind: 'fake', busy: false });
  assert.deepEqual(body.week, { id: isoWeekId(body.today), status: null, exists: false });
  assert.deepEqual(body.runs, []);
});

test('a request that the current state does not allow gets 409', async (t) => {
  const engine = heldEngine();
  const { call, state } = await startServer(t, engine);
  const { id } = (await call('POST', '/api/runs', { slot: 'morning' })).body;
  assert.equal((await state()).engine.busy, true);
  assert.equal((await call('POST', '/api/runs', { slot: 'evening' })).status, 409);
  assert.equal((await call('POST', `/api/runs/${id}/reply`, { text: '返事' })).status, 409);
  assert.equal((await call('POST', `/api/runs/${id}/close`)).status, 409);

  engine.turns[0].finish(success('計画'));
  await waitFor(async () => (await state()).open, 'the plan');
  assert.equal((await call('POST', `/api/runs/${id}/close`)).status, 200);
  assert.equal((await call('POST', `/api/runs/${id}/reply`, { text: '返事' })).status, 409);
});

test('bad input gets 400 and an unknown target gets 404', async (t) => {
  const { base, call } = await startServer(t);
  for (const slot of [undefined, 'noon', 'constructor', 1]) {
    assert.equal((await call('POST', '/api/runs', { slot })).status, 400, `slot ${slot}`);
  }
  const { id } = (await call('POST', '/api/runs', { slot: 'morning' })).body;
  for (const text of [undefined, '', ' \n', 1]) {
    assert.equal((await call('POST', `/api/runs/${id}/reply`, { text })).status, 400, `text ${text}`);
  }
  assert.equal((await fetch(`${base}/api/runs`, { method: 'POST', body: '{' })).status, 400);
  assert.equal((await call('POST', '/api/runs/2000-01-01-morning/reply', { text: '返事' })).status, 404);
  assert.equal((await call('POST', '/api/runs/2000-01-01-morning/close')).status, 404);
  assert.equal((await call('GET', '/api/nothing')).status, 404);
});

test('coaching files are served from the allowlist only', async (t) => {
  const { root, call, state } = await startServer(t);
  const file = (path) => call('GET', `/api/workspace/files?path=${encodeURIComponent(path)}`);
  writeCoachingFile(root, 'goal.md', '# 目標\n');
  writeCoachingFile(root, '../profile.md', 'private');
  assert.deepEqual(await file('goal.md'), { status: 200, body: '# 目標\n' });
  assert.equal((await file('program.md')).status, 404);
  assert.equal((await file('../profile.md')).status, 400);
  assert.equal((await file('app/schedule.json')).status, 400);

  const { id } = (await state()).week;
  assert.equal((await call('GET', `/api/workspace/weeks/${id}`)).status, 404);
  writeCoachingFile(root, `weeks/${id}.md`, '状態: 確定\n');
  assert.deepEqual(await call('GET', `/api/workspace/weeks/${id}`), { status: 200, body: '状態: 確定\n' });
  assert.deepEqual((await state()).week, { id, status: '確定', exists: true });
});

test('schedule changes are saved and returned', async (t) => {
  const { call } = await startServer(t);
  const updated = await call('PUT', '/api/schedule', { slots: { morning: { time: '07:15' } } });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.slots.morning.time, '07:15');
  assert.deepEqual((await call('GET', '/api/schedule')).body, updated.body);
});

test('the page and its assets are served', async (t) => {
  const { base } = await startServer(t);
  const types = {
    '/': 'text/html; charset=utf-8',
    '/app.js': 'text/javascript; charset=utf-8',
    '/style.css': 'text/css; charset=utf-8',
    '/manifest.webmanifest': 'application/manifest+json; charset=utf-8',
    '/vendor/marked.js': 'text/javascript; charset=utf-8',
  };
  for (const [path, type] of Object.entries(types)) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('content-type'), type);
    assert.ok((await response.text()).length > 0);
  }
});

test('the event stream sends the state on connection and after each change', async (t) => {
  const { base, call } = await startServer(t, heldEngine());
  const response = await fetch(`${base}/api/events`);
  assert.equal(response.headers.get('content-type'), 'text/event-stream');

  const received = [];
  const reading = (async () => {
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const events = buffer.split('\n\n');
      buffer = events.pop();
      for (const event of events) {
        const [name, data] = event.split('\n');
        assert.equal(name, 'event: state');
        received.push(JSON.parse(data.slice('data: '.length)));
      }
    }
  })().catch(() => {});

  await waitFor(() => received.length === 1, 'the first event');
  assert.equal(received[0].engine.busy, false);
  await call('POST', '/api/runs', { slot: 'morning' });
  await waitFor(() => received.at(-1).engine.busy, 'the running state');
  assert.equal(received.at(-1).runs[0].status, 'running');
  t.after(() => reading);
});

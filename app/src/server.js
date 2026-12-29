import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { text as readBody } from 'node:stream/consumers';
import { ConflictError } from './runs.js';
import { addDays, DEFAULT_SCHEDULE, isoWeekId, localDate } from './schedule.js';
import { PathNotAllowedError } from './workspace.js';

const HISTORY_DAYS = 7;

const STATIC_FILES = {
  '/': { url: new URL('../public/index.html', import.meta.url), type: 'text/html' },
  '/app.js': { url: new URL('../public/app.js', import.meta.url), type: 'text/javascript' },
  '/style.css': { url: new URL('../public/style.css', import.meta.url), type: 'text/css' },
  '/manifest.webmanifest': { url: new URL('../public/manifest.webmanifest', import.meta.url), type: 'application/manifest+json' },
  '/vendor/marked.js': { url: new URL(import.meta.resolve('marked')), type: 'text/javascript' },
};

/** Agent posts can quote web pages. The policy stops scripts and remote images in a post. */
const CONTENT_SECURITY_POLICY = "default-src 'self'; img-src 'self' data:";

class BadRequestError extends Error {}
class NotFoundError extends Error {}

const ERROR_STATUS = new Map([
  [BadRequestError, 400],
  [PathNotAllowedError, 400],
  [NotFoundError, 404],
  [ConflictError, 409],
]);

function send(response, status, type, body) {
  response.writeHead(status, {
    'content-type': `${type}; charset=utf-8`,
    'content-security-policy': CONTENT_SECURITY_POLICY,
    'cache-control': 'no-store',
  });
  response.end(body);
}

const sendJson = (response, status, value) => send(response, status, 'application/json', JSON.stringify(value));

function sendMarkdown(response, markdown) {
  if (markdown === null) throw new NotFoundError('まだ記入されていません');
  send(response, 200, 'text/markdown', markdown);
}

async function readJsonBody(request) {
  try {
    return Object(JSON.parse(await readBody(request)));
  } catch {
    throw new BadRequestError('本文が JSON ではありません');
  }
}

function parseSlot({ slot }) {
  if (typeof slot !== 'string' || !Object.hasOwn(DEFAULT_SCHEDULE.slots, slot)) {
    throw new BadRequestError('slot が正しくありません');
  }
  return slot;
}

function parseText({ text }) {
  if (typeof text !== 'string' || text.trim() === '') throw new BadRequestError('返事が空です');
  return text;
}

/** @returns {http.Server} not listening yet */
export function createServer({ store, engine, scheduler, workspace, schedule }) {
  /** @type {Set<http.ServerResponse>} */
  const subscribers = new Set();

  function state() {
    const now = new Date();
    const currentSchedule = schedule.get();
    const today = localDate(now, currentSchedule.timezone);
    const weekId = isoWeekId(today);
    return {
      now: now.toISOString(),
      today,
      engine: { kind: engine.kind, busy: store.running() !== undefined },
      schedule: currentSchedule,
      open: store.open() ?? null,
      runs: store.list().filter((run) => run.date >= addDays(today, -HISTORY_DAYS)),
      week: { id: weekId, status: workspace.weekStatus(weekId), exists: workspace.readWeek(weekId) !== null },
    };
  }

  const stateEvent = () => `event: state\ndata: ${JSON.stringify(state())}\n\n`;

  function broadcast() {
    if (subscribers.size === 0) return;
    const event = stateEvent();
    for (const response of subscribers) response.write(event);
  }
  store.onChange(broadcast);

  function requireRun(id) {
    if (!store.get(id)) throw new NotFoundError('この会話は見つかりません');
    return id;
  }

  const routes = [
    ['GET', /^\/api\/state$/, ({ response }) => sendJson(response, 200, state())],
    [
      'GET',
      /^\/api\/events$/,
      ({ response }) => {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        response.write(stateEvent());
        subscribers.add(response);
        response.on('close', () => subscribers.delete(response));
      },
    ],
    [
      'POST',
      /^\/api\/runs$/,
      async ({ request, response }) => {
        const slot = parseSlot(await readJsonBody(request));
        sendJson(response, 201, scheduler.startManual(slot));
      },
    ],
    [
      'POST',
      /^\/api\/runs\/([^/]+)\/reply$/,
      async ({ request, response, id }) => {
        const text = parseText(await readJsonBody(request));
        sendJson(response, 202, scheduler.reply(requireRun(id), text));
      },
    ],
    [
      'POST',
      /^\/api\/runs\/([^/]+)\/close$/,
      ({ response, id }) => sendJson(response, 200, store.transition(requireRun(id), 'close')),
    ],
    [
      'GET',
      /^\/api\/workspace\/weeks\/([^/]+)$/,
      ({ response, id }) => sendMarkdown(response, workspace.readWeek(id)),
    ],
    [
      'GET',
      /^\/api\/workspace\/files$/,
      ({ response, url }) => sendMarkdown(response, workspace.read(url.searchParams.get('path') ?? '')),
    ],
    ['GET', /^\/api\/schedule$/, ({ response }) => sendJson(response, 200, schedule.get())],
    [
      'PUT',
      /^\/api\/schedule$/,
      async ({ request, response }) => {
        const updated = schedule.update(await readJsonBody(request));
        broadcast();
        sendJson(response, 200, updated);
      },
    ],
  ];

  async function handle(request, response) {
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && Object.hasOwn(STATIC_FILES, url.pathname)) {
      const file = STATIC_FILES[url.pathname];
      send(response, 200, file.type, await readFile(file.url));
      return;
    }
    for (const [method, pattern, handler] of routes) {
      const match = request.method === method && url.pathname.match(pattern);
      if (match) {
        await handler({ request, response, url, id: match[1] });
        return;
      }
    }
    throw new NotFoundError('見つかりません');
  }

  return http.createServer((request, response) => {
    handle(request, response).catch((error) => {
      const status = ERROR_STATUS.get(error.constructor) ?? 500;
      if (status === 500) console.error(error);
      sendJson(response, status, { error: status === 500 ? 'サーバの内部エラーです' : error.message });
    });
  });
}

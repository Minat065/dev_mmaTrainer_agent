import { EventEmitter } from 'node:events';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, writeJson } from './json-file.js';

/**
 * @typedef {'queued' | 'running' | 'open' | 'closed' | 'failed'} RunStatus
 * @typedef {'start' | 'respond' | 'fail' | 'interrupt' | 'reply' | 'close'} RunEvent
 * @typedef {{ at: string, from: 'agent' | 'athlete', text: string }} Message
 * @typedef {{
 *   id: string,
 *   date: string,
 *   slot: import('./schedule.js').SlotName,
 *   skill: string,
 *   args: string,
 *   status: RunStatus,
 *   sessionId: string | null,
 *   error: string | null,
 *   createdAt: string,
 *   updatedAt: string,
 *   messages: Message[],
 * }} Run
 */

const OPEN_LIMIT_MS = 24 * 60 * 60 * 1000;

const AFTER_RESPONSE = {
  research: 'closed',
  morning: 'open',
  evening: 'open',
  weekly: 'open',
  strength: 'open',
};

/**
 * docs/APP.md section 5.2. A next status that depends on the slot is a table keyed by slot.
 * @type {Record<RunStatus, Partial<Record<RunEvent, RunStatus | Record<string, RunStatus>>>>}
 */
export const TRANSITIONS = {
  queued: { start: 'running' },
  running: { respond: AFTER_RESPONSE, fail: 'failed', interrupt: 'failed' },
  open: { reply: 'running', close: 'closed' },
  closed: {},
  failed: {},
};

/** The request is valid, but the current state does not allow it. */
export class ConflictError extends Error {}

/**
 * @param {Run} run
 * @param {RunEvent} event
 * @returns {RunStatus}
 */
function nextStatus(run, event) {
  const next = TRANSITIONS[run.status][event];
  if (!next) throw new ConflictError(`この会話の今の状態（${run.status}）では、この操作（${event}）はできません`);
  return typeof next === 'string' ? next : next[run.slot];
}

/** @returns {Run[]} oldest first */
function loadRuns(directory) {
  mkdirSync(directory, { recursive: true });
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .map((name) => readJson(join(directory, name)))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function openRunStore(workspaceRoot, { now = () => new Date() } = {}) {
  const directory = join(workspaceRoot, 'coaching', 'app', 'runs');
  /** @type {Map<string, Run>} */
  const runs = new Map(loadRuns(directory).map((run) => [run.id, run]));
  const events = new EventEmitter();

  /** @param {Run} run */
  function save(run) {
    writeJson(join(directory, `${run.id}.json`), run);
    runs.set(run.id, run);
    events.emit('change');
    return run;
  }

  const list = () => [...runs.values()];
  /** @param {RunStatus} status */
  const withStatus = (status) => list().filter((run) => run.status === status);
  const running = () => withStatus('running')[0];

  function create({ date, slot, skill, args }) {
    const scheduledId = `${date}-${slot}`;
    let id = scheduledId;
    for (let n = 2; runs.has(id); n += 1) id = `${scheduledId}-${n}`;
    const at = now().toISOString();
    return save({
      id,
      date,
      slot,
      skill,
      args,
      status: 'queued',
      sessionId: null,
      error: null,
      createdAt: at,
      updatedAt: at,
      messages: [],
    });
  }

  /**
   * The status and everything the event brings are saved in one write, so a crash cannot
   * leave a reply without its status change.
   * @param {string} id
   * @param {RunEvent} event
   * @param {{ sessionId?: string | null, error?: string, message?: { from: Message['from'], text: string } }} [effects]
   */
  function transition(id, event, { sessionId, error, message } = {}) {
    const run = runs.get(id);
    const status = nextStatus(run, event);
    if (status === 'running' && running()) throw new ConflictError('エージェントが作業中です');
    if (status === 'open') withStatus('open').forEach((other) => transition(other.id, 'close'));
    const at = now().toISOString();
    return save({
      ...run,
      status,
      sessionId: sessionId ?? run.sessionId,
      error: error ?? run.error,
      updatedAt: at,
      messages: message ? [...run.messages, { at, ...message }] : run.messages,
    });
  }

  return {
    list,
    running,
    create,
    transition,
    /** @returns {Run | undefined} */
    get: (id) => runs.get(id),
    /** @returns {Run | undefined} */
    open: () => withStatus('open')[0],
    /** @returns {Run | undefined} */
    nextQueued: () => withStatus('queued')[0],
    onChange: (listener) => events.on('change', listener),

    /** Call once at startup. No engine process survives a restart, so `running` is stale. */
    failInterrupted() {
      withStatus('running').forEach((run) => transition(run.id, 'interrupt', { error: '再起動で中断' }));
    },

    closeExpired() {
      withStatus('open')
        .filter((run) => now().getTime() - Date.parse(run.createdAt) >= OPEN_LIMIT_MS)
        .forEach((run) => transition(run.id, 'close'));
    },
  };
}

import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, writeJson } from './json-file.js';

/**
 * A job is one start of a skill. docs/DOMAIN.md 5.3. No job waits for a reply.
 * @typedef {'research' | 'plan' | 'reduce' | 'evening' | 'prescription' | 'weekly' | 'weekly-revise' | 'consult'} JobKind
 * @typedef {'queued' | 'running' | 'done' | 'failed'} JobStatus
 * @typedef {{ id: string, kind: JobKind, date: string, trigger: string, status: JobStatus, sessionId: string | null, error: string | null, createdAt: string, updatedAt: string }} Job
 */

export const JOB_KINDS = ['research', 'plan', 'reduce', 'evening', 'prescription', 'weekly', 'weekly-revise', 'consult'];

/** Kinds that a schedule starts: one per day and kind (docs/APP.md A-6, kept). */
export const SCHEDULED_KINDS = ['research', 'plan', 'evening', 'weekly'];

export function openJobs(workspaceRoot, { now = () => new Date() } = {}) {
  const directory = join(workspaceRoot, 'coaching', 'app', 'jobs');

  /** @returns {Job[]} oldest first */
  function list() {
    mkdirSync(directory, { recursive: true });
    return readdirSync(directory)
      .filter((name) => name.endsWith('.json'))
      .map((name) => readJson(join(directory, name)))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  const save = (job) => (writeJson(join(directory, `${job.id}.json`), job), job);
  const get = (id) => readJson(join(directory, `${id}.json`));

  /**
   * Scheduled kinds never repeat on a day. Event kinds repeat, but a second event while the
   * first job is still queued adds nothing, so it returns the queued job (idempotent).
   * @returns {Job} the new or the already queued job
   */
  function enqueue(kind, date, trigger) {
    const existing = list().filter((job) => job.kind === kind && job.date === date);
    if (SCHEDULED_KINDS.includes(kind) && existing.length) return existing[0];
    const queued = existing.find((job) => job.status === 'queued');
    if (queued) return queued;
    let id = `${date}-${kind}`;
    for (let n = 2; get(id); n += 1) id = `${date}-${kind}-${n}`;
    const at = now().toISOString();
    return save({ id, kind, date, trigger, status: 'queued', sessionId: null, error: null, createdAt: at, updatedAt: at });
  }

  /** @param {JobStatus} status */
  function setStatus(id, status, { sessionId, error } = {}) {
    const job = get(id);
    if (!job) throw new Error(`このジョブはありません: ${id}`);
    return save({ ...job, status, sessionId: sessionId ?? job.sessionId, error: error ?? job.error, updatedAt: now().toISOString() });
  }

  return {
    list,
    get,
    enqueue,
    setStatus,
    queued: () => list().filter((job) => job.status === 'queued'),
    /** No engine process survives a restart, so `running` is stale. Call once per command. */
    failInterrupted() {
      list().filter((job) => job.status === 'running').forEach((job) => setStatus(job.id, 'failed', { error: '再起動で中断' }));
    },
  };
}

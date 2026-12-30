import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, writeJson } from './json-file.js';

/**
 * A job is one start of a skill. docs/DOMAIN.md 5.3. No job waits for a reply.
 * `date` is the subject: a day (`YYYY-MM-DD`) or, for the weekly kinds, a week (`YYYY-Www`).
 * `on` is the local date the job was created on; the schedule starts each kind once per `on`.
 * @typedef {'research' | 'plan' | 'reduce' | 'evening' | 'prescription' | 'weekly' | 'weekly-revise'} JobKind
 * @typedef {'queued' | 'running' | 'done' | 'failed'} JobStatus
 * @typedef {{ id: string, kind: JobKind, date: string, on: string, trigger: string, status: JobStatus, sessionId: string | null, error: string | null, createdAt: string, updatedAt: string }} Job
 */

export const JOB_KINDS = ['research', 'plan', 'reduce', 'evening', 'prescription', 'weekly', 'weekly-revise'];

const ACTIVE = ['queued', 'running'];

export function openJobs(workspaceRoot, { now = () => new Date(), today }) {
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
   * A schedule starts a kind once per day (docs/APP.md A-6, kept), whatever became of that
   * job. An event (a record, a decision, a manual start) adds nothing while the same job is
   * still queued, so it returns the queued job (DM-15); after that it makes a new job.
   * @param {{ scheduled?: boolean }} [options]
   * @returns {Job} the new or the existing job
   */
  function enqueue(kind, date, trigger, { scheduled = false } = {}) {
    const existing = list().filter((job) => job.kind === kind && job.date === date);
    if (scheduled && existing.some((job) => job.on === today())) return existing.find((job) => job.on === today());
    const queued = existing.find((job) => job.status === 'queued');
    if (queued) return queued;
    let id = `${date}-${kind}`;
    for (let n = 2; get(id); n += 1) id = `${date}-${kind}-${n}`;
    const at = nextStamp();
    return save({ id, kind, date, on: today(), trigger, status: 'queued', sessionId: null, error: null, createdAt: at, updatedAt: at });
  }

  /** `createdAt` strictly increases across jobs, so the queue runs in the order the jobs were made. */
  function nextStamp() {
    const latest = list().at(-1)?.createdAt;
    const at = now().getTime();
    return new Date(latest ? Math.max(at, Date.parse(latest) + 1) : at).toISOString();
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
    /** Jobs of `kind` for `date` that have not finished. */
    active: (kind, date) => list().filter((job) => job.kind === kind && job.date === date && ACTIVE.includes(job.status)),
    /** The newest failed job of `kind` for `date`, if the last one failed. */
    lastFailure(kind, date) {
      const last = list().filter((job) => job.kind === kind && job.date === date).at(-1);
      return last?.status === 'failed' ? last : undefined;
    },
    /** No engine process survives a restart, so `running` is stale. Call once per command. */
    failInterrupted() {
      list().filter((job) => job.status === 'running').forEach((job) => setStatus(job.id, 'failed', { error: '再起動で中断' }));
    },
  };
}

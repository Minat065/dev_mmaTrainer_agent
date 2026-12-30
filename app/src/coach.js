import { ContractError, extractJson } from './contracts.js';
import { buildPrompt } from './engine.js';
import { dueSlots, nextWeekId } from './schedule.js';

const NOTIFY_TIMEOUT_MS = 10_000;

/** The coach's reply does not hold what the job needs. The job fails; the state is unchanged. */
class ReplyError extends Error {}

const WEEK_KINDS = ['weekly', 'weekly-revise'];

/**
 * docs/DOMAIN.md 5.3, as a table: what each job kind starts, what the app tells the skill,
 * and what the app does with the reply. Kinds without `apply` write Markdown themselves and
 * their reply is not parsed.
 * @type {Record<import('./jobs.js').JobKind, { skill: string, args: (job) => string, gate?: boolean, apply?: 'plan' | 'week' }>}
 */
const COACH = {
  research: { skill: 'coaching-research-loop', args: () => '取り込み' },
  plan: { skill: 'coaching-daily-plan', args: (job) => `朝 ${job.date}`, gate: true, apply: 'plan' },
  reduce: { skill: 'coaching-daily-plan', args: (job) => `朝 縮小 ${job.date}`, gate: true, apply: 'plan' },
  evening: { skill: 'coaching-daily-plan', args: (job) => `夕 ${job.date}` },
  prescription: { skill: 'coaching-strength-prescription', args: (job) => job.date },
  weekly: { skill: 'coaching-weekly-consultation', args: (job) => job.date, apply: 'week' },
  'weekly-revise': { skill: 'coaching-weekly-consultation', args: (job) => `${job.date} 変更反映`, apply: 'week' },
};

/** The title leaves the machine. The plan itself does not (docs/APP.md section 7, kept). */
async function sendNotification(url, title) {
  try {
    const response = await fetch(url, { method: 'POST', body: title, signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS) });
    if (!response.ok) console.error(`通知先が ${response.status} を返しました`);
  } catch (error) {
    console.error(`通知を送れませんでした: ${error.message}`);
  }
}

/** @param {import('./gate.js').GateResult | null} gate */
export function gateLines(gate) {
  if (!gate) return ['朝の記録: なし', 'ゲート: 未判定（朝の記録がまだ無い）'];
  return ['朝の記録: あり', `ゲート: ${gate.state}${gate.reasons.length ? `（${gate.reasons.join('。')}）` : ''}`];
}

/**
 * Runs jobs: one at a time, because every skill writes the same `coaching/` files.
 * @typedef {{ job: import('./jobs.js').Job, produced: { plan?: string, week?: string } | null }} Outcome
 */
export function createCoach({ jobs, days, weeks, engine, schedule, now = () => new Date() }) {
  const apply = {
    plan(job, reply) {
      days.writePlan(job.date, reply);
      return { plan: job.date };
    },
    week(job, reply) {
      if (reply.week !== job.date) throw new ReplyError(`返答の週が違う: ${reply.week}（求めた週: ${job.date}）`);
      weeks.writeDraft(reply);
      return { week: job.date };
    },
  };

  /**
   * One job from `running` to `done` or `failed`. A reply that is not the JSON the contract
   * asks for fails the job and leaves the day or week as it was.
   * @returns {Promise<Outcome>}
   */
  async function run(job) {
    const entry = COACH[job.kind];
    if (!entry) return { job: jobs.setStatus(job.id, 'failed', { error: `知らない種類のジョブ: ${job.kind}` }), produced: null };
    jobs.setStatus(job.id, 'running');
    const context = entry.gate ? gateLines(days.gate(job.date)) : [];
    const prompt = buildPrompt({ skill: entry.skill, args: entry.args(job) }, now(), schedule.get().timezone, context);
    const { sessionId, text, isError, error } = await engine.run({ prompt, kind: job.kind });
    if (isError) return { job: jobs.setStatus(job.id, 'failed', { sessionId, error }), produced: null };
    try {
      let produced = null;
      if (entry.apply) {
        const reply = extractJson(text);
        if (!reply) throw new ReplyError('返答に JSON が無い');
        produced = apply[entry.apply](job, reply);
      }
      const done = jobs.setStatus(job.id, 'done', { sessionId });
      const { notify } = schedule.get();
      if (produced?.plan && notify) await sendNotification(notify.url, '今日の指示が届きました');
      return { job: done, produced };
    } catch (error) {
      if (!(error instanceof ContractError || error instanceof ReplyError)) throw error;
      return { job: jobs.setStatus(job.id, 'failed', { sessionId, error: error.message }), produced: null };
    }
  }

  /**
   * Queues the slots whose time has come. The weekly slot plans the next week. A plan or a
   * week that already exists (started by hand earlier) is not written again by the schedule.
   */
  function enqueueDue() {
    const current = schedule.get();
    return dueSlots(current, now(), jobs.list())
      .map(({ date, slot, job }) => ({ kind: job, date: WEEK_KINDS.includes(job) ? nextWeekId(date) : date, trigger: `予定 ${slot}` }))
      .filter(({ kind, date }) => !(kind === 'plan' && days.read(date).plan) && !(kind === 'weekly' && weeks.read(date)))
      .map(({ kind, date, trigger }) => jobs.enqueue(kind, date, trigger, { scheduled: true }));
  }

  /** @returns {Promise<Outcome[]>} what this call ran, in order */
  async function drain() {
    const outcomes = [];
    for (let next = jobs.queued()[0]; next; next = jobs.queued()[0]) outcomes.push(await run(next));
    return outcomes;
  }

  return {
    run,
    enqueueDue,
    drain,
    /** One tick: stale `running` jobs fail, due slots are queued, the queue is drained. */
    async tick() {
      jobs.failInterrupted();
      enqueueDue();
      return drain();
    },
  };
}

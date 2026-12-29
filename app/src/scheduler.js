import { buildPrompt } from './engine.js';
import { ConflictError } from './runs.js';
import { dueSlots, localDate } from './schedule.js';

const TICK_MS = 30_000;
const NOTIFY_TIMEOUT_MS = 10_000;

const FIRST_POST_TITLES = {
  morning: '朝の計画が届きました',
  evening: '夕の記録の時間です',
  weekly: '今週の相談が届きました',
  strength: '筋力ログの返答が届きました',
};
const LATER_POST_TITLE = '返答が届きました';

/** @param {number} index the post's position in `run.messages` */
export const postTitle = (run, index) => (index === 0 ? FIRST_POST_TITLES[run.slot] : LATER_POST_TITLE);

/** The title leaves the machine. The post itself does not (docs/APP.md section 7). */
async function sendNotification(url, title) {
  try {
    const response = await fetch(url, {
      method: 'POST',
      body: title,
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    });
    if (!response.ok) console.error(`通知先が ${response.status} を返しました`);
  } catch (error) {
    console.error(`通知を送れませんでした: ${error.message}`);
  }
}

/**
 * One run is `running` at a time, because every skill writes the same `coaching/` files.
 * The store enforces that, so its `running` run is the only lock.
 */
export function createScheduler({ store, engine, schedule, now = () => new Date() }) {
  let manualTurn = Promise.resolve();

  /** @param {import('./engine.js').EngineInput} input */
  async function finishTurn(id, input) {
    const { sessionId, text, isError, error } = await engine.run(input);
    if (isError) {
      store.transition(id, 'fail', { sessionId, error });
      return;
    }
    const run = store.transition(id, 'respond', { sessionId, message: { from: 'agent', text } });
    const { notify } = schedule.get();
    if (run.status === 'open' && notify) {
      void sendNotification(notify.url, postTitle(run, run.messages.length - 1));
    }
  }

  async function drainQueue() {
    while (!store.running()) {
      const run = store.nextQueued();
      if (!run) return;
      store.transition(run.id, 'start');
      await finishTurn(run.id, { prompt: buildPrompt(run, now(), schedule.get().timezone) });
    }
  }

  function enqueue(date, slot) {
    const { skill, args } = schedule.get().slots[slot];
    return store.create({ date, slot, skill, args });
  }

  /** Resolves when the queue is empty, or at once when another turn is already running. */
  async function runOnce() {
    store.closeExpired();
    for (const { date, slot } of dueSlots(schedule.get(), now(), store.list())) enqueue(date, slot);
    await drainQueue();
  }

  const tick = () => runOnce().catch((error) => console.error(error));

  return {
    runOnce,

    start() {
      void tick();
      setInterval(tick, TICK_MS);
    },

    startManual(slot) {
      if (store.running()) throw new ConflictError('エージェントが作業中です');
      const { id } = enqueue(localDate(now(), schedule.get().timezone), slot);
      manualTurn = drainQueue();
      return store.get(id);
    },

    reply(id, text) {
      const run = store.transition(id, 'reply', { message: { from: 'athlete', text } });
      manualTurn = finishTurn(id, { prompt: text, resume: run.sessionId }).then(drainQueue);
      return run;
    },

    /** Resolves when the turn that `startManual` or `reply` began, and the queue after it, are done. */
    settled: () => manualTurn,
  };
}

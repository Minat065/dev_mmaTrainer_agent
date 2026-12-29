import { join } from 'node:path';
import { text as readStream } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { formatCard } from './card.js';
import { COMMON_OPTIONS, openCommonOptions, UsageError } from './cli.js';
import { ContractError, RECORD_KINDS } from './contracts.js';
import { InvalidDateError, openDays } from './days.js';
import { openJobs } from './jobs.js';
import { readJson, writeJson } from './json-file.js';
import { acquireLock } from './lock.js';
import { formatLine, formatRun, formatState } from './report.js';
import { ConflictError, openRunStore } from './runs.js';
import { addDays, DEFAULT_SCHEDULE, isoWeekId, openSchedule } from './schedule.js';
import { createScheduler, postTitle } from './scheduler.js';
import { buildState } from './state.js';
import { openWeeks, UnknownDecisionError, UnknownWeekError } from './weeks.js';
import { openWorkspace } from './workspace.js';

/**
 * `delivered` holds `run.messages.length` at the moment the run's posts were last delivered.
 * @typedef {{ delivered: Record<string, number> }} Relay
 * @typedef {{ run: import('./runs.js').Run, index: number }} Post
 */

const USAGE = [
  '使い方: node src/relay.js <command> [--engine claude|fake] [--workspace DIR]',
  '  会話（現行）: tick | start <slot> | reply <run-id> <text|-> | inbox [--peek] | status | show <run-id>',
  '  記録と決定（docs/DOMAIN.md 7.1。LLM を呼ばない）:',
  '    record <YYYY-MM-DD> <morning|evening|strength|deviation> <JSON|->',
  '    decide <YYYY-Www> <決定 id> agree | decide <YYYY-Www> <決定 id> change <text|->',
  '    card [YYYY-MM-DD]',
].join('\n');

/** [min, max] positional arguments per command */
const PARAMETER_COUNT = {
  tick: [0, 0],
  start: [1, 1],
  reply: [2, 2],
  inbox: [0, 0],
  status: [0, 0],
  show: [1, 1],
  record: [3, 3],
  decide: [3, 4],
  card: [0, 1],
};

const SENDERS = { agent: 'エージェント', athlete: '選手' };

/** Record and decision kinds map to the job the coach runs afterwards (docs/DOMAIN.md 5.3). */
const FOLLOW_UP_JOB = { evening: 'evening', strength: 'prescription' };

class UnknownRunError extends Error {}

function parseOptions(argv) {
  try {
    return parseArgs({
      args: argv,
      options: { ...COMMON_OPTIONS, peek: { type: 'boolean', default: false } },
      allowPositionals: true,
    });
  } catch (error) {
    throw new UsageError(error.message);
  }
}

function parseCommand(argv) {
  const { values: options, positionals } = parseOptions(argv);
  const [name, ...args] = positionals;
  if (name === undefined) throw new UsageError('コマンドがありません');
  if (!Object.hasOwn(PARAMETER_COUNT, name)) throw new UsageError(`コマンドが正しくありません: ${name}`);
  const [min, max] = PARAMETER_COUNT[name];
  if (args.length < min || args.length > max) throw new UsageError(`${name} の引数の数が正しくありません`);
  if (options.peek && name !== 'inbox') throw new UsageError('--peek は inbox とだけ使えます');
  if (name === 'start' && !Object.hasOwn(DEFAULT_SCHEDULE.slots, args[0])) {
    throw new UsageError(`slot が正しくありません: ${args[0]}`);
  }
  if (name === 'record' && !RECORD_KINDS.includes(args[1])) {
    throw new UsageError(`記録の種類が正しくありません: ${args[1]}（${RECORD_KINDS.join(' / ')}）`);
  }
  if (name === 'decide') {
    if (!['agree', 'change'].includes(args[2])) throw new UsageError(`答えは agree か change です: ${args[2]}`);
    if (args[2] === 'change' && args.length !== 4) throw new UsageError('change には変更の内容（text または -）が要ります');
    if (args[2] === 'agree' && args.length !== 3) throw new UsageError('agree に文は付けません');
  }
  return { name, args, options };
}

async function readReply(argument, stdin, empty = '返事が空です') {
  const text = argument === '-' ? (await readStream(stdin)).trimEnd() : argument;
  if (text.trim() === '') throw new UsageError(empty);
  return text;
}

async function readRecordJson(argument, stdin) {
  const text = await readReply(argument, stdin, '記録が空です');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new UsageError(`記録は JSON で渡します: ${error.message}`);
  }
}

/**
 * Research posts are left out: the operator sees that run only as a status line (docs/APP.md section 3.2).
 * @returns {Post[]}
 */
function pendingPosts(runs, delivered) {
  return runs
    .filter((run) => run.slot !== 'research')
    .flatMap((run) => run.messages.map((message, index) => ({ run, message, index })))
    .filter(({ run, message, index }) => message.from === 'agent' && index >= (delivered[run.id] ?? 0));
}

const formatMessage = (run, index, heading) =>
  `=== ${run.id} #${index + 1} ${heading} ===\n${run.messages[index].text}\n=== ここまで ===`;

function openApp({ workspaceRoot, engine, now, stdout }) {
  const store = openRunStore(workspaceRoot, { now });
  const schedule = openSchedule(workspaceRoot);
  const workspace = openWorkspace(workspaceRoot);
  const relayFile = join(workspaceRoot, 'coaching', 'app', 'relay.json');
  /** @type {Relay} */
  const { delivered } = readJson(relayFile) ?? { delivered: {} };
  const print = (text) => stdout.write(`${text}\n`);
  const days = openDays(workspaceRoot, { now, timezone: schedule.get().timezone });
  const weeks = openWeeks(workspaceRoot, { now });
  const jobs = openJobs(workspaceRoot, { now });

  function requireRun(id) {
    const run = store.get(id);
    if (!run) throw new UnknownRunError(`この会話は見つかりません: ${id}`);
    return run;
  }

  /** Dates in the last `count` days (today included) whose morning or evening record is missing. */
  function missingRecords(count) {
    const today = days.today();
    return Array.from({ length: count }, (_, i) => addDays(today, -i))
      .map((date) => ({ date, records: days.read(date).records }))
      .filter(({ records }) => !records.morning || !records.evening)
      .map(({ date, records }) => `${date}（${[!records.morning && '朝', !records.evening && '夕'].filter(Boolean).join('、')}）`);
  }

  function printStatus() {
    print(formatLine('作業場所', workspaceRoot));
    print(formatState(buildState({ store, engine, schedule, workspace, now })));
    const today = days.today();
    const pending = weeks.pending(isoWeekId(today));
    const queued = jobs.queued();
    print(formatLine('今日の指示', days.read(today).plan ? 'あり' : '未着'));
    print(formatLine('記録の抜け', missingRecords(7).join(' ') || 'なし（直近 7 日）'));
    print(formatLine('決めること', pending.length ? `${pending.length} 件` : 'なし'));
    print(formatLine('待ちのジョブ', queued.length ? queued.map((job) => job.id).join(' ') : 'なし'));
  }

  /** The card for one day, with the decisions of that day's week. docs/DOMAIN.md 7.1. */
  function printCard(date = days.today(), gate = null) {
    const day = days.read(date);
    const failed = jobs.list().filter((job) => job.date === date && job.kind === 'plan' && job.status === 'failed').at(-1);
    print(formatCard(day, { pendingDecisions: weeks.pending(isoWeekId(date)), failure: failed?.error ?? null, gate }));
  }

  /** Saves the record, decides the gate for a morning record, and queues the coach's follow-up. No LLM. */
  function record(date, kind, payload) {
    const { day, gate } = days.record(date, kind, payload);
    print(`記録しました: ${date} ${kind}${day.records[kind]?.late || (kind === 'strength' && day.records.strength.at(-1)?.late) ? '（遅れて記録）' : ''}`);
    if (gate) {
      print(`ゲート: ${gate.state}${gate.reasons.length ? `（${gate.reasons.join('。')}）` : ''}`);
      if (gate.state === '不通過') {
        const job = jobs.enqueue('reduce', date, `morning record: ${gate.reasons.join('。')}`);
        print(`縮小の組み直しを積みました: ${job.id}`);
      }
    }
    if (FOLLOW_UP_JOB[kind]) {
      const job = jobs.enqueue(FOLLOW_UP_JOB[kind], date, `${kind} record`);
      print(`コーチの処理を積みました: ${job.id}`);
    }
    printCard(date, gate);
  }

  function decide(weekId, decisionId, answer, text) {
    const week = weeks.decide(weekId, decisionId, answer, text);
    const decision = week.decisions.find((d) => d.id === decisionId);
    print(`決定を記録しました: ${weekId} ${decisionId} → ${decision.state}${decisionId === 'list' ? `（調達リスト: ${week.list.status}）` : ''}`);
    if (answer === 'change') {
      const job = jobs.enqueue('weekly-revise', weekId, `${decisionId}: ${text}`);
      print(`変更の反映を積みました: ${job.id}`);
    }
    const pending = weeks.pending(weekId);
    print(`決めること: ${pending.length ? pending.map((d) => `${d.id}（${d.question}）`).join('、') : 'なし'}`);
  }

  /** @returns {Post[]} the posts it printed */
  function printReport() {
    const posts = pendingPosts(store.list(), delivered);
    printStatus();
    print(`届いたもの (${posts.length})`);
    for (const { run, index } of posts) print(formatMessage(run, index, postTitle(run, index)));
    return posts;
  }

  return {
    store,
    scheduler: createScheduler({ store, engine, schedule, now }),
    requireRun,
    printStatus,
    printReport,
    printCard,
    record,
    decide,

    /** Prints before it saves, so a crash in between delivers a post twice instead of never. */
    deliver() {
      const posts = printReport();
      if (posts.length === 0) return;
      for (const { run } of posts) delivered[run.id] = run.messages.length;
      writeJson(relayFile, { delivered });
    },

    printConversation(id) {
      const run = requireRun(id);
      print(formatRun(run));
      run.messages.forEach(({ from, at }, index) => print(formatMessage(run, index, `${SENDERS[from]} ${at}`)));
    },
  };
}

async function execute({ name, args, options }, { stdin, ...context }) {
  /** The state is read only after the lock is held, so no other relay command changes it meanwhile. */
  async function withLock(work) {
    const release = acquireLock(join(context.workspaceRoot, 'coaching', 'app', 'relay.lock'));
    try {
      await work(openApp(context));
    } finally {
      release();
    }
  }

  const advance = (work) =>
    withLock(async (app) => {
      app.store.failInterrupted();
      await work(app);
      app.deliver();
    });

  switch (name) {
    case 'tick':
      await advance(({ scheduler }) => scheduler.runOnce());
      break;
    case 'start':
      await advance(({ scheduler }) => {
        scheduler.startManual(args[0]);
        return scheduler.settled();
      });
      break;
    case 'reply': {
      const text = await readReply(args[1], stdin);
      await advance(({ scheduler, requireRun }) => {
        scheduler.reply(requireRun(args[0]).id, text);
        return scheduler.settled();
      });
      break;
    }
    case 'inbox':
      if (options.peek) openApp(context).printReport();
      else await withLock((app) => app.deliver());
      break;
    case 'status':
      openApp(context).printStatus();
      break;
    case 'show':
      openApp(context).printConversation(args[0]);
      break;
    case 'record': {
      const payload = await readRecordJson(args[2], stdin);
      await withLock((app) => app.record(args[0], args[1], payload));
      break;
    }
    case 'decide': {
      const text = args[2] === 'change' ? await readReply(args[3], stdin, '変更の内容が空です') : '';
      await withLock((app) => app.decide(args[0], args[1], args[2], text));
      break;
    }
    case 'card':
      openApp(context).printCard(args[0]);
      break;
  }
}

/**
 * Runs one short-lived command that moves the state in `coaching/app/` forward and prints
 * what to hand to the operator. `overrides` replace what the options would open, for tests.
 * @returns {Promise<number>} the exit code
 */
export async function runRelay(argv, overrides = {}) {
  try {
    const command = parseCommand(argv);
    await execute(command, {
      ...openCommonOptions(command.options),
      now: () => new Date(),
      stdin: process.stdin,
      stdout: process.stdout,
      ...overrides,
    });
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${USAGE}`);
      return 2;
    }
    if (error instanceof ConflictError) {
      console.error(error.message);
      return 3;
    }
    if ([ContractError, InvalidDateError, UnknownWeekError, UnknownDecisionError].some((type) => error instanceof type)) {
      console.error(error.message);
      return 2;
    }
    console.error(error instanceof UnknownRunError ? error.message : error);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runRelay(process.argv.slice(2));

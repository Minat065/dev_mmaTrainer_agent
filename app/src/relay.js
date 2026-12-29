import { join } from 'node:path';
import { text as readStream } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { formatCard, formatWeekCard } from './card.js';
import { COMMON_OPTIONS, openCommonOptions, UsageError } from './cli.js';
import { createCoach } from './coach.js';
import { ContractError, DATE, RECORD_KINDS, WEEK_ID } from './contracts.js';
import { InvalidDateError, openDays } from './days.js';
import { ConflictError } from './errors.js';
import { JOB_KINDS, openJobs } from './jobs.js';
import { acquireLock } from './lock.js';
import { addDays, isoWeekId, nextWeekId, openSchedule } from './schedule.js';
import { openWeeks, UnknownDecisionError, UnknownWeekError } from './weeks.js';

const USAGE = [
  '使い方: node src/relay.js <command> [--engine claude|fake] [--workspace DIR]',
  '  コーチを動かす（LLM を呼ぶ）:',
  '    tick                       期限の来た予定と積まれたジョブを実行し、新しいカードを印字する',
  `    start <種類> [日付か週]     今すぐ 1 つ積んで実行する（種類: ${JOB_KINDS.join(' / ')}）`,
  '  記録と決定（docs/DOMAIN.md 7.1。LLM を呼ばない）:',
  '    record <YYYY-MM-DD> <morning|evening|strength|deviation> <JSON|->',
  '    decide <YYYY-Www> <決定 id> agree | decide <YYYY-Www> <決定 id> change <text|->',
  '  見る（LLM を呼ばない）: card [YYYY-MM-DD] | week [YYYY-Www] | status',
].join('\n');

/** [min, max] positional arguments per command */
const PARAMETER_COUNT = {
  tick: [0, 0],
  start: [1, 2],
  record: [3, 3],
  decide: [3, 4],
  card: [0, 1],
  week: [0, 1],
  status: [0, 0],
};

const WEEK_KINDS = ['weekly', 'weekly-revise'];
const HISTORY_DAYS = 7;

/** Record kinds map to the job the coach runs afterwards (docs/DOMAIN.md 5.3). */
const FOLLOW_UP_JOB = { evening: 'evening', strength: 'prescription' };

const formatLine = (label, value) => `${label.padEnd(10)} ${value}`;
const formatSlot = ([name, slot]) => `${name}=${slot.weekday !== undefined ? `${slot.weekday}/` : ''}${slot.time}`;

function parseOptions(argv) {
  try {
    return parseArgs({ args: argv, options: COMMON_OPTIONS, allowPositionals: true });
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
  if (name === 'start') {
    if (!JOB_KINDS.includes(args[0])) throw new UsageError(`ジョブの種類が正しくありません: ${args[0]}（${JOB_KINDS.join(' / ')}）`);
    const pattern = WEEK_KINDS.includes(args[0]) ? WEEK_ID : DATE;
    if (args[1] !== undefined && !pattern.test(args[1])) throw new UsageError(`${args[0]} の対象が正しくありません: ${args[1]}`);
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

async function readText(argument, stdin, empty) {
  const text = argument === '-' ? (await readStream(stdin)).trimEnd() : argument;
  if (text.trim() === '') throw new UsageError(empty);
  return text;
}

async function readRecordJson(argument, stdin) {
  const text = await readText(argument, stdin, '記録が空です');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new UsageError(`記録は JSON で渡します: ${error.message}`);
  }
}

function openApp({ workspaceRoot, engine, now, stdout }) {
  const schedule = openSchedule(workspaceRoot);
  const print = (text) => stdout.write(`${text}\n`);
  const days = openDays(workspaceRoot, { now, timezone: schedule.get().timezone });
  const weeks = openWeeks(workspaceRoot, { now });
  const jobs = openJobs(workspaceRoot, { now, today: days.today });
  const coach = createCoach({ jobs, days, weeks, engine, schedule, now });

  /** Dates in the last `count` days (today included) whose morning or evening record is missing. */
  function missingRecords(count) {
    const today = days.today();
    return Array.from({ length: count }, (_, i) => addDays(today, -i))
      .map((date) => ({ date, records: days.read(date).records }))
      .filter(({ records }) => !records.morning || !records.evening)
      .map(({ date, records }) => `${date}（${[!records.morning && '朝', !records.evening && '夕'].filter(Boolean).join('、')}）`);
  }

  /** Never includes plan or list text: this output may land in a chat with a third party. */
  function printStatus() {
    const at = now();
    const today = days.today();
    const weekId = isoWeekId(today);
    const current = schedule.get();
    const week = weeks.read(weekId);
    const pending = weeks.pending(weekId);
    const queued = jobs.queued();
    const recent = jobs.list().filter((job) => job.createdAt >= `${addDays(today, -HISTORY_DAYS)}T00:00:00`).reverse();
    const failure = jobs.lastFailure('plan', today);
    print(formatLine('作業場所', workspaceRoot));
    print(formatLine('時刻', `${at.toISOString()} (today=${today})`));
    print(formatLine('エンジン', engine.kind));
    print(formatLine('予定', `${current.timezone}; ${Object.entries(current.slots).filter(([, s]) => s.enabled).map(formatSlot).join(' ')}`));
    print(formatLine('通知先', current.notify?.url ? '設定あり' : 'なし'));
    print(formatLine('今週', `${weekId} ${week ? `調達リスト: ${week.list.status}` : '未記入'}`));
    print(formatLine('今日の指示', days.read(today).plan ? 'あり' : `未着${failure ? `（${failure.error.split('\n')[0]}）` : ''}`));
    print(formatLine('記録の抜け', missingRecords(7).join(' ') || 'なし（直近 7 日）'));
    print(formatLine('決めること', pending.length ? `${pending.length} 件` : 'なし'));
    print(formatLine('待ちのジョブ', queued.length ? queued.map((job) => job.id).join(' ') : 'なし'));
    print(`直近の実行 (${recent.length})`);
    for (const job of recent) print(`  ${job.id}  ${job.status.padEnd(7)}${job.error ? `  理由: ${job.error.split('\n')[0]}` : ''}`);
  }

  /** The card for one day, with the decisions of that day's week. docs/DOMAIN.md 7.1. */
  function printCard(date = days.today()) {
    const day = days.read(date);
    const reducing = jobs.active('reduce', date).length > 0 && day.plan?.gate.state !== '縮小';
    print(formatCard(day, {
      pendingDecisions: weeks.pending(isoWeekId(date)),
      failure: jobs.lastFailure('plan', date)?.error.split('\n')[0] ?? null,
      gate: reducing ? days.gate(date) : null,
    }));
  }

  function printWeek(weekId = isoWeekId(days.today())) {
    const week = weeks.read(weekId);
    print(week ? formatWeekCard(week) : `今週 ${weekId}  まだ書かれていません`);
  }

  /** What the relay agent pastes: a card per plan or week written, the reason per failure. */
  function printOutcomes(outcomes) {
    for (const { job, produced } of outcomes) {
      if (job.status === 'failed') print(`失敗: ${job.id}\n  ${job.error.split('\n').join('\n  ')}`);
      else if (produced?.plan) printCard(produced.plan);
      else if (produced?.week) printWeek(produced.week);
      else print(`完了: ${job.id}`);
    }
  }

  /** Saves the record, decides the gate for a morning record, and queues the coach's follow-up. No LLM. */
  function record(date, kind, payload) {
    const { day, gate } = days.record(date, kind, payload);
    const late = kind === 'strength' ? day.records.strength.at(-1)?.late : day.records[kind].late;
    print(`記録しました: ${date} ${kind}${late ? '（遅れて記録）' : ''}`);
    if (gate) {
      print(`ゲート: ${gate.state}${gate.reasons.length ? `（${gate.reasons.join('。')}）` : ''}`);
      // Without a plan yet, the plan job reads the gate itself and writes the reduced plan at once.
      if (gate.state === '不通過' && day.plan) {
        const job = jobs.enqueue('reduce', date, `朝の記録: ${gate.reasons.join('。')}`);
        print(`縮小の組み直しを積みました: ${job.id}`);
      }
    }
    if (FOLLOW_UP_JOB[kind]) {
      const job = jobs.enqueue(FOLLOW_UP_JOB[kind], date, `${kind} の記録`);
      print(`コーチの処理を積みました: ${job.id}`);
    }
    printCard(date);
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

  async function start(kind, subject) {
    const date = subject ?? (WEEK_KINDS.includes(kind) ? nextWeekId(days.today()) : days.today());
    jobs.failInterrupted();
    const job = jobs.enqueue(kind, date, '手動');
    print(`積みました: ${job.id}`);
    printOutcomes(await coach.drain());
  }

  return {
    printStatus,
    printCard,
    printWeek,
    record,
    decide,
    start,
    tick: async () => printOutcomes(await coach.tick()),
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

  switch (name) {
    case 'tick':
      await withLock((app) => app.tick());
      break;
    case 'start':
      await withLock((app) => app.start(args[0], args[1]));
      break;
    case 'record': {
      const payload = await readRecordJson(args[2], stdin);
      await withLock((app) => app.record(args[0], args[1], payload));
      break;
    }
    case 'decide': {
      const text = args[2] === 'change' ? await readText(args[3], stdin, '変更の内容が空です') : '';
      await withLock((app) => app.decide(args[0], args[1], args[2], text));
      break;
    }
    case 'card':
      openApp(context).printCard(args[0]);
      break;
    case 'week':
      openApp(context).printWeek(args[0]);
      break;
    case 'status':
      openApp(context).printStatus();
      break;
  }
}

/**
 * Runs one short-lived command that moves the state in `coaching/` forward and prints what to
 * hand to the operator. `overrides` replace what the options would open, for tests.
 * @returns {Promise<number>} the exit code: 0 ok, 2 usage or contract, 3 conflict, 1 other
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
    console.error(error);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runRelay(process.argv.slice(2));

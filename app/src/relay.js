import { join } from 'node:path';
import { text as readStream } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { COMMON_OPTIONS, openCommonOptions, UsageError } from './cli.js';
import { readJson, writeJson } from './json-file.js';
import { acquireLock } from './lock.js';
import { formatLine, formatRun, formatState } from './report.js';
import { ConflictError, openRunStore } from './runs.js';
import { DEFAULT_SCHEDULE, openSchedule } from './schedule.js';
import { createScheduler, postTitle } from './scheduler.js';
import { buildState } from './state.js';
import { openWorkspace } from './workspace.js';

/**
 * `delivered` holds `run.messages.length` at the moment the run's posts were last delivered.
 * @typedef {{ delivered: Record<string, number> }} Relay
 * @typedef {{ run: import('./runs.js').Run, index: number }} Post
 */

const USAGE =
  '使い方: node src/relay.js tick | start <slot> | reply <run-id> <text|-> | inbox [--peek] | status | show <run-id>  [--engine claude|fake] [--workspace DIR]';

const PARAMETER_COUNT = { tick: 0, start: 1, reply: 2, inbox: 0, status: 0, show: 1 };

const SENDERS = { agent: 'エージェント', athlete: '選手' };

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
  if (args.length !== PARAMETER_COUNT[name]) throw new UsageError(`${name} の引数の数が正しくありません`);
  if (options.peek && name !== 'inbox') throw new UsageError('--peek は inbox とだけ使えます');
  if (name === 'start' && !Object.hasOwn(DEFAULT_SCHEDULE.slots, args[0])) {
    throw new UsageError(`slot が正しくありません: ${args[0]}`);
  }
  return { name, args, options };
}

async function readReply(argument, stdin) {
  const text = argument === '-' ? (await readStream(stdin)).trimEnd() : argument;
  if (text.trim() === '') throw new UsageError('返事が空です');
  return text;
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

  function requireRun(id) {
    const run = store.get(id);
    if (!run) throw new UnknownRunError(`この会話は見つかりません: ${id}`);
    return run;
  }

  function printStatus() {
    print(formatLine('作業場所', workspaceRoot));
    print(formatState(buildState({ store, engine, schedule, workspace, now })));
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
    console.error(error instanceof UnknownRunError ? error.message : error);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runRelay(process.argv.slice(2));

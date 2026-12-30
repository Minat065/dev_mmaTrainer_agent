#!/usr/bin/env node
// Drives the relay commands (app/) with the fake engine in a disposable workspace and keeps the
// evidence. Usage: see USAGE below or ../SKILL.md.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const APP_DIR = join(REPO_ROOT, 'app');
const RUNS_DIR = join(tmpdir(), 'verify-coaching-app');
const SLOTS = ['research', 'morning', 'evening', 'weekly'];

const USAGE = `使い方: node verify.mjs <command>
  launch [--due <${SLOTS.join('|')}>]   使い捨ての作業場所を作り、doctor を通し、実行 id を印字する
  doctor  <run>                         この作業場所を駆動してよいか確かめる
  relay   <run> <中継コマンドの引数...>  npm run relay を偽エンジンで実行し、証拠に残す
  read    <run> day <YYYY-MM-DD> [項目] 保存された JSON をアプリを通さずに読む（項目の例: records.morning）
  read    <run> week <YYYY-Www> [項目]
  read    <run> jobs
  cleanup <run>                         作業場所を消し、証拠を残す`;

class CheckError extends Error {}

function openRun(id) {
  if (!/^run-[A-Za-z0-9]+$/.test(id ?? '')) throw new CheckError(`実行 id が正しくありません: ${id}\n${USAGE}`);
  const root = join(RUNS_DIR, id);
  if (!existsSync(root)) throw new CheckError(`この実行はありません: ${root}`);
  const evidence = join(root, 'evidence');
  return { id, workspace: join(root, 'workspace'), evidence, transcript: join(evidence, 'transcript.txt'), baseline: join(evidence, 'repo-state.sha256') };
}

function requireWorkspace(run) {
  if (!existsSync(run.workspace)) throw new CheckError(`作業場所はもう片付いています: ${run.workspace}`);
}

function log(run, text) {
  appendFileSync(run.transcript, `${text}\n`);
  console.log(text);
}

/** Paths, sizes, and mtimes of the athlete's real files. Only the hash is kept, never a name or a value. */
function repoStateHash() {
  const hash = createHash('sha256');
  const add = (path) => {
    if (!existsSync(path)) return;
    const stat = statSync(path);
    if (stat.isDirectory()) readdirSync(path).sort().forEach((name) => add(join(path, name)));
    else hash.update(`${path} ${stat.size} ${stat.mtimeMs}\n`);
  };
  add(join(REPO_ROOT, 'profile.md'));
  add(join(REPO_ROOT, 'coaching'));
  return hash.digest('hex');
}

function runRelay(run, args, input = '') {
  const forced = ['--engine', 'fake', '--workspace', run.workspace];
  const result = spawnSync('npm', ['--silent', 'run', 'relay', '--', ...args, ...forced], { cwd: APP_DIR, encoding: 'utf8', input });
  if (result.error) throw result.error;
  return result;
}

function launch(args) {
  const slot = args[0] === '--due' ? args[1] : undefined;
  if (args.length && !SLOTS.includes(slot)) throw new CheckError(USAGE);
  mkdirSync(RUNS_DIR, { recursive: true });
  const run = openRun(basename(mkdtempSync(join(RUNS_DIR, 'run-'))));
  mkdirSync(run.evidence);
  mkdirSync(join(run.workspace, 'coaching', 'app'), { recursive: true });
  // Slots are off so that `tick` runs only queued jobs, whatever the time of day.
  const slots = Object.fromEntries(SLOTS.map((name) => [name, { enabled: false }]));
  if (slot) {
    const now = new Date();
    slots[slot] = { enabled: true, time: now.toISOString().slice(11, 16), ...(slot === 'weekly' ? { weekday: now.getUTCDay() } : {}) };
  }
  writeFileSync(join(run.workspace, 'coaching', 'app', 'schedule.json'), JSON.stringify({ timezone: 'UTC', slots }));
  writeFileSync(join(run.workspace, 'profile.md'), '# 選手プロファイル\n- 安静時心拍の通常帯（検証用の値）: 50-60\n');
  writeFileSync(run.baseline, repoStateHash());
  log(run, `run: ${run.id}\n作業場所: ${run.workspace}\n証拠: ${run.evidence}`);
  doctor(run);
}

function doctor(run) {
  requireWorkspace(run);
  const [major, minor] = process.versions.node.split('.').map(Number);
  const status = runRelay(run, ['status']);
  const checks = [
    ['Node が 24.2 以上', major > 24 || (major === 24 && minor >= 2)],
    ['status が終了コード 0', status.status === 0],
    ['エンジンが fake', /^エンジン\s+fake$/m.test(status.stdout)],
    ['作業場所がこの実行のもの', status.stdout.split('\n')[0].endsWith(` ${run.workspace}`)],
    ['中継コマンドのロックが無い', !existsSync(join(run.workspace, 'coaching', 'app', 'relay.lock'))],
    ['リポジトリの coaching/ と profile.md が launch 時のまま', repoStateHash() === readFileSync(run.baseline, 'utf8')],
  ];
  log(run, `doctor\n${checks.map(([name, ok]) => `  ${ok ? 'OK' : 'NG'}  ${name}`).join('\n')}`);
  if (checks.some(([, ok]) => !ok)) throw new CheckError(`doctor が通りません。駆動しないでください。\n${status.stderr}`);
}

function relay(run, args) {
  requireWorkspace(run);
  if (args.length === 0) throw new CheckError(USAGE);
  if (args.some((arg) => /^--(engine|workspace)\b/.test(arg))) throw new CheckError('--engine と --workspace はこのスクリプトが付けます');
  const input = args.at(-1) === '-' ? readFileSync(0, 'utf8') : undefined;
  const result = runRelay(run, args, input);
  log(run, `\n$ npm run relay -- ${args.join(' ')}${input ? `\n<stdin> ${input.trimEnd()}` : ''}\n${result.stdout}${result.stderr}(exit ${result.status})`);
  process.exitCode = result.status;
}

function readJobs(run) {
  const directory = join(run.workspace, 'coaching', 'app', 'jobs');
  if (!existsSync(directory)) return [];
  return readdirSync(directory).sort().map((name) => JSON.parse(readFileSync(join(directory, name), 'utf8')));
}

function read(run, [kind, id, path]) {
  requireWorkspace(run);
  if (kind === 'jobs') {
    const lines = readJobs(run).map((job) => `  ${job.id}  ${job.status}  session=${job.sessionId}  error=${job.error}`);
    return log(run, `\n[保存値] coaching/app/jobs/\n${lines.join('\n') || '  なし'}`);
  }
  const pattern = { day: /^\d{4}-\d{2}-\d{2}$/, week: /^\d{4}-W\d{2}$/ }[kind];
  if (!pattern?.test(id ?? '')) throw new CheckError(USAGE);
  const file = `coaching/${kind}s/${id}.json`;
  if (!existsSync(join(run.workspace, file))) throw new CheckError(`ファイルがありません: ${file}`);
  const stored = JSON.parse(readFileSync(join(run.workspace, file), 'utf8'));
  const value = (path?.split('.') ?? []).reduce((node, key) => node?.[key], stored);
  if (value === undefined) throw new CheckError(`項目がありません: ${file} ${path}`);
  log(run, `\n[保存値] ${file}${path ? ` ${path}` : ''}\n${JSON.stringify(value, null, 2)}`);
}

function cleanup(run) {
  if (existsSync(run.workspace)) {
    const real = readJobs(run).filter((job) => job.sessionId && !job.sessionId.startsWith('fake-'));
    cpSync(join(run.workspace, 'coaching'), join(run.evidence, 'coaching'), { recursive: true });
    rmSync(run.workspace, { recursive: true });
    log(run, `\ncleanup\n  作業場所を消しました\n  偽エンジン以外の session: ${real.length} 件`);
    if (real.length) throw new CheckError('偽エンジン以外の session があります');
  }
  const unchanged = repoStateHash() === readFileSync(run.baseline, 'utf8');
  log(run, `  リポジトリの coaching/ と profile.md: ${unchanged ? '変化なし' : '変化あり'}\n  証拠: ${readdirSync(run.evidence).map((name) => join(run.evidence, name)).join(' ')}`);
  if (!unchanged) throw new CheckError('実行中にリポジトリの coaching/ か profile.md が変わりました。この実行を証拠に使う前に原因を調べてください');
}

const [command, id, ...rest] = process.argv.slice(2);
try {
  if (command === 'launch') launch(process.argv.slice(3));
  else if (command === 'doctor') doctor(openRun(id));
  else if (command === 'relay') relay(openRun(id), rest);
  else if (command === 'read') read(openRun(id), rest);
  else if (command === 'cleanup') cleanup(openRun(id));
  else throw new CheckError(USAGE);
} catch (error) {
  if (!(error instanceof CheckError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}

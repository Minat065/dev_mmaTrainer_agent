import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createEngine } from './engine.js';
import { openRunStore } from './runs.js';
import { openSchedule } from './schedule.js';
import { createScheduler } from './scheduler.js';
import { createServer } from './server.js';
import { openWorkspace } from './workspace.js';

const APP_DIR = resolve(import.meta.dirname, '..');
const REPO_ROOT = resolve(APP_DIR, '..');

function exitWithUsage(message) {
  console.error(message);
  console.error('使い方: node src/main.js [--engine claude|fake] [--port 8787] [--host 127.0.0.1] [--workspace DIR]');
  process.exit(2);
}

const { values: options } = parseArgs({
  options: {
    engine: { type: 'string', default: 'claude' },
    port: { type: 'string', default: '8787' },
    host: { type: 'string', default: '127.0.0.1' },
    workspace: { type: 'string', default: REPO_ROOT },
  },
});
const workspaceRoot = resolve(options.workspace);

if (!['claude', 'fake'].includes(options.engine)) exitWithUsage(`--engine が正しくありません: ${options.engine}`);
if (options.engine === 'claude' && workspaceRoot !== REPO_ROOT) {
  exitWithUsage('--workspace は --engine fake とだけ使えます。スキルは常にこのリポジトリの coaching/ を読み書きします。');
}

const engine = createEngine(options.engine, { repoRoot: REPO_ROOT, fixturesDir: resolve(APP_DIR, 'fixtures') });
const store = openRunStore(workspaceRoot);
const schedule = openSchedule(workspaceRoot);
const scheduler = createScheduler({ store, engine, schedule });
const server = createServer({ store, engine, scheduler, workspace: openWorkspace(workspaceRoot), schedule });

// A second copy started on the same port fails here, before it can mark the first
// copy's running run as interrupted.
server.listen(Number(options.port), options.host, () => {
  store.failInterrupted();
  scheduler.start();
  console.log(`http://${options.host}:${server.address().port}/ （エンジン: ${engine.kind}）`);
});

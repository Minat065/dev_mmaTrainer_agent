import { parseArgs } from 'node:util';
import { COMMON_OPTIONS, openCommonOptions, UsageError } from './cli.js';
import { openRunStore } from './runs.js';
import { openSchedule } from './schedule.js';
import { createScheduler } from './scheduler.js';
import { createServer } from './server.js';
import { openWorkspace } from './workspace.js';

const { values: options } = parseArgs({
  options: {
    ...COMMON_OPTIONS,
    port: { type: 'string', default: '8787' },
    host: { type: 'string', default: '127.0.0.1' },
  },
});

function openOrExit() {
  try {
    return openCommonOptions(options);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(error.message);
    console.error('使い方: node src/main.js [--engine claude|fake] [--port 8787] [--host 127.0.0.1] [--workspace DIR]');
    process.exit(2);
  }
}

const { workspaceRoot, engine } = openOrExit();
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

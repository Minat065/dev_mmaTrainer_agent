import { resolve } from 'node:path';
import { createEngine } from './engine.js';

const APP_DIR = resolve(import.meta.dirname, '..');
const REPO_ROOT = resolve(APP_DIR, '..');

export class UsageError extends Error {}

/** The `parseArgs` options that the server and the relay command share. */
export const COMMON_OPTIONS = {
  engine: { type: 'string', default: 'claude' },
  workspace: { type: 'string', default: REPO_ROOT },
};

/** @param {{ engine: string, workspace: string }} options */
export function openCommonOptions({ engine, workspace }) {
  const workspaceRoot = resolve(workspace);
  if (!['claude', 'fake'].includes(engine)) throw new UsageError(`--engine が正しくありません: ${engine}`);
  if (engine === 'claude' && workspaceRoot !== REPO_ROOT) {
    throw new UsageError('--workspace は --engine fake とだけ使えます。スキルは常にこのリポジトリの coaching/ を読み書きします。');
  }
  return {
    workspaceRoot,
    engine: createEngine(engine, { repoRoot: REPO_ROOT, fixturesDir: resolve(APP_DIR, 'fixtures') }),
  };
}

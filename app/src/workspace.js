import { join } from 'node:path';
import { readText } from './json-file.js';

const READABLE = [
  /^(goal|program|baselines|strategy|corrections)\.md$/,
  /^weeks\/\d{4}-W\d{2}\.md$/,
  /^logs\/(checkin|training)\/\d{4}-\d{2}\.md$/,
];

/** The unfilled template line `状態: 下書き / 確定 / 修正済み / 保留` names no status, so ` /` ends the match. */
const STATUS_LINE = /^[\s*-]*状態[\s*]*[:：][\s*]*(下書き|修正済み|確定|保留)(?!\s*\/)/m;

export class PathNotAllowedError extends Error {}

/** Read-only view of `coaching/`. The skills own the content. */
export function openWorkspace(workspaceRoot) {
  /** Returns null when the file has not been written yet. */
  function read(path) {
    if (!READABLE.some((pattern) => pattern.test(path))) {
      throw new PathNotAllowedError('このファイルは表示できません');
    }
    return readText(join(workspaceRoot, 'coaching', path));
  }

  const readWeek = (weekId) => read(`weeks/${weekId}.md`);

  return {
    read,
    readWeek,
    /** @returns {'下書き' | '修正済み' | '確定' | '保留' | null} */
    weekStatus: (weekId) => readWeek(weekId)?.match(STATUS_LINE)?.[1] ?? null,
  };
}

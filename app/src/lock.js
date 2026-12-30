import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ConflictError } from './errors.js';
import { readText } from './json-file.js';

/**
 * A VM that is replaced mid-command starts a new pid space, so a pid alone cannot tell a dead
 * holder from an unrelated live process. Empty where the kernel does not expose a boot id.
 */
const BOOT_ID = readText('/proc/sys/kernel/random/boot_id')?.trim() ?? '';

/** @returns {{ pid: number, bootId: string }} */
function parseHolder(content) {
  const [pid, bootId = ''] = (content ?? '').trim().split(/\s+/);
  return { pid: Number(pid), bootId };
}

function tryCreate(file) {
  try {
    writeFileSync(file, `${process.pid} ${BOOT_ID}`, { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

/** A machine that dies can leave the file empty, so content that is not a pid has no live holder. */
function isAlive({ pid, bootId }) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (bootId && BOOT_ID && bootId !== BOOT_ID) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

/**
 * The file holds the pid and boot id of its holder. A lock whose holder is dead is taken over.
 * @returns {() => void} releases the lock
 */
export function acquireLock(file) {
  const holder = () => parseHolder(readText(file));
  const refuse = () => {
    throw new ConflictError(`別の中継コマンドが作業中です（pid ${holder().pid}）`);
  };
  mkdirSync(dirname(file), { recursive: true });
  if (!tryCreate(file)) {
    if (isAlive(holder())) refuse();
    rmSync(file, { force: true });
    if (!tryCreate(file)) refuse();
  }
  return () => rmSync(file, { force: true });
}

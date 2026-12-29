import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A workspace root that is removed after the test. Tests never touch the real `coaching/`. */
export function temporaryWorkspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'coaching-app-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

export function writeCoachingFile(root, path, content) {
  const file = join(root, 'coaching', path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** A clock that moves only when the test sets it. */
export function manualClock(iso) {
  let current = new Date(iso);
  const now = () => current;
  now.set = (next) => {
    current = new Date(next);
  };
  return now;
}

/** An engine whose turns end only when the test calls `finish`. */
export function heldEngine() {
  const turns = [];
  return {
    kind: 'fake',
    turns,
    run: (input) => new Promise((resolve) => turns.push({ input, finish: resolve })),
  };
}

export const success = (text, sessionId = 'session-1') => ({ sessionId, text, isError: false });
export const failure = (error) => ({ sessionId: null, text: '', isError: true, error });

export async function waitFor(condition, description) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const value = await condition();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${description}`);
}

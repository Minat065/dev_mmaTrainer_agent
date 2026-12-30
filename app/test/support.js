import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const APP_DIR = join(import.meta.dirname, '..');

/** A fixture under `app/fixtures/`, parsed when it is JSON. */
export function fixture(name) {
  const text = readFileSync(join(APP_DIR, 'fixtures', name), 'utf8');
  return name.endsWith('.json') ? JSON.parse(text) : text;
}

/** The stored form of a coach's week draft: app-owned fields added, nothing decided yet. */
export function storedWeek(draft = fixture('weekly.json')) {
  return {
    ...draft,
    list: { ...draft.list, heldOn: draft.list.heldOn ?? null, items: draft.list.items.map((item) => ({ ...item, bought: false })) },
    decisions: draft.decisions.map((d) => ({ ...d, state: '未決', answer: '', answeredAt: null })),
  };
}

export const emptyRecords = () => ({ morning: null, evening: null, strength: [], deviation: null });

/** A workspace root that is removed after the test. Tests never touch the real `coaching/`. */
export function temporaryWorkspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'coaching-app-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

export function writeCoachingFile(root, path, content) {
  const file = join(root, 'coaching', path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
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

/** An engine that answers every job with the same text (or the text `reply(input)` returns). */
export function scriptedEngine(reply) {
  const inputs = [];
  return {
    kind: 'fake',
    inputs,
    run: async (input) => {
      inputs.push(input);
      return success(typeof reply === 'function' ? reply(input) : reply);
    },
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

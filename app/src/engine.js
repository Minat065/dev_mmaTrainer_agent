import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * `kind` is the job kind. The Claude engine ignores it; the fake engine picks its fixture by it.
 * @typedef {{ prompt: string, kind: string }} EngineInput
 * @typedef {{ sessionId: string | null, text: string, isError: boolean, error?: string }} EngineResult
 * @typedef {{ kind: string, run: (input: EngineInput) => Promise<EngineResult> }} Engine
 */

/** The union of `allowed-tools` in the coaching-* skills, plus Skill itself. */
const ALLOWED_TOOLS = ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'WebSearch', 'WebFetch', 'Skill'];

/**
 * The skill command, the local time, and what the app knows and the skill cannot compute
 * (the morning gate). The space after the skill name stays when `args` is empty.
 * @param {{ skill: string, args: string }} command
 * @param {string[]} [context] one line each
 */
export function buildPrompt({ skill, args }, now, timeZone, context = []) {
  const clock = now.toLocaleString('ja-JP', { timeZone, dateStyle: 'full', timeStyle: 'short' });
  return [`/${skill} ${args}`, `現在時刻: ${clock}`, ...context].join('\n');
}

/** @returns {EngineResult} */
function fromSdkResult(message) {
  const text = message.subtype === 'success' ? message.result : '';
  if (!message.is_error && message.subtype === 'success') {
    return { sessionId: message.session_id, text, isError: false };
  }
  const error = text || message.errors?.join('\n') || message.subtype;
  return { sessionId: message.session_id, text: '', isError: true, error };
}

function claudeEngine({ repoRoot }) {
  return async ({ prompt }) => {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const messages = query({
      prompt,
      options: {
        cwd: repoRoot,
        settingSources: ['project'],
        permissionMode: 'dontAsk',
        allowedTools: ALLOWED_TOOLS,
      },
    });
    for await (const message of messages) {
      if (message.type === 'result') return fromSdkResult(message);
    }
    throw new Error('エンジンが結果を返さずに終了しました');
  };
}

/** One fixture per job kind: `<kind>.json` for a kind whose reply the app parses, else `<kind>.md`. */
function fakeEngine({ fixturesDir }) {
  return async ({ kind }) => {
    const asJson = join(fixturesDir, `${kind}.json`);
    const fixture = existsSync(asJson) ? asJson : join(fixturesDir, `${kind}.md`);
    return { sessionId: `fake-${randomUUID()}`, text: await readFile(fixture, 'utf8'), isError: false };
  };
}

const ENGINES = { claude: claudeEngine, fake: fakeEngine };

/**
 * `run` never rejects. A crash of the engine process becomes an `isError` result.
 * @param {'claude' | 'fake'} kind
 * @param {{ repoRoot: string, fixturesDir: string }} options
 * @returns {Engine}
 */
export function createEngine(kind, options) {
  const run = ENGINES[kind](options);
  return {
    kind,
    run: (input) =>
      run(input).catch((error) => ({ sessionId: null, text: '', isError: true, error: error.message })),
  };
}

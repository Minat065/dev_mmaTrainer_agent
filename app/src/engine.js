import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * @typedef {{ prompt: string, resume?: string }} EngineInput
 * @typedef {{ sessionId: string | null, text: string, isError: boolean, error?: string }} EngineResult
 * @typedef {{ kind: string, run: (input: EngineInput) => Promise<EngineResult> }} Engine
 */

/** The union of `allowed-tools` in the coaching-* skills, plus Skill itself. */
const ALLOWED_TOOLS = ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'WebSearch', 'WebFetch', 'Skill'];

/** The space after the skill name stays when `args` is empty, so only a space ever follows the name. */
export function buildPrompt({ skill, args }, now, timeZone) {
  const clock = now.toLocaleString('ja-JP', { timeZone, dateStyle: 'full', timeStyle: 'short' });
  return `/${skill} ${args}\n現在時刻: ${clock}`;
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
  return async ({ prompt, resume }) => {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const messages = query({
      prompt,
      options: {
        cwd: repoRoot,
        settingSources: ['project'],
        permissionMode: 'dontAsk',
        allowedTools: ALLOWED_TOOLS,
        resume,
      },
    });
    for await (const message of messages) {
      if (message.type === 'result') return fromSdkResult(message);
    }
    throw new Error('エンジンが結果を返さずに終了しました');
  };
}

function fakeEngine({ fixturesDir }) {
  return async ({ prompt, resume }) => {
    if (resume) return { sessionId: resume, text: '記録しました。', isError: false };
    const [, skill, args] = prompt.match(/^\/(\S+) (.*)/);
    const forArgs = join(fixturesDir, `${skill}.${args}.md`);
    const fixture = existsSync(forArgs) ? forArgs : join(fixturesDir, `${skill}.md`);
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

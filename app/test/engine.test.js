import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildPrompt, createEngine } from '../src/engine.js';
import { JOB_KINDS } from '../src/jobs.js';
import { APP_DIR } from './support.js';

const fixturesDir = join(APP_DIR, 'fixtures');
const NOW = new Date('2026-12-28T21:30:00Z');

test('the prompt is the skill command, one line with the local time, and the context lines', () => {
  const prompt = buildPrompt({ skill: 'coaching-daily-plan', args: '朝 2026-12-29' }, NOW, 'Asia/Tokyo', ['朝の記録: なし']);
  assert.equal(prompt, '/coaching-daily-plan 朝 2026-12-29\n現在時刻: 2026年12月29日火曜日 6:30\n朝の記録: なし');
});

test('a skill without arguments still has a space after its name', () => {
  const prompt = buildPrompt({ skill: 'coaching-research-loop', args: '' }, NOW, 'Asia/Tokyo');
  assert.ok(prompt.startsWith('/coaching-research-loop \n'));
});

test('the fake engine has a reply for every job kind, JSON where the app parses the reply', async () => {
  const engine = createEngine('fake', { fixturesDir });
  for (const kind of JOB_KINDS) {
    const result = await engine.run({ prompt: '/x ', kind });
    assert.equal(result.isError, false, kind);
    assert.ok(result.text.includes('見本の返答です') || result.text.startsWith('{'), kind);
  }
  assert.doesNotThrow(() => JSON.parse(readFileSync(join(fixturesDir, 'plan.json'), 'utf8')));
});

test('a crash inside the engine becomes an error result', async () => {
  const engine = createEngine('fake', { fixturesDir: '/nonexistent' });
  const result = await engine.run({ prompt: '/some-skill \n現在時刻: ', kind: 'plan' });
  assert.equal(result.isError, true);
  assert.match(result.error, /ENOENT/);
});

test('fixtures hold blanks, not an athlete\'s values: no body weight, heart rate, or named exercise', () => {
  for (const file of readdirSync(fixturesDir).filter((name) => !name.endsWith('README.md'))) {
    const text = readFileSync(join(fixturesDir, file), 'utf8');
    assert.doesNotMatch(text, /[0-9０-９]\s*(キロ|回|分|時|拍|bpm|%)/i, file);
    assert.doesNotMatch(text, /(体重|心拍|restingHr|sleepHours)\D{0,4}[0-9]{2,}/, file);
    assert.doesNotMatch(text, /スクワット|ベンチ|デッドリフト|ランチ|エプリー/, file);
  }
});

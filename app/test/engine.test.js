import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildPrompt, createEngine } from '../src/engine.js';
import { DEFAULT_SCHEDULE } from '../src/schedule.js';

const fixturesDir = join(import.meta.dirname, '..', 'fixtures');
const NOW = new Date('2026-12-28T21:30:00Z');

test('the prompt is the skill command plus one line with the local time', () => {
  const prompt = buildPrompt({ skill: 'coaching-daily-plan', args: '朝' }, NOW, 'Asia/Tokyo');
  assert.equal(prompt, '/coaching-daily-plan 朝\n現在時刻: 2026年12月29日火曜日 6:30');
});

test('a skill without arguments still has a space after its name', () => {
  const prompt = buildPrompt({ skill: 'coaching-weekly-consultation', args: '' }, NOW, 'Asia/Tokyo');
  assert.ok(prompt.startsWith('/coaching-weekly-consultation \n'));
});

test('the fake engine has a post for every slot', async () => {
  const engine = createEngine('fake', { fixturesDir });
  for (const [name, slot] of Object.entries(DEFAULT_SCHEDULE.slots)) {
    const result = await engine.run({ prompt: buildPrompt(slot, NOW, 'UTC') });
    assert.equal(result.isError, false, name);
    assert.ok(result.text.includes('見本の返答です'), name);
  }
});

test('the fake engine tells morning from evening', async () => {
  const engine = createEngine('fake', { fixturesDir });
  const { morning, evening } = DEFAULT_SCHEDULE.slots;
  assert.match((await engine.run({ prompt: buildPrompt(morning, NOW, 'UTC') })).text, /朝の問診/);
  assert.match((await engine.run({ prompt: buildPrompt(evening, NOW, 'UTC') })).text, /夕の問診/);
});

test('a resumed turn keeps its session, and a new turn starts another', async () => {
  const engine = createEngine('fake', { fixturesDir });
  const prompt = buildPrompt(DEFAULT_SCHEDULE.slots.morning, NOW, 'UTC');
  const first = await engine.run({ prompt });
  const second = await engine.run({ prompt: '返事', resume: first.sessionId });
  assert.deepEqual(second, { sessionId: first.sessionId, text: '記録しました。', isError: false });
  assert.notEqual((await engine.run({ prompt })).sessionId, first.sessionId);
});

test('a crash inside the engine becomes an error result', async () => {
  const engine = createEngine('fake', { fixturesDir: '/nonexistent' });
  const result = await engine.run({ prompt: '/some-skill \n現在時刻: ' });
  assert.equal(result.isError, true);
  assert.match(result.error, /ENOENT/);
});

test('fixtures hold blanks, not values: no digit is next to a unit', () => {
  const files = [
    'coaching-daily-plan.md',
    'coaching-daily-plan.夕.md',
    'coaching-weekly-consultation.md',
    'coaching-research-loop.md',
    'coaching-strength-prescription.md',
  ];
  for (const file of files) {
    const text = readFileSync(join(fixturesDir, file), 'utf8');
    assert.doesNotMatch(text, /[0-9０-９]\s*(kg|キロ|g|ml|L|回|分|時|拍|bpm|%)/i, file);
    assert.doesNotMatch(text, /[0-9]{2}/, file);
  }
});

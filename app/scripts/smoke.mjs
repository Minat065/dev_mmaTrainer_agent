// Drives the relay commands with the fake engine in a temporary workspace, the way the relay
// agent does from cron: a morning tick, the athlete's records and decisions, the coach's
// follow-ups. Prints what the operator would see and exits 1 on any mismatch.
// Usage: npm run smoke
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const APP_DIR = resolve(import.meta.dirname, '..');
const root = mkdtempSync(join(tmpdir(), 'coaching-smoke-'));
const DATE = '2026-01-15';
const WEEK = '2026-W03';

mkdirSync(join(root, 'coaching', 'app'), { recursive: true });
writeFileSync(join(root, 'coaching', 'app', 'schedule.json'), JSON.stringify({ timezone: 'UTC' }));
writeFileSync(join(root, 'profile.md'), '# 選手プロファイル\n- 安静時心拍の通常帯（朝、起床直後。未測定なら「未測定」）: 50-60\n');

/** The command's clock is the wall clock, so the smoke test picks the jobs by hand with `start`. */
function relay(args, input) {
  const result = spawnSync(process.execPath, ['src/relay.js', ...args, '--engine', 'fake', '--workspace', root], { cwd: APP_DIR, encoding: 'utf8', input });
  console.log(`\n$ relay ${args.join(' ')}${input ? ' <<< JSON' : ''}  (exit ${result.status})\n${result.stdout}${result.stderr}`);
  return result;
}

try {
  const plan = relay(['start', 'plan', DATE]);
  assert.equal(plan.status, 0);
  assert.match(plan.stdout, /^今日 1\/15（木）  ゲート: 未判定（朝の記録で確定）$/m);
  assert.match(plan.stdout, /^18:30 練習  〔種目 A〕 3×5 60kg \/ 〔種目 B〕 未測定（最初のセットで測定）$/m);

  const high = relay(['record', DATE, 'morning', '-'], JSON.stringify({ sleepHours: 7, weightKg: 70, restingHr: 80, condition: '問題なし', symptomTrend: null, confirmedTraining: '予定どおり' }));
  assert.equal(high.status, 0);
  assert.match(high.stdout, /^ゲート: 不通過（安静時心拍が通常帯の外）$/m);
  assert.match(high.stdout, /^縮小の組み直しを積みました: 2026-01-15-reduce$/m);

  const reduced = relay(['tick']);
  assert.equal(reduced.status, 0);
  assert.match(reduced.stdout, /^今日 1\/15（木）  ゲート: 縮小（〔ゲートの理由〕）$/m);
  assert.match(reduced.stdout, /^縮小の 3 点  コスト: 〔コスト〕 \/ 代替案: 〔代替案〕 \/ 復帰: 〔復帰基準と期限〕$/m);

  const malformed = relay(['record', DATE, 'morning', JSON.stringify({ condition: '症状あり' })]);
  assert.equal(malformed.status, 2);
  assert.match(malformed.stderr, /朝の記録の形が正しくありません/);

  const evening = relay(['record', DATE, 'evening', JSON.stringify({ done: ['meal-1', 'training-1'], notDone: [], food: '献立どおり', fatigue: '普通', bedtime: '22:30' })]);
  assert.equal(evening.status, 0);
  assert.match(evening.stdout, /^コーチの処理を積みました: 2026-01-15-evening$/m);
  assert.match(evening.stdout, /朝の記録: 済   夕の記録: 済/);

  const weekly = relay(['start', 'weekly', WEEK]);
  assert.equal(weekly.status, 0);
  assert.match(weekly.stdout, /^完了: 2026-01-15-evening$/m, 'the queued evening job runs first');
  assert.match(weekly.stdout, /^今週 2026-W03  調達リスト: 下書き$/m);
  assert.match(weekly.stdout, /^ {2}list {2}この調達リストでよいか$/m);

  const change = relay(['decide', WEEK, 'list', 'change', '〔品目〕を〔数量〕に']);
  assert.equal(change.status, 0);
  assert.match(change.stdout, /^変更の反映を積みました: 2026-W03-weekly-revise$/m);

  const revised = relay(['tick']);
  assert.equal(revised.status, 0);
  assert.match(revised.stdout, /^今週 2026-W03  調達リスト: 修正済み$/m);

  const agree = relay(['decide', WEEK, 'list', 'agree']);
  assert.equal(agree.status, 0);
  assert.match(agree.stdout, /調達リスト: 確定/);

  const status = relay(['status']);
  assert.equal(status.status, 0);
  assert.match(status.stdout, /^待ちのジョブ {5}なし$/m);
  assert.doesNotMatch(status.stdout, /〔品目〕/);

  const day = JSON.parse(readFileSync(join(root, 'coaching', 'days', `${DATE}.json`), 'utf8'));
  assert.equal(day.plan.gate.state, '縮小');
  assert.equal(day.records.morning.restingHr, 80);
  assert.equal(day.records.evening.fatigue, '普通');
  const week = JSON.parse(readFileSync(join(root, 'coaching', 'weeks', `${WEEK}.json`), 'utf8'));
  assert.equal(week.list.status, '確定');

  console.log('\nOK: 偽エンジンで、計画、記録、縮小、夕の処理、週の下書き、変更要求、同意の一連の流れが通りました');
} finally {
  rmSync(root, { recursive: true, force: true });
}

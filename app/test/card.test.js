import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCard, formatWeekCard, shortDate } from '../src/card.js';
import { emptyRecords, fixture, storedWeek } from './support.js';

const plan = () => fixture('plan.json');

test('shortDate', () => {
  assert.equal(shortDate('2026-01-15'), '1/15（木）');
  assert.equal(shortDate('2026-03-01'), '3/1（日）');
});

test('the card shows the day in time order, the gate, the records, and the pending decisions, and nothing internal', () => {
  const card = formatCard({ date: '2026-01-15', plan: plan(), records: emptyRecords() }, { pendingDecisions: [{ question: 'この調達リストでよいか' }] });
  const lines = card.split('\n');
  assert.equal(lines[0], '今日 1/15（木）  ゲート: 未判定（朝の記録で確定）');
  assert.equal(lines[1], '06:00 起床');
  assert.equal(lines[2], '06:30 食事  〔品目〕 〔量〕');
  assert.equal(lines[3], '12:30 食事  〔品目〕 〔量〕 ※在庫');
  assert.equal(lines[4], '18:30 練習  〔種目 A〕 3×5 60kg / 〔種目 B〕 未測定（最初のセットで測定）');
  assert.equal(lines[6], '      水分  〔量〕');
  assert.equal(lines.at(-1), '朝の記録: 未   夕の記録: 未   決めること: 1 件（この調達リストでよいか）');
  assert.ok(lines.length <= 10, `${lines.length} 行`);
  for (const word of ['スキル', '実行', 'スロット', 'エンジン', '週ファイル', '組んだ元']) assert.doesNotMatch(card, new RegExp(word));
});

test('a reduced plan shows its reason and three points; a plan from last week says so', () => {
  const reduced = plan();
  reduced.gate = { state: '縮小', reason: '安静時心拍が通常帯の外' };
  reduced.reduction = { cost: '〔コスト〕', alternative: '〔代替案〕', returnCriteria: '〔復帰基準〕' };
  reduced.basis.fromLastConfirmed = true;
  const card = formatCard({ date: '2026-01-15', plan: reduced, records: { ...emptyRecords(), morning: {} } });
  assert.match(card, /^今日 1\/15（木）  ゲート: 縮小（安静時心拍が通常帯の外）$/m);
  assert.match(card, /^先週の確定した献立で組んだ$/m);
  assert.match(card, /^縮小の 3 点  コスト: 〔コスト〕 \/ 代替案: 〔代替案〕 \/ 復帰: 〔復帰基準〕$/m);
  assert.match(card, /朝の記録: 済   夕の記録: 未   決めること: なし$/);
});

test('without a plan the card says so and names the failure when there is one', () => {
  const day = { date: '2026-01-15', plan: null, records: emptyRecords() };
  assert.match(formatCard(day), /今日の指示が届いていません。理由: 予定の時刻がまだ来ていない、または見送られた/);
  assert.match(formatCard(day, { failure: '再起動で中断' }), /理由: 再起動で中断/);
});

test('a failed morning gate is announced on the card until the reduced plan arrives', () => {
  const gate = { state: '不通過', heartRate: '帯の外', symptoms: '症状なし', reasons: ['安静時心拍が通常帯の外'] };
  const card = formatCard({ date: '2026-01-15', plan: plan(), records: { ...emptyRecords(), morning: {} } }, { gate });
  assert.match(card, /朝の記録の判定: 不通過（安静時心拍が通常帯の外）。縮小の組み直しを待っています/);
});

test('the week card shows the list with its status and marks, the menu, and each pending decision with its id', () => {
  const week = storedWeek();
  week.list.items[0].bought = true;
  week.decisions[1].state = '同意';
  const lines = formatWeekCard(week).split('\n');
  assert.equal(lines[0], '今週 2026-W03  調達リスト: 下書き');
  assert.equal(lines[1], '  ☑ 主食    〔品目〕 〔数量〕');
  assert.equal(lines[2], '  ☐ たんぱく源 〔品目〕 〔数量〕');
  assert.match(lines[6], /^献立  月: 〔品目と量〕 \/ 火: 〔品目と量〕 \/ 水: 提供あり \/ /);
  assert.equal(lines[7], '決めること 1 件');
  assert.equal(lines[8], '  list  この調達リストでよいか');
  assert.equal(lines.length, 9);

  const held = { ...week, list: { ...week.list, status: '保留', heldOn: '2026-01-10' } };
  assert.match(formatWeekCard(held), /^今週 2026-W03  調達リスト: 保留（2026-01-10）$/m);
  assert.match(formatWeekCard({ ...week, decisions: [] }), /決めること: なし$/);
});

/**
 * The fixed-format card the relay agent pastes into the operator's chat. docs/DOMAIN.md 7.1.
 * Ten lines or so, the athlete's words only, no coach internals.
 */

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

/** @param {string} date `YYYY-MM-DD` */
export function shortDate(date) {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEKDAYS[d.getUTCDay()]}）`;
}

const formatSet = (s) => (s.unmeasured ? `${s.exercise} 未測定（最初のセットで測定）` : `${s.exercise} ${s.sets}×${s.reps} ${s.weightKg}kg`);

function formatItem(item) {
  const time = (item.time || '').padEnd(5);
  switch (item.kind) {
    case '食事':
      return `${time} 食事  ${item.text} ${item.amount}${item.fromStock ? ' ※在庫' : ''}`;
    case '練習':
      return `${time} 練習  ${item.sets.map(formatSet).join(' / ')}`;
    case '水分':
      return `${time} 水分  ${item.amount}`;
    default:
      return `${time} ${item.kind}`;
  }
}

function gateLabel(plan) {
  switch (plan.gate.state) {
    case '未判定':
      return '未判定（朝の記録で確定）';
    case '縮小':
      return `縮小（${plan.gate.reason || '理由なし'}）`;
    default:
      return '通過';
  }
}

/**
 * @param {import('./days.js').Day} day
 * @param {{ pendingDecisions: { question: string }[], failure?: string | null, gate?: import('./gate.js').GateResult | null }} context
 */
export function formatCard(day, { pendingDecisions = [], failure = null, gate = null } = {}) {
  const lines = [];
  const { plan, records } = day;
  if (!plan) {
    lines.push(`今日 ${shortDate(day.date)}`);
    lines.push(`今日の指示が届いていません。理由: ${failure ?? '予定の時刻がまだ来ていない、または見送られた'}`);
  } else {
    lines.push(`今日 ${shortDate(day.date)}  ゲート: ${gateLabel(plan)}`);
    if (plan.basis.fromLastConfirmed) lines.push('先週の確定した献立で組んだ');
    if (plan.gate.state === '縮小' && plan.reduction) {
      lines.push(`縮小の 3 点  コスト: ${plan.reduction.cost} / 代替案: ${plan.reduction.alternative} / 復帰: ${plan.reduction.returnCriteria}`);
    }
    for (const item of plan.items) lines.push(formatItem(item));
  }
  if (gate && gate.state === '不通過') lines.push(`朝の記録の判定: 不通過（${gate.reasons.join('。')}）。縮小の組み直しを待っています`);
  const pending = pendingDecisions.length ? `${pendingDecisions.length} 件（${pendingDecisions.map((d) => d.question).join('、')}）` : 'なし';
  lines.push(`朝の記録: ${records.morning ? '済' : '未'}   夕の記録: ${records.evening ? '済' : '未'}   決めること: ${pending}`);
  return lines.join('\n');
}

const listStatus = (list) => (list.status === '保留' ? `保留（${list.heldOn}）` : list.status);

/**
 * The week as the athlete acts on it: the list to shop from, the menu, and what to decide,
 * each decision with the id that `decide` takes. docs/DOMAIN.md 6.2 「今週」.
 */
export function formatWeekCard(week) {
  const lines = [`今週 ${week.week}  調達リスト: ${listStatus(week.list)}`];
  for (const item of week.list.items) lines.push(`  ${item.bought ? '☑' : '☐'} ${item.group.padEnd(5)} ${item.item} ${item.quantity}`);
  lines.push(`献立  ${week.menu.map((m) => `${m.day}: ${m.provided ? '提供あり' : m.text}`).join(' / ')}`);
  const pending = week.decisions.filter((d) => d.state === '未決');
  lines.push(pending.length ? `決めること ${pending.length} 件` : '決めること: なし');
  for (const d of pending) lines.push(`  ${d.id}  ${d.question}${d.detail ? `（${Object.values(d.detail).join(' / ')}）` : ''}`);
  return lines.join('\n');
}

export const formatLine = (label, value) => `${label.padEnd(10)} ${value}`;

export const formatRun = (run) =>
  `${run.id}  ${run.status.padEnd(7)}  投稿 ${run.messages.length}${run.error ? `  理由: ${run.error}` : ''}`;

const formatSlot = ([name, slot]) => `${name}=${slot.weekday !== undefined ? `${slot.weekday}/` : ''}${slot.time}`;

/**
 * Never includes conversation text: `npm run check` prints this, and its output may land in
 * a chat with a third party.
 * @param {ReturnType<typeof import('./state.js').buildState>} state
 */
export function formatState({ now, today, engine, schedule, week, open, runs }) {
  const enabledSlots = Object.entries(schedule.slots).filter(([, slot]) => slot.enabled);
  const newestFirst = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [
    formatLine('サーバ時刻', `${now} (today=${today})`),
    formatLine('エンジン', `${engine.kind}${engine.busy ? '（作業中）' : ''}`),
    formatLine('予定', `${schedule.timezone}; ${enabledSlots.map(formatSlot).join(' ')}`),
    formatLine('通知先', schedule.notify?.url ? '設定あり' : 'なし'),
    formatLine('今週', `${week.id} ${week.exists ? week.status ?? '記入あり' : '未記入'}`),
    formatLine('開いている会話', open ? formatRun(open) : 'なし'),
    `直近の実行 (${runs.length})`,
    ...newestFirst.map((run) => `  ${formatRun(run)}`),
  ].join('\n');
}

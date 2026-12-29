// Reads a running app from any machine that can reach it (the operator's laptop, a phone's
// Tailscale peer, or an agent's VM) and prints what the settings screen shows: engine,
// schedule, the open conversation, and recent runs with their failure reasons.
// Conversation text is never printed; this output may land in a chat with a third party.
// Usage: npm run check -- https://<host>.<tailnet>.ts.net   (default http://127.0.0.1:8787)
const base = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/$/, '');

let response;
try {
  response = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(10_000) });
} catch (error) {
  console.error(`到達できません: ${base} (${error.cause?.code ?? error.name})`);
  process.exit(1);
}
if (!response.ok) {
  console.error(`GET /api/state -> ${response.status}`);
  process.exit(1);
}
const state = await response.json();

const line = (label, value) => console.log(`${label.padEnd(10)} ${value}`);
const summary = (run) =>
  `${run.id}  ${run.status.padEnd(7)}  投稿 ${run.messages.length}${run.error ? `  理由: ${run.error}` : ''}`;

line('到達先', base);
line('サーバ時刻', `${state.now} (today=${state.today})`);
line('エンジン', `${state.engine.kind}${state.engine.busy ? '（作業中）' : ''}`);
const { slots, timezone, notify } = state.schedule;
line('予定', `${timezone}; ${Object.entries(slots)
  .filter(([, slot]) => slot.enabled)
  .map(([name, slot]) => `${name}=${slot.weekday !== undefined ? `${slot.weekday}/` : ''}${slot.time}`)
  .join(' ')}`);
line('通知先', notify?.url ? '設定あり' : 'なし');
line('今週', `${state.week.id} ${state.week.exists ? state.week.status ?? '記入あり' : '未記入'}`);
line('開いている会話', state.open ? summary(state.open) : 'なし');
console.log(`直近の実行 (${state.runs.length})`);
for (const run of [...state.runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
  console.log(`  ${summary(run)}`);
}

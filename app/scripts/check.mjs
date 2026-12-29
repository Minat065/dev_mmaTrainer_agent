// Reads a running app from any machine that can reach it (the operator's laptop, a phone's
// Tailscale peer, or an agent's VM) and prints what the settings screen shows: engine,
// schedule, the open conversation, and recent runs with their failure reasons.
// Conversation text is never printed; this output may land in a chat with a third party.
// Usage: npm run check -- https://<host>.<tailnet>.ts.net   (default http://127.0.0.1:8787)
import { formatLine, formatState } from '../src/report.js';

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
console.log(formatLine('到達先', base));
console.log(formatState(await response.json()));

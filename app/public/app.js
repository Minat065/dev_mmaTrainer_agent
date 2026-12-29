import { marked } from '/vendor/marked.js';

const SLOT_LABELS = {
  research: 'エージェントの作業',
  morning: '朝の計画',
  evening: '夕の記録',
  weekly: '今週の相談',
  strength: '筋力ログ',
};
const STATUS_LABELS = {
  queued: '順番待ち',
  running: '作業中',
  open: '返事待ち',
  closed: '終了',
  failed: '失敗',
};
const ENGINE_LABELS = {
  claude: '実エンジン',
  fake: '見本のエンジン（決まった返答だけを返す）',
};
const SCHEDULED_SLOTS = ['research', 'morning', 'evening', 'weekly'];
const WEEKDAYS = ['日曜', '月曜', '火曜', '水曜', '木曜', '金曜', '土曜'];
const RECORDS = [
  { label: '問診記録', path: (month) => `logs/checkin/${month}.md`, monthly: true },
  { label: '筋力ログ', path: (month) => `logs/training/${month}.md`, monthly: true },
  { label: 'ベースライン', path: () => 'baselines.md' },
  { label: '目標', path: () => 'goal.md' },
  { label: 'プログラム', path: () => 'program.md' },
  { label: '戦略', path: () => 'strategy.md' },
  { label: '訂正', path: () => 'corrections.md' },
];
const RECORD_MONTHS = 12;

const $ = (id) => document.getElementById(id);

/** Children may be nodes, strings, or falsy values, which are skipped. */
function el(tag, properties, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children.filter(Boolean));
  return node;
}

const escapeHtml = (text) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Raw HTML in a post is shown as text. */
marked.use({ renderer: { html: ({ text }) => escapeHtml(text) } });

const markdown = (text) => el('div', { className: 'markdown', innerHTML: marked.parse(text) });

const clockTime = (iso) => new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (date) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' });

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function api(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: body && { 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new ApiError(response.status, (await response.json()).error);
  return response;
}

function notice(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

/** Runs an athlete's action and reports a failure in place of the previous notice. */
function act(action) {
  notice('');
  return reportFailure(action);
}

async function reportFailure(action) {
  try {
    await action();
    return true;
  } catch (error) {
    notice(error instanceof ApiError ? error.message : 'サーバに接続できません');
    return false;
  }
}

let state;

// Today

const isLive = (run) => ['queued', 'running', 'open'].includes(run.status);
const isConversation = (run) => run.slot !== 'research';

function renderMessage({ at, from, text }) {
  const time = el('time', { dateTime: at, textContent: clockTime(at) });
  return from === 'agent'
    ? el('article', { className: 'post' }, markdown(text), time)
    : el('div', { className: 'answer' }, el('p', { textContent: text }), time);
}

function renderConversation(run, expanded) {
  const close = el('button', { type: 'button', className: 'quiet', textContent: 'この会話を閉じる' });
  close.addEventListener('click', () => act(() => api('POST', `/api/runs/${run.id}/close`)));
  const summary = el(
    'summary',
    {},
    el('span', { className: 'run-title', textContent: SLOT_LABELS[run.slot] }),
    el('time', { dateTime: run.createdAt, textContent: clockTime(run.createdAt) }),
    el('span', { className: `badge ${run.status}`, textContent: STATUS_LABELS[run.status] }),
  );
  return el(
    'details',
    { className: 'run', open: expanded },
    summary,
    ...run.messages.map(renderMessage),
    run.status === 'running' && el('p', { className: 'working', textContent: 'エージェントが作業中' }),
    run.status === 'failed' &&
      el('p', { className: 'failure', textContent: `届けられませんでした。理由: ${run.error}` }),
    run.status === 'open' && close,
  );
}

function renderBackgroundWork(run) {
  return el(
    'p',
    { className: 'background-work' },
    `${SLOT_LABELS[run.slot]}: 知識の取り込み `,
    el('span', { className: `badge ${run.status}`, textContent: STATUS_LABELS[run.status] }),
  );
}

/**
 * An unchanged run keeps its element, so a server event does not fold a conversation
 * that the athlete has unfolded.
 * @type {Map<string, { key: string, element: HTMLElement }>}
 */
const renderedRuns = new Map();
let lastMessageKey;

function renderToday() {
  const visible = state.runs.filter((run) => run.date === state.today || isLive(run));
  const latest = visible.filter(isConversation).at(-1);

  const elements = visible.map((run) => {
    const expanded = run === latest || run.status === 'open';
    const key = `${run.updatedAt} ${expanded}`;
    const rendered = renderedRuns.get(run.id);
    if (rendered?.key === key) return rendered.element;
    const element = isConversation(run) ? renderConversation(run, expanded) : renderBackgroundWork(run);
    renderedRuns.set(run.id, { key, element });
    return element;
  });
  if (!latest) {
    elements.push(el('p', { className: 'empty', textContent: '今日はまだ届いていません。予定の時刻に届きます。' }));
  }
  $('conversation').replaceChildren(...elements);

  const messageKey = latest && `${latest.id} ${latest.messages.length}`;
  if (messageKey !== lastMessageKey && latest?.messages.length > 1) {
    const messages = renderedRuns.get(latest.id).element.querySelectorAll('.post, .answer');
    messages[messages.length - 1].scrollIntoView({ block: 'start' });
  }
  lastMessageKey = messageKey;
}

function renderReply() {
  const { busy } = state.engine;
  const waiting = busy && state.runs.some((run) => run.status === 'running' && isConversation(run));
  $('reply').hidden = currentTab() !== 'today' || !(state.open || waiting);
  if ($('reply').hidden) return;
  $('reply-text').disabled = busy;
  $('reply').querySelector('button').disabled = busy;
  $('reply-label').textContent = busy ? 'エージェントが作業中' : `${SLOT_LABELS[state.open.slot]}への返事`;
}

$('reply').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('reply-text').value;
  if (!text.trim()) return;
  const sent = await act(() => api('POST', `/api/runs/${state.open.id}/reply`, { text }));
  if (sent) $('reply-text').value = '';
});

$('reply-text').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) $('reply').requestSubmit();
});

for (const button of document.querySelectorAll('[data-start]')) {
  button.addEventListener('click', async () => {
    const started = await act(() => api('POST', '/api/runs', { slot: button.dataset.start }));
    if (started) location.hash = 'today';
  });
}

// Files under coaching/

async function showFile(container, path, emptyText) {
  try {
    const response = await api('GET', path);
    container.replaceChildren(el('article', { className: 'post' }, markdown(await response.text())));
  } catch (error) {
    if (error.status !== 404) throw error;
    container.replaceChildren(el('p', { className: 'empty', textContent: emptyText }));
  }
}

async function renderWeek() {
  const { id, status } = state.week;
  $('week-label').textContent = `今週（${id}）`;
  $('week-status').hidden = !status;
  $('week-status').textContent = status && `調達リスト: ${status}`;
  $('week-status').dataset.status = status;
  await showFile(
    $('week-file'),
    `/api/workspace/weeks/${id}`,
    '今週の献立と調達リストはまだありません。週次相談で決めると、ここに出ます。',
  );
}

let selectedRecord = RECORDS[0];

async function renderRecords() {
  $('record-list').replaceChildren(
    ...RECORDS.map((record) => {
      const button = el('button', { type: 'button', textContent: record.label });
      button.setAttribute('aria-pressed', record === selectedRecord);
      button.addEventListener('click', () => {
        selectedRecord = record;
        void act(renderRecords);
      });
      return button;
    }),
  );
  $('record-month-field').hidden = !selectedRecord.monthly;
  const path = selectedRecord.path($('record-month').value);
  await showFile(
    $('record-file'),
    `/api/workspace/files?path=${encodeURIComponent(path)}`,
    `${selectedRecord.label}はまだ記入されていません。`,
  );
}

function fillMonths(today) {
  const [year, month] = today.split('-').map(Number);
  const options = Array.from({ length: RECORD_MONTHS }, (_, monthsAgo) => {
    const value = new Date(Date.UTC(year, month - 1 - monthsAgo, 1)).toISOString().slice(0, 7);
    return el('option', { value, textContent: value.replace('-', '年').concat('月') });
  });
  $('record-month').replaceChildren(...options);
}
$('record-month').addEventListener('change', () => act(renderRecords));

// Settings

function renderSlotSettings(slot) {
  const { enabled, time, weekday } = state.schedule.slots[slot];
  const label = slot === 'research' ? '知識の取り込み' : SLOT_LABELS[slot];
  const weekdays = el(
    'select',
    { name: 'weekday', ariaLabel: `${label}の曜日` },
    ...WEEKDAYS.map((name, value) => el('option', { value, textContent: name, selected: value === weekday })),
  );
  const row = el(
    'div',
    { className: 'slot' },
    el(
      'label',
      { className: 'toggle' },
      el('input', { type: 'checkbox', name: 'enabled', checked: enabled }),
      el('span', { textContent: label }),
    ),
    weekday !== undefined && weekdays,
    el('input', { type: 'time', name: 'time', value: time, required: true, ariaLabel: `${label}の時刻` }),
  );
  row.dataset.slot = slot;
  return row;
}

/** Fills the form from the server. Call it on entry, not on every event, to keep unsaved input. */
function fillSettings() {
  $('settings-slots').replaceChildren(...SCHEDULED_SLOTS.map(renderSlotSettings));
  $('notify-url').value = state.schedule.notify?.url ?? '';
}

function readSettings() {
  const slots = {};
  for (const row of $('settings-slots').children) {
    const field = (name) => row.querySelector(`[name=${name}]`);
    slots[row.dataset.slot] = {
      enabled: field('enabled').checked,
      time: field('time').value,
      ...(field('weekday') && { weekday: Number(field('weekday').value) }),
    };
  }
  const url = $('notify-url').value.trim();
  return { slots, notify: url ? { url } : null };
}

$('settings').addEventListener('submit', async (event) => {
  event.preventDefault();
  const saved = await act(() => api('PUT', '/api/schedule', readSettings()));
  if (saved) notice('予定を保存しました');
});

function renderHistory() {
  const { kind, busy } = state.engine;
  $('engine').textContent = `${ENGINE_LABELS[kind]}。${busy ? '作業中' : '待機中'}`;
  $('history').replaceChildren(
    ...state.runs.toReversed().map((run) =>
      el(
        'li',
        {},
        el('span', { textContent: `${dayLabel(run.date)} ${clockTime(run.createdAt)}` }),
        el('span', { textContent: SLOT_LABELS[run.slot] }),
        el('span', { className: `badge ${run.status}`, textContent: STATUS_LABELS[run.status] }),
        run.error && el('p', { className: 'failure', textContent: run.error }),
      ),
    ),
  );
}

// Tabs

const TABS = {
  today: { enter() {}, update: renderToday },
  week: { enter() {}, update: renderWeek },
  records: { enter: () => fillMonths(state.today), update: renderRecords },
  settings: { enter: fillSettings, update: renderHistory },
};

const currentTab = () => (Object.hasOwn(TABS, location.hash.slice(1)) ? location.hash.slice(1) : 'today');

function render() {
  const { busy } = state.engine;
  $('today-label').textContent = dayLabel(state.today);
  $('activity').textContent = busy ? 'エージェントが作業中' : '';
  for (const button of document.querySelectorAll('[data-start]')) button.disabled = busy;
  renderReply();
  void reportFailure(async () => TABS[currentTab()].update());
}

function enterTab() {
  const tab = currentTab();
  for (const name of Object.keys(TABS)) {
    $(`tab-${name}`).hidden = name !== tab;
    document.querySelector(`.tabs [href="#${name}"]`).ariaCurrent = name === tab ? 'page' : null;
  }
  TABS[tab].enter();
  $('scroll').scrollTop = 0;
  render();
}

/** The server sends the state on every connection, so the first event also starts the page. */
const events = new EventSource('/api/events');
events.addEventListener('state', (event) => {
  const starting = !state;
  state = JSON.parse(event.data);
  if (!starting) return render();
  enterTab();
  window.addEventListener('hashchange', enterTab);
});
events.addEventListener('error', () => notice('サーバに接続できません。再接続しています'));
events.addEventListener('open', () => notice(''));

/** The day changes without a server event, so a page that comes back into view asks again. */
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !state) return;
  void reportFailure(async () => {
    state = await (await api('GET', '/api/state')).json();
    render();
  });
});

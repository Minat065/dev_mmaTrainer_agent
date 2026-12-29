import { join } from 'node:path';
import { assertContract, WEEK_ID } from './contracts.js';
import { readJson, writeJson } from './json-file.js';

/**
 * The athlete-facing part of a week, `coaching/weeks/YYYY-Www.json`. docs/DOMAIN.md 5.2.
 * The coach writes menu, list items, and the questions. The app writes the answers,
 * the bought marks, and the one status only the athlete can set: 確定.
 */

export class UnknownWeekError extends Error {}
export class UnknownDecisionError extends Error {}

export function openWeeks(workspaceRoot, { now = () => new Date() } = {}) {
  const file = (weekId) => join(workspaceRoot, 'coaching', 'weeks', `${weekId}.json`);

  /** @returns {object | null} null when the coach has not written the week yet */
  function read(weekId) {
    if (!WEEK_ID.test(weekId)) throw new UnknownWeekError(`週番号が正しくありません: ${weekId}`);
    return readJson(file(weekId));
  }

  function require(weekId) {
    const week = read(weekId);
    if (!week) throw new UnknownWeekError(`この週はまだ書かれていません: ${weekId}`);
    return week;
  }

  const save = (week) => (writeJson(file(week.week), assertContract('week', week)), week);

  /** A whole week as stored, validated. For the app's own writes and for tests. */
  const write = (week) => save(week);

  const fresh = { state: '未決', answer: '', answeredAt: null };

  /**
   * The coach's draft merged over the stored week. The coach owns the menu, the list items,
   * the list status (never 確定), and the questions. The app keeps its own fields: bought marks
   * of items still on the list, and the athlete's answers. A decision the athlete answered with
   * 変更要求 goes back to 未決: the coach's rewrite is the reply, and the athlete decides again.
   */
  function writeDraft(draft) {
    assertContract('weekDraft', draft);
    const current = read(draft.week);
    const boughtOf = (item) => current?.list.items.find((i) => i.group === item.group && i.item === item.item)?.bought ?? false;
    const items = draft.list.items.map((item) => ({ group: item.group, item: item.item, quantity: item.quantity, bought: boughtOf(item) }));
    const decisions = draft.decisions.map(({ id, question, detail }) => {
      const previous = current?.decisions.find((d) => d.id === id);
      const kept = previous && previous.state !== '変更要求' ? { state: previous.state, answer: previous.answer, answeredAt: previous.answeredAt } : fresh;
      return { id, question, ...(detail ? { detail } : {}), ...kept };
    });
    return save({
      week: draft.week,
      menu: draft.menu,
      list: { status: draft.list.status, heldOn: draft.list.heldOn ?? null, items },
      decisions,
    });
  }

  /**
   * The athlete's answer. `agree` on the list decision is the only way the list becomes 確定.
   * `change` leaves the status alone; the coach moves it to 修正済み after revising.
   * @param {'agree' | 'change'} answer
   */
  function decide(weekId, decisionId, answer, text = '') {
    const week = require(weekId);
    const decision = week.decisions.find((d) => d.id === decisionId);
    if (!decision) throw new UnknownDecisionError(`この決定はありません: ${decisionId}（ある決定: ${week.decisions.map((d) => d.id).join(', ') || 'なし'}）`);
    const state = answer === 'agree' ? '同意' : '変更要求';
    const decisions = week.decisions.map((d) => (d === decision ? { ...d, state, answer: text, answeredAt: now().toISOString() } : d));
    const list = decisionId === 'list' && answer === 'agree' ? { ...week.list, status: '確定' } : week.list;
    return save({ ...week, decisions, list });
  }

  function markBought(weekId, index, bought) {
    const week = require(weekId);
    const items = week.list.items.map((item, i) => (i === index ? { ...item, bought } : item));
    return save({ ...week, list: { ...week.list, items } });
  }

  /** @returns {object[]} decisions still waiting for the athlete */
  const pending = (weekId) => read(weekId)?.decisions.filter((d) => d.state === '未決') ?? [];

  return { read, write, writeDraft, decide, markBought, pending };
}

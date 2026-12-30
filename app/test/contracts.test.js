import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertContract, ContractError, extractJson, violations } from '../src/contracts.js';
import { APP_DIR, fixture, storedWeek } from './support.js';

const plan = () => fixture('plan.json');
const week = () => storedWeek();

const morning = (fields) => ({
  sleepHours: 7, weightKg: 70, restingHr: 55, condition: '問題なし', conditionNote: '', symptomTrend: null,
  confirmedTraining: '予定どおり', trainingNote: '', ...fields,
});

test('the fixtures fit their contracts: plans as stored, weeks as the coach drafts them', () => {
  assert.deepEqual(violations('plan', plan()), []);
  assert.deepEqual(violations('plan', fixture('reduce.json')), []);
  assert.deepEqual(violations('weekDraft', fixture('weekly.json')), []);
  assert.deepEqual(violations('weekDraft', fixture('weekly-revise.json')), []);
  assert.deepEqual(violations('week', week()), []);
});

test('the prototype example day fits the plan contract, so the screen and the coach agree on one shape', () => {
  const example = JSON.parse(readFileSync(join(APP_DIR, '..', 'docs', 'prototypes', 'day.example.json'), 'utf8'));
  assert.deepEqual(violations('plan', example.plan), []);
});

test('a plan needs its items, unique ids, and the fields each kind requires', () => {
  const bad = plan();
  bad.items[1].amount = undefined;
  bad.items[2].id = bad.items[1].id;
  bad.items.push({ id: 'x', time: '25:0', kind: '昼寝' });
  const errors = violations('plan', bad);
  assert.ok(errors.some((e) => e.includes('items[1]') && e.includes('amount')), errors.join('\n'));
  assert.ok(errors.some((e) => e.includes('items[2].id') && e.includes('重複')), errors.join('\n'));
  assert.ok(errors.some((e) => e.includes('kind')), errors.join('\n'));
  assert.ok(errors.some((e) => e.includes('time')), errors.join('\n'));
});

test('a reduced plan carries the three points, and an unmeasured exercise carries no weight', () => {
  const reduced = plan();
  reduced.gate = { state: '縮小', reason: '安静時心拍が通常帯の外' };
  assert.ok(violations('plan', reduced).some((e) => e.includes('reduction')));
  reduced.reduction = { cost: '〔コスト〕', alternative: '〔代替案〕', returnCriteria: '〔復帰基準〕' };
  assert.deepEqual(violations('plan', reduced), []);

  const weighted = plan();
  weighted.items[3].sets[1].weightKg = 40;
  assert.ok(violations('plan', weighted).some((e) => e.includes('未測定')));
});

test('a morning record with a symptom needs its direction', () => {
  assert.deepEqual(violations('morning', morning()), []);
  assert.ok(violations('morning', morning({ condition: '関節の警告' })).some((e) => e.includes('symptomTrend')));
  assert.deepEqual(violations('morning', morning({ condition: '関節の警告', symptomTrend: '改善' })), []);
  assert.ok(violations('morning', morning({ condition: 'だるい' })).some((e) => e.includes('condition')));
  assert.ok(violations('morning', morning({ weightKg: 'seventy' })).some((e) => e.includes('weightKg')));
});

test('evening, strength, and deviation records', () => {
  assert.deepEqual(violations('evening', { done: ['meal-1'], notDone: [], food: '献立どおり', fatigue: '普通', bedtime: '23:00' }), []);
  assert.ok(violations('evening', { done: [], notDone: [], food: '食べた', fatigue: '普通', bedtime: '' }).some((e) => e.includes('food')));
  assert.deepEqual(violations('strength', [{ exercise: '〔種目〕', weightKg: 60, reps: [5, 5, 4], feel: '' }]), []);
  assert.ok(violations('strength', []).some((e) => e.includes('1 件以上')));
  assert.ok(violations('strength', [{ exercise: '〔種目〕', weightKg: 60, reps: 5 }]).some((e) => e.includes('reps')));
  assert.deepEqual(violations('deviation', { kind: '回復日', reason: '〔理由〕' }), []);
  assert.ok(violations('deviation', { kind: '休み', reason: '' }).some((e) => e.includes('kind')));
});

test('a held list names the day it was held, and decision ids are unique', () => {
  const held = week();
  held.list.status = '保留';
  assert.ok(violations('week', held).some((e) => e.includes('heldOn')));
  held.list.heldOn = '2026-01-10';
  assert.deepEqual(violations('week', held), []);
  const dup = week();
  dup.decisions[1].id = 'list';
  assert.ok(violations('week', dup).some((e) => e.includes('重複')));
});

test('the coach may not write 確定: only the athlete agrees', () => {
  const confirmed = fixture('weekly.json');
  confirmed.list.status = '確定';
  assert.ok(violations('weekDraft', confirmed).some((e) => e.includes('list.status')));
  assert.deepEqual(violations('week', { ...week(), list: { ...week().list, status: '確定' } }), [], 'the stored week may hold 確定');
});

test('assertContract throws one error that lists every violation', () => {
  assert.throws(
    () => assertContract('morning', { condition: '症状あり' }),
    (error) => error instanceof ContractError && error.errors.length >= 3 && /朝の記録の形が正しくありません/.test(error.message),
  );
});

test('extractJson takes the whole reply, a fenced block, or the object inside prose, and null otherwise', () => {
  const object = { a: 1, b: { c: [1, 2] } };
  const text = JSON.stringify(object, null, 2);
  assert.deepEqual(extractJson(text), object);
  assert.deepEqual(extractJson(`計画です。\n\n\`\`\`json\n${text}\n\`\`\`\n\n以上。`), object);
  assert.deepEqual(extractJson(`計画です。 ${text} 以上。`), object);
  assert.equal(extractJson('## 計画\n- 起床: 〔時刻〕'), null);
  assert.equal(extractJson('[1, 2]'), null);
});

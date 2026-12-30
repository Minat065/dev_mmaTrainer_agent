import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_SCHEDULE, dueSlots, isoWeekId, localDate, mergeSchedule, nextWeekId, openSchedule } from '../src/schedule.js';
import { temporaryWorkspace } from './support.js';

const schedule = mergeSchedule(DEFAULT_SCHEDULE, { timezone: 'UTC' });
const TUESDAY = '2026-12-29';
const SUNDAY = '2027-01-03';
const at = (date, time) => new Date(`${date}T${time}:00Z`);
const slotsDue = (when, jobs = [], using = schedule) => dueSlots(using, when, jobs).map(({ slot }) => slot);

test('a slot is due from its time onward, earliest first', () => {
  assert.deepEqual(slotsDue(at(TUESDAY, '04:59')), []);
  assert.deepEqual(slotsDue(at(TUESDAY, '05:00')), ['research']);
  assert.deepEqual(slotsDue(at(TUESDAY, '06:29')), ['research']);
  assert.deepEqual(slotsDue(at(TUESDAY, '06:30')), ['research', 'morning']);
});

test('a slot missed by more than the grace window is skipped for the day', () => {
  assert.deepEqual(slotsDue(at(TUESDAY, '07:59')), ['research', 'morning']);
  assert.deepEqual(slotsDue(at(TUESDAY, '08:00')), ['morning']);
  assert.deepEqual(slotsDue(at(TUESDAY, '09:30')), []);
  assert.deepEqual(slotsDue(at(TUESDAY, '23:59')), []);
  const patient = mergeSchedule(schedule, { graceMinutes: 24 * 60 });
  assert.deepEqual(slotsDue(at(TUESDAY, '23:59'), [], patient), ['research', 'morning', 'evening']);
});

test('a due slot carries the local date and the job kind it starts', () => {
  assert.deepEqual(dueSlots(schedule, at(TUESDAY, '05:00'), []), [{ date: TUESDAY, slot: 'research', job: 'research' }]);
  assert.deepEqual(dueSlots(schedule, at(TUESDAY, '06:30'), [{ on: TUESDAY, kind: 'research' }]), [{ date: TUESDAY, slot: 'morning', job: 'plan' }]);
});

test('a slot whose job already started today is not due again, but yesterday does not count', () => {
  const evening = at(TUESDAY, '20:00');
  const today = [
    { on: TUESDAY, kind: 'research' },
    { on: TUESDAY, kind: 'plan' },
  ];
  assert.deepEqual(slotsDue(evening, today), ['evening']);
  assert.deepEqual(slotsDue(evening, [...today, { on: TUESDAY, kind: 'evening' }]), []);
  assert.deepEqual(slotsDue(at(TUESDAY, '05:00'), [{ on: '2026-12-28', kind: 'research' }]), ['research']);
});

test('a disabled slot is never due', () => {
  const withoutResearch = mergeSchedule(schedule, { slots: { research: { enabled: false } } });
  assert.deepEqual(slotsDue(at(TUESDAY, '06:30'), [], withoutResearch), ['morning']);
});

test('the weekly slot is due only on its weekday', () => {
  assert.ok(!slotsDue(at(TUESDAY, '18:00')).includes('weekly'));
  assert.ok(slotsDue(at(SUNDAY, '18:00')).includes('weekly'));
  assert.ok(!slotsDue(at(SUNDAY, '17:59')).includes('weekly'));
});

test('date and time follow the timezone of the schedule', () => {
  const tokyo = mergeSchedule(schedule, { timezone: 'Asia/Tokyo' });
  const now = at('2026-12-28', '20:00');
  assert.equal(localDate(now, 'Asia/Tokyo'), TUESDAY);
  assert.deepEqual(dueSlots(tokyo, now, []), [{ date: TUESDAY, slot: 'research', job: 'research' }]);
});

test('ISO week ids are correct around the turn of the year', () => {
  assert.equal(isoWeekId('2026-01-01'), '2026-W01');
  assert.equal(isoWeekId('2024-12-30'), '2025-W01');
  assert.equal(isoWeekId('2027-01-01'), '2026-W53');
  assert.equal(isoWeekId('2027-01-03'), '2026-W53');
  assert.equal(isoWeekId('2027-01-04'), '2027-W01');
});

test('the next week is the ISO week after the one holding the date, from any weekday', () => {
  assert.equal(nextWeekId('2026-12-28'), '2027-W01', 'Monday');
  assert.equal(nextWeekId(TUESDAY), '2027-W01');
  assert.equal(nextWeekId(SUNDAY), '2027-W01');
  assert.equal(nextWeekId('2027-01-04'), '2027-W02');
});

test('saved changes override only the named items and survive a reopen', (t) => {
  const root = temporaryWorkspace(t);
  openSchedule(root).update({ slots: { morning: { time: '07:15' } } });
  openSchedule(root).update({ slots: { evening: { enabled: false } }, notify: { url: 'http://localhost/topic' } });

  const saved = openSchedule(root).get();
  assert.equal(saved.slots.morning.time, '07:15');
  assert.equal(saved.slots.morning.job, 'plan');
  assert.equal(saved.slots.evening.enabled, false);
  assert.equal(saved.slots.evening.time, DEFAULT_SCHEDULE.slots.evening.time);
  assert.deepEqual(saved.notify, { url: 'http://localhost/topic' });

  const file = JSON.parse(readFileSync(join(root, 'coaching/app/schedule.json'), 'utf8'));
  assert.deepEqual(file, {
    slots: { morning: { time: '07:15' }, evening: { enabled: false } },
    notify: { url: 'http://localhost/topic' },
  });
});

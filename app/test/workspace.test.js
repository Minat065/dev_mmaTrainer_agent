import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWorkspace, PathNotAllowedError } from '../src/workspace.js';
import { temporaryWorkspace, writeCoachingFile } from './support.js';

test('allowed files are readable, and an unwritten one reads as null', (t) => {
  const root = temporaryWorkspace(t);
  const workspace = openWorkspace(root);
  const allowed = [
    'goal.md',
    'program.md',
    'baselines.md',
    'strategy.md',
    'corrections.md',
    'weeks/2026-W53.md',
    'logs/checkin/2026-12.md',
    'logs/training/2026-12.md',
  ];
  for (const path of allowed) {
    assert.equal(workspace.read(path), null, path);
    writeCoachingFile(root, path, `# ${path}\n`);
    assert.equal(workspace.read(path), `# ${path}\n`);
  }
});

test('everything else is refused, even when the file exists', (t) => {
  const root = temporaryWorkspace(t);
  const refused = [
    '',
    'knowledge-base.md',
    'research/log.md',
    'app/schedule.json',
    'app/runs/2026-12-29-morning.json',
    '../profile.md',
    'weeks/../app/schedule.json',
    'weeks/../../profile.md',
    'logs/checkin/../../app/schedule.json',
    '/etc/passwd',
    './goal.md',
    'goal.md/',
    'goal.md\n',
    'weeks\\2026-W53.md',
    'weeks/2026-W5.md',
    'logs/sleep/2026-12.md',
  ];
  writeCoachingFile(root, '../profile.md', 'private');
  writeCoachingFile(root, 'app/schedule.json', '{}');
  writeCoachingFile(root, 'knowledge-base.md', 'private');
  const workspace = openWorkspace(root);
  for (const path of refused) {
    assert.throws(() => workspace.read(path), PathNotAllowedError, JSON.stringify(path));
  }
});

test('the week status is read from the status line', (t) => {
  const cases = [
    ['状態: 下書き', '下書き'],
    ['状態: 修正済み', '修正済み'],
    ['状態：確定', '確定'],
    ['- **状態**: 確定（選手の同意あり）', '確定'],
    ['状態: 保留（2026-12-29）', '保留'],
    ['状態: 下書き / 確定 / 修正済み / 保留（YYYY-MM-DD）', null],
    ['状態:', null],
    ['状態の行がない週', null],
  ];
  const root = temporaryWorkspace(t);
  const workspace = openWorkspace(root);
  assert.equal(workspace.weekStatus('2026-W53'), null);
  for (const [line, expected] of cases) {
    writeCoachingFile(root, 'weeks/2026-W53.md', `# 週 2026-W53\n\n## 調達リスト\n${line}\n| 区分 | 品目 |\n|---|---|\n`);
    assert.equal(workspace.weekStatus('2026-W53'), expected, line);
  }
});

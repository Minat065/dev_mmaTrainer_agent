# 中継コマンドの機能の地図

駆動の前にこの索引を読み、該当する機能のファイルを手順として使う。

## 前提

- `verify` は `node .claude/skills/verify-coaching-app/scripts/verify.mjs` の略。`<run>` は `verify launch` が印字した id。
- 各ファイルの手順は、新しい `verify launch` の直後から始める。`doctor` がすべて `OK` であること。
- 日付は `2026-01-15`（木）、週は `2026-W03` を使う。偽エンジンの週の返答は `2026-W03` に固定されている。
- `〔〕` は偽エンジンの記入欄で、出力にもそのまま現れる。

## 機能

- [今日の指示](./todays-card.md): 計画を組む、カードを見る、朝の判定で縮小する。
- [記録](./records.md): 朝、夕、筋力、逸脱の 4 種類と、形の誤りの拒否。
- [今週の決定](./weekly-decisions.md): 週の下書き、変更要求、同意による確定。
- [予定と状態](./schedule-and-status.md): 定時の `tick`、状態の一覧、同時実行の拒否。

## 1 周の手順

全体を 1 回で通すときは、1 つの `<run>` で次の順に実行する。

1. [今日の指示](./todays-card.md) の全手順。
2. [記録](./records.md) の「夕」以降。
3. [今週の決定](./weekly-decisions.md) の全手順。
4. `verify relay <run> status` と `verify read <run> jobs`。

## 地図の書き方

機能ごとに 1 ファイルとし、見出しは `Sub-features`、`How to get to it (user POV)`、`Driving it with verify.mjs`、`Gotchas` の 4 つをこの順で使う。運用者から見える操作と結果だけを書く。

# 今日の指示

運用者は 1 日の指示をカードで受け取る。朝の記録がゲートを通らなければ、縮小した指示に置き換わる。

## Sub-features

- `card-start`: 計画を今すぐ組み、カードを印字する。
- `card-show`: 保存済みのカードをもう一度見る。
- `card-reduce`: ゲート不通過の後、次の `tick` で縮小のカードが届く。
- `card-missing`: 計画が無い日は、届いていない理由を印字する。

## How to get to it (user POV)

- `start plan [日付]`
- `card [日付]`
- `tick`（積まれた縮小のジョブを実行する。予定からの計画は [予定と状態](./schedule-and-status.md)）

## Driving it with verify.mjs

Preconditions: `verify launch` の直後で、`2026-01-15` の計画が無い。

- **未着の表示。** `verify relay <run> card 2026-01-15`。`今日の指示が届いていません。理由: …` が出る。
- **計画を組む。** `verify relay <run> start plan 2026-01-15`。`今日 1/15（木）  ゲート: 未判定（朝の記録で確定）` で始まるカードが出る。
- **心拍が帯の外の朝を記録する。** `verify relay <run> record 2026-01-15 morning '{"sleepHours":7,"weightKg":70,"restingHr":80,"condition":"問題なし","symptomTrend":null,"confirmedTraining":"予定どおり"}'`。`ゲート: 不通過（安静時心拍が通常帯の外）` と `縮小の組み直しを積みました: 2026-01-15-reduce` が出る。
- **縮小を受け取る。** `verify relay <run> tick`。`ゲート: 縮小（…）` のカードに `縮小の 3 点` の行が付く。
- **見直す。** `verify relay <run> card 2026-01-15`。直前と同じ縮小のカードが出る。
- **保存値。** `verify read <run> day 2026-01-15 plan.gate` の `state` が `縮小`。`verify read <run> day 2026-01-15 records.morning` の `restingHr` が `80`。

## Gotchas

- 縮小のカードの `〔ゲートの理由〕` は偽エンジンの記入欄。実際の判定の理由は `record` の出力で確かめる。
- 計画がまだ無い日に不通過の朝を記録しても、縮小のジョブは積まれない。後から組む計画がゲートを読む設計になっている。
- 偽エンジンの計画はゲートの入力を読まない。朝の記録の後に `start plan` を実行しても、カードは `未判定` のまま。

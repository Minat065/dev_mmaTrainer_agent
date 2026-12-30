# 記録

運用者は朝、夕、筋力、逸脱を記録する。コマンドは LLM を呼ばずに即座に保存し、必要ならコーチの処理をジョブとして積む。

## Sub-features

- `record-morning`: 保存し、ゲートを判定する。
- `record-evening`: 保存し、夕の判断のジョブを積む。
- `record-strength`: 追記し、処方のジョブを積む。
- `record-deviation`: 保存する。ジョブは積まない。
- `record-reject`: 形の誤りを終了コード 2 で拒み、保存値を変えない。

## How to get to it (user POV)

- `record <日付> <morning|evening|strength|deviation> '<JSON>'`
- `record <日付> <種類> -`（JSON を標準入力で渡す）

## Driving it with verify.mjs

Preconditions: `verify relay <run> start plan 2026-01-15` が済んでいる。1 周の途中なら「夕」から始める。

- **朝（通過）。** `verify relay <run> record 2026-01-15 morning '{"sleepHours":7,"weightKg":70,"restingHr":55,"condition":"問題なし","symptomTrend":null,"confirmedTraining":"予定どおり"}'`。`ゲート: 通過` が出て、カードのゲートも `通過` になる。
- **夕。** `verify relay <run> record 2026-01-15 evening '{"done":["meal-1","training-1"],"notDone":[],"food":"献立どおり","fatigue":"普通","bedtime":"22:30"}'`。`コーチの処理を積みました: 2026-01-15-evening` と `夕の記録: 済` が出る。
- **筋力。** `verify relay <run> record 2026-01-15 strength '[{"exercise":"〔種目 A〕","weightKg":60,"reps":[5,5,4],"feel":"重かった"}]'`。`コーチの処理を積みました: 2026-01-15-prescription` が出る。
- **逸脱。** `verify relay <run> record 2026-01-15 deviation '{"kind":"仕事で埋まった日","reason":"仕事"}'`。`記録しました: 2026-01-15 deviation` が出て、ジョブの行は出ない。
- **拒否。** `verify relay <run> record 2026-01-15 morning '{"condition":"症状あり"}'`。終了コード 2 で、足りない項目が 1 行ずつ出る。
- **積まれた処理。** `verify relay <run> tick`。`完了: 2026-01-15-evening` と `完了: 2026-01-15-prescription` が出る。
- **保存値。** `verify read <run> day 2026-01-15 records`。4 種類の値が入力と一致する。`morning` は拒否された入力で上書きされていない。

## Gotchas

- 過去の日付なので、出力に `（遅れて記録）` が付き、保存値は `"late": true` になる。当日の記録は当日の日付で確かめる。
- `strength` は配列に追記される。同じコマンドを 2 回実行すると 2 件になる。他の 3 種類は最後の値で置き換わる。
- `完了:` は偽エンジンが返答した印。偽エンジンは夕の判断や処方の Markdown を書かない。
- 権限の設定によっては、JSON のヒアドキュメントが実行前に拒まれる。その場合は `echo '<JSON>' | verify relay <run> record <日付> <種類> -` で渡す。

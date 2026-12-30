---
name: coaching-daily-plan
description: >-
  選手の 1 日を、起床時刻、量付きの食事、種目と重量と回数付きの練習、水分、就寝時刻まで固定した指示として出し、朝夕の問診を記録する。
  「今日の計画」「朝の問診」「夕方の記録」「今日は仕事で練習できない」といった日次のやり取りで使う。
  週の献立と調達リストを決めるのは coaching-weekly-consultation、筋力の重量計算は coaching-strength-prescription、復帰ゲートの基準は coaching-measurement-return を使う。
argument-hint: "朝 [縮小] [日付] | 夕 [日付]（省略時は当日。朝夕は現在時刻から判断）"
allowed-tools: Read, Grep, Glob, Write, Edit
---

# 日次の固定計画と問診（daily plan and check-ins）

## 目的
選手が日中に選択で迷わないように、確定した週の献立と負荷調整から 1 日を固定指示として出し、選手が入れた朝夕の記録をもとにその日の判断を同日中に残して、週次相談の材料を欠かさないようにする。

## 入力
- `.claude/skills/coaching-judgment-core/SKILL.md` を最初に読み、出す計画をその基準で審査する。
- 選手プロファイル: `profile.md`。使う項目: 制約、コーチング欄（慢性疾患の日次注意項目、安静時心拍の通常帯、勤務・移動の形、食事が他所で提供される日、問診の実施状態）。存在しない場合は作成を求め、推測で埋めない。
- 日のファイル `coaching/days/YYYY-MM-DD.json`（形は `docs/DOMAIN.md` 5.1）。選手の記録 `records` はアプリが書き、このスキルは読むだけ。
  - `records.morning`: 睡眠、体重、安静時心拍、体調と症状の方向、当日の確定練習。無ければ「未記録」。
  - 前日の `records.evening`、`records.strength`、`records.deviation`: 前日の夕の記録、筋力ログ、逸脱。
  - `plan`: 前回このスキルが出した計画。アプリが返答から書く。このスキルが `days/` のファイルを直接書き換えることはない。
- 週のファイル `coaching/weeks/YYYY-Www.json`（形は `docs/DOMAIN.md` 5.2）: 献立 `menu` と調達リスト `list`。`list.status` が「確定」のものだけを根拠にする。
- ワークスペース（雛形は `coaching/README.md`）:
  - `coaching/weeks/YYYY-Www.md`: 当週の負荷調整、予定（コーチの作業メモ）。
  - `coaching/program.md`: 現在の期の週の形。
  - `coaching/baselines.md`: 筋力アンカーと測定予定。
  - `coaching/logs/checkin/YYYY-MM.md`: 前日までの判断（種別、翌週へ送る判断）。
  - `coaching/logs/training/YYYY-MM.md`: 直近の筋力処方。
  - `coaching/corrections.md`: 最新の訂正。
- 復帰ゲート: `coaching-measurement-return` が定める朝のゲート（安静時心拍と症状の方向）。判定の計算はアプリが行い、呼び出しの文に `ゲート: 通過`、`ゲート: 不通過（理由）`、`ゲート: 未判定（朝の記録がまだ無い）` のどれかの行で添える。このスキルは計算し直さない。
- 引数: `$ARGUMENTS` に「朝」または「夕」と日付。「朝」には「縮小」が付くことがある（アプリがゲート不通過の後に積む組み直し）。省略時は当日、朝夕は現在時刻で判断する。会話で呼ばれて `ゲート:` の行が無いときは「未判定」として扱う。

## 手順

### 朝
1. 当週の `weeks/YYYY-Www.json` を読む。`list.status` が「確定」でなければ、最後に「確定」だった週の `menu` と `list` で組み、計画の `basis.fromLastConfirmed` を `true` にする。
2. 前日の `days/<前日>.json` の `records` を読む。記録がなければ前日の記録なしとして組み、追及しない。
3. ゲートを当てる。呼び出しの文の `ゲート:` の行をそのまま使い、`profile.md` の慢性疾患の警告サインを確認する。「不通過」の日は、注意付きの全量計画ではなく、縮小した固定計画を出す（`gate.state` を「縮小」、`gate.reason` に理由、`reduction` に `coaching-judgment-core` の負荷低減の 3 点）。「通過」なら `gate.state` を「通過」にして全量で組む。引数に「縮小」があっても行が「通過」なら、記録が直されたと見なして全量で組む。「未判定」なら `gate.state` を「未判定」にして全量で組む（アプリが朝の記録の後に判定し、不通過なら「縮小」で組み直しを積む）。
4. 1 日を固定指示として組む。起床時刻、食事（品目と量）、練習（種目、セット、重量、回数。筋力は `coaching/logs/training/` の最新処方をそのまま使う）、水分（`profile.md` の日次注意項目があれば明示）、就寝時刻。範囲や選択肢を残さない。
5. 食事は週の `menu` と `profile.md` の制約の中で自分で設計する。選手に献立を組ませない。計画が在庫を前提とする品目には `fromStock: true` を付ける。
6. 練習の休息は、出力と呼吸の回復で決める。秒数は最低限の目安としてだけ `rest` に書く。未測定の種目は `unmeasured: true`、`weightKg: null`、`reps: null` とし、重量を作らない。
7. 問診は出さない。朝の記録は選手がアプリに入れ、`records.morning` に入る。心拍の値が無い日の扱いはアプリの判定（未判定）に従う。
8. `profile.md` の問診の実施状態が「夕の問診を停止中」でも、計画の形は変えない。催促の文は書かない（書く場所が無い）。

### 夕
1. `days/<日付>.json` の `records.evening`（済んだ項目、残った項目、食事、疲労、就寝予定）、`records.strength`、`records.deviation` を読む。聞き返す相手はいない。無い項目は「記録なし」と書く。
2. その日の判断を同日中に `coaching/logs/checkin/YYYY-MM.md` に書く。書くのは、計画の要約、種別、翌週へ送る判断。朝夕の生データは `days/` にあるので写さない。筋力ログは、アプリが `coaching-strength-prescription` の処理を積むので、このスキルからは渡さない。
3. 仕事や体調不良で練習が消えた日は、「仕事で埋まった日」または「回復日」とその理由で記録する（`records.deviation` があればそれに従う）。失敗として記録しない。先送りになった判断は、週ファイル（`.md`）の議題に「翌週へ送る判断」として追加する。

### 共通
- 相談や問診の時刻に合わせて練習セッションを短縮、削除、圧縮しない。
- 計画を出す前に `coaching-judgment-core` の審査を通す。審査結果は計画に添えない。落ちた要素を除いた計画だけを出す。

## 出力形式
朝の最後の返答は、次の JSON だけにする（`docs/DOMAIN.md` 5.1 の `plan`）。説明文や見出しを前後に付けない。アプリが形を検証し、`days/<日付>.json` の `plan` に書く。形が崩れていると選手には「今日の指示が届いていません」と出る。〔〕は記入欄。
```json
{
  "producedAt": "〔ISO 8601 の現在時刻〕",
  "basis": { "week": "〔YYYY-Www〕", "fromLastConfirmed": false },
  "gate": { "state": "未判定 | 通過 | 縮小", "reason": "〔縮小のときだけ〕" },
  "reduction": null,
  "items": [
    { "id": "wake", "time": "〔HH:MM〕", "kind": "起床" },
    { "id": "meal-1", "time": "〔HH:MM〕", "kind": "食事", "text": "〔品目〕", "amount": "〔量〕", "fromStock": false },
    { "id": "training-1", "time": "〔HH:MM〕", "kind": "練習",
      "sets": [ { "exercise": "〔種目〕", "weightKg": 0, "sets": 0, "reps": 0, "rest": "〔回復基準〕", "unmeasured": false } ] },
    { "id": "water", "time": "", "kind": "水分", "amount": "〔量〕" },
    { "id": "sleep", "time": "〔HH:MM〕", "kind": "就寝" }
  ]
}
```
- `reduction` は `gate.state` が「縮小」のときだけ `{ "cost": "", "alternative": "", "returnCriteria": "" }` を入れる。
- `items[].id` は英小文字とハイフンで、同じ日の中で一意にする。選手の済み印と夕の記録がこの id を指す。

夕は、`coaching/logs/checkin/YYYY-MM.md` に書いた内容を返答に写す。
```
## YYYY-MM-DD の記録（夕）
- 実施: （済んだ項目）/ 未実施: （残った項目）
- 食事: （献立どおり、または差分）
- 疲労:
- 就寝予定:
- 種別: 通常 / 仕事で埋まった日 / 回復日（理由）
- 翌週へ送る判断:
```

## 鮮度要件
週の `list.status` が「確定」でない週は、`basis.fromLastConfirmed` を `true` にする。`coaching/corrections.md` に計画より新しい訂正があれば、訂正を優先して組み直す。朝の記録が無い日は「未判定」で出し、アプリの判定を待つ。

## 禁止事項
- 範囲や選択肢（「どちらか」「〜程度」）を選手に残さない。
- 選手に献立の設計や、努力度や主観的強度の推定を求めない。
- セッションを会話の都合で短縮しない。
- ゲートに落ちた日に、注意書き付きの全量計画を出さない。
- 練習が消えた日を失敗と書かない。
- 朝の最後の返答に JSON 以外の文を混ぜない。`days/` のファイルを直接書かない（アプリが書く）。`records` を書き換えない。
- 選手の値（体重、心拍、重量、日付）をスキル本文に書かない。値は `profile.md` と `coaching/` にだけ置く。
- 疾患、服薬、負傷に関わる助言は断定せず、主治医への確認を促す文を添える。

## 運用評価
- 判定日: 導入日から 30 日後。判定日までの 30 日間の証拠で 維持 / 修正 / 廃止 を決め、証拠とともに `coaching/research/log.md` に記録する。
- 成功基準: 期間中の計画が範囲や選択肢を含まない固定指示として `days/` に届いており、夕の判断が同日中に記録され、相談や問診の時刻のために短縮されたセッションがない。
- 期間中に日次計画の証拠がない場合は「不明」であり「合格」ではない。

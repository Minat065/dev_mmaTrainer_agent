---
name: verify-coaching-app
description: >-
  app/ の中継コマンド（npm run relay の tick、start、record、decide、card、week、status）を、偽エンジンと使い捨ての作業場所で運用者と同じ手順で駆動し、出力と保存値を証拠に残す。
  app/ を変更した後の動作確認、「実アプリで確かめて」「中継コマンドを通しで動かして」「動いた証拠を出して」という依頼で使う。
  選手への指示、記録、相談には使わない。それらは coaching-* を使う。スキルの返答の品質は偽エンジンでは確かめられない。
argument-hint: "[確かめる機能: todays-card | records | weekly-decisions | schedule-and-status]"
allowed-tools: Read, Bash(node .claude/skills/verify-coaching-app/scripts/verify.mjs *)
---

# 中継コマンドの検証

対象は `app/` の中継コマンド。1 回ごとに終了する CLI で、常駐するサーバーは無い。状態は作業場所の `coaching/` の JSON に残る。

固定の流れの合否だけが要るなら `cd app && npm run smoke` を使う。smoke は作業場所を消すので証拠が残らない。変更した機能を選んで駆動し、保存値を示すときにこのスキルを使う。

## 守ること

- `npm run relay` を直接実行しない。`--engine` の既定は `claude` で、LLM を呼び、選手の実データがある `coaching/` を書き換える。必ず `scripts/verify.mjs relay` を通す。このスクリプトが `--engine fake` と使い捨ての `--workspace` を付ける。
- 選手の実際の値を入力に使わない。この文書と `features/` にある例の値を使う。
- 他の実行の id を駆動しない。実行ごとに作業場所が分かれるので、並行して動かせる。

## ヘルパー

以下のコマンドはリポジトリのルートで実行する。`<run>` は `launch` が印字する `run-XXXXXX`。

```sh
node .claude/skills/verify-coaching-app/scripts/verify.mjs launch
node .claude/skills/verify-coaching-app/scripts/verify.mjs doctor <run>
node .claude/skills/verify-coaching-app/scripts/verify.mjs relay <run> <中継コマンドの引数...>
node .claude/skills/verify-coaching-app/scripts/verify.mjs read <run> day <YYYY-MM-DD> [項目]
node .claude/skills/verify-coaching-app/scripts/verify.mjs read <run> week <YYYY-Www> [項目]
node .claude/skills/verify-coaching-app/scripts/verify.mjs read <run> jobs
node .claude/skills/verify-coaching-app/scripts/verify.mjs cleanup <run>
```

`features/` では、この `node .claude/skills/verify-coaching-app/scripts/verify.mjs` を `verify` と略す。

## 起動

`verify launch` を実行する。Node 24.2 以上が要る。偽エンジンは npm の依存を読み込まないので `npm ci` は要らない。

`launch` は、時間帯 UTC、定時の予定はすべて無効、心拍の通常帯 50-60 の作業場所を作り、続けて `doctor` を実行する。`doctor` の 6 行がすべて `OK` なら駆動してよい。

定時の予定を確かめるときだけ `verify launch --due morning` のように予定を 1 つ有効にする。`features/schedule-and-status.md` を参照する。

## 点検

出力が想定と違うときは、先に `verify doctor <run>` を実行する。`NG` が 1 つでもあれば駆動を止め、その行を報告する。

## 駆動

1. `features/README.md` で、変更に関係する機能のファイルを選ぶ。
2. そのファイルの手順を `verify relay <run> …` で上から実行する。終了コードは中継コマンドのものがそのまま返る（0 成功、2 使い方か形の誤り、3 競合、1 その他）。
3. 記録と決定の後は、`verify read` で保存値を読み戻す。

JSON は単一引用符で囲んで引数で渡す。標準入力で渡すときは最後の引数を `-` にする。

## 証拠

証拠は `/tmp/verify-coaching-app/<run>/evidence/` に残る（`TMPDIR` があればその下）。

- `transcript.txt`: 実行したコマンド、出力、終了コード、読み戻した保存値。
- `coaching/`: `cleanup` の時点の保存状態の写し。
- `repo-state.sha256`: リポジトリの `coaching/` と `profile.md` が変わっていないことを確かめるハッシュ。

報告には次を載せる。

- 操作したコマンドとその出力。最後の画面だけでは足りない。
- `verify read` の保存値。カードの「済」は保存した中身を示さない。
- `verify read <run> jobs` の行。`session=fake-…` が、偽エンジンで動いた証拠になる。
- 駆動しなかった入口。別の入口の結果で代用しない。

手順の結果が `features/` の記述と違ったら、手順を弱めずに失敗として報告する。

## 片付け

`verify cleanup <run>` を実行する。失敗した実行も片付ける。作業場所だけを消し、`evidence/` は残す。中継コマンドは常駐しないので、止めるプロセスは無い。

`変化あり` と出たら、実行中に誰かがリポジトリの `coaching/` か `profile.md` を書いた。原因が分かるまで、その実行を証拠に使わない。

## このスキルで確かめられないこと

- 実エンジンの返答が契約に合うか。`docs/RELAY.md` 第 3 節の手順 2 で運用者が確かめる。
- cron からの起動と、チャットへの貼り付け。

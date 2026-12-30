# 予定と状態

cron は `tick` を実行する。時刻が来た予定だけが 1 日 1 回始まり、何も無ければ何も印字しない。`status` は状態の一覧を、計画やリストの中身を含めずに印字する。

## Sub-features

- `tick-due`: 時刻の来た予定を始める。
- `tick-quiet`: 同じ予定を二重に始めず、何も印字しない。
- `tick-failure`: 失敗したジョブの理由を印字する。
- `status`: 状態の一覧を印字する。
- `lock`: 別の中継コマンドの実行中は終了コード 3 で拒む。

## How to get to it (user POV)

- cron または手動の `tick`
- `status`

## Driving it with verify.mjs

Preconditions: 予定ごとに新しい作業場所を使う。`launch --due <予定>` は、その予定だけを有効にし、時刻を現在の時刻（UTC）にする。

- **朝の予定。** `verify launch --due morning` の後に `verify relay <run> tick`。当日の日付のカードが出る。
- **二重に届かない。** もう一度 `verify relay <run> tick`。出力は空で、終了コード 0。
- **状態。** `verify relay <run> status`。`エンジン` が `fake`、`今日の指示` が `あり`、`待ちのジョブ` が `なし`。
- **保存値。** `verify read <run> jobs`。`-plan` のジョブが 1 件で `done`。
- **失敗の表示。** `verify launch --due weekly` の後に `verify relay <run> tick`。`失敗: <来週>-weekly` と次行に `返答の週が違う: 2026-W03（求めた週: <来週>）` が出る。`verify read <run> jobs` でそのジョブが `failed`。

## Gotchas

- ジョブが失敗しても `tick` の終了コードは 0。`失敗:` の行で判定する。
- 予定は時刻から 180 分だけ有効。`launch` と `tick` の間に UTC の日付が変わると予定は始まらない。`launch` からやり直す。
- `lock` は偽エンジンがすぐに終わるので、このスクリプトでは再現できない。`cd app && npm test` が検査する。このスクリプトで確かめたとは報告しない。

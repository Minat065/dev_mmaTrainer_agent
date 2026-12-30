# 今週の決定

運用者は週の献立と調達リストの下書きを受け取り、決めることに同意か変更で答える。リストを確定にできるのは運用者の同意だけである。

## Sub-features

- `week-draft`: 週の下書きを組み、決めることを印字する。
- `week-show`: 保存済みの週を見る。
- `week-change`: 変更を求め、修正済みのリストを受け取る。
- `week-agree`: 同意してリストを確定にする。
- `week-unknown`: 無い週や無い決定 id を終了コード 2 で拒む。

## How to get to it (user POV)

- `start weekly [週]`、予定 `weekly` からの `tick`
- `week [週]`
- `decide <週> <決定 id> agree`
- `decide <週> <決定 id> change '<文>'`、または文を `-` で標準入力から渡す

## Driving it with verify.mjs

Preconditions: 作業場所に `2026-W03` の週が無い。

- **未記入の週。** `verify relay <run> week 2026-W03`。`今週 2026-W03  まだ書かれていません` が出る。
- **下書き。** `verify relay <run> start weekly 2026-W03`。`調達リスト: 下書き`、`決めること 2 件`、`list` と `proposal-1` の行が出る。
- **変更を求める。** `verify relay <run> decide 2026-W03 list change '〔品目〕を〔数量〕に'`。`list → 変更要求（調達リスト: 下書き）` と `変更の反映を積みました: 2026-W03-weekly-revise` が出る。
- **修正を受け取る。** `verify relay <run> tick`。`調達リスト: 修正済み` と `〔変更後の数量〕` が出る。`list` は再び決めることに載る。
- **同意する。** `verify relay <run> decide 2026-W03 list agree`。`list → 同意（調達リスト: 確定）` が出る。
- **見直す。** `verify relay <run> week 2026-W03`。`調達リスト: 確定` で、決めることは `proposal-1` だけになる。
- **無い決定。** `verify relay <run> decide 2026-W03 nothing agree`。終了コード 2 で `この決定はありません: nothing（ある決定: list, proposal-1）` が出る。
- **保存値。** `verify read <run> week 2026-W03 list.status` が `"確定"`。`verify read <run> week 2026-W03 decisions` で `list` の `state` が `同意`、`proposal-1` が `未決`。

## Gotchas

- 偽エンジンの返答は `2026-W03` に固定されている。引数なしの `start weekly` と、予定 `weekly` からの `tick` は来週を求めるので、`返答の週が違う` で失敗する。この 2 つの入口が成功する経路は偽エンジンでは確かめられない。
- 変更の文は修正後の中身に反映されない。偽エンジンは文を読まない。

# コーチングアプリの設計（運用層の使う側の体験）

作成日: 2026-12-29。
対象: 運用層のスキル 8 本（`.claude/skills/coaching-*`）を、選手が日々使う独自アプリケーションとして動かす設計と、その最初の実装（`app/`）。

このリポジトリは public である。選手個人のデータはアプリでも `profile.md` と `coaching/` にだけ置く。アプリが新たに作る状態（会話、実行記録、予定の個人設定）も `coaching/app/` 配下に置き、既存の `.gitignore` の除外に乗せる。この制約は本文書の全決定に優先する。

---

## 1. 結論

- `docs/DECISIONS.md` D-2（主環境は Claude Code CLI、独自アプリ化は保留）を覆し、独自アプリケーションを本筋にする。根拠は第 2 節。
- アプリの中心は「エージェントが起点になる会話」である。朝にエージェントが計画を届け、問診を出し、選手が返す。夕にエージェントが記録を取りに来る。週に一度、エージェントが相談を持ちかける。人間がスキル名を打つ画面は作らない。
- エンジンは Claude Agent SDK（TypeScript 版）で、リポジトリの `.claude/skills/` をそのまま読み込む。スキル本文は変更しない。アプリは「いつ、どのスキルを、どの引数で起動し、返答をどう選手に見せ、選手の返事をどう同じセッションに戻すか」だけを持つ。
- 実装はローカルで動く Node のサーバと、スマートフォンのブラウザで開く 1 枚のページ。API キーなしでも画面と流れを確かめられるように、偽のエンジン（`--engine fake`）を同梱する。

---

## 2. D-2 を覆す根拠

D-2 が C 案（独自アプリ化）を保留にした理由は 2 つだった。「実装・運用コストが大きい」と「スキルが固まる前に作ると作り直しになる」である。2026-12-29 時点で、どちらの前提も変わった。

| D-2 の前提 | 現状 | 帰結 |
|---|---|---|
| スキルが固まっていない | 運用層 8 本は実運用で検証済みの手順を 1 対 1 で移植したもの（`docs/COACHING_LAYER.md` C-2）。日次、週次、月次、期の境界という起動の契機まで確定している（同第 7 節） | 「何をいつ起動するか」が決まっているので、アプリの中核（予定と会話）は作り直しにならない |
| 独自アプリは実装コストが大きい | Agent SDK は Claude Code の実行ファイルを同梱し、`settingSources: ['project']` でリポジトリの `.claude/skills/` をそのまま読む。アプリはスキルを再実装しない | アプリの固有コードは予定、実行記録、会話の表示、返信の中継に限られる |
| CLI で十分 | 実運用の体験は、エージェントが起点になって朝夕と週次に選手へ届く形である。CLI は人間が起点になる | CLI では実運用の体験を再現できない。運用者の方針もアプリを本筋とした |

D-2 のうち「環境に依存しないための規約」（リポジトリ相対パス、API キーを要する取得手段をスキル本体に埋め込まない）は維持する。アプリもこの規約に従い、スキル本文に手を入れない。

---

## 3. 体験の設計

### 3.1 原則

1. 起点はエージェント。選手は届いたものに返事をする。選手が自分から始める操作は「今すぐ朝の計画」「週次相談を始める」「筋力ログを送る」の 3 つに限る。
2. 一度に開いている会話は 1 本。朝の会話が開いているときに夕の会話が始まれば、朝の会話は閉じる。選手が「今どれに返事をすればいいか」で迷わない。
3. 画面はスキル名を見せない。見せるのは「今日の計画」「朝の問診」「夕の記録」「今週の相談」という選手の語である。
4. 固定指示は固定指示として見せる。計画は本文の Markdown をそのまま表示し、アプリ側で要約や言い換えをしない。
5. 既存の `coaching/` のファイルが唯一の状態である。アプリは `coaching/` を表示するが、その内容を別のデータベースに複製しない。

### 3.2 一日の流れ

| 時刻（既定） | エージェントがすること | 選手がすること | 使うスキル |
|---|---|---|---|
| 05:00 | 知識の取り込み（選手には「エージェントの作業」として 1 行だけ見える） | なし | `coaching-research-loop 取り込み` |
| 06:30 | 今日の計画と朝の問診 4 項目を届ける | 4 項目に返事をする | `coaching-daily-plan 朝` |
| 20:00 | 夕の問診 4 項目を届ける | 返事をする。筋力ログがあれば貼る | `coaching-daily-plan 夕` |
| 日曜 18:00 | 翌週の議題、献立、調達リストの下書きを持ちかける | 同意または修正を返す。確定を明言する | `coaching-weekly-consultation` |

時刻は既定値で、`coaching/app/schedule.json` で選手ごとに変える。選手の生活の時刻は個人データなので、既定値だけを公開する。

### 3.3 画面構成

| 画面 | 中身 | 読む元 |
|---|---|---|
| 今日 | 開いている会話。エージェントの投稿はカード、選手の返事は吹き出し。最後の投稿がエージェントなら返信欄を一番下に固定する。上部に「今すぐ朝の計画」「夕の記録を始める」「筋力ログを送る」 | `coaching/app/runs/` |
| 今週 | 当週の週ファイル。調達リストの状態（下書き、修正済み、確定、保留）をバッジで示す。「週次相談を始める」 | `coaching/weeks/YYYY-Www.md` |
| 記録 | 問診記録、筋力ログ、ベースライン、目標、プログラムを月またはファイル単位で読む | `coaching/logs/`、`coaching/baselines.md`、`coaching/goal.md`、`coaching/program.md` |
| 設定 | 予定の時刻、各予定の有効と無効、通知先、エンジンの種類と状態、過去の実行の一覧と失敗理由 | `coaching/app/schedule.json`、`coaching/app/runs/` |

### 3.4 届け方

ページを開いていなくても届くように、サーバは新しいエージェントの投稿があったとき、設定された通知先 URL に HTTP POST を送る（ntfy 互換。本文は「朝の計画が届きました」のような題名だけで、計画の本文は送らない）。通知先が未設定なら送らない。ページを開いていれば Server-Sent Events で即時に更新する。

---

## 4. 技術選定

| 層 | 選択 | 理由 | 退けた案 |
|---|---|---|---|
| 実行環境 | Node 24（`node:http`、`node:test`、ES modules） | この環境に入っている。依存を増やさずにサーバとテストが書ける | Bun（入っているが Agent SDK の動作確認が Node で取れているため） |
| エンジン | `@anthropic-ai/claude-agent-sdk` 0.3 系 | Claude Code の実行ファイルを同梱し、`.claude/skills/` をそのまま読む。`resume` で選手の返事を同じセッションに戻せる | Messages API 直叩き（スキルの再実装になる）。CLI を子プロセスで呼ぶ（SDK が同じことを型付きでやる） |
| 画面 | 1 枚の HTML と素の JavaScript、CSS。Markdown の描画だけ `marked` | 選手の端末はスマートフォンのブラウザ。ビルド工程を持たない | React 等のフレームワーク（画面 4 つに対して重い）。ネイティブアプリ（配布の手間） |
| 保存 | `coaching/app/` 配下の JSON ファイル。一時ファイルに書いてから rename | `coaching/` の除外に乗る。再起動で復元できる。壊れた書き込みが残らない | SQLite（`node:sqlite` は使えるが、`coaching/` の Markdown と二重の状態になる） |
| 権限 | `permissionMode: 'dontAsk'` と `allowedTools` の許可リスト | 選手に権限の確認を見せない。許可リストは運用層スキルの `allowed-tools` の和集合 | `bypassPermissions`（Bash まで通る） |

---

## 5. データの形

### 5.1 置き場所

```
coaching/app/                 アプリの状態。coaching/* の除外に乗る（gitignore）
  schedule.json               予定の個人設定。無ければ既定値
  runs/<run-id>.json          実行 1 件 = エージェントのセッション 1 本と、その中の投稿
app/                          アプリのコード。公開
  src/                        サーバ（schedule, runs, engine, scheduler, server, workspace, main）
  public/                     画面（index.html, app.js, style.css）
  fixtures/                   偽エンジンの返答。選手の値を含まない雛形
  test/                       node:test
  scripts/smoke.mjs           偽エンジンで朝の会話を HTTP で一巡させる再実行可能な確認
```

### 5.2 実行（Run）

実行は「スキルを 1 回起動して始まる会話」である。予定から始まる実行の id は `YYYY-MM-DD-<slot>` で、同じ日の同じ予定を 2 回作らない（冪等性の鍵）。手動の実行は `YYYY-MM-DD-<slot>-<n>`（n は 2 から）。

```
Run {
  id: string
  date: 'YYYY-MM-DD'           サーバのローカル日付
  slot: 'research' | 'morning' | 'evening' | 'weekly' | 'strength'
  skill: string                例: 'coaching-daily-plan'
  args: string                 例: '朝'
  status: 'queued' | 'running' | 'open' | 'closed' | 'failed'
  sessionId: string | null     SDK のセッション id。返事を resume で戻すために持つ
  error: string | null         failed のとき
  createdAt, updatedAt: ISO 8601
  messages: Message[]
}
Message { at: ISO 8601, from: 'agent' | 'athlete', text: string }
```

状態機械。

| 現在 | 事象 | 次 |
|---|---|---|
| queued | エンジンが起動した | running |
| running | エンジンの応答が返った | open（slot が morning, evening, weekly, strength）または closed（research） |
| running | エンジンが失敗した | failed |
| open | 選手が返事を送った | running（同じ sessionId を resume） |
| open | 選手が「閉じる」を押した。または別の実行が open になった。または作成から 24 時間過ぎた | closed |
| 起動時に running のまま残っていた | サーバの再起動 | failed（理由「再起動で中断」） |

同時に running になる実行は 1 件だけ。`coaching/` はスキルが読み書きする共有の状態であり、書き手を 1 本に直列化するのが唯一の正しい扱いである。選手の返事が running 中に届いたら 409 を返し、画面は返信欄を無効にする。

### 5.3 予定（Schedule）

```
Schedule {
  timezone: string             既定はサーバのローカル
  graceMinutes: number         既定 180。予定時刻からこの分数を過ぎた予定は、その日は見送る
  slots: {
    research: { enabled, time: 'HH:MM', skill: 'coaching-research-loop', args: '取り込み' }
    morning:  { enabled, time: 'HH:MM', skill: 'coaching-daily-plan', args: '朝' }
    evening:  { enabled, time: 'HH:MM', skill: 'coaching-daily-plan', args: '夕' }
    weekly:   { enabled, weekday: 0-6, time: 'HH:MM', skill: 'coaching-weekly-consultation', args: '' }
    strength: { enabled: false, skill: 'coaching-strength-prescription', args: '' }   手動のみ
  }
  notify: { url: string } | null
}
```

既定値はコードに置く。`coaching/app/schedule.json` にある項目だけ上書きする。「予定時刻が来ていて、猶予（`graceMinutes`）の中にあり、その日のその slot の実行がまだ無い」ものを作る純関数 `dueSlots(schedule, now, existingRuns)` が予定の全ロジックで、サーバは 30 秒ごとにこれを呼ぶ。猶予を置く理由は、夜にサーバを初めて起動したときに朝の計画が届くのを防ぐため。見送った予定は記録に残らず、選手は「今すぐ朝の計画」で手動で始められる。

### 5.4 エンジン（Engine）

```
Engine.run({ prompt, resume?: sessionId }) -> { sessionId, text, isError, error? }
```

- `ClaudeEngine`: `query()` を `cwd` = リポジトリのルート、`settingSources: ['project']`、`permissionMode: 'dontAsk'`、`allowedTools: ['Read','Grep','Glob','Write','Edit','WebSearch','WebFetch','Skill']` で呼ぶ。prompt は `/<skill> <args>` に現在時刻の 1 行を添えたもの。`result` メッセージの `result` を text、`session_id` を sessionId とする。
- `FakeEngine`: `app/fixtures/<skill>.<args>.md` があればそれを、無ければ `app/fixtures/<skill>.md` を返す。返事に対しては「記録しました。」の定型文を返す。選手の値を含まない。
- どちらも `run` は例外を投げない。エンジン側の失敗は `isError` 付きの結果になり、実行は `failed` と理由で記録される。

---

## 6. API 契約

サーバは既定で `127.0.0.1:8787` に束縛する。スマートフォンからは Tailscale Serve がこの localhost に HTTPS で中継する（第 11 節）。`--host 0.0.0.0` は LAN 内の別端末から直接開く場合にだけ明示する。

| メソッドとパス | 本文 | 応答 |
|---|---|---|
| `GET /` | | `app/public/index.html` |
| `GET /api/state` | | `{ now, today, engine: {kind, busy}, schedule, open: Run \| null, runs: Run[] (当日と直近 7 日), week: { id, status, exists } }` |
| `GET /api/events` | | SSE。状態が変わるたびに `event: state` と `/api/state` と同じ JSON |
| `POST /api/runs` | `{ slot }` | 手動で実行を作る。201 と Run。running 中なら 409 |
| `POST /api/runs/:id/reply` | `{ text }` | 返事を追加して resume。202 と Run。open でなければ 409 |
| `POST /api/runs/:id/close` | | closed にする。200 と Run |
| `GET /api/workspace/weeks/:id` | | 週ファイルの Markdown。無ければ 404 |
| `GET /api/workspace/files?path=` | | `coaching/` 配下の許可リスト内のファイル。許可リスト外と `..` は 400 |
| `GET /api/schedule` `PUT /api/schedule` | Schedule の差分 | `coaching/app/schedule.json` に保存 |

境界で検証するのは、`slot` の列挙、`text` が空でない文字列であること、`path` が許可リスト内であることの 3 つ。内部では型を信頼する。

---

## 7. 個人データの境界

| 置くもの | 場所 | 公開 |
|---|---|---|
| 会話、実行記録、予定の個人設定 | `coaching/app/` | しない（`/coaching/*` の除外） |
| 偽エンジンの返答 | `app/fixtures/` | する。選手の値を含まない雛形だけ |
| 既定の予定時刻 | `app/src/schedule.js` | する。一般的な既定値 |
| 通知の本文 | 外部の通知先に送る | 題名だけ。計画や問診の本文は送らない |
| `node_modules/` | `app/node_modules/` | しない |

`scripts/test_gitignore.py` に `coaching/app/schedule.json` と `coaching/app/runs/` 配下のパスを加え、除外が効くことを CI で検査する。

---

## 8. 決めたことと決めていないこと

### 8.1 決めたこと（番号 A-）

| 番号 | 決定 | 根拠 |
|---|---|---|
| A-1 | D-2 を覆し、独自アプリを本筋にする | 第 2 節 |
| A-2 | エンジンは Agent SDK。スキル本文は変えない | スキルを再実装しない。CLI と同じファイルで動くので、CLI 併用も残る |
| A-3 | 画面はエージェント起点の会話が中心。スキル名を見せない | 実運用の体験そのもの。CLI の劣化コピーを作らない |
| A-4 | 開いている会話は 1 本。実行は直列 | `coaching/` の書き手を 1 本にする。選手が返事先で迷わない |
| A-5 | アプリの状態は `coaching/app/` の JSON。`coaching/` の Markdown を複製しない | 状態の持ち主を 1 つにする。既存の除外に乗る |
| A-6 | 予定から始まる実行の id は日付と slot。同じ日の同じ slot を 2 回作らない | 再起動と再試行で二重に届かない |
| A-7 | 偽エンジンを同梱し、API キーなしで画面と流れを確かめられるようにする | この設計を実装した環境では実エンジンを動かせなかった。検証可能な単位に切る |
| A-8 | サーバは既定で localhost にだけ束縛する | 個人データを持つサーバを誤って公開しない |
| A-9 | 通知は題名だけを送る | 外部サービスに計画の本文を渡さない |
| A-10 | アプリは運用者が管理する常時稼働の端末で動かし、スマートフォンからは Tailscale Serve で到達する。画面の別実装（チャット埋め込み、単一 HTML の配布、ホスト型 Web アプリ）は作らない | 第 11 節。AU-2 を確定した（2026-12-29） |

### 8.2 決めていないこと（番号 AU-）

| 番号 | 事項 | 現状と推奨 |
|---|---|---|
| AU-1 | 運用者（人間のコーチ）が選手と別にいる場合の承認フロー（`docs/COACHING_LAYER.md` U-4） | 画面は選手 1 人を前提にした。承認フローを足すなら、Run の状態に `review` を 1 つ加え、コーチが通すまで選手に見せない形が最小 |
| AU-2 | （A-10 で確定。常時稼働の端末をどれにするか、と常駐の方法は第 11 節 11.4 に残る） | |
| AU-3 | 通知サービスの選定 | ntfy 互換の POST だけ実装。Web Push は未実装 |
| AU-4 | 実エンジンでの実行確認 | 偽エンジンで全経路を検証した。実エンジンは `claude login` 済みの端末で第 9 節の手順で確認する |
| AU-5 | 知識取り込み（research）の既定を有効にするか | 既定は有効。費用が気になる運用者は設定画面で無効にする |
| AU-6 | 選手が返事をしなかった日の扱い（催促するか） | 催促しない。`coaching-daily-plan` の「記録の催促をしない」規則に合わせた。開いた会話は 24 時間で閉じる |
| AU-7 | 月次テスト日と期の境界（`coaching-measurement-return`、`coaching-period-design`）の起動 | 予定には入れていない。選手または運用者が会話で始める。月次を予定に入れるなら slot を 1 つ足す |

---

## 9. 動かし方

前提は Node 24 以上。

```sh
cd app
npm ci
npm test                      # 単体と結合のテスト
npm run smoke                 # 偽エンジンで朝の会話を一巡させ、結果を印字する
npm start -- --engine fake    # 画面を確かめる。http://127.0.0.1:8787/ を開く
npm start                     # 実エンジン。リポジトリの coaching/ を読み書きする
```

- 実エンジンは Claude Code の認証を使う。`claude login` 済みの端末か、`ANTHROPIC_API_KEY` が環境にある端末で動かす。
- `--workspace DIR` は `--engine fake` とだけ使える。スキルは常にこのリポジトリの `coaching/` を読み書きするので、実エンジンでは別の置き場所を指定できない。
- スマートフォンから開く手順は第 11 節。`--host 0.0.0.0` は要らない。
- `npm run check -- <URL>` は、動いているアプリの状態（エンジン、予定、開いている会話、直近の実行と失敗理由）を別の端末から読む。会話の本文は印字しない。
- 予定の時刻、各予定の有効と無効、通知先 URL は設定画面から変える。`graceMinutes` は画面に出していないので、変えるときは `coaching/app/schedule.json` に書く。
- 選手が「今すぐ朝の計画」を押すと、その日の morning の実行として記録され、予定の時刻になっても二重には届かない。

## 10. 検証

実施日 2026-12-29。環境は Node v24.22.1、Linux。

| 項目 | 結果 |
|---|---|
| `npm test` | 51 件通過。内訳は予定（猶予窓、週番号、タイムゾーン、上書きの保存）、実行の状態遷移（表の全行、不正な遷移の拒否、再起動時の失敗化、24 時間での自動終了、書きかけファイルの無視）、スケジューラ（1 日 1 回、直列実行、作業中の 409、返事の resume、失敗時の継続、題名だけの通知）、サーバ（API 契約の形、400 と 404 と 409、許可リスト、SSE）、ワークスペース（許可リスト外の拒否、状態行の読み取り） |
| `npm run smoke` | 通過。ページと `marked` の配信、朝の実行の開始、投稿の到着、返事の送信と応答、`slot` 不正で 400、`../profile.md` で 400、未記入の週で 404、2 本目の会話が開くと 1 本目が閉じること、閉じる操作、ディスク上の JSON を確認した |
| 実エンジンの疎通 | 同梱の実行ファイルで、スキルを呼ばない最小のプロンプトを 1 回だけ送った。`result` の `subtype` は `success`、所要 4.7 秒。コーチングのスキルを実エンジンで起動する確認はしていない（AU-4） |
| 画面の目視 | この環境にブラウザが無く、未実施。HTML と JavaScript の配信と構文の確認まで |
| `python3 scripts/validate_skills.py` と `python3 -m unittest discover -s scripts -p 'test_*.py'` | 通過（スキル 9 本、テスト 23 件）。`coaching/app/schedule.json`、`coaching/app/runs/` 配下、`app/node_modules/` が除外され、`app/package.json` と `app/fixtures/coaching-daily-plan.md` が除外されないことを含む |
| 個人データの検索 | `app/` と `docs/APP.md` に対して、体重や心拍の値、疾患名、服薬、団体名、西暦年の検索で 0 件。偽エンジンの返答は全項目が記入欄の記号 |

未検証のまま残っているのは、実エンジンでのコーチングスキルの起動（`/<skill> <args>` 形式のプロンプトでスキルが起動すること、`dontAsk` と許可リストの下で `coaching/` への書き込みが通ること）と、スマートフォンでの表示である。どちらも `claude login` 済みの端末で `npm start` を実行し、設定画面の「最近の実行」で失敗理由を見れば確認できる。

追記 2026-12-29（A-10 の実装）: `npm test` 51 件通過（既存の資産配信テストに manifest を加えた）。`npm run smoke` 通過。偽エンジンで起動したサーバに対して `npm run check -- http://127.0.0.1:<port>` が状態を印字することを確認した。Tailscale Serve 経由の到達と iPhone での表示は、この環境に Tailscale の操作権限とブラウザが無く未実施。

---

## 11. スマートフォンからの到達（A-10）

### 11.1 前提になる事実

- アプリは予定（05:00、06:30、20:00、日曜 18:00）で自分から会話を始めるサーバである。常時動いている端末が要る。
- 実エンジンは Claude Code の認証と、このリポジトリの `coaching/`（個人データ、gitignore）を読み書きする。その端末は運用者が管理するものでなければならない。
- 画面は 1 枚の HTML で、サーバが配る。別の場所に画面だけを置いても、会話の状態は `coaching/app/` にしか無いので動かない（A-5）。

この 3 点から、アプリを動かす場所は「運用者が管理する常時稼働の端末」に決まる。エージェントの作業用 VM や、チャット製品の中の画面は、この 3 点のどれも満たさない。

### 11.2 退けた案

| 案 | 退けた理由 |
|---|---|
| チャット製品の埋め込みウィジェットに画面を模写する | 画面の複製であって、アプリではない。状態も予定もエンジンも無い |
| 単一 HTML に束ねて期限付きリンクで配る | 同上。加えてサーバが無いので返事を送れない |
| チャット製品のホスト型 Web アプリとして再実装する | `app/` と別実装になり、`coaching/` の状態を複製するか、個人データをリポジトリ外のサービスに置くことになる。A-2、A-5、第 7 節に反する |
| エージェントの VM でサーバを動かし、スマートフォンから開く | VM は Tailscale に参加できても接続を受け付けない。常時稼働でもなく、`coaching/` も認証も無い |
| Tailscale Funnel で公開インターネットに出す | 個人データを持つサーバを公開することになる。A-8 に反する |
| `--host 0.0.0.0` で LAN に開く | 動くが、HTTPS が無く、LAN の外（外出先）から届かない。Tailscale Serve があれば不要 |

### 11.3 手順

常時稼働の端末（`claude login` 済み、このリポジトリを clone 済み、Tailscale 参加済み）で次を実行する。

```sh
cd app && npm start                      # 既定の 127.0.0.1:8787 に束縛したまま
tailscale serve --bg 8787                # tailnet 内にだけ HTTPS で中継する。再起動後も残る
tailscale serve status                   # https://<端末名>.<tailnet>.ts.net/ が表示される
```

iPhone では Tailscale アプリを入れて同じ tailnet に参加し、Safari で上の URL を開く。共有メニューの「ホーム画面に追加」で、Safari の枠なしの全画面アプリとして開くようになる（`manifest.webmanifest` と `apple-mobile-web-app-*` の meta がそのための記述）。

サーバは何も変えていない。Tailscale Serve が `127.0.0.1:8787` に中継するので、A-8 の localhost 束縛を保ったまま届く。Server-Sent Events も通る。

### 11.4 運用者以外のエージェントができること

Tailscale にクライアントとして参加している VM からは、上の URL に到達できる。そこからできるのは、動いているアプリの状態を読むこと（`npm run check -- https://<端末名>.<tailnet>.ts.net`）と、リポジトリ側のコードと文書を直すことである。アプリを動かす場所にはなれない。

### 11.5 決めていないこと

- 常時稼働の端末をどれにするか（運用者の手元の機械か、自宅サーバか）。
- `npm start` を常駐させる方法（systemd、launchd、tmux）。端末の OS が決まってから書く。
- 通知の届け先（AU-3）。iPhone で朝の投稿に気づく手段としては、ntfy の iOS アプリに `notify.url` を向けるのが現状の実装で届く唯一の形。

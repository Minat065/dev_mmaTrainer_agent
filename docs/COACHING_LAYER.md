# コーチング運用層の設計（実運用スキル 8 本の合流）

作成日: 2026-12-29。
対象: 別のエージェント環境（以下「実運用環境」）で実運用されているコーチング手順 8 本を、このリポジトリの構想に合流させる設計と、その実装。

このリポジトリは public である。選手個人のデータ（体重、疾患、服薬、戦績の経緯、氏名、予定）は一切入れない。移植するのは一般化された手順だけである。この制約は本文書の全決定に優先する。

---

## 1. 結論

- 既存の 26 スキルと実運用の 8 スキルは、同じ層のものではない。26 本は**知識層**（領域ごとの情報収集と判断材料の整理）であり、8 本は**運用層**（一人の選手に対する計画、指示、記録、評価の手順）である。合流は「26 本に 8 本を足す」ではなく、「知識層の上に運用層を置く」二層構造として行う。
- 運用層のスキルは `coaching-` 接頭辞を付けて `.claude/skills/` に置く。8 本を 8 本のまま 1 対 1 で移植する。実運用で検証済みの切り方を、根拠なく組み替えない。
- 選手個人のデータは、リポジトリ直下の `profile.md` と `coaching/` ディレクトリにだけ置く。この 2 箇所は `.gitignore` で除外し、雛形（`profile.example.md`、`coaching/README.md`）だけを公開する。除外が効いていることはテストで検査する。
- 実運用スキルの中の選手固有の記述は、すべて「プロファイルに記録された項目を参照する」という形に一般化した。規則は第 5 節。

---

## 2. 二層構造

### 2.1 既存の構想との関係

REQUIREMENTS.md（`origin/claude/requirements-and-first-skills` ブランチ上の v0.2。2026-12-29 時点で master には未マージ）は、スコープ外として「練習メニューの自動生成（コーチの領域）」を挙げている。この除外は「エージェントは選手に情報を届け、コーチは人間である」という前提で書かれている。実運用の 8 スキルは、その前提と異なり、エージェントがコーチの役割を担う。

本設計は、この除外を次のように改める（第 9 節に REQUIREMENTS.md の修正文面を置く）。

- 知識層（26 本）のスコープは変えない。練習メニューや食事を知識層のスキルが生成することは引き続きスコープ外。
- 運用層（8 本）は、知識層の出力を材料に、一人の選手の計画と指示を作る。運用層の出力は選手への指示であり、人間のコーチが運用者として介在してよい。

### 2.2 層の境界

| 観点 | 知識層（26 本） | 運用層（8 本） |
|---|---|---|
| 問い | 「この領域で何が分かっているか」 | 「この選手に今日、今週、この期に何をさせるか」 |
| 状態 | 持たない。毎回 `profile.md` と `inputs/` を読み、`outputs/` に書く | 持つ。`coaching/` の目標、戦略、プログラム、記録を読み書きする |
| 出力 | 出典付きの事実、推論、仮説と「変わり得る判断」 | 固定された指示、処方、議題、評価 |
| 個人データ | `profile.md` を読むが、出力は一般知識が中心 | 出力そのものが個人データ。公開しない |

運用層のうち `coaching-research-loop` は、知識層を呼び出す側である。その日次の「学問領域マップのローテーション」は、26 本の領域一覧をそのまま巡回順とする。知識層と運用層の接続点はこのスキルと `coaching-weekly-consultation` の 2 箇所に限定する。

### 2.3 スキルとサブエージェントの使い分け

`docs/DECISIONS.md` D-1 に従い、8 本すべてを `context: fork` なしのスキルとして書く。`coaching-research-loop` は Web 取得が多く、D-1 の基準で最初に fork 候補になる。実運用で会話が圧迫された時点で切り替える。先に分けない。

---

## 3. スキル対応表

| 実運用環境のスキル | このリポジトリ | 役割 | 起動の契機 |
|---|---|---|---|
| coaching_judgment_core | `coaching-judgment-core` | 全提案の審査基準。競技パフォーマンス優先の階層、提案の一文審査、負荷低減の 3 点セット | 他の 7 本が最初に読む。単独でも提案の審査に使う |
| coaching_period_first_design | `coaching-period-design` | 期構成（何を作り、何を維持し、何を捨て、いつ終えるか）を方法論より先に決める | 導入時、期の境界、戦略変更時 |
| coaching_daily_directive_checkin | `coaching-daily-plan` | 1 日を固定指示として出し、朝夕の問診を記録する | 毎日 |
| coaching_weekly_consultation_procurement | `coaching-weekly-consultation` | 週次の議題、献立、調達リスト、研究提案の採否、記録 | 毎週 |
| coaching_strength_prescription | `coaching-strength-prescription` | 測定ログから次回の重量と回数を算出する | 筋力ログが届くたび |
| coaching_conditioning_considerations | `coaching-conditioning-design` | 競技要求を起点にコンディショニングを設計し、各考慮事項が設計を変えたかを明示する | 週次、期の境界 |
| coaching_phase0_measurement_return | `coaching-measurement-return` | 固定条件でのベースライン測定と、段階的な復帰ゲート | 導入時、月次テスト日、体調不良や警告サインの後 |
| coaching_research_loop | `coaching-research-loop` | 知識の日次取り込みと、週次の知識→戦略→戦術の変換 | 毎日（取り込み）、毎週（統合） |

名前の変更理由: 実運用の名前は下線区切りでリポジトリ規約（英小文字とハイフン）に合わない。`period_first_design` は `period-design` に、`daily_directive_checkin` は `daily-plan` に、`weekly_consultation_procurement` は `weekly-consultation` に、`conditioning_considerations` は `conditioning-design` に、`phase0_measurement_return` は `measurement-return` に短縮した。短縮は語の削除だけで、役割の変更はない。

---

## 4. ワークスペース（データの形）

運用層が読み書きするファイルを先に決める。スキルの手順はこの形から導かれる。

### 4.1 配置

```
profile.md              選手の事実（D-3 の項目に、第 4.3 節のコーチング項目を追加）。gitignore
profile.example.md      上の雛形。公開
coaching/               運用層のワークスペース。README.md 以外を gitignore
  README.md             各ファイルの役割と雛形。公開
  goal.md               目標階層、減量速度の帯、期日
  strategy.md           前提レジスタ（各前提の状態と、崩れたときの帰結）
  program.md            合意済みの期構成と、現在の期の週の形
  corrections.md        選手または運用者の明示的な訂正。新しいものが古い文書に優先する
  knowledge-base.md     領域ごとの採用ポジション、争点、ポジションを変える証拠
  baselines.md          測定条件付きのベースライン値。未測定項目は「未測定」と予定日
  weeks/YYYY-Www.md     週ごとの議題、献立、調達リスト（状態: 下書き / 確定 / 保留）、負荷調整
  logs/checkin/YYYY-MM.md    朝夕の問診記録
  logs/training/YYYY-MM.md   筋力ログと次回処方
  research/rotation.md       知識取り込みのローテーション状態
  research/log.md            研究ログ（提案、採否、判定）
  research/queue.md          質問駆動の調査キュー
```

### 4.2 実運用の文書との対応

| 実運用環境の文書 | このリポジトリ |
|---|---|
| goal workspace GOAL.md | `coaching/goal.md` |
| coaching-program.md | `coaching/program.md` |
| MEMORY.md（訂正の記憶） | `coaching/corrections.md` |
| strategy document, assumptions register | `coaching/strategy.md` |
| knowledge-base.md, discipline map | `coaching/knowledge-base.md`。領域一覧は REQUIREMENTS.md 第 2 節の 26 領域 |
| rotation state file | `coaching/research/rotation.md` |
| research log | `coaching/research/log.md` |
| check-in log | `coaching/logs/checkin/YYYY-MM.md` |
| training log file | `coaching/logs/training/YYYY-MM.md` |
| weekly menu, procurement list | `coaching/weeks/YYYY-Www.md` |
| goal timeline | `coaching/goal.md` 末尾の時系列 |

`outputs/` には運用層のスキルは書かない。運用層の出力は会話で選手に届け、記録は `coaching/` に残す。`outputs/` は知識層の置き場所のままにする（D-5）。

### 4.3 `profile.md` に追加するコーチング項目

D-3 の項目に次を加える。各項目は運用層のスキルが参照する。値は `profile.md` にだけ書き、スキル本文には書かない。

| 項目 | 使うスキル |
|---|---|
| 慢性疾患と日次注意項目（該当する選手のみ。主治医の指示に基づく） | conditioning-design, daily-plan, measurement-return |
| 服薬（該当する選手のみ。固定前提として扱い、用量と薬剤の変更は処方医の領域） | conditioning-design, weekly-consultation |
| 加齢で落ちやすい能力のベースライン項目 | measurement-return, conditioning-design |
| 安静時心拍の通常帯と、使う心拍計 | measurement-return, daily-plan |
| 使える測定機材と、機材がない練習場所 | measurement-return, strength-prescription |
| 週の勤務・移動の形と、質の高い練習が置ける時間帯 | conditioning-design, daily-plan, weekly-consultation, period-design |
| 食事が他所で提供される日の規則 | weekly-consultation, daily-plan |
| 外食の予定、食べたい食品、避ける食品 | weekly-consultation |
| 最小の重量刻み（使えるプレート） | strength-prescription |

---

## 5. 一般化規則（個人データの防火壁）

原則: スキル本文は**項目の種類**を名指しし、**値**は `profile.md` と `coaching/` に置く。実運用環境から移すときは、元の記述に何が書かれていたかを本リポジトリのどこにも残さず、次の規則だけを適用する。

| 項目の種類 | スキル本文での書き方 |
|---|---|
| 健康状態、服薬、医師の指示 | 「profile のコーチング欄に記録された事項」と書く。疾患名、薬剤名、検査名、指示の内容を書かない。記録がない選手では、その項目を空として扱う |
| 身体の特性（強い動作、弱い動作、勝ちパターン） | profile のスタイル欄を参照する。特定の選手に当てはまる例を本文に置かない。例を書くときは、複数のスタイルにまたがる一般的な列挙にする |
| 生活の予定（仕事、移動、滞在、食事の提供） | profile の予定欄と週ファイルを参照する。曜日、場所、頻度を本文に書かない |
| 体重の局面 | 「選手が減量局面にあるとき」と条件付きで書く。局面に至った経緯を書かない |
| 日付 | 導入日や記録日からの相対で書く |
| 特定の方法論や発信者 | 名前を書かず、「複数の情報源の一例として扱い、中心に置かない」という規則だけを書く |
| 機材 | profile に記録された機材を参照する |

設計文書や報告も同じ規則に従う。「元のスキルには〜が書かれていた」という説明は、それ自体が選手の状況の開示になるので書かない。

本文に数値を書くときは、一般的な手順上の定数（例: 「働き回数は測定回数マイナス 2」「提案は週に最大 2 件」「採用した変更は週に 1 件」）に限る。選手の値（体重、心拍、重量、日付）は書かない。

---

## 6. 実運用固有の機構の翻訳

実運用環境にあってこのリポジトリにないものを、次のように置き換えた。

| 実運用の機構 | このリポジトリでの扱い |
|---|---|
| コネクタ（カレンダー、健康データ、メール） | 使わない（D-2: API キーを要する取得手段をスキル本体に埋め込まない）。予定は `coaching/weeks/` に選手または運用者が書くか、会話で渡す。心拍や睡眠の値は会話で渡すか `inputs/coaching/` にメモとして置く |
| メインチャットとスレッドの区別、再投稿の規則 | Claude Code の会話には区別がない。「下書きを別の場所に置いただけでは届いていない」という教訓は、リストの状態（下書き / 確定 / 保留）を `coaching/weeks/` に明示的に記録する規則として残す |
| 深掘り調査のプロトコル（deep_research スキル） | 知識層のドメインスキル（26 本）を呼ぶ。未実装の領域は WebSearch と WebFetch で REQUIREMENTS.md 第 3 節の共通要件に従って調査する |
| 「このスキルの評価」節（固定日付） | 各スキルの末尾に「運用評価」節として残す。日付は導入日からの相対で書く。証拠がない期間は「不明」であり「合格」ではない |
| 「user」 | 「選手」。運用者が人間のコーチである場合も、指示の受け手は選手 |

---

## 7. 運用の流れ

| 周期 | スキル | 入力 | 出力先 |
|---|---|---|---|
| 導入時 | measurement-return（ベースライン）、period-design（期構成）、judgment-core | `profile.md`、選手との合意 | `coaching/baselines.md`、`coaching/program.md`、`coaching/goal.md`、`coaching/strategy.md` |
| 毎日 | research-loop（取り込み） | `coaching/research/rotation.md`、知識層スキル | `coaching/knowledge-base.md`、`coaching/research/rotation.md` |
| 毎日 | daily-plan（朝: 計画と問診、夕: 記録） | 確定した週ファイル、前日の記録、復帰ゲート | `coaching/logs/checkin/` |
| ログ到着時 | strength-prescription | 選手の筋力ログ | `coaching/logs/training/` |
| 毎週 | research-loop（統合）→ weekly-consultation → conditioning-design | 知識ベース、戦略、記録 | `coaching/research/log.md`、`coaching/weeks/`、`coaching/program.md` |
| 月次 | measurement-return（テスト日） | 固定条件 | `coaching/baselines.md` |
| 期の境界 | period-design（再導出）、research-loop（戦略と計画の再導出） | 知識ベース、戦略 | `coaching/program.md`、`coaching/strategy.md` |

知識から日次計画への変更は、必ず「知識 → 戦略 → 戦術 → 週次相談で採択 → 翌週の日次計画」の順を通る。週次相談を経ない日次計画の変更は、確定した週ファイルの範囲内の戦術的な入れ替えに限る。

---

## 8. 決めたことと決めていないこと

### 8.1 決めたこと（本設計で確定。番号 C-）

| 番号 | 決定 | 根拠 |
|---|---|---|
| C-1 | 知識層（26 本）と運用層（8 本）の二層構造にする | 実運用の research_loop スキル自身が「知識層と応用層の分離」を要求している。26 本の出力は運用層の入力の形と一致する |
| C-2 | 運用層のスキル名は `coaching-` 接頭辞付き。8 本を 1 対 1 で移植する | 層の違いを名前で見分けられる。実運用で検証済みの切り方を根拠なく変えない |
| C-3 | 個人データは `profile.md` と `coaching/` にだけ置き、両方を `.gitignore` で除外する。雛形だけ公開する | public リポジトリの制約。D-3 の「公開する場合は `.gitignore` に移し `profile.example.md` を残す」の実装 |
| C-4 | `.gitignore` の除外が効いていることを `scripts/test_gitignore.py` で検査する | 規則を文章で繰り返すより、構造で守る。CI が毎回検査する |
| C-5 | 運用層は `outputs/` に書かない | 運用層の出力は個人データであり、`outputs/` は D-5 で commit 対象 |
| C-6 | 選手固有の記述は第 5 節の規則で一般化し、値は profile の項目参照に置き換える。設計文書にも元の記述の内容を残さない | 制約 1 |
| C-7 | コネクタは使わず、予定と測定値は会話か `inputs/coaching/` で受け取る | D-2 の環境非依存の規約 |
| C-8 | 各運用スキルの末尾に「運用評価」節を残す。日付は相対 | 実運用で機能した自己評価の仕組み。日付は個人の経緯 |
| C-9 | 8 本とも `context: fork` なしで書く。`coaching-research-loop` を最初の fork 候補として記録する | D-1 の運用規則 3 |
| C-10 | 運用層の文章は日本語。実運用の英語本文は翻訳し、用語は知識層の 26 本と揃える | REQUIREMENTS.md 共通要件 6 |
| C-11 | 期の週の形（週のセッション数、動作パターンごとのセッション数、1 日 2 セッションの有無）の変更は戦略的変更に分類する | 実運用スキルは週の形を期構成の一部として提示するよう求めており、期構成の変更は戦略的変更と定義されている。実運用スキルはこの場合を明示していなかった |
| C-12 | 朝の問診の 4 項目は増やさず、安静時心拍は「体調」の項目に含めて聞く。復帰中は必ず求める | 実運用では心拍はコネクタ経由で届いていた。コネクタを使わない本設計では選手から聞く必要があるが、「4 点だけ聞く」という規則は守る |
| C-13 | 研究ループの戦略改訂案は、週次相談の実装提案 2 件の上限とは別の議題として扱う | 実運用スキルで戦略改訂は「まれ」で「相談で選手が決める」とされ、戦術の実装提案とは別の種類の決定 |

### 8.2 決めていないこと（運用者の判断待ち）

| 番号 | 事項 | 現状と推奨 |
|---|---|---|
| U-1 | REQUIREMENTS.md 第 2 節「スコープ外」の文面変更 | REQUIREMENTS.md は master に存在せず、未マージのブランチにある。本文書第 9 節に修正文面を置いた。ブランチのマージ時に反映することを推奨 |
| U-2 | `outputs/` と `inputs/` の公開可否 | 知識層のスキル（例: `weight-cut`）は現在体重を出力に書く設計であり、D-5 の通り commit すると個人データが公開される。`outputs/` と `inputs/` も `.gitignore` に入れるか、知識層の出力から選手の値を除く規約を足すかのどちらかが要る。本設計では D-5 を変えず、未決として残す。推奨は両ディレクトリの除外 |
| U-3 | 「運用評価」節を `_template` に加え、知識層の 26 本にも適用するか | 運用層だけに適用した。知識層にも有効だが、26 本の雛形変更は別の判断 |
| U-4 | 運用者が選手本人か人間のコーチか | 両方で動くように「選手」を受け手として書いた。運用者が別にいる場合の確認フロー（指示を選手に出す前にコーチが承認する）は未設計 |
| U-5 | 未マージブランチ `origin/claude/requirements-and-first-skills` の扱い | master と分岐しており、検証スクリプトと雛形を削除する差分を含む。master の CLAUDE.md が参照する REQUIREMENTS.md はこのブランチにしかない。本設計はそのブランチの REQUIREMENTS v0.2 と D-3 から D-5 を前提として読んだ |
| U-6 | 知識ベースの採用ポジションの公開可否 | 採用ポジションは一般知識だが、選手に合わせた取捨選択を含むため、本設計では非公開（`coaching/` 配下）にした。公開するなら別ファイルに分ける |
| U-7 | 復帰の各段階の最短保持期間、安静時心拍の判定幅などの数値 | スキル本文には書かない。`coaching/knowledge-base.md` の採用ポジション（出典付き）と `profile.md` に置く。初期値は運用者が研究ループで調べて決める |

---

## 9. REQUIREMENTS.md への修正文面（U-1。マージ時に反映）

第 2 節「スコープ外」の次の行を置き換える。

置き換え前:

> - 練習メニューの自動生成（コーチの領域）

置き換え後:

> - 知識層のスキル（本節の 26 本）による練習メニューと食事の生成。これらは運用層（`docs/COACHING_LAYER.md`）のスキルが、知識層の出力を材料にして行う。

第 2 節の末尾に次の小節を追加する。

> ### 運用層（コーチング）
>
> 一人の選手に対する計画、指示、記録、評価の手順を 8 本のスキルとして置く。名前は `coaching-` で始まる。一覧と設計は `docs/COACHING_LAYER.md`。運用層の出力は選手個人のデータであり、`coaching/` 配下に置いて commit しない。

---

## 10. 成果物の置き場所と、呼び出し側が行う 1 手順

この設計を実装したセッションでは、`.claude/` 配下への書き込みが環境の許可設定で止まり、非対話セッションのため承認できなかった。スキル 8 本は最終形と同じディレクトリ構成で `_staging/skills/<skill-name>/SKILL.md` に置いてある。呼び出し側は検証の後に次を実行する。

```sh
git mv _staging/skills/coaching-* .claude/skills/
git rm scripts/validate_staging.py
rmdir _staging/skills _staging
python3 scripts/validate_skills.py
```

`scripts/validate_staging.py` は、`_staging/skills` に対して `validate_skills.py` と同じ規則を当てる一時的な補助で、移動後は不要になる。

## 11. 検証

実施日 2026-12-29。

- `python3 scripts/validate_staging.py`: 8 本すべて通過（名前とディレクトリの一致、文字種、description、500 行以内）。行数は 77 行から 178 行。
- `python3 scripts/validate_skills.py`: 通過（`_template` のみ。8 本は移動後に対象になる）。
- `python3 -m unittest discover -s scripts -p 'test_*.py'`: 23 件通過。`test_gitignore.py` は `profile.md`、`coaching/` 配下の 13 パス、`inputs/coaching/` が無視され、`profile.example.md` と `coaching/README.md` が無視されないことを `git check-ignore --no-index` で確認する。
- 8 本の SKILL.md と公開文書に対する、個人データに当たる語と実運用環境の固有名の検索: 0 件。
- 設計を知らない読み取り専用のエージェントによる個人データ審査を 1 回実施し、指摘された箇所（元の記述の内容を説明していた一般化表、特定の状態を推測させる例示、年齢と特定スタイルを示唆する表現）を修正した。

# coaching/ ワークスペース

運用層のスキル（`.claude/skills/coaching-*`）が読み書きする、一人の選手に関する目標、戦略、プログラム、記録の置き場所。
この README 以外のファイルは `.gitignore` で除外されており、commit されない。設計は `docs/COACHING_LAYER.md` 第 4 節。

各ファイルは、スキルが初めて書くときに下の雛形に従って作る。ファイルがないことは「未記入」であり、推測で埋めない。

## ファイル一覧

| ファイル | 役割 | 書くスキル | 読むスキル |
|---|---|---|---|
| `days/YYYY-MM-DD.json` | 日。`plan`（今日の指示）と `records`（選手の朝夕の記録、筋力ログ、逸脱）。形は `docs/DOMAIN.md` 5.1 | `plan` は daily-plan の返答からアプリが書く。`records` はアプリ（選手の入力） | daily-plan, strength-prescription, weekly-consultation, measurement-return, research-loop |
| `weeks/YYYY-Www.json` | 週の、選手が行動する部分。献立、調達リスト（状態、購入済み印）、決めること。形は `docs/DOMAIN.md` 5.2 | weekly-consultation の返答からアプリが書く。状態の「確定」、決定の答え、購入済み印はアプリ | daily-plan, weekly-consultation |
| `goal.md` | 目標階層、減量速度の帯、期日、時系列 | 導入時に運用者。期日の更新は weekly-consultation | 全運用スキル |
| `strategy.md` | 前提レジスタ | research-loop（週次統合）、period-design | research-loop, weekly-consultation, period-design |
| `program.md` | 合意済みの期構成と、現在の期の週の形 | period-design、measurement-return（ベースライン反映） | 全運用スキル |
| `corrections.md` | 選手または運用者の明示的な訂正。日付付き。新しい訂正が古い文書に優先する | 訂正を受けたスキル | 全運用スキル |
| `knowledge-base.md` | 領域ごとの採用ポジション | research-loop | research-loop, period-design, conditioning-design, measurement-return |
| `baselines.md` | 測定条件付きのベースライン値と未測定項目 | measurement-return, strength-prescription | daily-plan, strength-prescription, conditioning-design |
| `weeks/YYYY-Www.md` | 週のコーチの作業メモ。予定、議題、献立と調達リストの根拠、負荷調整、研究提案の採否、記録。調達リストの状態はここではなく `weeks/YYYY-Www.json` にある | weekly-consultation。議題と負荷調整の追加は conditioning-design、daily-plan、period-design、measurement-return | daily-plan, weekly-consultation |
| `logs/checkin/YYYY-MM.md` | 日ごとのコーチの判断（計画の要約、種別、翌週へ送る判断）と、週次相談の結果。朝夕の生データは `days/` にあり、ここには写さない | daily-plan、weekly-consultation（相談結果） | weekly-consultation, measurement-return, research-loop |
| `logs/training/YYYY-MM.md` | 筋力ログと次回処方 | strength-prescription | weekly-consultation, research-loop |
| `research/rotation.md` | 知識取り込みのローテーション状態 | research-loop | research-loop |
| `research/log.md` | 研究ログ（提案、採否、判定） | research-loop, weekly-consultation | weekly-consultation, research-loop |
| `research/queue.md` | 質問駆動の調査キュー | 質問を生んだスキル | research-loop |

週番号は ISO 8601（例: `2026-W03`）。

アプリ（`app/`）が実行時に書く状態は `app/` 配下に置く。`app/schedule.json`（予定の個人設定）、`app/jobs/<id>.json`（スキルの起動 1 回ごとの記録）、`app/relay.lock`。設計は `docs/DOMAIN.md` 第 5 節。

## 雛形

`days/*.json` と `weeks/*.json` の雛形は `app/fixtures/plan.json` と `app/fixtures/weekly.json`（記入欄だけの見本）。アプリが契約（`app/src/contracts.js`）で形を検査する。

### goal.md

```markdown
# 目標

更新日: YYYY-MM-DD

## 目標階層（上が優先）
1. 競技パフォーマンス: （スパーリングの遂行、反復出力と心拍回復、筋力とパワー、稼働可能性、模擬減量後の出力）
2. 体重と除脂肪量: （手段であり制約。目標値と期日）
3. その他:

## 減量速度の帯
- 1 週あたりの下限と上限: （出典: knowledge-base.md の該当領域）

## 期日
- 次戦または目標日:
- 期の境界:

## 時系列（新しいものを上に）
- YYYY-MM-DD: 
```

### strategy.md

```markdown
# 戦略

更新日: YYYY-MM-DD

## 前提レジスタ
| 番号 | 前提 | 状態（有効 / 弱まった / 崩れた） | 根拠（knowledge-base.md の領域） | 崩れたときの帰結（変わる戦術、測定、監視） | 最終評価日 |
|---|---|---|---|---|---|
| A-1 | | | | | |

## 優先順位とトレードオフ
- 

## 戦略変更の記録（新しいものを上に）
- YYYY-MM-DD: 
```

### program.md

```markdown
# プログラム

更新日: YYYY-MM-DD
合意日: YYYY-MM-DD（選手が期構成を受け入れた日。未合意なら「未合意」）

## 期構成
| 期 | 作るもの | 維持するもの | 捨てるもの | 開始日 | 終了日 | 終了条件 |
|---|---|---|---|---|---|---|
| 1 | | | | | | |

## 現在の期の週の形
- 週のセッション数:
- 動作パターンごとの週のセッション数:
- 1 日 2 セッションを通常とするか:
- 判断基準: プロ競技者の標準（一般健康の標準ではない）

## 各期の方法（期の目標を同じ文に書く）
- 期 1: 
- 筋力の回数範囲（低回数域の下限と上限。strength-prescription が使う）: 
```

### corrections.md

```markdown
# 訂正

新しいものを上に。各訂正は、それより古い goal.md、strategy.md、program.md の記述に優先する。
反映済みの訂正には「反映: ファイル名 YYYY-MM-DD」を付ける。

- YYYY-MM-DD: （訂正の内容。誰からか。反映:）
```

### knowledge-base.md

```markdown
# 知識ベース

領域は REQUIREMENTS.md 第 2 節の 26 領域。ローテーションの順序もこの順。

## <領域名>
- 最終調査日: YYYY-MM-DD
- 採用ポジション: 
- 理由: 
- 争点: 
- ポジションを変える証拠: 
- 主張の記録:
  - （種類: 一次証拠 / 実践者の主張 / 推論）（強さ）（日付）（出典）: 内容
```

### baselines.md

```markdown
# ベースライン

| 項目 | 値 | 測定日 | 条件（機材、順序、ウォームアップ、時刻） | 次回測定予定 |
|---|---|---|---|---|
| | 未測定 | | | YYYY-MM-DD |

## 筋力アンカー（動作パターンごと）
| 種目 | 動作パターン | アンカー重量 | 測定回数 | 測定日 | 条件 |
|---|---|---|---|---|---|
```

### weeks/YYYY-Www.md

```markdown
# 週 YYYY-Www

## 予定
- 固定の予定（日時と内容）:
- 食事が他所で提供される日:
- 仕事の山と移動:

## 議題（競技パフォーマンスを作る決定を先に）
1. 
## 制約管理（短く）
- 

## 献立（日ごと、量付き）
- 月:

## 調達リスト
（状態は weeks/YYYY-Www.json の list.status にある）
| 区分（主食 / たんぱく源 / 補助食品 / 飲料 / 野菜） | 品目 | 数量 |
|---|---|---|

## 負荷調整
- 

## 研究提案の採否
- 

## 選手に決めてもらうこと
- （weeks/YYYY-Www.json の decisions と同じ項目を番号で）

## 記録
- 相談日: 
- 結果: 
```

### logs/checkin/YYYY-MM.md

```markdown
# 問診 YYYY-MM

朝夕の生データ（睡眠、体重、心拍、体調、実施した練習、食事、疲労、就寝予定）は days/YYYY-MM-DD.json にある。ここには判断だけを書く。

## YYYY-MM-DD
- 計画: （出した固定計画の要約。ゲートの状態）
- 種別: 通常 / 仕事で埋まった日 / 回復日（理由）
- 翌週へ送る判断: 

## 週次相談 YYYY-MM-DD
- 結果: （確定した献立と調達リストの状態、負荷調整、採否）
```

### logs/training/YYYY-MM.md

```markdown
# 筋力ログ YYYY-MM

## YYYY-MM-DD
| 種目 | 重量 | セットごとの回数 | 体感の一言 |
|---|---|---|---|

次回処方:
| 種目 | 重量 | セット × 回数 | 休息の目安 |
|---|---|---|---|
```

### research/rotation.md

```markdown
# ローテーション状態

- 1 日に調査する領域数と、26 領域を一巡する日数（約束した周期）: 
- 次に調査する領域（REQUIREMENTS.md 第 2 節の順）: 
- 領域ごとの最終調査日:
  | 領域 | 最終調査日 | 約束した周期を超えているか |
  |---|---|---|
- 地平線スキャンの最終実施日: 
```

### research/log.md

```markdown
# 研究ログ

## 提案（新しいものを上に）
| 日付 | 提案 | 由来する戦略項目 | 期待効果 | 証拠の強さ | コスト | リスク | 判定指標と期間 | 採否（採用 / 不採用 / 保留 YYYY-MM-DD） | 判定（維持 / 修正 / 破棄）と数値 |
|---|---|---|---|---|---|---|---|---|---|

## 週次統合の記録
- YYYY-MM-DD: （知識更新ごとに、強めた / 弱めた / 崩した前提と、その帰結）
```

### research/queue.md

```markdown
# 調査キュー

| 追加日 | 質問 | 生んだスキル | 状態（未着手 / 調査中 / 完了 YYYY-MM-DD） |
|---|---|---|---|
```

# dev_mmaTrainer_agent

MMA トレーナー向けの判断支援スキル群を Claude Code 上で動かすためのリポジトリ。

- 要求: `REQUIREMENTS.md`
- 設計上の確定事項: `docs/DECISIONS.md`
- スキル雛形: `.claude/skills/_template/SKILL.md`
- 実装済みスキル: `.claude/skills/`（`_template` 以外）

使い方: このリポジトリを Claude Code で開くと `.claude/skills/` 配下のスキルが自動で読み込まれる。`/skill-name` で明示的に呼ぶか、依頼内容に応じて Claude が自動で選ぶ。

## 選手が使うアプリ（app/）

運用層のスキル（`coaching-*`）を選手が日々使う形にしたもの。ドメインの定義（今日の指示と記録を中核にし、会話を例外経路にする）は `docs/DOMAIN.md`。環境と基盤の決定は `docs/APP.md`。現状は画面を持たず、中継モード（短命のコマンドを cron で動かし、出力を運用者のチャットに中継する）で動く。中継者の手順は `docs/RELAY.md`。

```sh
cd app
npm ci
npm test
npm run smoke                                   # 偽エンジンで、計画、記録、縮小、週の下書き、決定を一巡させる
npm run relay -- tick --engine fake --workspace /tmp/relay-trial   # 偽エンジンで中継コマンドを試す
npm run relay -- tick                           # 実エンジン。claude login 済みの端末で。リポジトリの coaching/ を読み書きする
```

アプリが実行時に書く状態は `coaching/days/`、`coaching/weeks/*.json`、`coaching/app/` に置かれ、commit されない。

## スキル検証

`scripts/validate_skills.py` は、`.claude/skills/` 直下の各ディレクトリにある `SKILL.md` が次の 4 つの規則を満たすかを検査する。`SKILL.md` がないディレクトリも違反として報告する。

- frontmatter の `name` がディレクトリ名と一致する。`_template` だけは例外で、`name` が `skill-name` であることを検査する。
- `name` に使う文字が英小文字、数字、ハイフンだけである。
- frontmatter の `description` が空でない。
- `SKILL.md` が 500 行以内である。

手元で検査とテストを実行するには、リポジトリのルートで次のコマンドを使う。

```sh
python3 scripts/validate_skills.py
python3 -m unittest discover -s scripts -p 'test_*.py'
```

違反があると、検査は `<パス>: <理由>` を標準エラーに出力し、終了コード 1 で終わる。CI（`.github/workflows/validate.yml`）は push と pull_request のたびに同じ 2 つのコマンドを実行する。

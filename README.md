# dev_mmaTrainer_agent

MMA トレーナー向けの判断支援スキル群を Claude Code 上で動かすためのリポジトリ。

- 要求: `REQUIREMENTS.md`
- 設計上の確定事項: `docs/DECISIONS.md`
- スキル雛形: `.claude/skills/_template/SKILL.md`
- 実装済みスキル: `.claude/skills/`（`_template` 以外）

使い方: このリポジトリを Claude Code で開くと `.claude/skills/` 配下のスキルが自動で読み込まれる。`/skill-name` で明示的に呼ぶか、依頼内容に応じて Claude が自動で選ぶ。

## 選手が使うアプリ（app/）

運用層のスキル（`coaching-*`）を選手が日々使う形にしたもの。ドメインの定義（今日の指示と記録を中核にし、会話を例外経路にする）は `docs/DOMAIN.md`。環境と基盤の決定と動かし方は `docs/APP.md`（第 9 節）。現行のコードは会話中心の形のままで、`docs/DOMAIN.md` 第 11 節の順で作り替える。

```sh
cd app
npm ci
npm test
npm run smoke                # 偽エンジンで朝の会話を一巡させる
npm start -- --engine fake   # API キーなしで画面と流れを確かめる
npm start                    # 実エンジン。claude login 済みの端末で
```

アプリが実行時に書く状態は `coaching/app/` に置かれ、commit されない。

スマートフォンからは、アプリを動かす端末で `tailscale serve --bg 8787` を実行し、tailnet 内の HTTPS URL を開く（`docs/APP.md` 第 11 節）。`npm run check -- <URL>` で動いているアプリの状態を別の端末から読める。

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

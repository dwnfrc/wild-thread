# wild-thread — ドキュメント

デプロイした Web ページの上に、Google Docs のようにコメントを付けられるレビューツール。

## 読み順

1. [design-spec.md](design-spec.md)（何を作るか、画面と振る舞い）と [mocks/index.html](mocks/index.html)（見た目）
2. [01_prd.md](01_prd.md)（なぜ作るか、何を作らないか）
3. [02-01_system-design-doc.md](02-01_system-design-doc.md)（どう作るか）
4. [03_dev-setup.md](03_dev-setup.md)（手元で動かす）

## ドキュメント一覧

| ファイル | 内容 |
|----------|------|
| [concept.md](concept.md) | 最初のコンセプト（Phase 0） |
| [brainstorm-notes.md](brainstorm-notes.md) | 壁打ちの合意（Phase 1） |
| [design-spec.md](design-spec.md) | 設計仕様書。画面一覧、レイアウト、各画面の状態と操作、画面の言葉、デモデータ |
| [screen_flow.mermaid](screen_flow.mermaid) | 画面遷移図 |
| [mocks/](mocks/index.html) | 見た目を合意したときのモック（HTML と PNG）。最初の実装（Phase 5）では見た目の手本にする（使い方は 02-01 の ADR-016、どのファイルの印が合意した形かは design-spec 4.5）。Phase 5 を終えたら設計の入力にしない（アーカイブ層） |
| [01_prd.md](01_prd.md) | PRD。背景と目的、対象の人と課題、ユーザーストーリー、KPI、スコープ外 |
| [02-01_system-design-doc.md](02-01_system-design-doc.md) | システム設計書。アーキテクチャ、技術選定（ADR）、ルーティング、API、データモデル、権限、エラー、i18n、テスト、ログ |
| [02-02_feature-design-doc.md](02-02_feature-design-doc.md) | 変更の設計書（FDD）の雛形。埋めずに残す |
| [03_dev-setup.md](03_dev-setup.md) | 開発環境、環境変数、コマンド、ブランチとリリースの流れ、コーディングエージェントの拡張機能、ライブラリの資料 |
| [04_deployment-procedure.md](04_deployment-procedure.md) | 配布物（Docker イメージ、npm、拡張機能の zip）の公開と、自分でサーバーを立てる手順 |
| [05_operation-runbook.md](05_operation-runbook.md) | 自分で立てたサーバーの運用（ログ、よくある障害、バックアップ） |
| [06_design-tokens.json](06_design-tokens.json) | デザイントークン（色、文字、余白、角丸、影、動き。DTCG 形式） |
| [claude-code-prompts.md](claude-code-prompts.md) | 実装のステップ別のプロンプト集（派生層。進捗は各ステップの `Status:` 行） |

## ドキュメント体系

| 層 | 中身 | 扱い |
|----|------|------|
| ソース | design-spec.md、screen_flow.mermaid、01〜06 | 正。変わったらここを直す |
| 派生 | リポジトリのルートの CLAUDE.md（AGENTS.md はそのリンク）と README.md（ユーザー向けの案内。英語で書く。サーバーの起動と Chrome 拡張の手順は 04 の4章の要約で、詳細は 03、04、05 を参照する）、claude-code-prompts.md、06 から作る CSS 変数（`packages/tokens`） | ソースから作り直す（README.md と CLAUDE.md は /draft:prep のほかに手動でも修正する）。ソースと食い違ったらソースが正 |
| アーカイブ | concept.md、brainstorm-notes.md、mocks/（Phase 5 のあと）、実装を終えた FDD | 決めた時点の記録。設計の入力にしない |

### どの事実をどこが持つか

| 事実 | 持っているドキュメント |
|------|----------------------|
| 画面の存在、目的、レイアウト、認証の要否、状態と操作、画面の言葉、見た目の方針、ロールごとにできること、言語の決まり | design-spec.md |
| 画面遷移 | screen_flow.mermaid |
| なぜ作るか、対象の人、ユーザーストーリー、KPI、スコープ外 | 01_prd.md |
| アーキテクチャ、技術選定の理由（ADR）、ルーティング、API、データモデル、手続きごとの認可、エラーの形、i18n の仕組み、テスト戦略、ログの項目 | 02-01_system-design-doc.md |
| 使う版、開発環境、環境変数、コマンドの名前、ブランチの流れ、コーディングエージェントの拡張機能、ライブラリの資料 | 03_dev-setup.md |
| 配布物、CI のワークフロー、公開の手順、自分で立てる手順、ロールバック | 04_deployment-procedure.md |
| 運用、障害の対処、バックアップの中身と戻し方 | 05_operation-runbook.md |
| 色、文字の大きさ、余白、角丸、影、動きの具体値 | 06_design-tokens.json |
| コマンドの中身 | Makefile（実装の最初のステップで作る） |

ほかのドキュメントは、持っているドキュメントを参照し、同じ事実を書き写さない。

## features/

[features/](features/) には、変更のサイクル（`/draft:feature`）で作る FDD が時系列でたまる。変更で描いた UI のモックは `features/mocks/` の、FDD と同じ名前のフォルダに入れる。

## 縮めたもの

- 04 と 05：MVP ではサーバーをホスティングしない（ADR-014）ので、環境へのデプロイ、IaC、監視サービスの章を、配布物の公開と、使う人が自分で立てるサーバーの運用に置き換えた

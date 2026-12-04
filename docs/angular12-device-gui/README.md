# Angular 12 既存コードベースにおける装置制御ダッシュボード GUI の AI 駆動開発（AI-DLC）完全実践ガイド

本ドキュメント体系は、**Angular 12（NgModule / RxJS / TypeScript 4.2〜4.3）の既存コードベース**をベースに、**デザイナーから提供された HTML/CSS ダッシュボード画面**に対して、**対応する REST API アクション（運転制御・設定変更・アラーム処置・状態監視等）を実装する装置制御用 GUI** を、AI エージェントと協働して高品質・高再現性・ゼロ手戻りで開発するための完全手順書および実戦キット一式である。

---

## 1. 本ガイドが解決する本質的課題

既存の Angular 12 装置制御 GUI 開発に AI エージェントをそのまま投入すると、実運用では必ず以下の **7 つの致命的失敗モード** が発生する。

| # | 典型的な失敗モード | 根本原因 | 本ガイド・キットの解決策 |
| --- | --- | --- | --- |
| 1 | **Angular 17〜22 構文の混入によるコンパイル崩壊** | LLM の学習データおよび最新の公式 `angular.dev/ai/mcp`（`get_best_practices`）が Standalone / Signals / `@if` / `inject()` / Typed Forms を推奨する | **Angular 12 厳守フェンス（`AGENTS.md` + `aidlc-memory` + 専用 Skills）** と Angular MCP `--read-only` 制限により、NgModule・コンストラクタ DI・RxJS `BehaviorSubject`・`*ngIf`/`*ngFor`・Untyped Reactive Forms のみを強制する |
| 2 | **Node.js バージョン衝突でビルドもハーネスも動かない** | Angular 12（Webpack 5 初期）は Node 17+ で `ERR_OSSL_EVP_UNSUPPORTED` となり Node 14/16 を要する一方、AI CLI・MCP・Playwright・ハーネスは Node 22/24 を要する | **Dual-Node 実行分離アーキテクチャ（`dual-node-ng.sh`）** とハーネス依存関係の分離により、Angular 12 本体の `package-lock.json` を一切汚染せずに両立する |
| 3 | **デザイン HTML と REST API の「隙間」を AI が勝手に推測する** | HTML には見た目しかなく、OpenAPI には通信仕様しかなく、「どのボタンがどの状態で押せ、409/503 ビジー時にどう振る舞うか」がどこにも書かれていない | **`ui-bindings.yaml`（方式 B: 安定 ID による契約定義）** で HTML の `data-ui-id` と OpenAPI の `operationId`、画面状態遷移、インターロック条件、エラー分岐を単一正本として結び、実装前に **Gate 0** で機械検証する |
| 4 | **流用すべき共通基盤や他画面を AI が勝手に書き換える** | 既存コードの調査不足、または局所最適のために共通 HTTP ラッパーやスタイル定義を改変してしまう | **Graphify + `reverse-spec-flow`（`angular-typescript`）** で既存資産を漏れなく地図化し、**5 ゾーン境界ポリシー（Gate 1）** で `immutable` 変更の自動 Revert と `extensible`（`app.module.ts` / `app-routing.module.ts`）の安全な追記を強制する |
| 5 | **装置制御特有の安全性（二重送信・競合・デッドロック）の欠落** | ポーリング応答が編集中フォームを上書きする、保存後に `saved` 状態のまま全ボタンが永久ロックされる、実行中に連打できる等の不具合 | **装置制御ダッシュボード専用の RxJS 状態機械パターン**（`exhaustMap` 二重送信防止、`IDLE` 自動復帰または再操作遷移、緊急停止最優先、ポーリングとコマンドの排他制御）をテンプレートと Skill に組み込む |
| 6 | **AI が自分で書いた甘いテストで「全件合格」と自己申告する** | `expect(component).toBeTruthy()` や `toBeVisible()` だけの形骸化テスト、または失敗テストの `xit` スキップ | **人間（QA/設計者）が作成した Excel サブシステムテスト仕様書** から実装前に Playwright E2E テストを生成（テストファースト）し、AST 構造検査・実行時証跡・ブラウザミューテーション検査を含む **Gate 4** を最終品質ゲートとする |
| 7 | **セッション切断や大規模改修でプロンプト指示が散逸する** | チャット履歴頼みの場当たり的な指示になり、誰が何を承認しどこまで終わったか追跡不能になる | **[awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows)** の段階ゲート管理（Inception → Construction）を主軸に据え、設定・知識・監査証跡を `aidlc/` と `.ai-dlc/` に永続化する |

---

## 2. 全体アーキテクチャとツール群の統合全体像

本手順では、以下の 5 つの技術基盤を「1 つのルールにつき 1 つの正本（One Owner per Rule）」の原則で役割分担し、重複なく統合する。

1. **[awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows)**: 人間主導のライフサイクル進行エンジン（`/aidlc` オーケストレーター、段階承認ゲート、Memory ルール層、DocumentKB / CodeKB、Plan Approval ガード）。
2. **[aws-samples/sample-reverse-spec-flow](https://github.com/aws-samples/sample-reverse-spec-flow)**（および `angular-typescript` Playbook）: ドキュメント不在・ブラックボックス化した既存 Angular 12 コードベースから、`path:line` 根拠付き・網羅率 100% の AI フレンドリー仕様書（`specs/`）と逆引き索引（`source-index.md`）を抽出する逆解析基盤。
3. **[Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify)**: Tree-sitter AST による決定論的コードグラフ構築（逆解析時のファイル数え漏れ検算 `G-GRAPHIFY`）および開発中の `graphify-mcp` による高速な呼び出し元・変更影響範囲（Blast Radius）クエリ基盤。
4. **[Angular CLI MCP Server (`angular.dev/ai/mcp`)](https://angular.dev/ai/mcp)**: ワークスペース構造解析（`list_projects`）および公式ドキュメント検索（`search_documentation`）を提供する MCP サーバー（※ Angular 12 環境では `--read-only` モード＋バージョンフェンス必須）。
5. **`ai-dlc-sdk-angular`（本リポジトリの契約・品質ゲート機構）**: `ui-bindings.yaml` スキーマ、Gate 0（入力整合性検査）、Gate 1（5 ゾーン境界ガード）、Excel サブシステムテスト変換（`excel-to-test-ast.ts`）、および Gate 4（ミューテーション検証付き Playwright 最終品質ゲート）。

```mermaid
flowchart TB
  subgraph P0["Phase 0-1: 既存 Angular 12 解析・環境基盤整備 (初回のみ)"]
    NG12["既存 Angular 12 リポジトリ<br/>(NgModule / RxJS / Node 14・16)"]
    GR["Graphify (AST 解析)<br/>graph.json + graphify-mcp"]
    RSF["reverse-spec-flow<br/>(--playbook angular-typescript)<br/>または aidlc Stage 2.1"]
    REF[".ai-dlc/references/*.md<br/>+ aidlc/spaces/default/codekb/"]
    NG12 --> GR --> RSF --> REF
  end

  subgraph P2["Phase 2: 人間が用意・確定するインプット (.ai-dlc/inputs/)"]
    REQ["1. 要件定義書<br/>REQ-DASH-*.md"]
    HTML["2. デザイン HTML/CSS<br/>data-ui-id 付与済み"]
    OAS["3. REST API 仕様<br/>OpenAPI (operationId)"]
    BIND["4. UI ⇄ API ⇄ 状態契約<br/>ui-bindings.yaml"]
    XLSX["5. サブシステムテスト仕様<br/>Excel (ST-DASH-*.xlsx, @ui-id)"]
  end

  G0{{"Gate 0: validate-inputs<br/>5種インプットの機械的整合検査"}}

  subgraph P34["Phase 3-4: AI 協働実装ループ (aidlc-workflows + Skills + MCP)"]
    S01["Skill ng12-01<br/>変更影響マップ & Plan Approval<br/>(Graphify で影響範囲特定)"]
    S03["Skill ng12-03 [Test-First]<br/>Excel → Playwright E2E 先行生成"]
    S02["Skill ng12-02<br/>Angular 12 実装 (NgModule/RxJS)<br/>+ Karma/Jasmine 単体テスト"]
    S04["Skill ng12-04<br/>失敗分類 (B/D/A/R/T/E) & 最小修復"]
  end

  subgraph GATES["段階的品質ゲート (Dual-Node 実行)"]
    G1["Gate 1: 境界保護 (5ゾーン)"]
    G2["Gate 2: ng build --prod + lint (Node 14/16)"]
    G3["Gate 3: Karma 単体テスト + カバレッジ (Node 14/16)"]
    G4["Gate 4: Excel 由来 Playwright + Mutation 検査 (Node 22/24)"]
  end

  POST["Phase 5: 人間レビュー4軸リバース設計書 (Skill ng12-05)<br/>& PR レビュー・受入判定"]

  REF --> S01
  REQ & HTML & OAS & BIND & XLSX --> G0
  G0 -- "0 errors" --> S01 --> S03 --> S02 --> G1 --> G2 --> G3 --> G4
  G1 & G2 & G3 & G4 -- "FAIL (構造化ログ)" --> S04 --> G1
  G4 -- "PASS (全期待値検証・改ざん無し)" --> POST
```

---

## 3. ドキュメント構成と読み進め方

役割とフェーズに応じて、以下の順序で参照すること。

### 体系的ガイド本編

| 章 | ファイル | 主な読者 | 内容 |
| --- | --- | --- | --- |
| **第1章** | [01-architecture-and-toolchain.md](01-architecture-and-toolchain.md) | テックリード / ハーネス管理者 | 4 大外部ツールの適材適所、Angular 12 特有の Dual-Node 環境設計、Angular MCP の安全な使い方、Graphify の AST 仕様と注意点、ディレクトリ全体構造 |
| **第2章** | [02-human-inputs-and-contracts.md](02-human-inputs-and-contracts.md) | PdM / UI デザイナー / API 設計者 / QA | **人間が用意すべき 5 大インプットと 4 大参照知識の完全定義**。どこに・どのファイル名とスキーマで置くか、安定 ID の連鎖、デザイナー HTML への `data-ui-id` 付与規約、装置制御特有の `ui-bindings.yaml` と Excel 記述法 |
| **第3章** | [03-brownfield-reverse-spec.md](03-brownfield-reverse-spec.md) | アーキテクト / 既存保守担当 | 既存 Angular 12 コードベースの逆解析手順。`graphify` + `reverse-spec-flow --playbook angular-typescript`（2 経路検算 `ep-diff` / `bnd-diff`）と `aidlc-workflows` Stage 2.1 の使い分け、`.ai-dlc/references/` と `boundary-policy.yaml` への落とし込み |
| **第4章** | [04-step-by-step-ai-workflow.md](04-step-by-step-ai-workflow.md) | 開発者全員（実作業の主手順書） | **Day 0（初回環境構築）から Day 1〜N（案件ごとの要件投入→Gate 0→設計承認→テスト先行生成→Angular 12 実装→Gate 1〜4→設計書逆生成→PR 完了）までの全ステップ完全手順**。人間と AI の役割分担を 1 ステップずつ明記 |
| **第5章** | [05-angular12-implementation-patterns.md](05-angular12-implementation-patterns.md) | フロントエンド開発者 / レビュアー | Angular 12 厳守の実装・テスト設計標準。NgModule 遅延ロード、`app-routing.module.ts` ワイルドカード罠の回避、RxJS `BehaviorSubject` + `exhaustMap` + `takeUntil` による装置制御ダッシュボード状態機械、Karma `json-summary` 設定、Jasmine テスト定石 |
| **第6章** | [06-skills-prompts-and-mcp-guide.md](06-skills-prompts-and-mcp-guide.md) | AI 推進担当 / 開発者 | Claude Code・GitHub Copilot（VS Code / CLI）・Kiro それぞれの設定手順、Skills（`ng12-00`〜`07`）と `install.sh`、Angular CLI MCP ブリッジ方式、ハイブリッド運用法 |
| **第7章** | [07-review-checklists-and-hil.md](07-review-checklists-and-hil.md) | 安全責任者 / レビュアー / QA | 段階別チェックリスト（⚙機械検査 vs 👁人間判断）、コマンド送信口からの逆引き安全コード監査手順、ローカルシミュレータと実機確認（HIL）署名手順 |

### 実戦投入キット（コピー即利用可能）

| カテゴリ | ディレクトリ / ファイル | 用途 |
| --- | --- | --- |
| **キット導入手順＆自動インストーラ** | [kit/README.md](kit/README.md)<br/>[kit/install.sh](kit/install.sh) | 既存 Angular 12 リポジトリへのマルチホスト（`claude,copilot,kiro,codex,cursor,opencode`）安全な一括配置スクリプトと対応表 |
| **環境・境界・MCP 設定** | [kit/configs/AGENTS.md](kit/configs/AGENTS.md)<br/>[kit/configs/aidlc.config.ng12.yaml](kit/configs/aidlc.config.ng12.yaml)<br/>[kit/configs/boundary-policy.ng12.yaml](kit/configs/boundary-policy.ng12.yaml)<br/>[kit/configs/dual-node-ng.sh](kit/configs/dual-node-ng.sh)<br/>[kit/configs/mcp/](kit/configs/mcp/)<br/>[kit/configs/aidlc-memory/](kit/configs/aidlc-memory/) | Angular 12 プロジェクト直下に配置するエージェント憲法、Dual-Node ラッパー、ハーネス設定、5 ゾーン境界定義、ブリッジ方式 MCP 設定（`--local-only` + `NG_DISABLE_VERSION_CHECK=true`）、`aidlc-workflows` 用 Memory ルール |
| **Angular 12 専用 Skills（全 8 種）** | [kit/skills/ng12-00-brownfield-reverse-spec/SKILL.md](kit/skills/ng12-00-brownfield-reverse-spec/SKILL.md)<br/>[kit/skills/ng12-01-context-and-boundary/SKILL.md](kit/skills/ng12-01-context-and-boundary/SKILL.md)<br/>[kit/skills/ng12-02-dashboard-action-impl/SKILL.md](kit/skills/ng12-02-dashboard-action-impl/SKILL.md)<br/>[kit/skills/ng12-03-excel-subsystem-gate/SKILL.md](kit/skills/ng12-03-excel-subsystem-gate/SKILL.md)<br/>[kit/skills/ng12-04-self-healing-fix/SKILL.md](kit/skills/ng12-04-self-healing-fix/SKILL.md)<br/>[kit/skills/ng12-05-reverse-spec-doc/SKILL.md](kit/skills/ng12-05-reverse-spec-doc/SKILL.md)<br/>[kit/skills/ng12-06-openapi-draft/SKILL.md](kit/skills/ng12-06-openapi-draft/SKILL.md)<br/>[kit/skills/ng12-07-device-model-and-simulator/SKILL.md](kit/skills/ng12-07-device-model-and-simulator/SKILL.md) | `.github/skills/`・`.claude/skills/`・`.kiro/skills/` 等にそのまま配置して使う Angular 12 装置制御ダッシュボード専用の 8 つの Agent Skills（OpenAPI たたき台・装置モデル＆ゼロ依存シミュレータ含む） |
| **段階別プロンプト集** | [kit/prompts/00-setup-and-reverse-spec.prompts.md](kit/prompts/00-setup-and-reverse-spec.prompts.md)<br/>[kit/prompts/01-input-authoring-assist.prompts.md](kit/prompts/01-input-authoring-assist.prompts.md)<br/>[kit/prompts/02-aidlc-interactive.prompts.md](kit/prompts/02-aidlc-interactive.prompts.md)<br/>[kit/prompts/03-autonomous-loop-and-review.prompts.md](kit/prompts/03-autonomous-loop-and-review.prompts.md)<br/>[kit/prompts/04-change-escalation-and-hil.prompts.md](kit/prompts/04-change-escalation-and-hil.prompts.md) | 逆解析、OpenAPI たたき台・インプット作成補助、`/aidlc` 対話進行、自律ループ、仕様変更（`R-change-request`）・3 ラウンド未収束エスカレーション（`R-escalation`）・実機確認（HIL）までのプロンプト集 |
| **装置制御ダッシュボード完全記入サンプル** | [kit/inputs-example/](kit/inputs-example/) | **Gate 0 ＋ 4 段階装置モデル検査通過済み** の一式：要件定義書、Before/After デザイン HTML/CSS、OpenAPI 3.1（および `x-review` たたき台実例）、`device-model.yaml`（`SAF-001`〜`006` + 非常停止）、`ui-bindings.yaml`、Excel テスト仕様表（11 ケース）、参照ドキュメント 4 種 |

---

## 4. 最短導入ロードマップ（全体俯瞰）

初めて既存の Angular 12 プロジェクトへ適用する際は、以下の **5 フェーズ** を順番に実施する。

1. **【初回のみ】Phase 0: Dual-Node 環境・MCP・AI-DLC 基盤のセットアップ**（所要目安: 1〜2 時間）
   - Angular 12 用 Node（v14.21 / v16.20）と AI ツール・ハーネス用 Node（v22 / v24）を分離配置し、`karma.conf.js` に `json-summary` レポーターを追加して既存テストのベースラインを記録する。
   - `aidlc-workflows`、`graphify-mcp`、Angular CLI MCP（`--read-only`）、および本キットの `configs/`・`skills/` を配置する（詳細: [第1章](01-architecture-and-toolchain.md)・[第4章 §1](04-step-by-step-ai-workflow.md)）。
2. **【初回のみ】Phase 1: 既存 Angular 12 コードベースの逆解析と境界確定**（所要目安: 0.5〜2 日）
   - `graphify extract` で AST グラフを生成し、`reverse-spec-flow --playbook angular-typescript`（中〜大規模・仕様書不在時）または `aidlc-workflows` Stage 2.1 `reverse-engineering` で既存画面・共通 HTTP 基盤・インターセプター・状態管理を洗い出す。
   - `.ai-dlc/references/*.md` と `.ai-dlc/config/boundary-policy.yaml` を確定・コミットする（詳細: [第3章](03-brownfield-reverse-spec.md)）。
3. **【画面案件ごと】Phase 2: 人間によるインプット整備と Gate 0 機械検証**（所要目安: 2〜4 時間）
   - 要件定義（`REQ-*`）、デザイン HTML/CSS（`data-ui-id` 付与）、REST API 仕様（OpenAPI `operationId`）、`ui-bindings.yaml`、Excel サブシステムテスト仕様書（`ST-*`, `@ui-id`）を `.ai-dlc/inputs/` に配置する。
   - `aidlc:parse-excel` と `aidlc:validate-inputs`（Gate 0）を実行し、エラー 0 件になった対応表 `binding-matrix.md` を人間がレビューして凍結する（詳細: [第2章](02-human-inputs-and-contracts.md)）。
4. **【画面案件ごと】Phase 3〜4: テストファースト実装と段階的品質ゲート突破**（所要目安: 30 分〜2 時間）
   - Skill `ng12-01`（変更影響マップ作成＆人間による Plan Approval）→ Skill `ng12-03`（Excel から Playwright テスト先行生成）→ Skill `ng12-02`（Angular 12 NgModule/RxJS 実装＋Karma 単体テスト）を実行する。
   - Gate 1（境界）→ Gate 2（本番ビルド＋Lint）→ Gate 3（Karma カバレッジ）→ Gate 4（Excel 由来 Playwright＋Mutation 検証）を全通過するまで Skill `ng12-04` で修復する（詳細: [第4章](04-step-by-step-ai-workflow.md)・[第5章](05-angular12-implementation-patterns.md)）。
5. **【画面案件ごと】Phase 5: リバース設計書生成と人間による受入レビュー**（所要目安: 30 分〜1 時間）
   - Skill `ng12-05` で 4 軸の設計書（流用差分図・状態遷移図・API シーケンス図・要件追跡表）を生成し、`git diff` と合わせて人間が最終確認して PR を作成する（詳細: [第4章 §6](04-step-by-step-ai-workflow.md)）。

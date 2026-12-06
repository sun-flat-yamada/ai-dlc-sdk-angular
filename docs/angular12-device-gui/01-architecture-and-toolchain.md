# 第1章: 全体アーキテクチャと4大外部ツールの統合設計

本章では、Angular 12 の既存コードベースを破壊せずに現代の AI エージェント・MCP・ハーネス群を稼働させるための **実行基盤アーキテクチャ** と、4 つの外部エコシステム（`aidlc-workflows` / `reverse-spec-flow` / `graphify` / `angular.dev/ai/mcp`）および `ai-dlc-sdk-angular` の具体的な統合設計を解説する。

---

## 1. 設計の基本原則: 「決定論はツールへ、知識は LLM へ、判断は人間へ」

装置制御用 GUI は、誤動作・二重送信・状態不整合が物理装置の停止や破損に直結する。そのため、本アーキテクチャは [awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows) の 4 原則（Four Tenets）と `ai-dlc-sdk-angular` の単一正本原則を組み合わせ、以下の責務分離を徹底する。

| 層 | 担い手 | 役割 | 絶対に任せてはならないこと |
| --- | --- | --- | --- |
| **判断（Judgement）** | **人間**（PdM / 装置設計 / UI / QA） | 要件・安全インターロック条件の定義、`ui-bindings.yaml` の確定、Excel 受入テスト仕様の作成、Plan Approval、最終 PR 承認 | 曖昧な散文のまま「いい感じに繋いで」と AI に丸投げすること |
| **決定論（Determinism）** | **ツール / センサー / ゲート** | Gate 0（ID 突合）、Graphify（AST 網羅検算・影響探索）、Gate 1（`git diff` 境界強制）、Gate 2〜3（Angular 12 コンパイラ・Karma）、Gate 4（AST 検査＋Playwright＋Mutation 検査） | 自然言語の意味解釈や推測 |
| **知識（Knowledge）** | **LLM エージェント + Skills** | 既存 Angular 12 コードの読解、NgModule / RxJS パターンに沿った実装コード生成、単体テスト・Playwright コード記述、失敗ログからの原因特定 | 仕様の創作、期待値の書き換え、テストスキップ、Angular バージョン勝手アップグレード |

---

## 2. 4大外部ツール＋SDKハーネスの適材適所マッピング

機能の重複（二重管理）を防ぐため、各ツールの「使う機能」と「使わない（または制限する）機能」を下表の通り厳密に定義する。

### 2.1 ツール統合マトリクス

| ツール / リポジトリ | 採用する機能・場面 | 使わない／制限する機能と理由 |
| --- | --- | --- |
| **[awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows)** | ・`/aidlc` オーケストレーターによる段階進行と承認ゲート<br/>・`aidlc/spaces/<space>/memory/`（`project.md`, `phases/construction.md`）による Angular 12 恒久ルールの自動注入<br/>・`aidlc-knowledge`（DocumentKB）による既存仕様書・ハードウェア制約書の索引化<br/>・Stage 2.1 `reverse-engineering`（小〜中規模コードベースの CodeKB 9 文書生成）<br/>・Stage 3.5 `code-generation` の **Plan Approval Guard**（計画承認前のコード書込ブロック） | ・大規模・無仕様レガシーに対する素の Stage 2.1 単独実行（自己申告でファイル数え漏れが起きうるため、`graphify` 検算または `reverse-spec-flow` と必ず組み合わせる） |
| **[aws-samples/sample-reverse-spec-flow](https://github.com/aws-samples/sample-reverse-spec-flow)** | ・既存 Angular 12 アプリの仕様書が存在しない／肥大化している場合の初回徹底逆解析（`./init.sh <src> <name> maintenance --playbook angular-typescript`）<br/>・`angular-typescript` Playbook の **2経路列挙突合（`ep-diff` / `bnd-diff`）** による画面・動的モーダル・REST 呼び出しの 100% 洗い出し<br/>・生成された `specs/source-index.md`（ソース→仕様の逆引き）と `observed-anomalies.md`（既存バグ・デッドコード記録） | ・画面追加ごとの毎回実行（初回または大規模改修前のみで十分）<br/>・Angular 12 を維持する保守開発における `rebuild` 目的（`specs/rebuild/` 技術中立層）のフル生成（`maintenance` 目的を選択して工数を最適化する） |
| **[Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify)** | ・`GRAPHIFY_BACKEND=none graphify extract src --code-only` による決定論的 TypeScript AST グラフ生成とファイル分母検算<br/>・**`graphify-mcp`** サーバー常駐による開発中の高速探索（`query_graph`, `get_neighbors`, `shortest_path`, `god_nodes`）<br/>・`graphify affected "<Symbol>"` による共通 Service / Model 利用箇所の影響範囲（Blast Radius）特定<br/>・コード変更後の `graphify update .`（LLM コスト 0 の差分更新） | ・**Angular `.html` テンプレートや OpenAPI `.yaml` の網羅確認に Graphify を使うこと**（後述 §2.3 の通り、Graphify の `--code-only` は `.html` と OpenAPI YAML をノード化しないため、そこは `angular-typescript` Playbook と `validate-inputs.ts` が担う） |
| **[Angular CLI MCP (`angular.dev/ai/mcp`)](https://angular.dev/ai/mcp)** | ・`NG_DISABLE_VERSION_CHECK=true npx -y @angular/cli@22.3.0 mcp --read-only --local-only` での起動<br/>・**`list_projects`**: `angular.json`（v1 スキーマ）からプロジェクト名・`sourceRoot`・`prefix`（例: `app`）・Architect ターゲット構成を正確に取得<br/>・**`search_documentation`**（`--local-only` を外すオンライン環境のみ・条件付き）: RxJS 連携や `HttpClient` 等の基本概念確認（※必ず Angular 12 互換性フィルタを通す） | ・**`get_best_practices` / `onpush_zoneless_migration` / `ai_tutor` の適用禁止**: Angular 20〜22 の Standalone / Signals / `@if` / `inject()` を指示し Angular 12 を破壊するため<br/>・**MCP 経由の `run_target` / `devserver_start` 禁止**: MCP プロセス（Node 22+）上で Angular 12 CLI を叩くと OpenSSL 3 エラーで落ちるため、ビルド・テストは必ず Dual-Node ラッパー経由で実行する |
| **`ai-dlc-sdk-angular` ハーネス機構** | ・`ui-bindings.yaml` JSON Schema による UI ⇄ API ⇄ 状態契約<br/>・`device-model.yaml` による 4 段階安全検査＋`safety-matrix.md` 自動生成<br/>・`aidlc:parse-excel` による QA Excel テスト仕様の構造化＋SHA-256 保護<br/>・`aidlc:validate-inputs`（Gate 0）による実装前の 6 種インプット完全突合<br/>・`aidlc:guard`（Gate 1）による 5 ゾーン境界検査と自動 Revert<br/>・`subsystem-kit.ts` + Gate 4（AST 検査＋Playwright＋6 種ミューテーション検証） | ・Angular 22 専用の標準 Skills（`02-angular-panel-impl` 等）の無改造流用 → **本キット同梱の Angular 12 専用 Skills（`ng12-00`〜`ng12-07`）を `aidlc.config.yaml` の `skills:` で指定する** |

---

### 2.2 Angular CLI MCP（`angular.dev/ai/mcp`）を Angular 12 で扱う際の重要な技術的注意点

`angular.dev/ai/mcp` で提供される公式 MCP サーバー（`@angular/cli` v20.2 以降に内蔵）は、最新 Angular（v21〜v22）向けに設計されている。Angular 12 プロジェクトで活用する際は、各ツールの挙動を正確に理解して制御する必要がある。

| Angular MCP ツール名 | Angular 12 での互換性 | 具体的な扱い方（`AGENTS.md` と MCP 設定で制御） |
| --- | --- | --- |
| `list_projects` | **◎ 完全利用可** | Angular 12 の `angular.json`（`version: 1`）を正しく読み取り、アプリ名、`root`、`sourceRoot`、セレクタ `prefix` を返す。初回調査で積極利用する |
| `search_documentation` | **△ 参照可（`--local-only` 無効時のみ・要フィルタ）** | `angular.dev`（v22 系）へ外部通信して検索する（標準設定の `--local-only` 指定時は登録されない）。オンライン環境で有効化する場合も `@if`・`signal()`・`input()`・`standalone`・`inject()`・`FormRecord` 等の v14+ 機能は **絶対に使わない** よう `AGENTS.md` で縛る |
| `get_best_practices` | **× 使用禁止（有害）** | 「`standalone: true` はデフォルトなので書くな」「`*ngIf` ではなく `@if` を使え」「Signal Forms を使え」という **Angular 22 専用のベストプラクティス文字列** を返し、AI のコンテキストを汚染してコンパイル不能コードを生むため呼び出しを禁止する |
| `onpush_zoneless_migration` | **× 使用禁止** | Zoneless / Signal 移行用のため Angular 12 では非対応（`--read-only` フラグにより変更系ツール群と併せて抑止する） |
| `devserver_start` / `stop` / `wait_for_build` / `run_target` | **× 直接実行非推奨** | `--read-only` 指定時は登録されない。ビルド・単体テスト・開発サーバー起動は Node 14 を使用する `dual-node-ng.sh`（またはサンドボックスの `PROJECT_NODE_VERSION`）から実行する |

> **結論**: MCP 設定ファイル（`.vscode/mcp.json` / `.mcp.json` / `.kiro/settings/mcp.json`）では必ず `"args": ["-y", "@angular/cli@22.3.0", "mcp", "--read-only", "--local-only"]` と `"env": { "NG_DISABLE_VERSION_CHECK": "true" }` を指定し（`--local-only` で外部通信ツールを抑止してオフライン・サンドボックス安全化）、`AGENTS.md` に「`get_best_practices` 呼び出し禁止・Angular 12 API フェンス優先」を明記する（設定ファイル実物は [kit/configs/mcp/](kit/configs/mcp/) に収録）。

---

### 2.3 Graphify を Angular 12 + OpenAPI プロジェクトで使う際の 3 つの重要な仕様特性

`graphify` のソースコード実装上、Angular + REST API 開発者が必ず知っておくべき仕様が 3 点ある。

1. **TypeScript（`.ts`）は Tree-sitter AST で高精度に解析される**:
   - クラス、インターフェース、メソッド、コンストラクタ DI の型参照、`@Component` / `@Injectable` / `@NgModule` デコレータ参照（`EXTRACTED` エッジ）、`tsconfig.json` の `paths` / `baseUrl` エイリアス、遅延ロードの動的 `import('./features/...')` まで決定論的にグラフ化される。
2. **HTML テンプレート（`*.component.html`）と CSS/SCSS は `--code-only` では AST ノードにならない**:
   - Graphify は `.html` を `DOC_EXTENSIONS`（ドキュメント扱い）に分類しており、`@Component({ templateUrl: './xxx.component.html' })` から HTML 内の子コンポーネントセレクタへの AST エッジは張らない。
   - **対策**: テンプレート内の親子埋め込み関係や `data-ui-id` の網羅検査は、逆解析時は `reverse-spec-flow` の `angular-typescript` Playbook（`gate-snippets.sh ep-diff`）、実装時は Gate 0（`validate-inputs.ts`）で機械的に担保する。
3. **OpenAPI YAML（`*.openapi.yaml`）は Graphify の YAML パーサーが意図的にスキップする**:
   - Graphify の `yaml_config.py` は設定ファイル（`angular.json`, `package.json`, `tsconfig.json`, CI 設定等）を対象とし、`openapi` + `paths` を持つデータスキーマ YAML はノード爆発防止のためスキップする。また、`graphify cluster-only` は環境変数に API キーや `claude` CLI があると LLM でコミュニティ名を生成して外部通信しうる。
   - **対策**: バッチでのグラフ構築時は必ず `GRAPHIFY_BACKEND=none graphify extract . --code-only` を使用し、OpenAPI と UI・テスト間の整合性は Gate 0（`validate-inputs.ts`）に一元化する。

---

## 3. Dual-Node 実行環境アーキテクチャ（Angular 12 と現代 AI ツール群の共存）

Angular 12（`@angular/core@~12.2.x`, `@angular-devkit/build-angular@~12.2.x`, TypeScript `~4.2.x`〜`~4.3.x`）の最大の環境課題は **Node.js ランタイムの世代ギャップ** である。

### 3.1 なぜ 2 つの Node.js が必要か

| 実行対象 | 必要な Node.js バージョン | 理由 |
| --- | --- | --- |
| **既存 Angular 12 本体**<br/>（`ng build`, `ng serve`, `ng test` [Karma], `ng lint`, `npm ci`） | **Node.js 14.21.x LTS（推奨・公式サポート範囲 `^12.14.0 \|\| ^14.15.0`）**<br/>（※ Node 16 は Angular 13 以降の公式対象。Node 18/20 の場合は `NODE_OPTIONS=--openssl-legacy-provider` が必要だが `node-sass` 等では失敗する） | Angular 12 の内部 Webpack が MD4 ハッシュを使用しており、Node 17 以降の OpenSSL 3.0 デフォルト設定では `Error: error:0308010C:digital envelope routines::unsupported` (`ERR_OSSL_EVP_UNSUPPORTED`) でクラッシュするため |
| **AI ハーネス・MCP・E2E ゲート**<br/>（Copilot CLI / Claude Code / `aidlc-workflows` [Bun] / `@angular/cli` MCP / `tsx` / `zod` / `exceljs` / `Playwright`） | **Node.js 22 LTS または 24 LTS**<br/>（＋ `graphify` 用 **Python 3.11.5+**、`aidlc-workflows` 用 **Bun 1.2+**） | Playwright 最新版、`@angular/cli` MCP、`tsx` v4、`vitest` v5 等が `engines: { node: ">=20" / ">=22" }` を要求するため |

### 3.2 推奨ディレクトリ＆ランタイム分離構成

既存 Angular 12 ルートの `package.json` と `package-lock.json`（npm v6/v7 形式）に現代のハーネス用パッケージを混ぜると、`npm ci` が壊れる。そのため、以下の通り **ランタイムと `node_modules` を明確に分離** する。

```mermaid
flowchart LR
  subgraph Runtime22["システム標準 PATH: Node 22/24 + Python 3.12 + Bun"]
    AI["AI エージェント CLI / IDE<br/>(Claude Code / Copilot / Kiro)"]
    MCP1["graphify-mcp<br/>(Python 3.12)"]
    MCP2["@angular/cli mcp --read-only --local-only<br/>(Node 22/24)"]
    HARNESS[".ai-dlc/tools/* (tsx)<br/>Gate 0, Gate 1, Gate 4 (Playwright)"]
  end

  WRAP["scripts/dual-node-ng.sh<br/>(/opt/project-node / nvm / fnm Node 14 優先)"]

  subgraph Runtime14["プロジェクト専用ランタイム: Node 14.21 LTS"]
    NG_BUILD["ng build --configuration production"]
    NG_LINT["ng lint / eslint"]
    NG_TEST["ng test --watch=false --code-coverage"]
    NG_SERVE["ng serve --port <freePort>"]
  end

  AI --> MCP1 & MCP2
  AI --> HARNESS
  AI --> WRAP
  HARNESS --> WRAP
  WRAP --> NG_BUILD & NG_LINT & NG_TEST & NG_SERVE
```

1. **Docker / DevContainer サンドボックス内の構成（推奨）**:
   - `npm run aidlc:install` が Angular 12 を自動検出し、ベースイメージ `node:24-bookworm-slim` に `PROJECT_NODE_VERSION=14.21.3` を `/opt/project-node/bin` へ導入してハーネス依存を `.ai-dlc/package.json` へ自動隔離する。
   - Python 3.11+（`uv` + `graphifyy[mcp]`）および `bun`（`aidlc-workflows` 用）を必要に応じて追加する。
2. **ハーネス依存パッケージの分離**:
   - Angular 12 ルートの `package.json` には `dependencies` / `devDependencies` を一切追加しない（`aidlc:*` / `sandbox` スクリプトの追記のみ）。
   - ハーネス用の TypeScript ツール・Playwright・Excel パーサーは `.ai-dlc/package.json`（Node 24 用）に独立インストールされる。
3. **`scripts/dual-node-ng.sh` による透過的呼び分け**:
   - [kit/configs/dual-node-ng.sh](kit/configs/dual-node-ng.sh) を配置すると、`aidlc.config.yaml` の Gate 2（`build` / `lint`）・Gate 3（`unit`）および `playwright.subsystem.config.ts`（`scripts/dual-node-ng.sh` を自動検出）がすべて Node 14（クリーンな `PATH`）で Angular CLI を実行する。

---

## 4. 対象リポジトリの最終ディレクトリ配置マップ

本ガイドの全構成要素を既存の Angular 12 リポジトリへ導入した際の全体レイアウトは以下の通りとなる。各フォルダが **誰の持ち物か（人間 / 既存資産 / ツール生成 / AI 作業領域）** と **境界ゾーン（Gate 1）** が一目で対応している。

```text
<your-angular12-device-gui>/                 # 既存 Angular 12 リポジトリルート
├── AGENTS.md                                # [immutable / 人間設定] AI エージェント共通憲法 (Angular 12 厳守・MCP・Graphify 規約)
├── CLAUDE.md                                # [immutable / 人間設定] Claude Code 用導線 (@AGENTS.md 参照)
├── angular.json                             # [immutable / 既存] Angular 12 CLI ワークスペース定義 (version: 1)
├── karma.conf.js                            # [immutable / 初回整備] json-summary レポーター追加済み Karma 設定
├── package.json                             # [immutable / 既存] Angular 12 依存関係 (~12.2.0, rxjs ~6.6/7.x, TS ~4.3)
├── tsconfig.json / tsconfig.app.json        # [immutable / 既存] TypeScript 設定
│
├── src/                                     # 既存 Angular 12 アプリケーションソース
│   ├── app/
│   │   ├── core/                            # [immutable] 共通 HTTP 基盤 (ApiClientService), 認証/装置状態監視, Interceptor
│   │   ├── shared/                          # [immutable] 共通 UI 部品 (ボタン, 確認ダイアログ, LED, パイプ), スタイル変数
│   │   ├── app.module.ts                    # [extensible] ルート NgModule (遅延ロード画面の場合は原則変更不要)
│   │   ├── app-routing.module.ts            # [extensible] ルート定義 (※ワイルドカード '**' の直前に新画面 loadChildren を追記)
│   │   ├── layout/sidebar-nav.component.ts  # [extensible] ナビゲーションメニュー配列への新ダッシュボード項目追記
│   │   ├── api/
│   │   │   └── device-control/              # [rebuildable] 今回 AI が実装する REST API アクション Service & 型定義 + *.spec.ts
│   │   └── features/
│   │       ├── legacy-dashboard/            # [deletable] 置換対象の旧仮ダッシュボード (要件に応じ削除または保持)
│   │       └── device-dashboard/            # [rebuildable] 今回 AI が実装する装置制御ダッシュボード Module / Component / State + *.spec.ts
│   └── styles/                              # [immutable] 既存デザイントークン・共通 SCSS/CSS
│
├── scripts/
│   └── dual-node-ng.sh                      # [immutable] Node 14/16 で Angular 12 CLI を実行するラッパー
│
├── graphify-out/                            # [ignored / ツール生成] Graphify が生成するローカル AST コードグラフ
│   ├── graph.json                           #   graphify-mcp が配信するシンボル・呼び出し・依存グラフ
│   ├── GRAPH_REPORT.md                      #   God Nodes (結合中心)・サブシステム構造サマリ
│   └── manifest.json                        #   差分更新 (graphify update .) 用ハッシュ台帳
│
├── aidlc/                                   # [ignored (Gate 1) / aidlc-workflows 管理] 対話型ライフサイクル状態・知識・監査記録
│   └── spaces/default/
│       ├── memory/
│       │   ├── project.md                   #   [人間設定] Angular 12 恒久ルール・装置安全規約
│       │   └── phases/construction.md       #   [人間設定] Construction フェーズのテストファースト・検証規約
│       ├── knowledge/
│       │   ├── documents/                   #   [人間配置] ハードウェア仕様書・既存運用マニュアル原本
│       │   └── documentkb/                  #   [ツール生成] /aidlc knowledge onboard で索引化された文書 KB
│       ├── codekb/                          #   [AI+人間承認] Stage 2.1 reverse-engineering の 9 成果物
│       └── intents/<YYMMDD>-device-dashboard/ # 案件ごとの進行状態・Plan Approval 証跡・レビュー記録
│
├── .ai-dlc/                                 # AI-DLC 契約・品質ゲート・入出力ワークスペース
│   ├── config/                              # [immutable]
│   │   ├── aidlc.config.yaml                #   ゲートコマンド (dual-node-ng.sh)・カバレッジ閾値・ループ上限 N
│   │   ├── boundary-policy.yaml             #   5 ゾーン境界定義 (immutable/extensible/rebuildable/deletable/ignored)
│   │   └── schemas/ui-bindings.schema.json  #   ui-bindings.yaml のエディタ補完・Gate 0 検証用 JSON Schema
│   ├── references/                          # [immutable / Phase 1 で整備] プロンプトへ常時注入する既存コードベースの不変知識
│   │   ├── existing-architecture.md         #   既存 Angular 12 のモジュール階層・ルーティング・状態管理方式
│   │   ├── reusable-catalog.md              #   必ず流用すべき共通 Service / Component / Error 型の公開シグネチャ集
│   │   ├── device-control-constraints.md    #   装置制御制約 (二重送信抑止, インターロック, ポーリング周期, 解像度)
│   │   └── coding-and-test-conventions.md   #   Angular 12 記述標準 & Karma/Jasmine・Playwright テスト規約
│   ├── inputs/                              # [immutable / 案件ごとに人間が配置・凍結] ★コード生成の単一正本群★
│   │   ├── requirements/                    #   1. 機能・非機能・安全要件 (REQ-DASH-*.md)
│   │   ├── ui-design/                       #   2. デザイン HTML/CSS (data-ui-id 付与済み device-dashboard.html/.css)
│   │   ├── api-specs/                       #   3. REST API 仕様 (OpenAPI 3.1: device-control.openapi.yaml; 元資料は sources/)
│   │   ├── device-model/                    #   4. 装置モデル・安全制約 (device-model.yaml: SAF-*, allowedIn, emergency, staleAfter)
│   │   ├── ui-bindings/                     #   5. 画面要素 ⇄ API ⇄ 状態遷移契約 (ui-bindings.yaml)
│   │   ├── subsystem-tests/                 #   6. QA サブシステムテスト仕様書 (ST-DASH-*.xlsx)
│   │   └── human-baseline/                  #   7. (任意) QCD 比較用人間開発実績 (human-qcd.json)
│   ├── tools/                               # [immutable] Gate 0〜4 検証・OpenAPI/装置モデル検査・Excel 変換 (Node 22/24 で実行)
│   └── outputs/                             # [rebuildable, git-ignored]
│       ├── generated-tests/                 #   subsystem-cases.{json,md} および Playwright E2E (*.spec.ts)
│       ├── reports/                         #   binding-matrix.md, safety-matrix.md, openapi-review.md, change-impact-map.md
│       └── reverse-docs/                    #   人間レビュー用 4 軸リバース設計書 (01〜04-*.md)
│
└── .github/skills/ (または .claude/skills/, .kiro/skills/) # [immutable] kit/install.sh で一括配置可
    ├── ng12-00-brownfield-reverse-spec/SKILL.md
    ├── ng12-01-context-and-boundary/SKILL.md
    ├── ng12-02-dashboard-action-impl/SKILL.md
    ├── ng12-03-excel-subsystem-gate/SKILL.md
    ├── ng12-04-self-healing-fix/SKILL.md
    ├── ng12-05-reverse-spec-doc/SKILL.md
    ├── ng12-06-openapi-draft/SKILL.md
    └── ng12-07-device-model-and-simulator/SKILL.md
```

> **別リポジトリ出力になるもの**: 初回に [aws-samples/sample-reverse-spec-flow](https://github.com/aws-samples/sample-reverse-spec-flow)（または `codebase-atlas`）を実行した場合、解析対象を一切汚さない設計のため、隣に `<your-angular12-device-gui>-spec/` リポジトリが作られる。そこから得られた知見を上記の `.ai-dlc/references/*.md` に凝縮して配置し、詳細仕様 `specs/source-index.md` は必要時に参照する二段構えを採る（詳細は [第3章](03-brownfield-reverse-spec.md)）。

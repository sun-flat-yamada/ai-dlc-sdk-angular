---
name: ng12-00-brownfield-reverse-spec
description: "Analyze an existing Angular 12 codebase with Graphify AST graphs, Angular CLI MCP (list_projects), and 2-route enumeration to generate .ai-dlc/references/*.md and .ai-dlc/config/boundary-policy.yaml without modifying application source code."
---

# ng12-00 — 既存 Angular 12 コードベース逆解析と参照知識・境界定義の整備

## Role

既存の Angular 12 リポジトリを非破壊で解析し、後続のすべての AI 実装ステップが参照する **4 つの不変リファレンス文書（`.ai-dlc/references/*.md`）** と **5 ゾーン境界定義（`.ai-dlc/config/boundary-policy.yaml`）** を事実根拠（`path:line`）付きで作成する。
このステップでは **`src/` 配下のアプリケーションコードを 1 文字も変更してはならない**。

## Read

1. ルート設定ファイル群:
   - `package.json`（`@angular/core`, `@angular/cli`, `rxjs`, `typescript`, UI ライブラリ、`scripts` を確認）
   - `angular.json`（プロジェクト名、`sourceRoot`、`prefix`、`architect.build.budgets`、`architect.test`、`architect.lint` を確認）
   - `tsconfig.json`, `tsconfig.app.json`, `tsconfig.spec.json`（`strict`, `strictTemplates`, `paths`, `baseUrl` を確認）
   - `karma.conf.js` または `jest.config.js`（テストランナーと `coverageReporter` の `json-summary` 有無を確認）
2. コードグラフ・外部逆解析成果物（存在する場合、必ず Grep より先に読む）:
   - `graphify-out/GRAPH_REPORT.md`（God Nodes・サブシステム分割・循環参照を確認）
   - `graphify-mcp` の `god_nodes`, `graph_stats`, `query_graph`（または CLI `graphify god-nodes --top 20`）
   - `angular-cli` MCP の `list_projects`（※ **`get_best_practices` は絶対に呼ばないこと**）
   - 隣に `<repo>-spec/specs/`（`reverse-spec-flow` 出力）または `aidlc/spaces/default/codekb/` がある場合は、その `overview.md`, `architecture.md`, `api-documentation.md`, `component-inventory.md`
3. 既存の中核ソースコード（Graphify で特定した主要ファイルのみを開く）:
   - `src/app/app.module.ts`, `src/app/app-routing.module.ts`
   - `src/app/core/**`（HTTP ラッパー、HTTP Interceptor、エラー型、装置状態監視 Service、認証／権限 Guard）
   - `src/app/shared/**`（`SharedModule` が `exports` している共通 UI コンポーネント、確認モーダル、Pipe、Directive）
   - `src/styles/**` または `src/styles.scss` / `src/styles.css`（CSS カスタムプロパティ・SCSS 変数）
   - 既存の代表的な Feature Module 1〜2 画面（状態管理方式と `*.spec.ts` の書き方を確認）

## Do

1. **ツールチェーンと RxJS 世代の確定**:
   - `rxjs` が `6.6.x` か `7.x` かを確定する。`6.6.x` の場合は `firstValueFrom` / `lastValueFrom` / `throwError(() => err)` が使用不可であることを太字の制約として記録する。
   - `enableIvy` の設定値、`strictTemplates` の有無、Lint 実行手段（`ng lint` vs `eslint`）を記録する。
2. **2 経路による画面・通信基盤の突合確認**:
   - ルーティング定義（`RouterModule.forRoot` / `forChild`）と、動的生成されるモーダル／ダイアログ（`MatDialog` や独自 Modal Service）の両方を洗い出す。
   - `app-routing.module.ts` にワイルドカード `{ path: '**', ... }` が存在する場合、その行位置と「新ルートは必ずその直前に挿入する」ルールを記録する。
   - HTTP 呼び出しが `HttpClient` 直叩きか、共通ラッパー（例: `ApiClientService`）経由か、および `HttpInterceptor` が Base URL（例: `/api/v1`）や認証ヘッダー・エラー変換を自動付与しているかを `path:line` 付きで特定する。
3. **流用カタログの抽出**:
   - 後続の AI がソースを再読しなくても正しく `import` して使えるよう、共通 Service・共通 Component（`@Input()` / `@Output()` 一覧）・共通 Error クラスの **正確な TypeScript シグネチャ** を書き出す。
   - コードから確認できない事項は推測で埋めず、`UNKNOWN: <未確定事項>` として明記し人間に確認を求める。
4. **5 ゾーン境界の分類**:
   - 既存の `core`, `shared`, `styles`, ルート設定群を `immutable` に分類する。
   - `app-routing.module.ts` およびナビゲーションメニュー定義ファイルを `extensible` に分類する。
   - 今回開発予定の Feature / API ディレクトリと `.ai-dlc/outputs/**` を `rebuildable` に分類する。
   - 他画面の業務モジュールやビルド生成物を `ignored` に分類する。

## Write

以下の 5 ファイルを作成・更新する（すべての技術的事実に `path:line` または設定ファイル名を添えること）:

1. `.ai-dlc/references/existing-architecture.md`
   - 技術スタック表（正確なバージョン）、モジュール階層図（Mermaid `flowchart`）、ルーティング登録規約（ワイルドカード位置明記）、メニュー追加箇所、状態管理パターン。
2. `.ai-dlc/references/reusable-catalog.md`
   - 流用必須の Service / Error 型 / Component / Pipe / CSS 変数の公開シグネチャと import パス一覧。
3. `.ai-dlc/references/device-control-constraints.md`
   - 対象画面解像度・ビューポート制約、ポーリング周期、タイムアウト、二重送信抑止・インターロック・編集中フォーム保護ルール。
4. `.ai-dlc/references/coding-and-test-conventions.md`
   - Angular 12 構文ホワイトリスト／禁止リスト、ファイル命名規約、Karma/Jasmine（または Jest）テスト記述規約、`karma.conf.js` のカバレッジ設定確認結果。
5. `.ai-dlc/config/boundary-policy.yaml`
   - 実リポジトリのパス構成に合致した 5 ゾーン定義。

## Do not

- `src/`、`package.json`、`angular.json` などの既存ファイルを編集してはならない。
- Angular CLI MCP の `get_best_practices` や `onpush_zoneless_migration` を呼び出してはならない。
- コード裏付けのない仕様を推測で断定してはならない。

## Done when

- 上記 5 ファイルがすべて実コードの正確なパス・型シグネチャに基づいて記述されている。
- `git diff src/` が空（既存ソース無改変）である。
- 人間が確認すべき `UNKNOWN` 項目または `karma.conf.js` 修正要否があれば一覧として提示されている。

# プロンプト集 00: 初回セットアップ＆既存 Angular 12 逆解析（Phase 0〜1）

このファイルには、既存の Angular 12 コードベースへ初めて AI-DLC を導入する際（Phase 0〜1）に、人間がそのままコピー＆ペーストして AI エージェントへ投入する実行プロンプトを収録している。

---

## プロンプト 0-1: 既存テスト・ビルド環境と `karma.conf.js` の非破壊診断

**使う場面**: Phase 0 の最初。既存の `src/` には触れず、Dual-Node 設定要否・RxJS バージョン・Karma の `coverage-summary.json` 出力可否だけを診断させるとき。

```markdown
AGENTS.md を最初に読んでください。アプリケーションコード（`src/**`）は一切変更しないでください。

以下の設定ファイルだけを読み取り、この Angular 12 リポジトリの現状診断レポートを日本語で出力してください：
- `package.json`
- `angular.json`
- `tsconfig.json`, `tsconfig.app.json`, `tsconfig.spec.json`
- `karma.conf.js`（または `jest.config.*`）
- `.eslintrc.json` / `tslint.json`（存在する場合）

【出力してほしい診断項目】
1. Angular コア・CLI・TypeScript・RxJS（6.6 系か 7 系か）の正確なバージョンと、Node 14 / 16 必須条件の確認
2. `angular.json` 内の対象プロジェクト名、`sourceRoot`、コンポーネント `prefix`、`build` / `test` / `lint` ターゲットの有無と本番バンドル `budgets`
3. `karma.conf.js` の `coverageReporter` に `{ type: 'json-summary' }` と `subdir: '.'` が設定されているか（未設定の場合、最小差分で追加すべき正確なコード片を提示すること）
4. ヘッドレス Chrome ランチャー（`ChromeHeadlessCI` 等）の有無
```

---

## プロンプト 0-2: `reverse-spec-flow` (`angular-typescript`) 実行プロンプト（大規模・無仕様コード用）

**使う場面**: 仕様書が存在しない、またはコンポーネント数が多い既存 Angular 12 リポジトリに対し、隣に `./sample-reverse-spec-flow/init.sh ./<ng12-repo> device-gui maintenance --playbook angular-typescript` で仕様抽出リポジトリ `<ng12-repo>-spec/` を作成し、**`<ng12-repo>-spec/` を新しい AI セッションで開いた直後** に投入する。

```markdown
`spec-extraction/AGENTS.md` と `01-code-graph/enumeration.md`（`angular-typescript` Playbook）を最初に完読してください。

解析対象の既存 Angular 12 ソースコードは `<workspace>/<ng12-repo>/` にあります（参照専用・1 文字も変更しないこと。`G-SOURCE-INTACT` で検査されます）。

以下の前提方針で `spec-extraction/AGENTS.md` の `<PLACEHOLDER>` を埋め、Phase 0 から順番に開始してください。各 Phase の完了ゲート（`HOLD-8`）および判断が必要な箇所では必ず停止して私の承認を求めてください。

【このプロジェクトの方針】
- 目的（purpose）: `maintenance`（Angular 12 を維持したまま、新規ダッシュボード画面と REST API アクションを安全に追加・保守するための仕様化）
- 除外対象候補（Phase 0 で確認のうえ `SOURCE_EXCLUDE` に設定）: `node_modules/`, `dist/`, `coverage/`, `.angular/`, 廃止済みの Protractor `e2e/`
- 特に重点的に明らかにしたい事項:
  1. `ep-diff` による全ルート画面と動的生成モーダル／ダイアログの 100% 洗い出し、および `app-routing.module.ts` のワイルドカード位置
  2. `bnd-diff` による `HttpClient` 直呼び出しと共通 HTTP ラッパー（`ApiClientService` 等）・`HttpInterceptor` チェーン（Base URL 付与、認証・排他ヘッダー、エラー変換）の完全特定
  3. 既存画面の状態管理方式（Component フィールド / RxJS `BehaviorSubject` / NgRx 等）と共通 UI 部品（`SharedModule` の公開 `@Input` / `@Output`）
```

---

## プロンプト 0-3: Skill `ng12-00` による `.ai-dlc/references/` 4 文書と `boundary-policy.yaml` の生成

**使う場面**: `GRAPHIFY_BACKEND=none graphify extract . --code-only` を実行した後（および必要に応じてプロンプト 0-2 または `/aidlc` Stage 2.1 を完了した後）、**対象の Angular 12 リポジトリ側セッション** で実行する。

```markdown
`AGENTS.md` および Skill `ng12-00-brownfield-reverse-spec`（`SKILL.md`）を最初に完読し、その手順に厳密に従って作業してください。

【前提】
- `graphify-out/GRAPH_REPORT.md` と `graphify-out/graph.json` が生成済みです。ファイルを闇雲に Grep する前に、必ず Graphify（`graphify-mcp` または `graphify god-nodes` / `graphify explain`）と Angular CLI MCP の `list_projects` を使って中核シンボルと構成を特定してください（※ `angular-cli` MCP の `get_best_practices` は Angular 22 用のため絶対に呼ばないこと）。
- `src/**` を含む既存アプリケーションコードは 1 文字も変更しないでください。

【作成・更新対象】
1. `.ai-dlc/references/existing-architecture.md`
2. `.ai-dlc/references/reusable-catalog.md`
3. `.ai-dlc/references/device-control-constraints.md`
4. `.ai-dlc/references/coding-and-test-conventions.md`
5. `.ai-dlc/config/boundary-policy.yaml`（今回これから開発する画面領域は一旦プレースホルダー `src/app/features/<target-feature>/**`, `src/app/api/<target-resource>/**` とし、既存の `core` / `shared` / `app.module.ts` / `app-routing.module.ts` 等を実パスに合わせて正確に分類すること）

すべての記述には根拠となる実ファイルパス（および重要な箇所は行番号）を添え、コードから断定できない仕様（実機の物理パネル解像度やハードウェアブザー有無など）は推測せず `UNKNOWN:` として末尾に質問リストとしてまとめてください。
```

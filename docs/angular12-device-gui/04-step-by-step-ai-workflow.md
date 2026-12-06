# 第4章: 開発ステップ完全手順書（人間と AI の協働オペレーション）

本章は、実際の開発現場で **人間がどの順序で何を用意・実行し、どのタイミングで AI にどのプロンプト／Skill を指示し、何を検証して次へ進むか** を時系列で完全網羅した実運用手順書である。

---

## 全体ワークフロー俯瞰（Phase 0 〜 Phase 5）

```mermaid
sequenceDiagram
  autonumber
  actor Human as 人間 (設計 / QA / 開発者)
  participant Tool as 決定論ツール<br/>(Dual-Node / Graphify / Gate 0-4)
  participant AI as AI エージェント<br/>(aidlc-workflows + Skills + MCP)

  Note over Human,AI: 【初回のみ】Phase 0-1: 環境整備と既存 Angular 12 逆解析
  Human->>Tool: Dual-Node 構築 + karma.conf.js (json-summary) 整備 + 既存テスト基準値記録
  Human->>Tool: GRAPHIFY_BACKEND=none graphify extract . --code-only
  Human->>AI: Skill ng12-00 (または reverse-spec-flow) で既存構造解析を指示
  AI-->>Human: .ai-dlc/references/*.md & boundary-policy.yaml ドラフト出力
  Human->>Human: 内容精査・確定コミット (ベースライン確立)

  Note over Human,AI: 【案件ごと】Phase 2: インプット整備と Gate 0 検証
  Human->>Human: 要件(REQ)・OpenAPI・Excelテスト仕様(ST)を作成配置
  Human->>AI: (任意) 素のデザインHTMLへの data-ui-id 付与 & ui-bindings.yaml 初期案作成補助を指示
  AI-->>Human: data-ui-id 付き HTML 案 & ui-bindings.yaml 案
  Human->>Human: 状態遷移・インターロック条件を人間が精査確定し .ai-dlc/inputs/ に配置
  Human->>Tool: aidlc:parse-excel && aidlc:validate-inputs (Gate 0)
  Tool-->>Human: 0 errors + binding-matrix.md 出力 → 人間が合意・インプット凍結

  Note over Human,AI: 【案件ごと】Phase 3: 影響範囲設計とテストファースト生成
  Human->>AI: 作業ブランチ作成後、Skill ng12-01 (変更影響マップ策定) を指示
  AI->>Tool: graphify-mcp / angular-cli mcp で影響範囲とプロジェクト設定を照会
  AI-->>Human: change-impact-map.md 提出 (Plan Approval ゲート)
  Human->>AI: 計画承認 (Approve) → Skill ng12-03 (Playwright テスト先行生成) を指示
  AI-->>Tool: .ai-dlc/outputs/generated-tests/subsystem/*.spec.ts 生成 (AST 検査合格確認)

  Note over Human,AI: 【案件ごと】Phase 4: Angular 12 実装と品質ゲート突破
  Human->>AI: Skill ng12-02 (NgModule / RxJS ダッシュボード & API Service & Karma 単体テスト実装)
  loop 最大 N 回 (全ゲート PASS まで)
    AI->>Tool: Gate 1 (境界) → Gate 2 (ng build/lint) → Gate 3 (Karma coverage) → Gate 4 (Playwright+Mutation)
    alt いずれかの Gate が FAIL
      Tool-->>AI: 構造化エラーログ・境界自動 Revert・ミューテーション生存箇所
      AI->>AI: Skill ng12-04 で原因分類 (B/D/A/R/T/E) & 最小差分修正
    end
  end
  AI->>Tool: graphify update . (AST グラフの差分同期)

  Note over Human,AI: 【案件ごと】Phase 5: リバース設計書生成と最終レビュー
  Human->>AI: Skill ng12-05 (4軸リバース設計書生成) を指示
  AI-->>Human: reverse-docs/01〜04-*.md 出力
  Human->>Human: Gate 結果 → git diff → reverse-docs をレビューし PR 作成・マージ
```

---

## Phase 0: 【初回のみ】既存 Angular 12 プロジェクトの環境整備

既存の `src/` ロジックには一切触れず、AI と品質ゲートが確実に動く土台を作る。

### Step 0-1: Dual-Node ランタイムと Karma カバレッジ出力の準備

1. **Angular 12 用 Node（v14.21.3 または v16.20.2）の確認**:
   - [kit/configs/dual-node-ng.sh](kit/configs/dual-node-ng.sh) を対象リポジトリの `scripts/dual-node-ng.sh` にコピーし、`chmod +x scripts/dual-node-ng.sh` を付与する。
   - 環境変数 `PROJECT_NODE_BIN`（または `nvm` / `fnm` のパス）で `scripts/dual-node-ng.sh version` を実行し、Angular CLI `12.2.x` と Node `14.x` / `16.x` が表示されることを確認する。
2. **`karma.conf.js` への `json-summary` レポーター追加（必須）**:
   - Angular 12 標準の `karma.conf.js` は HTML とコンソール要約しか出さず、Gate 3 が読む `coverage/<project>/coverage-summary.json` を出力しない。`karma.conf.js` の `coverageReporter.reporters` に `{ type: 'json-summary' }` を 1 行追加する（詳細は [第5章 §5](05-angular12-implementation-patterns.md)）。
   - サンドボックス内では `CHROME_BIN=/usr/local/bin/aidlc-chrome` が `--no-sandbox` を付与するため標準の `--browsers=ChromeHeadless` で動作する。サンドボックス外の CI 等で必要な場合は `customLaunchers: { ChromeHeadlessCI: { base: 'ChromeHeadless', flags: ['--no-sandbox', '--disable-gpu'] } }` を定義する。
3. **既存テストのベースライン計測（Brownfield Test Baseline）**:
   ```bash
   bash scripts/dual-node-ng.sh build --configuration production
   bash scripts/dual-node-ng.sh test --watch=false --code-coverage --browsers=ChromeHeadless
   ```
   現時点での既存テスト件数・パス率・カバレッジ数値を控え、ここまでの環境設定のみを先にコミットする。

### Step 0-2: SDK 本体導入・キット配置・Sandbox 起動

[kit/README.md](kit/README.md) に従い、ホスト側（Node.js `22.22+` / `24.15+` / `26+` + Docker）で SDK 本体と Angular 12 キットを順に導入し、Sandbox を起動する。

1. **SDK 本体の導入（ホスト側で実行）**:
   ```bash
   npm run aidlc:install -- --target <target>
   ```
   これにより Angular 12 が自動検出され、`.ai-dlc/package.json` 隔離・`PROJECT_NODE_VERSION`・`aidlc.config.yaml`・`npm run aidlc:subsystem`・`.devcontainer/` が構成される。
2. **Angular 12 キットの一括配置（ホスト側で実行）**:
   `bash docs/angular12-device-gui/kit/install.sh <target> --host claude,copilot,kiro` を実行し、全 8 Skills（`ng12-00`〜`ng12-07`）、`scripts/dual-node-ng.sh`、プロンプト集、設定雛形を配置する。
3. ルートに `AGENTS.md`（Claude Code 併用の場合は `@AGENTS.md` と書いた `CLAUDE.md`、Copilot 併用の場合は `.github/copilot-instructions.md` に `copilot-instructions.ng12.md`）を配置する。
4. `.ai-dlc/config/aidlc.config.yaml`（Step 1 で自動生成済み）に、`.ai-dlc/ng12-kit/aidlc.config.ng12.yaml` から `skills:`（`ng12-01`〜`ng12-05`）や `copilot.promptTemplate` 等をマージし、`boundary-policy.yaml` に `boundary-policy.ng12.yaml` を反映する。
5. 使用する AI ツールに合わせて MCP 設定（[kit/configs/mcp/](kit/configs/mcp/)）を配置する（`graphify-mcp` と `@angular/cli@22.3.0 mcp --read-only --local-only` の 2 サーバー構成）。
6. `aidlc-workflows` を利用する場合は `aidlc config --harness <claude|copilot|kiro|cursor> --project-dir . --yes` を実行後、`aidlc/spaces/default/memory/project.md` と `aidlc/spaces/default/memory/phases/construction.md` に本キットの [kit/configs/aidlc-memory/](kit/configs/aidlc-memory/) を反映する。
7. **Sandbox の起動（ホスト側で実行）**:
   ```bash
   cd <target>
   npm run sandbox -- up
   npm run sandbox -- shell   # 以降の npm run aidlc:* はすべてこの Sandbox シェル内で実行（または npm run sandbox -- exec ...）
   ```

---

## Phase 1: 【初回のみ】既存コードベースの逆解析と参照知識の確定

[第3章](03-brownfield-reverse-spec.md) の手順に従い実施する。

1. **Graphify の初回抽出（人間またはスクリプト実行）**:
   ```bash
   GRAPHIFY_BACKEND=none graphify extract . --code-only \
     --exclude "node_modules/**" --exclude "dist/**" --exclude "coverage/**"
   ```
2. **逆解析と `.ai-dlc/references/*.md` の生成（AI 作業 → 人間確定）**:
   - 大規模・無仕様なら `reverse-spec-flow`（`--playbook angular-typescript`）を実行し、続いて対象リポジトリで **Skill `ng12-00-brownfield-reverse-spec`**（プロンプト `0-3`）を実行する。
   - 生成された以下の 5 ファイルを **人間が必ず目視レビュー** する：
     - `.ai-dlc/references/existing-architecture.md`
     - `.ai-dlc/references/reusable-catalog.md`
     - `.ai-dlc/references/device-control-constraints.md`
     - `.ai-dlc/references/coding-and-test-conventions.md`
     - `.ai-dlc/config/boundary-policy.yaml`
3. **境界ガードのドライラン確認とコミット**:
   ```bash
   npm run aidlc:guard -- --snapshot
   git add AGENTS.md .ai-dlc/ .github/skills/ .github/copilot-instructions.md scripts/dual-node-ng.sh
   git commit -m "chore(aidlc): set up Angular 12 AI-DLC harness, skills and references"
   ```

---

## Phase 2: 【画面案件ごと】インプット整備と Gate 0（入力整合性）突破

ここからが、個別の「装置制御ダッシュボード画面」開発案件のステップである。**実装ブランチを切り、コードは 1 行も書かずに `.ai-dlc/inputs/` を完成させる。**

### Step 2-1: 作業ブランチの作成

```bash
git checkout -b feat/<issue番号>-device-dashboard
```

### Step 2-2: 人間主導による 6 種インプットの配置

[第2章](02-human-inputs-and-contracts.md) の規約に従い、以下の順序で `.ai-dlc/inputs/` に配置する（具体例は [kit/inputs-example/](kit/inputs-example/) 参照）。

1. **【人間作成】要件定義書**: `.ai-dlc/inputs/requirements/REQ-DASH-device-dashboard.md`
   - 機能要件 `REQ-DASH-001`〜、安全インターロック要件、ポーリング周期、異常時復帰仕様を明記する。
2. **【人間作成（または Skill `ng12-06` たたき台 → 人間確定）】REST API 仕様書**: `.ai-dlc/inputs/api-specs/device-control.openapi.yaml`
   - 操作単位の `operationId`、リクエスト／レスポンス JSON Schema、`400` / `409`（`code` 付き） / `503` エラースキーマを定義する。
   - 既存資料からたたき台を作った場合は `npm run aidlc:check-openapi` で `.ai-dlc/outputs/reports/openapi-review.md` を生成し、すべての `x-review` を人間が確認・解消して削除する。
3. **【人間確定（Skill `ng12-07` 下書き補助可）】装置モデル・安全不変条件**: `.ai-dlc/inputs/device-model/device-model.yaml`
   - 装置状態集合（OpenAPI `enum` と一致）、遷移、`staleAfter`、コマンド別の `allowedIn` / `confirm` / `priority: emergency`、安全ルール `SAF-*`、HTTP ステータス＋エラー `code` マッピングを確定する。
4. **【デザイナー提供 → AI 補助 → 人間確定】デザイン HTML / CSS**:
   - デザイナー受領 HTML/CSS を元に、[kit/prompts/01-input-authoring-assist.prompts.md](kit/prompts/01-input-authoring-assist.prompts.md) の **プロンプト 1-1** を使って `data-ui-id` 属性付与案を作らせ、人間が ID 名と固定ラベル文言を確定して `.ai-dlc/inputs/ui-design/device-dashboard.html` / `.css` に保存する。
5. **【AI ドラフト補助 → 人間確定】`ui-bindings.yaml`**:
   - **プロンプト 1-2** で HTML の `data-ui-id` と OpenAPI の `operationId` を結ぶ初期ドラフトを生成させ、**人間が必ず `states`・`enabledWhen`（安全インターロック・`!device.stale`・確認ボタン TOCTOU 対策）・`errors`（400/409/503 分岐と `ready` 復帰）を精査・修正** して `.ai-dlc/inputs/ui-bindings/ui-bindings.yaml` に保存する。
6. **【人間（QA）単独作成 ※AI 生成禁止】Excel サブシステムテスト仕様書**:
   - 要件定義書・デザインモック・OpenAPI・`device-model.yaml` を元に、QA またはテスト設計者が `.ai-dlc/inputs/subsystem-tests/ST-DASH-device-dashboard.xlsx` を作成する（`@ui-id` 記法、モック API 応答、期待画面表示、期待 CSS、期待 API リクエスト、要件 ID・`SAF-*` ID 列を記入）。

### Step 2-3: Gate 0（機械的整合性・4 段階安全チェック）の実行と合意形成

```bash
# 1. OpenAPI の x-review 残件と契約チェック（0 errors になるまで解消）
npm run aidlc:check-openapi

# 2. Excel テスト仕様書を構造化 JSON (SHA-256 付き) と Markdown 一覧へ変換
npm run aidlc:parse-excel

# 3. Gate 0: 6 種インプット横断の整合性検査・4 段階安全検査と対応表出力
npm run aidlc:validate-inputs
```

- **エラー（`error`）が 1 件でもある場合**: AI を動かす前にインプット側（未解消の `x-review`、タイポした `data-ui-id`、存在しない `operationId`、OpenAPI `enum` と `device-model.yaml` の状態不一致、未宣言の状態遷移先、確認ボタンの `enabledWhen` 漏れ、Excel 内の URL パス不一致など）を修正し、`0 errors` になるまで繰り返す。
- **警告（`warning`）の確認**:
  - 「特定の `REQ-DASH-*` を検証する Excel ケースが無い」警告が出た場合は、Excel にテストケースを追加する。
  - 「OpenAPI の `409` レスポンスに対応する `errors.busy` 等が `ui-bindings.yaml` に無い」警告が出た場合は、`ui-bindings.yaml` にエラーハンドリングを追記する。
- **人間によるレビューゲート**: 生成された `.ai-dlc/outputs/reports/binding-matrix.md`（画面要素 × イベント × API × 状態遷移の一覧表）と `.ai-dlc/outputs/reports/safety-matrix.md`（`SAF-*` 安全トレーサビリティ表）を UI・API・制御・QA 担当者で読み合わせ、認識齟齬がないことを確認したら、**`.ai-dlc/inputs/` と `boundary-policy.yaml`（新画面ディレクトリを `rebuildable` に設定）をコミットしてインプットを凍結する**。

```bash
git add .ai-dlc/inputs/ .ai-dlc/config/boundary-policy.yaml
git commit -m "docs(inputs): add frozen specifications for device-dashboard"
```

---

## Phase 3: 影響範囲設計（Plan Approval）とテストファースト E2E 生成

インプット凍結後、いよいよ AI エージェントによる設計・テスト・実装に入る。運用の進め方は **① 対話型（`aidlc-workflows` の `/aidlc` または Claude Code / Copilot Chat / Kiro で段階承認しながら進める：初回案件や複雑な装置制御で強く推奨）** と **② 自律ループ型（Copilot CLI ハーネス `aidlc:run` で一気通貫実行：定型画面の量産時に有効）** の 2 通りがある。ここでは最も確実な段階進行を詳述する。

### Step 3-1: Skill `ng12-01` による変更影響マップ策定と Plan Approval

AI に [kit/prompts/02-aidlc-interactive.prompts.md](kit/prompts/02-aidlc-interactive.prompts.md) の **プロンプト 2-1**（または `/aidlc` の Inception〜Construction 計画ステージ）を実行させる。

- **AI が内部で行う動作**:
  1. `graphify-mcp` の `query_graph` / `get_neighbors` を呼び、流用予定の共通サービス（例: `ApiClientService`, `DeviceSessionService`）の正確な import パス・依存関係と、`app-routing.module.ts` の構造を確認する。
  2. Angular CLI MCP の `list_projects` でプロジェクト名と `prefix`（例: `app`）を確認する（※ `get_best_practices` は呼ばない）。
  3. コードは一切変更せず、`.ai-dlc/outputs/reports/change-impact-map.md` を出力する。
- **人間が Plan Approval（計画承認ゲート）で確認する 5 つの急所**:
  1. すべての `REQ-DASH-*` とすべての Excel ケース `ST-DASH-*` が実装予定ファイルと単体テストに紐付いているか？
  2. 流用モジュール（`immutable`）に新規ラッパーを二重定義しようとしていないか？
  3. `app-routing.module.ts`（`extensible`）へのルート追加位置が **ワイルドカード `**` より前** になっているか（または専用子ルーティング構成に合っているか）？
  4. 新規作成ファイルがすべて `boundary-policy.yaml` の `rebuildable` ゾーン内に収まっているか？
  5. `Assumptions`（仮定事項）欄に危険な推測が含まれていないか？（疑問点があればここで人間が回答し、必要なら `ui-bindings.yaml` を更新して Gate 0 を再実行する）

### Step 3-2: Skill `ng12-03` によるテストファースト Playwright E2E コード先行生成

**実装コードを書く前に**、AI に **プロンプト 2-2**（Skill `ng12-03-excel-subsystem-gate`）を実行させる。

- **AI が行う動作**:
  - `subsystem-cases.json` と `ui-bindings.yaml` だけを入力として、`.ai-dlc/outputs/generated-tests/subsystem/device-dashboard.spec.ts` を生成する。
  - 各テストタイトルに `[ST-DASH-001]` 等のケース ID を含め、`subsystem-kit.ts` の `loadCase`, `mockDeviceApi`, `ui`, `expectUi`, `expectCss`, `expectApiRequests`, `expectNoRequest` を無条件・`await` 付きで記述する。
- **この時点での機械チェック**:
  ```bash
  # テストファイルが構文エラーなく全ケース収集されるか確認（まだ画面未実装なので実行自体は行わない）
  npm run aidlc:subsystem -- --list
  ```
  全 Excel ケース（例: `ST-DASH-001`〜`008`）が一覧に表示されることを確認する。これにより、後続の実装ステップは「人間が定義した具体的なゴール」に向かって迷わず進むことができる。

---

## Phase 4: Angular 12 実装と段階的品質ゲート（Gate 1〜4）の完全突破

### Step 4-1: Skill `ng12-02` による Angular 12 ダッシュボード＆API アクション実装

AI に **プロンプト 2-3**（Skill `ng12-02-dashboard-action-impl`）を実行させる。

- **AI が作成・更新するファイル群（Angular 12 標準構成）**:
  1. **API モデル＆通信サービス（`src/app/api/device-control/`）**:
     - `device-control.model.ts`: OpenAPI スキーマと 1 対 1 対応する TypeScript `interface` / `type` 定義。
     - `device-control-api.service.ts`: `@Injectable({ providedIn: 'root' })`、コンストラクタ DI で既存の `ApiClientService`（または `HttpClient`）を受け取り、OpenAPI の各 `operationId` と同名のメソッド（`Observable<T>` 返却）を実装。
     - `device-control-api.service.spec.ts`: `HttpClientTestingModule` + `HttpTestingController` による正常系・400/409/503 異常系単体テスト。
  2. **ダッシュボード Feature NgModule 一式（`src/app/features/device-dashboard/`）**:
     - `device-dashboard-routing.module.ts`: `RouterModule.forChild([{ path: '', component: DeviceDashboardPageComponent }])`。
     - `device-dashboard.module.ts`: `CommonModule`, `ReactiveFormsModule`, `SharedModule`, `DeviceDashboardRoutingModule` を `imports` し、`DeviceDashboardPageComponent` を `declarations` に登録。
     - `device-dashboard-page.component.ts`: `ChangeDetectionStrategy.OnPush`、`BehaviorSubject` による画面状態管理、`exhaustMap` によるアクション二重送信防止、`timer(0, 2000)` + `switchMap` + `takeUntil(this.destroy$)` によるポーリング、インターロック判定ストリーム、Untyped `FormBuilder` による目標値フォーム（無効化制御時は `getRawValue()` 使用）。
     - `device-dashboard-page.component.html`: デザイン HTML の構造・クラス・文言・全 `data-ui-id` を完全再現し、`*ngIf` / `*ngFor` / `[disabled]` / `[ngClass]` / `async` パイプでバインド。
     - `device-dashboard-page.component.scss`（または `.css`）: デザイン CSS をデザイントークンごと統合。
     - `device-dashboard-page.component.spec.ts`: Karma + Jasmine による単体テスト。各 `it('... (ST-DASH-xxx)', ...)` に Excel ケース ID を明記し、初期表示・各アクション・確認モーダル・インターロック・400 `fieldErrors`・503 ビジー・`ngOnDestroy` ポーリング停止を網羅。
  3. **ルーティング・メニュー接続（`extensible` ファイルへの追記）**:
     - `src/app/app-routing.module.ts` に遅延ロード定義 `{ path: 'dashboard', loadChildren: () => import('./features/device-dashboard/device-dashboard.module').then(m => m.DeviceDashboardModule) }` を追加。

### Step 4-2: Gate 1〜4 の段階実行と Skill `ng12-04` による自律修復

以下の順序でゲートを実行する（`npm run aidlc:gate -- --mutation` で一括実行可能）。いずれかで失敗した場合は **プロンプト 2-4（Skill `ng12-04-self-healing-fix`）** に失敗ログを渡して最小差分で修復させる。

| ゲート順序 | 実行コマンド | 合格基準 | よくある失敗と AI の修復方針（Skill `ng12-04`） |
| --- | --- | --- | --- |
| **Gate 1**<br/>境界保護 | `npm run aidlc:guard` | 5 ゾーン違反 0 件、`node_modules` 改変なし | **[分類 B]** `immutable` ファイルを編集していた場合は自動 Revert されるため、`rebuildable` 側でアダプタを書くか既存公開 API に合わせる |
| **Gate 2**<br/>本番ビルド & Lint | `bash scripts/dual-node-ng.sh build --configuration production`<br/>`bash scripts/dual-node-ng.sh lint` | エラー 0 件、バンドルサイズ予算内 | **[分類 R/D]** Angular 14+ 構文混入、`strictTemplates` 型不一致、未使用変数、SCSS トークン未定義の修正 |
| **Gate 3**<br/>単体テスト & カバレッジ | `bash scripts/dual-node-ng.sh test --watch=false --code-coverage --browsers=ChromeHeadless` | 全 spec 合格、`coverage-summary.json` が閾値（Statements 80% / Branches 70% / Functions 80% / Lines 80%）以上 | **[分類 A/D]** 異常系分岐（400/503）や確認ダイアログキャンセル時の単体テスト追加、`OnPush` の変更検知反映漏れ修正 |
| **Gate 4**<br/>最終品質ゲート | `npm run aidlc:gate -- --only subsystem --mutation` | ① Excel SHA-256 一致<br/>② AST 構造検査合格<br/>③ Playwright 全ケース PASS（Skip 0）<br/>④ 実行時 `aidlc-verified` 全記録<br/>⑤ **6 種ブラウザミューテーション検査で全 `expectedUi` アサーションがミュータントを殺傷** | **[分類 D/A/T]** 画面文言不一致・ペイロード不一致は実装側を修正。ミューテーション生存（`toBeVisible()` 等の弱い検証）は `toHaveText()` / `toHaveValue()` / `toBeDisabled()` へ厳密化（※期待値自体の変更は厳禁） |

### Step 4-3: Graphify コードグラフの増分更新

Gate 1〜4 がすべてグリーンになったら、今回追加した `device-dashboard` と `device-control` の AST ノードをコードグラフへ即座に反映しておく（API コスト 0、数秒で完了）。

```bash
graphify update .
```

---

## Phase 5: リバース設計書生成と人間による最終受入レビュー・PR 作成

### Step 5-1: Skill `ng12-05` による 4 軸リバース設計書の生成

AI に **プロンプト 2-5**（Skill `ng12-05-reverse-spec-doc`、または `npm run aidlc:reverse-doc`）を実行させ、実装後の実コードから以下の 4 文書を `.ai-dlc/outputs/reverse-docs/` に出力させる。

1. **`01-reuse-and-delta-architecture.md`**: 既存 `CoreModule` / `SharedModule`（`immutable`）と新規 `DeviceDashboardModule` / `DeviceControlApiService`（`rebuildable`）、追記した `AppRoutingModule`（`extensible`）の結合関係を Mermaid 図で可視化。
2. **`02-panel-screen-and-state-spec.md`**: デザイン HTML の各 `data-ui-id` がどのテンプレート箇所・RxJS ストリームに実装されたかの対応表と、`loading` / `idle` / `confirming-stop` / `executing` / `error` の状態遷移図（`stateDiagram-v2`）。
3. **`03-rest-api-sequence-spec.md`**: ユーザー操作 → 確認モーダル → `exhaustMap` アクション送信 → 装置応答（200 / 400 / 409 / 503）→ 画面反映＆ポーリング再開までのシーケンス図（`sequenceDiagram`）。
4. **`04-requirement-test-traceability.md`**: `REQ-DASH-*` × `data-ui-id` × `operationId` × 実装ファイル × Karma 単体テスト名 × Excel ケース `ST-DASH-*` × Gate 合否の完全追跡マトリクス。

### Step 5-2: 人間による効率的レビュー順序（30 分で完了する黄金順序）

数百行の TypeScript コードをいきなり頭から読むのではなく、以下の順序でレビューすることで、設計逸脱や安全上の抜け漏れを最短で見抜ける。

1. **`.ai-dlc/outputs/reports/final-quality-gate.md`**: Gate 0〜4（ミューテーション検査含む）がすべて `PASS` であり、スキップや未解決課題が 0 件であることを確認する。
2. **`reverse-docs/04-requirement-test-traceability.md`**: 全要件 ID に単体テストとサブシステムテストが揃っているか確認する。
3. **`reverse-docs/02-panel-screen-and-state-spec.md` & `03-rest-api-sequence-spec.md`**: 状態遷移図に「行き止まり状態」がないか、異常応答時に安全側へ倒れるか、ポーリングと手動送信の競合が防がれているかを図で確認する。
4. **`git status` & `git diff src/app/app-routing.module.ts`（`extensible` 差分）**: 既存コードへの変更が最小限の追記のみであることを確認する。
5. **`git diff src/app/features/device-dashboard/ src/app/api/device-control/`**: 新規実装の細部（RxJS 購読解除 `takeUntil`、型安全性等）を確認する。

### Step 5-3: コミットと Pull Request 作成

> 注意: `.ai-dlc/outputs/` は既定で `.gitignore` 対象である。チームでリバース設計書を PR レビュー資産としてリポジトリに残したい場合は、`reverse-docs/*.md` を `docs/specs/device-dashboard/` 等へコピーしてコミットするか、PR 本文に添付する。

```bash
git status
git add src/app/api/device-control/ src/app/features/device-dashboard/ src/app/app-routing.module.ts
git commit -m "feat(dashboard): implement device control dashboard and REST API actions"
git push -u origin feat/<issue番号>-device-dashboard
```

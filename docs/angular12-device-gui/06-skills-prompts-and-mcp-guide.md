# 第6章: Skills・Prompts・MCP・マルチハーネス運用ガイド

本章では、Claude Code・GitHub Copilot（VS Code / Copilot CLI）・Kiro の各 AI ツール（ハーネス）において、本キットの **Skills・Prompts・MCP サーバー・`aidlc-workflows`** を組み合わせて最大限の品質と生産性を引き出すための具体的な設定手順とトラブルシューティングを解説する。

---

## 1. 主要 AI ハーネス別の配置先マッピング

本キットの `AGENTS.md`、Skills（`ng12-00`〜`ng12-07`）、MCP 設定、および [awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows) は、使用する AI ツールに応じて下表のパスへ配置する（複数ツールをチーム内で併用する場合は両方置いても競合しない）。

| 構成要素 | Claude Code | GitHub Copilot (VS Code / CLI) | Kiro (IDE / CLI) |
| --- | --- | --- | --- |
| **常時読込ルール（憲法）** | ルート `AGENTS.md` ＋ ルート `CLAUDE.md`（`@AGENTS.md` を記載） | ルート `AGENTS.md` ＋ `.github/copilot-instructions.md`（`kit/configs/copilot-instructions.ng12.md` を配置） | ルート `AGENTS.md` ＋ `.kiro/steering/angular12-rules.md` |
| **Agent Skills 配置先** | `.claude/skills/ng12-*/SKILL.md` | `.github/skills/ng12-*/SKILL.md` | `.kiro/skills/ng12-*/SKILL.md` |
| **MCP サーバー設定ファイル** | ルート `.mcp.json` | `.vscode/mcp.json` | `.kiro/settings/mcp.json` |
| **`aidlc-workflows` 導入コマンド** | `aidlc config --harness claude --project-dir .` | `aidlc config --harness copilot --project-dir .` | `aidlc config --harness kiro --project-dir .` |
| **`aidlc` チャット起動コマンド** | `/aidlc` | `/aidlc` | `/aidlc` |

---

## 2. MCP サーバー連携（`graphify-mcp` + `angular-cli`）のセットアップと運用ルール

### 2.1 前提コマンドの確認

MCP 設定を有効化する前に、**ホスト側（Node.js 22/24 + Python 3.11+ 環境）** で以下の 2 つが応答することを確認する（同梱の `.devcontainer/Dockerfile` には `graphify-mcp` は未同梱であり、Dual-Node サンドボックス内では `PATH` 先頭が Node 14 になるため、`angular-cli` MCP をサンドボックス内で動かす場合は [kit/configs/mcp/](kit/configs/mcp/) と同様に `/usr/local/bin` の `npx` を優先して起動する）。

```bash
# 1. Graphify MCP の確認（graphify-out/graph.json が生成済みであること）
ls -la graphify-out/graph.json
graphify-mcp --help

# 2. Angular CLI MCP ブリッジ方式の起動確認（Node 22/24 環境の npx でピン留め版を起動）
# ※ --read-only で変更系ツールを無効化し、--local-only で外部通信ツール（search_documentation 等）を
#    無効化してオフライン／サンドボックス安全化する。NG_DISABLE_VERSION_CHECK=true でバージョン警告を抑止する。
NG_DISABLE_VERSION_CHECK=true npx -y @angular/cli@22.3.0 mcp --read-only --local-only --help
```

### 2.2 AI エージェントに守らせる MCP 呼び出し順序（`AGENTS.md` で強制）

1. **既存コードの調査・変更影響確認は必ず `graphify` MCP を最初に呼ぶ**:
   - ファイル全体を `grep` や `Read` で手当たり次第に開く前に、`query_graph` または `get_neighbors` で対象クラス（例: `ApiClientService`、`AppRoutingModule`）の正確なファイルパス・行番号・呼び出し元を取得し、必要な行だけを `Read` で開く。
2. **ワークスペース構成の確認は `angular-cli` MCP の `list_projects` を呼ぶ**:
   - `angular.json` のプロジェクト名、`sourceRoot`、コンポーネントセレクタの `prefix`（例: `app`）を正確に取得する。
3. **`angular-cli` MCP の `get_best_practices` は絶対に呼ばない**:
   - 前述の通り Angular 22 用の Signals / Standalone ルールが返却されてコンテキストを汚染するため、コーディング規約は必ず `.ai-dlc/references/coding-and-test-conventions.md` と `AGENTS.md` を正とする。

---

## 3. 整備済み 8 つの Skills（`ng12-00` 〜 `ng12-07`）と `kit/install.sh` 一括導入

`bash docs/angular12-device-gui/kit/install.sh <target-repo> --host claude,copilot,kiro` を実行することで、シンボリックリンク脱出検査を行ったうえで `src/`・`package.json`・`angular.json` に一切触れずに全 8 Skills・プロンプト集・設定雛形を一括配置できる。

```mermaid
flowchart LR
  S00["ng12-00<br/>brownfield-reverse-spec<br/>【初回逆解析】"]
  S06["ng12-06<br/>openapi-draft<br/>【OpenAPI たたき台】"]
  S07["ng12-07<br/>device-model & sim<br/>【装置モデル・HIL】"]
  S01["ng12-01<br/>context-and-boundary<br/>【計画・影響分析】"]
  S03["ng12-03<br/>excel-subsystem-gate<br/>【Playwright 先行生成】"]
  S02["ng12-02<br/>dashboard-action-impl<br/>【NgModule/RxJS 実装 & UT】"]
  S04["ng12-04<br/>self-healing-fix<br/>【6分類デバッグ修復】"]
  S05["ng12-05<br/>reverse-spec-doc<br/>【4軸リバース設計書】"]

  S00 -->|".ai-dlc/references/*"| S01
  S06 -->|"x-review 解消"| S07
  S07 -->|"Gate 0 & safety-matrix.md"| S01
  S01 -->|"change-impact-map.md"| S03
  S03 -->|"subsystem/*.spec.ts"| S02
  S02 -->|"Gate 1-4 失敗時"| S04
  S04 -->|"再検証"| S02
  S02 -->|"Gate 1-4 全合格"| S05
```

| Skill 名 | 実行タイミング | 読み込む正本 | 書き込む成果物 | 最大のポイント |
| --- | --- | --- | --- | --- |
| **`ng12-00-brownfield-reverse-spec`** | プロジェクト導入初回（または共通基盤の大改修後） | `package.json`, `angular.json`, `karma.conf.js`, `graphify-out/GRAPH_REPORT.md`, `reverse-spec-flow` 出力 | `.ai-dlc/references/*.md` (4 文書), `.ai-dlc/config/boundary-policy.yaml` | RxJS 6.6/7.x 差異、既存 HTTP ラッパー、インターセプター、`app-routing.module.ts` ワイルドカード位置を特定 |
| **`ng12-06-openapi-draft`** | OpenAPI 仕様書が未整備なとき（Gate 0 前） | `api-specs/sources/*`, `examples/*.json`, 既存 `*.service.ts`, デザイン HTML | `.ai-dlc/inputs/api-specs/<device>.openapi.yaml`（`x-draft-source` / `x-review` 付き）, `openapi-review.md` | 推測ゼロ。`x-review` が残る限り Gate 0 がブロックし、人間回答のコミット後に初めて印を消す |
| **`ng12-07-device-model-and-simulator`** | 装置モデル作成時・手動確認時・実機確認（HIL）前 | 要件定義書、確定 OpenAPI、`device-model.yaml` | `device-model.yaml` 下書き（未決は `UNKNOWN`）、`tools/device-sim/server.mjs`、`hil-check.md` | ゼロ依存 Node 標準シミュレータと、人間署名用の実機確認シート（結果空欄）を生成 |
| **`ng12-01-context-and-boundary`** | 各案件の実装着手前（Gate 0 通過後） | `.ai-dlc/inputs/*`, `subsystem-cases.md`, `binding-matrix.md`, `safety-matrix.md`, `references/*`, `graphify` | `.ai-dlc/outputs/reports/change-impact-map.md` | アプリコードは 1 行も書かず、要件→`SAF-*`→Excel ケース→ファイル→ゾーン整合を設計し人間の Plan Approval を仰ぐ |
| **`ng12-03-excel-subsystem-gate`** | Plan Approval 直後・**Skill `ng12-02` より前** | `subsystem-cases.json`, `ui-bindings.yaml`, `subsystem-kit.ts` | `.ai-dlc/outputs/generated-tests/subsystem/<feature>.spec.ts` | 実装前に人間仕様だけからテストを書く。AST 検査・ミューテーション殺傷力・`page.clock` 時刻進行を強制 |
| **`ng12-02-dashboard-action-impl`** | Skill `ng12-03` 完了後 | `change-impact-map.md`, デザイン HTML/CSS, OpenAPI, `device-model.yaml`, `ui-bindings.yaml`, Playwright テスト | `src/app/api/<res>/**`, `src/app/features/<feat>/**`, `app-routing.module.ts`（追記） | Angular 12 NgModule + `OnPush` + 通常コマンド `exhaustMap` / 非常停止独立経路 / `202` 再読込 + Karma 単体テスト |
| **`ng12-04-self-healing-fix`** | Gate 1〜4 のいずれかが失敗したとき | 失敗した Gate の構造化エラーログ、直前の `git diff` | 原因該当箇所への最小差分修正 + `.ai-dlc/outputs/reports/fix-notes.md` | 失敗を **B / D / A / R / T / E** に分類。3 ラウンド未収束時は `R-escalation` で人間に判断を仰ぐ |
| **`ng12-05-reverse-spec-doc`** | Gate 1〜4 全通過後 | `reverse-doc-facts.json`（または `git diff` + 実装コード + `subsystem-cases.json`） | `.ai-dlc/outputs/reverse-docs/01〜04-*.md` | 人間が 30 分で変更全体と安全性を監査できる 4 軸の Mermaid 図入り設計書を生成 |

---

## 4. `aidlc-workflows` と自律ループハーネスのハイブリッド運用パターン

プロジェクトの特性とチームの習熟度に合わせ、以下の 2 つの実行モードを使い分ける。

### モード A: `aidlc-workflows` 主導の段階ゲート対話モード（新規・安全重視画面に推奨）

1. AI ツールのチャットで `/aidlc feature "装置制御ダッシュボード画面（REQ-DASH）の実装"` を開始する。
2. `aidlc/spaces/default/memory/project.md` と `phases/construction.md` により、全ステージのエージェントに Angular 12 厳守ルールと `.ai-dlc/inputs/` 正本ルールが自動配信される。
3. Inception フェーズでは `.ai-dlc/inputs/` の 6 種インプット（`device-model.yaml` を含む）と `aidlc:validate-inputs`（Gate 0）結果をそのまま設計契約として採用する。
4. Construction フェーズの Stage 3.5 `code-generation` では、**`plan-approval-guard` フック** が働き、Skill `ng12-01` 相当の実装計画を人間が「Approve」するまで `src/` への書き込みが機械的にブロックされる。
5. Stage 2.9 `delivery-planning` で設定する `Construction Verification Command` には以下を指定する：
   ```bash
   npm run aidlc:gate -- --mutation
   ```
   これにより、Gate 0〜4（Dual-Node での Angular 12 本番ビルド・Lint・Karma カバレッジ・Excel 由来 Playwright＋ミューテーション検証）がすべてパスしない限り Unit 完了にならない。

### モード B: `ai-dlc-sdk-angular` オーケストレーターによる非対話自律ループモード（定型画面の量産に推奨）

1. `kit/install.sh` で `.github/skills/ng12-*/SKILL.md` を配置したうえで、`.ai-dlc/config/aidlc.config.yaml` の `skills:` に `aidlc.config.ng12.yaml` と同じ `ng12-01-*`〜`ng12-05-*` マッピングを設定する（ディレクトリ名と YAML frontmatter の `name:` を一致させたまま Agent Skills 仕様に準拠させる）。
2. サンドボックス内でドライランを実行してプロンプト組み立てと Gate 0/1 を確認する：
   ```bash
   npm run aidlc:run -- --max-iterations 3 --dry-run
   ```
3. 作業ツリーがクリーンであることを確認し、最大 `N=5` 回の自律改善ループを実行する：
   ```bash
   npm run aidlc:run -- --max-iterations 5
   ```

---

## 5. 実運用トラブルシューティング早見表

| 発生事象・エラーメッセージ | 原因 | 確実な対処法 |
| --- | --- | --- |
| `Error: error:0308010C:digital envelope routines::unsupported` | Angular 12 CLI が Node 17〜24 で直接起動された | `aidlc.config.yaml` の `gates.build` / `lint` / `unit` と `playwright.subsystem.config.ts` の `webServer.command` がすべて `bash scripts/dual-node-ng.sh ...` を経由しているか確認する |
| AI が `@if`、`signal()`、`standalone: true`、`inject()` を書いてコンパイルエラーになる | `AGENTS.md` が読み込まれていないか、Angular CLI MCP の `get_best_practices` を呼んでしまった | ① MCP 設定に `--read-only` があるか確認<br/>② プロンプト冒頭で `AGENTS.md` と `coding-and-test-conventions.md` の読込を明示<br/>③ Skill `ng12-04`（分類 R）で Angular 12 構文へ置換させる |
| `Gate 3 (unit): coverage-summary.json not found` | `karma.conf.js` に `json-summary` レポーターが無い、または `subdir` が `'.'` でなくブラウザ名フォルダ（`ChromeHeadless_.../`）になっている | `karma.conf.js` の `coverageReporter` で `subdir: '.'` かつ `reporters` に `{ type: 'json-summary' }` を設定し、`aidlc.config.yaml` の `summaryFile` パスと一致させる |
| `Error: 1 periodic timer(s) still in the queue`（Karma 単体テスト失敗） | `timer(0, 2000)` ポーリングを含む `fakeAsync` テストの末尾で `fixture.destroy()` が呼ばれていない | テスト末尾に `fixture.destroy(); discardPeriodicTasks();` を追加する（かつ本番コードの `ngOnDestroy` に `takeUntil(this.destroy$)` があるか確認する） |
| `/dashboard` へ遷移してもホーム画面や 404 画面にリダイレクトされる | `app-routing.module.ts` の `{ path: '**', ... }` より後ろにルートが追記された | `app-routing.module.ts` でワイルドカードルートの **直前** の行へ移動する |
| `Gate 1 (boundary)` が `app-routing.module.ts` の編集を毎回 Revert する | ルート追記時に既存行のインデント変更や末尾カンマ付与で既存行を書き換えてしまった | Prettier 整形済みの既存行には一切触れず、既存要素に末尾カンマがある前提で新オブジェクト行のみを挿入する（末尾カンマが無い場合は Phase 0 で人間がカンマだけ整えてコミットしておく） |
| 条件付き無効化項目がある画面で API 送信時に `400 Bad Request` になる | `control.disable()` された項目が `this.form.value` から消えている | `this.form.getRawValue()` を使って全フィールドを取得するよう修正する |
| 1 回アクションを実行した後、すべてのボタンが `disabled` のまま戻らない | 成功時に `saved` / `completed` 状態へ遷移したきり `idle` に戻る遷移が無い | `ui-bindings.yaml` の成功時遷移を `transition: idle` に統一するか、編集再開遷移を追加し、`finalize(() => this.state$.next('idle'))` を実装する |
| `Gate 4: Mutation check: the test still passes` | Playwright の `expectUi` 内で `toBeVisible()` など値を見ない弱いアサーションを書いている | Excel の期待文言・入力値・活性状態に合わせて `toHaveText('...')`、`toHaveValue('...')`、`toBeDisabled()` に修正する |
| `graphify` 更新後にエッジ情報が古いと言われる | コード追加後に `graphify update .` を実行していない | Gate 通過後に `graphify update .`（LLM 不要・数秒）を実行するか、`graphify hook install` で Git フック自動更新を有効化する |

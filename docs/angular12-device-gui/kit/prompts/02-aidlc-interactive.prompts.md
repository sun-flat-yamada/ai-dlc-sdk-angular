# プロンプト集 02: 段階承認による対話型開発プロンプト（Phase 3〜5）

インプットが凍結され Gate 0（`validate-inputs`）が `0 errors` で通過した後に使用する、**最も確実で手戻りの少ない段階実行プロンプト集** である。
Claude Code・GitHub Copilot Chat・Kiro のいずれでもそのまま使用でき、[awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows) の `/aidlc` オーケストレーター併用時のコマンドも併記する。

---

## 0. `awslabs/aidlc-workflows` (`/aidlc`) でオーケストレーションを開始する場合

`aidlc/spaces/default/memory/project.md` と `phases/construction.md` を配置済みの環境では、以下のチャットコマンドで案件を開始する。

```text
/aidlc feature "凍結済みインプット（.ai-dlc/inputs/）に基づき、既存 Angular 12 コードベースへ装置制御ダッシュボード画面（/dashboard）と対応する REST API アクション・単体テスト・Excel 由来サブシステムテストを実装する"
```

> 以降、Inception の要件・契約ステージでは `.ai-dlc/inputs/` と `.ai-dlc/outputs/reports/binding-matrix.md` を承認済み正本として参照させ、Construction の各ステップで以下のプロンプト 2-1 〜 2-5（Skills `ng12-01` 〜 `ng12-05`）を適用する。

---

## プロンプト 2-1: 【Step 3-1】変更影響マップ策定＆Plan Approval 申請（Skill `ng12-01`）

**使う場面**: コードを 1 行も書く前に、要件・Excel 受入ケース・`ui-bindings.yaml`・既存 Angular 12 コードの影響範囲を突き合わせ、人間の計画承認（Plan Approval）を受けるとき。

```markdown
`AGENTS.md` と Skill `ng12-01-context-and-boundary`（`SKILL.md`）を完読し、変更影響マップ `.ai-dlc/outputs/reports/change-impact-map.md` を作成してください。

【厳守事項】
- このステップではアプリケーションコード（`src/**`）もテストコードも一切作成・編集しないでください。
- 既存コードの調査には、ファイルを総当たりで読む前に `graphify`（`graphify-mcp` または `graphify explain` / `graphify affected`）と `angular-cli` MCP の `list_projects` を使ってください（※ `get_best_practices` は呼び出し禁止）。
- Angular 12（NgModule + `RouterModule.forChild` + `loadChildren`、コンストラクタ DI、`ChangeDetectionStrategy.OnPush`、RxJS `BehaviorSubject`/`exhaustMap`/`switchMap`/`takeUntil`、Untyped `ReactiveFormsModule`）のみを前提に設計してください。
- `src/app/app-routing.module.ts` へのルート追加は、必ずワイルドカード `{ path: '**', ... }` の直前への挿入として計画してください。

出力完了後、私がレビューすべき重要判断事項と `Assumptions` があれば要約して提示し、私の承認（Approve）を待って停止してください。
```

---

## プロンプト 2-2: 【Step 3-2】テストファーストによる Playwright 受入テスト先行生成（Skill `ng12-03`）

**使う場面**: 人間が `change-impact-map.md` を承認した直後、**Angular 12 の画面実装に着手する前** に実行する。

```markdown
変更影響マップを承認します。
次に、画面実装より先に `AGENTS.md` と Skill `ng12-03-excel-subsystem-gate`（`SKILL.md`）を完読し、`.ai-dlc/outputs/generated-tests/subsystem-cases.json` の全ケースに対する Playwright サブシステムテストを `.ai-dlc/outputs/generated-tests/subsystem/` 配下に作成してください。

【厳守事項】
- まだ `src/` の画面実装は行わないでください（テストファースト）。
- すべてのヘルパーと `test`, `expect` は `subsystem-kit` から import し、各テストタイトルを `[<ケースID>] <タイトル>` とし、`expectUi(c, index, () => ...)`・`expectCss`・`expectApiRequests`・`expectNoRequest` を条件分岐やループの外で無条件に `await` してください。
- Gate 4 のブラウザミューテーション検査を通過できるよう、`toBeVisible()` のような曖昧な検証ではなく、Excel の期待値どおりの正確な `toHaveText` / `toHaveValue` / `toBeDisabled` / `toBeEnabled` を記述してください。
- 作成後、`npx playwright test --config .ai-dlc/tools/playwright.subsystem.config.ts --list` を実行し、全 Excel ケースが構文エラーなく認識されることを確認して報告してください。
```

---

## プロンプト 2-3: 【Step 4-1】Angular 12 ダッシュボード＆REST API アクション実装・単体テスト整備（Skill `ng12-02`）

**使う場面**: Playwright サブシステムテストが先行配置された後、本実装と Karma/Jasmine 単体テストを一気に仕上げ、Gate 1〜4 を通すとき。

```markdown
`AGENTS.md`、`.ai-dlc/references/*.md`、承認済みの `.ai-dlc/outputs/reports/change-impact-map.md`、および Skill `ng12-02-dashboard-action-impl`（`SKILL.md`）を完読し、ダッシュボード画面・REST API アクション Service・Karma/Jasmine 単体テストを実装してください。

【絶対遵守チェックポイント】
1. **Angular 12 厳守**: `@NgModule` + `RouterModule.forChild`、コンストラクタ DI、`ChangeDetectionStrategy.OnPush`、`*ngIf` / `*ngFor`（`trackBy` 必須）、RxJS `vm$` + `async` パイプ、Untyped `FormBuilder`（値取得は `getRawValue()`）のみを使用すること。Standalone / Signals / `@if` / `inject()` / Typed Forms は 1 か所も書かないこと。
2. **装置制御の安全性**:
   - アクション送信は `exhaustMap` で実行中の二重送信を完全に遮断すること。
   - `finalize` で必ず待機状態（`idle`）へ戻し、成功後や 400/409/503 エラー後に操作不能になる行き止まり状態を作らないこと。
   - ポーリング応答受信時、`dirty === true`（オペレーター編集中）のフォーム項目を上書きしないこと。
   - `ngOnDestroy` で `destroy$` を発火し、全ポーリングを確実に停止すること（`fakeAsync` 単体テスト末尾でも `fixture.destroy(); discardPeriodicTasks();` を呼ぶこと）。
3. **トレーサビリティと境界**:
   - デザイン HTML の全 `data-ui-id` と固定文言を一字一句再現すること。
   - Karma 単体テストの `it(...)` 名には対応する `(ST-...)` ケース ID を含めること。
   - `immutable` ゾーンや先行生成した Playwright テストの期待値には一切手を触れないこと。

実装後、以下の検証を順番に実行し、すべて合格させてください：
1. `npm run aidlc:guard`
2. `bash scripts/dual-node-ng.sh build --configuration production`
3. `bash scripts/dual-node-ng.sh lint`
4. `bash scripts/dual-node-ng.sh test --watch=false --code-coverage --browsers=ChromeHeadlessCI`
5. `npm run aidlc:gate -- --only subsystem`
6. `graphify update .`
```

---

## プロンプト 2-4: 【Step 4-2】品質ゲート失敗時の根本原因分析と最小修復（Skill `ng12-04`）

**使う場面**: Gate 1〜4（境界、ビルド/Lint、Karma カバレッジ、Playwright/ミューテーション検査）のいずれかが失敗したとき。

```markdown
品質ゲートで失敗が発生しました。`AGENTS.md` と Skill `ng12-04-self-healing-fix`（`SKILL.md`）を完読し、以下の手順で修復してください。

1. 下記の失敗ログの各項目を **B（境界違反）/ D（画面・状態仕様漏れ）/ A（API契約誤認）/ R（Angular 12・流用規約違反）/ T（テスト構造・セレクタ不備）/ E（環境・設定）** に分類してください。
2. テストの期待値を緩めたりスキップ（`xit`, `test.skip`）することは絶対にせず、根本原因に対する最小差分の修正を行ってください。
3. `.ai-dlc/outputs/reports/fix-notes.md` に分類結果と修正内容を記録し、Gate 1〜4 と `graphify update .` を再実行して全件 PASS を確認してください。

【失敗ログ】
<ここに npm run aidlc:gate または個別ゲートのエラー出力を貼り付ける>
```

---

## プロンプト 2-5: 【Step 5-1】人間レビュー用 4 軸リバース設計書の生成（Skill `ng12-05`）

**使う場面**: Gate 1〜4 がすべて PASS した後に、人間レビュアー向けの設計書一式を出力させるとき。

```markdown
全品質ゲートの通過を確認しました。
Skill `ng12-05-reverse-spec-doc`（`SKILL.md`）を完読し、現在の実コード・単体テスト・サブシステムテスト結果に基づいて `.ai-dlc/outputs/reverse-docs/` 配下に以下の 4 文書（日本語、Mermaid 図付き）を生成してください（`.ai-dlc/outputs/reverse-docs/` 以外のファイルは一切変更しないこと）：

1. `01-reuse-and-delta-architecture.md`（既存流用と変更差分アーキテクチャ）
2. `02-panel-screen-and-state-spec.md`（ダッシュボード画面仕様・RxJS 状態遷移設計書）
3. `03-rest-api-sequence-spec.md`（REST API アクション連携・シーケンス設計書）
4. `04-requirement-test-traceability.md`（要件・単体テスト・サブシステムテスト追跡表）
```

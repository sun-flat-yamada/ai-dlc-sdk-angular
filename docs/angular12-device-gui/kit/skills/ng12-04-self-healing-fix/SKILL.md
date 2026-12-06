---
name: ng12-04-self-healing-fix
description: "Diagnose failing quality gates (Gate 1 boundary, Gate 2 Angular 12 build/lint, Gate 3 Karma coverage, Gate 4 Playwright/mutation) in an Angular 12 device-control GUI project, classify each root cause (B/D/A/R/T/E), and apply minimal fixes without weakening expectations."
---

# ng12-04 — 品質ゲート失敗の根本原因分類と最小差分修復（Angular 12）

## Role

直前の検証（Gate 1〜4）で発生した失敗ログを分析し、各失敗を 6 つの根本原因カテゴリ（**B / D / A / R / T / E**）に分類した上で、期待値や境界ポリシーを一切緩めることなく **最小差分で根本原因を修復** する。

## Read

1. 直前のゲート失敗出力（`gate-results.md` またはコンソールエラー全文）と未到達の `skipped` ゲート一覧。
2. 現在の変更差分（`git status`, `git diff`）。
3. 該当箇所の正本（`.ai-dlc/inputs/*`, `subsystem-cases.md`, `.ai-dlc/references/*.md`, `AGENTS.md`）。

## Do — Step 1: 失敗を 6 カテゴリに分類する

修正コードを書く前に、すべての失敗項目を以下のいずれかに分類する：

| 分類 | 名称 | Angular 12 装置制御 GUI での典型症状と正しい修復法 |
| --- | --- | --- |
| **B** | **Boundary violation**<br/>（境界ポリシー違反） | ・`immutable` ファイルを編集して Revert された → 既存ファイルには触れず `rebuildable` 内の Service / Component 側で変換・吸収する。<br/>・`extensible`（`app-routing.module.ts`）で既存行のカンマやインデントを変えて違反になった → 既存行を 1 文字も変えず新規行のみを `**` の直前に挿入する。 |
| **D** | **Design / State mismatch**<br/>（画面・状態仕様の反映漏れ） | ・`data-ui-id` の欠落やタイポ、ボタンラベル文言の不一致、CSS トークン未適用。<br/>・`OnPush` なのにローカル変数を直接書き換えて画面が更新されない → `vm$`（`BehaviorSubject` + `combineLatest` + `async` パイプ）へ統合する。<br/>・アクション完了後に `saved` 等で固まり次の操作ができない → `finalize(() => this.state$.next('idle'))` に修正する。 |
| **A** | **API contract misread**<br/>（REST API 契約の解釈誤り） | ・Base URL `/api/v1` の二重付与または欠落（`reusable-catalog.md` の Interceptor 仕様を再確認）。<br/>・`control.disable()` された項目が `form.value` から落ちて `400` になる → `form.getRawValue()` に変更し数値型は `Number(...)` で変換する。<br/>・`400` の `fieldErrors` や `409`/`503` の `busy` 分岐漏れ。 |
| **R** | **Reuse / Angular 12 rule violation**<br/>（Angular 12 規約・流用違反） | ・誤って `@if`, `@for`, `signal()`, `standalone: true`, `inject()`, `loadComponent`, Typed `FormGroup<T>`, RxJS 7 専用 `firstValueFrom` を使ってビルド失敗 → Angular 12 正規構文（NgModule, `*ngIf`, コンストラクタ DI, RxJS パイプライン）に書き換える。<br/>・Karma `fakeAsync` で `1 periodic timer(s) still in the queue` → テスト末尾に `fixture.destroy(); discardPeriodicTasks();` を追加し、Component の `ngOnDestroy` に `takeUntil(this.destroy$)` があるか確認する。 |
| **T** | **Test defect**<br/>（テストコード側の不備） | ・Gate 4 AST 検査エラー（`if` 分岐内の `expectUi`、`@playwright/test` からの直接 import 等）→ `subsystem-kit` からの無条件トップレベル呼び出しに直す。<br/>・Gate 4 ミューテーション検査でミュータント生存（`Mutation check: the test still passes`）→ `toBeVisible()` 等の曖昧な検証を、Excel の期待文言・値・状態に合致する `toHaveText()` / `toHaveValue()` / `toBeDisabled()` へ厳密化する。<br/>※ **期待値そのものを実装の誤りに合わせて書き換えることは厳禁！** |
| **E** | **Environment / Config issue**<br/>（実行環境・設定起因） | ・Node 22/24 で直接 `ng` を叩いて `ERR_OSSL_EVP_UNSUPPORTED` → `bash scripts/dual-node-ng.sh` 経由に統一する。<br/>・本番バンドルサイズ予算超過 → 不要な大型 import（`rxjs` ルート一括 import 等）を個別 import に絞る。 |

## Do — Step 2: 最小差分修復と記録

1. 特定した根本原因のみをピンポイントで修正する（動いている無関係なコードをリファクタリングしない）。
2. `.ai-dlc/outputs/reports/fix-notes.md` に「失敗ゲート → 分類（B/D/A/R/T/E） → 根本原因 → 修正ファイルと内容」を追記する。
3. ローカルで全検証コマンドを再実行する：
   ```bash
   npm run aidlc:guard
   bash scripts/dual-node-ng.sh build --configuration production
   bash scripts/dual-node-ng.sh lint
   bash scripts/dual-node-ng.sh test --watch=false --code-coverage --browsers=ChromeHeadless
   npm run aidlc:gate -- --only subsystem --mutation
   # Graphify を導入している場合のみ AST グラフを更新
   command -v graphify >/dev/null && [ -f graphify-out/graph.json ] && graphify update . || true
   ```

## Do not

- テストをパスさせるために期待文字列・期待 CSS・期待 API ペイロードを変更してはならない。
- `xit`, `fit`, `test.skip`, `waitForTimeout`, `{ force: true }`, `@ts-ignore`, `eslint-disable` でエラーを隠蔽してはならない。

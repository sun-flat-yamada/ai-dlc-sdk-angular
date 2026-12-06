---
name: ng12-02-dashboard-action-impl
description: "Implement Angular 12 (NgModule, OnPush, RxJS BehaviorSubject/exhaustMap/takeUntil, untyped ReactiveFormsModule) device-control dashboard screens, REST API action services, and Karma/Jasmine unit tests from HTML/CSS designs, OpenAPI specs, ui-bindings.yaml, and Excel subsystem test cases."
---

# ng12-02 — Angular 12 装置制御ダッシュボード＆REST API アクション実装・単体テスト整備

## Role

承認済みの変更影響マップ（`change-impact-map.md`）、5 種インプット、および先行生成された Playwright サブシステムテストに基づき、**Angular 12 完全準拠のダッシュボード画面・REST API アクション Service・Karma/Jasmine 単体テスト** を実装し、ビルド・Lint・単体テストカバレッジ・サブシステムテストをすべて合格させる。

## Read

1. `AGENTS.md` および `.ai-dlc/references/*.md`（特に `coding-and-test-conventions.md` と `reusable-catalog.md`）。
2. `.ai-dlc/outputs/reports/change-impact-map.md`（Skill `ng12-01` 成果物）、`.ai-dlc/outputs/reports/binding-matrix.md`、および `.ai-dlc/outputs/reports/safety-matrix.md`（存在する場合）。
3. `.ai-dlc/outputs/generated-tests/subsystem/*.spec.ts`（Skill `ng12-03` で先行生成された受入テスト）。
4. 単一正本インプット群:
   - `.ai-dlc/inputs/ui-design/*.html`, `*.css` → **DOM 構造・クラス名・固定ラベル文言・`data-ui-id` の正本**
   - `.ai-dlc/inputs/api-specs/*.openapi.yaml` → **URL パス・HTTP メソッド・リクエスト／レスポンス型・エラー `code` の正本**
   - `.ai-dlc/inputs/device-model/device-model.yaml`（存在する場合） → **装置の状態一覧・コマンド許容状態 `allowedIn`・`priority: emergency`・`staleAfter`・`SAF-*` 安全制約・エラー表の正本**
   - `.ai-dlc/inputs/ui-bindings/ui-bindings.yaml` → **要素イベント・API 呼び出し・画面状態遷移・確認モーダル（`confirm`/`confirms`/`cancels`）・エラー表示・フィードバック音の正本**
   - `.ai-dlc/outputs/generated-tests/subsystem-cases.md` → **最終受入期待値の正本**

## Implement

`ui-bindings.yaml` の対象画面ごとに以下を実装する。

### 1. OpenAPI 型定義と REST API アクション Service（`src/app/api/<resource>/`）
- `<resource>.model.ts`: OpenAPI `components.schemas` と完全一致する `interface` / `type` を定義する。`any` は使用禁止。
- `<resource>-api.service.ts`:
  - `@Injectable({ providedIn: 'root' })` とし、**コンストラクタ DI** で `reusable-catalog.md` 指定の共通 HTTP ラッパー（例: `ApiClientService`、無ければ `HttpClient`）を注入する。
  - OpenAPI の各 `operationId` と同名のメソッドを作成し、`Observable<T>` を返す。Base URL（例: `/api/v1`）が Interceptor や共通ラッパーで自動付与される場合は二重付与しないこと。
  - **重要（自動リトライ厳禁）**: 装置を動かすコマンド（`POST`/`PUT`/`PATCH`/`DELETE`）に RxJS の `retry()` や `retryWhen()` を絶対に付けてはならない。

### 2. Feature NgModule と RoutingModule（`src/app/features/<feature>/`）
- `<feature>-routing.module.ts`: `RouterModule.forChild([{ path: '', component: <Feature>PageComponent }])`。
- `<feature>.module.ts`: `CommonModule`, `ReactiveFormsModule`, `SharedModule`（存在する場合）, `<Feature>RoutingModule` を `imports` に並べ、`<Feature>PageComponent` を `declarations` に登録する。**`standalone: true` は絶対に使わないこと**。

### 3. ダッシュボード Page Component（`<feature>-page.component.{ts,html,scss}`）
- **Angular 12 厳守**:
  - `@Component({ selector: '...', templateUrl: '...', styleUrls: ['...'], changeDetection: ChangeDetectionStrategy.OnPush })` を明示する。
  - テンプレートでは `*ngIf`, `*ngFor`（`trackBy` 関数必須）, `[ngSwitch]`, `[ngClass]`, `[class.xxx]`, `| async` のみを使用する（`@if`, `@for`, `signal()`, `inject()` 厳禁）。
- **デザイン HTML / CSS の忠実統合**:
  - デザイン HTML のすべての `data-ui-id="<ui-id>"` がテンプレート上で一意に出力されること（共通ボタン部品を使う場合も `reusable-catalog.md` の規約通り `data-ui-id` が実 DOM に付与されるようにする）。
  - 見出し・ボタンラベル・単位・エラー／完了メッセージ文言はインプットと一字一句一致させる。`<button>` には `type="button"` を明記する。
  - デザイン CSS をコンポーネントスタイルへ統合し、デザイントークン（`var(--...)`）とテスト対象スタイルを維持する。
- **装置制御用の安全な RxJS 状態機械**:
  - `state$ = new BehaviorSubject<ScreenState>(initial)` で `ui-bindings.yaml` の画面状態（`loading`, `ready`, `sending`, `error` 等）を管理し、装置状態（`device.state`）や鮮度（`device.stale`: `Date.now() - lastOkAt > staleAfterMs`）と `combineLatest` で単一の `vm$`（ViewModel Observable）を合成してテンプレート最上位の `*ngIf="vm$ | async as vm"` で購読する。
  - **通常コマンドの二重送信防止と `202 Accepted` 再読込**: 通常コマンド（開始・一時停止・停止・リセット・設定適用）は `Subject` + `exhaustMap` で受け、実行中（`sending`）の連打を遮断する。`202 Accepted` 応答は「コマンド受付」であり完了ではないため、成功直後に状態ポーリングの即時再読込（`refreshTrigger$.next()`）を発火させ、勝手な装置状態の決め打ちをしない。
  - **非常停止（`priority: emergency`）の独立即時経路（最重要）**: 非常停止はテンプレート上で `[disabled]`・`*ngIf`・確認モーダルを一切通さず、TS 側でも通常コマンドの `exhaustMap` キューを通さずに独立経路で即座に送信する（他コマンドの応答待ち中でも即発火させる）。
  - **デッドロック防止**: `finalize(() => this.state$.next('ready'))` により、成功時・エラー時ともに確実に待機状態へ戻す（確認モーダル経路がある場合もキャンセル／実行後に `confirming` を確実にクリアする）。
  - **ポーリングと編集保護**: `source.poll` は `timer(0, intervalMs)` + `filter`（通常コマンド送信中はスキップ）+ `switchMap` + `takeUntil(this.destroy$)` で実装し、**ユーザーが入力変更中（`form.dirty === true`）のコントロール値はポーリング応答で上書きしない**。
  - **Reactive Forms 注意点**: Untyped `FormBuilder` を使用し、送信ペイロード作成時は無効化フィールド欠落を防ぐため **`this.form.getRawValue()`** を使う。`formControlName` 付き要素の有効／無効切替はテンプレート `[disabled]` ではなく TS 側の `control.enable({ emitEvent: false })` / `control.disable({ emitEvent: false })`（または親 `<fieldset [disabled]="...">`）で行う。
  - **エラー `code` 分岐とフィードバック**: HTTP `400`（`fieldErrors`）、HTTP `409`（レスポンスの `code` により `INTERLOCK_LOCKED` と `STATE_CONFLICT` 等を判別）、HTTP `503`（`DEVICE_BUSY`）を `device-model.yaml` と `ui-bindings.yaml` 通りに文言出し分けし、ブザー／通知フィードバックを鳴らす。
  - **確実な破棄**: `ngOnDestroy()` で `this.destroy$.next(); this.destroy$.complete();` を実行する。

### 4. ルーティング・メニューの追記（`extensible` ゾーン）
- `src/app/app-routing.module.ts` の **ワイルドカード `{ path: '**', ... }` の直前** に、`loadChildren: () => import('./features/<feature>/<feature>.module').then(m => m.<Feature>Module)` を **既存行を一切変更せずに** 挿入する。
- 要件でメニュー追加が指定されている場合のみ、ナビゲーション配列の末尾に新項目を追記する。

### 5. Karma + Jasmine 単体テスト（`*.spec.ts`）
- API Service 単体テスト: 全 `operationId` の URL・HTTP メソッド・送信ボディ・正常レスポンス・400/409/503 エラー変換を `HttpTestingController` で検証する。
- Page Component 単体テスト:
  - 初期ロード、全アクション成功系、確認モーダル（キャンセル時に API 未送信であること）、インターロックによるボタン非活性化、クライアントバリデーション、HTTP 400 `fieldErrors` 表示、HTTP 409/503 ビジー表示、二重クリック時の 1 回送信保証、`ngOnDestroy` 後のポーリング停止を網羅する。
  - DOM 要素取得はすべて `[data-ui-id="<ui-id>"]` で行う。
  - **各 Excel ケースに対応する単体テストの `it(...)` 名には必ず `(ST-xxx-nnn)` を含める**（例: `it('starts operation and displays 運転中 when start-button is clicked (ST-DASH-002)', ...)`）。
  - `fakeAsync` 内で周期タイマーを起動したテストは、必ず末尾で `fixture.destroy(); discardPeriodicTasks();` を呼ぶ。

## Verify（すべてグリーンになるまで実行）

```bash
npm run aidlc:guard
bash scripts/dual-node-ng.sh build --configuration production
bash scripts/dual-node-ng.sh lint
bash scripts/dual-node-ng.sh test --watch=false --code-coverage --browsers=ChromeHeadless
npm run aidlc:subsystem
# Graphify を導入している場合のみ AST グラフを更新
command -v graphify >/dev/null && [ -f graphify-out/graph.json ] && graphify update . || true
```

カバレッジ基準: Statements ≥ 80%, Branches ≥ 70%, Functions ≥ 80%, Lines ≥ 80%。

## Do not

- Angular 14〜22 の構文（Standalone, Signals, `@if`/`@for`, `inject()`, `loadComponent`, Typed Forms）を 1 か所でも書くこと。
- `immutable` ゾーンのファイルや `.ai-dlc/inputs/`、`subsystem-cases.json` を変更すること。
- `extensible` ファイルの既存行を削除・変更・フォーマット変更すること。
- 先行生成された Playwright テストの期待値を緩めたり、`xit` / `fit` / `test.skip` を使うこと。

# Angular 12 コーディング＆テスト記述規約

> `.ai-dlc/references/coding-and-test-conventions.md` として配置し、Angular 12 の構文規約とテスト基準を統一する。

## 1. Angular 12 / TypeScript / RxJS コーディング規約

1. **禁止される Angular 14〜22 構文**:
   - `standalone: true`, `@Component({ imports })`, `loadComponent`
   - `signal()`, `computed()`, `effect()`, `input()`, `output()`, `model()`, `resource()`, `httpResource()`
   - `@if`, `@else`, `@for`, `@switch`, `@defer`
   - `inject()`, `takeUntilDestroyed()`
   - 型引数付き `FormGroup<T>` / `FormControl<T>` / `NonNullableFormBuilder` / `FormRecord`
2. **必須の Angular 12 パターン**:
   - Feature ごとに `@NgModule` + `RouterModule.forChild` を定義し、`app-routing.module.ts` から `loadChildren` で遅延ロードする。
   - すべての Component に `changeDetection: ChangeDetectionStrategy.OnPush` を明示し、状態は RxJS `Observable`（`vm$`）に集約してテンプレートの `*ngIf="vm$ | async as vm"` で購読する。
   - `*ngFor` には必ず `trackBy` メソッドを指定する。
   - フォーム送信値の作成には `this.form.getRawValue()` を使用し、数値フィールドは `Number(...)` で明示変換する。
   - コンポーネント内での直接 `.subscribe()` はアクション／ポーリング駆動パイプラインに限定し、必ず `takeUntil(this.destroy$)` を付けて `ngOnDestroy()` で解除する。

## 2. Karma + Jasmine 単体テスト規約（Gate 3）

- **配置**: 実装ファイルと同じディレクトリに `<name>.spec.ts` を配置する。
- **セレクタ**: DOM 要素の検索はすべて `fixture.nativeElement.querySelector('[data-ui-id="<ui-id>"]')` で行う（CSS クラス名に依存しない）。
- **ケース追跡**: 対応する Excel サブシステムテストケースがあるテストでは、`it('... (ST-DASH-004)', ...)` のようにテスト名へケース ID を含める。
- **HTTP モック**: Service テストでは `HttpClientTestingModule` と `HttpTestingController` を使い、`afterEach(() => httpMock.verify())` で未処理リクエストが無いことを保証する。
- **タイマー制御**: `fakeAsync` 内で `timer(0, N)` を持つコンポーネントをテストした場合、**必ずテスト末尾で `fixture.destroy(); discardPeriodicTasks();` を呼ぶこと**。
- **カバレッジ閾値**: Statements 80%, Branches 70%, Functions 80%, Lines 80% 以上（`xit`, `fit`, `fdescribe` は禁止）。

## 3. Playwright サブシステムテスト規約（Gate 4）

- `.ai-dlc/outputs/generated-tests/subsystem/<feature>.spec.ts` に配置する。
- `subsystem-kit` の `test`, `expect`, `loadCase`, `mockDeviceApi`, `ui`, `expectUi`, `expectCss`, `expectApiRequests`, `expectNoRequest` のみを使用する。
- アサーションはミューテーション検査（テキスト改変、値改変、`disabled` 解除、`checked` 反転、遷移抑止、禁止リクエスト偽装）を確実に検出できるよう、具体的な期待値を `toHaveText` / `toHaveValue` / `toBeDisabled` 等で検証する。

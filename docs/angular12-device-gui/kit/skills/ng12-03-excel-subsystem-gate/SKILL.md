---
name: ng12-03-excel-subsystem-gate
description: "Generate test-first Playwright subsystem E2E tests from human-authored Excel test cases (subsystem-cases.json) and ui-bindings.yaml before implementing Angular 12 screens, complying with Gate 4 AST structure, runtime verification, and browser mutation checks."
---

# ng12-03 — Excel サブシステムテスト仕様からのテストファースト Playwright 生成（最終品質ゲート）

## Role

人間が作成した Excel サブシステムテスト仕様書（`subsystem-cases.json`）から、**画面実装（Skill `ng12-02`）より先に** 自動実行可能な Playwright サブシステムテストコードを生成する（テストファースト）。
生成されたテストは開発中のゴールとして機能するとともに、ハーネスの **Gate 4（AST 構造検査＋実行時証跡検査＋6 種ブラウザミューテーション検査）** として最終合否を判定する。

## Read

1. `.ai-dlc/outputs/generated-tests/subsystem-cases.json`（`npm run aidlc:parse-excel` で生成、**読み取り専用**）および可読版 `subsystem-cases.md`。
2. `.ai-dlc/inputs/ui-bindings/ui-bindings.yaml` — 画面の `route` と各要素の `data-ui-id`（Excel 内の `@<ui-id>` と一致）。
3. `.ai-dlc/outputs/reports/change-impact-map.md`（Skill `ng12-01` 成果物）。
4. `.ai-dlc/tools/subsystem-kit.ts` — 使用必須の公式テストヘルパー群。

※ 実装コード（`src/`）はまだ存在しなくてよい。実装コードに合わせてテストを書くのではなく、**人間の仕様だけからテストを書くこと**。

## Write

`.ai-dlc/outputs/generated-tests/subsystem/<feature>.spec.ts` を以下の骨格と厳格ルールで作成する:

```typescript
import {
  expect,
  expectApiRequests,
  expectCss,
  expectNoRequest,
  expectUi,
  loadCase,
  mockDeviceApi,
  test,
  ui,
} from '../../../tools/subsystem-kit';

test.describe('装置制御ダッシュボード', () => {
  const c = loadCase('ST-DASH-002');
  test(`[${c.id}] ${c.title}`, async ({ page }) => {
    const api = await mockDeviceApi(page, c);
    await page.goto('/dashboard');
    await ui(page, 'start-button').click();
    await expectUi(c, 0, () => expect(ui(page, 'run-state-badge')).toHaveText('運転中'));
    await expectUi(c, 1, () =>
      expect(ui(page, 'status-message')).toHaveText('運転を開始しました'),
    );
    await expectUi(c, 2, () => expect(ui(page, 'start-button')).toBeDisabled());
    await expectCss(page, c);
    await expectApiRequests(api, c);
  });
});
```

### Gate 4 の AST 検査・実行時証跡・ミューテーション検査を通過するための 7 鉄則

1. **テストタイトル規約**:
   - 必ず `` `[${c.id}] ${c.title}` `` のように `[<ケースID>]` を含める。1 つの Excel ケースにつき 1 つの `test(...)` を作成する（1 テストに複数ケースを混ぜない）。
2. **`subsystem-kit` からの専用インポートとリテラル読み込み**:
   - `test`, `expect` を含む全ヘルパーは必ず `../../../tools/subsystem-kit` から import する（`@playwright/test` から直接 import すると実行時証跡が記録されず Gate 4 が FAIL する）。
   - ケース読み込みは必ず文字列リテラル `loadCase('ST-DASH-001')` で行う（ループ変数渡しは AST 検査で拒否される）。
3. **要素操作は `ui(page, '<ui-id>')` のみ**:
   - CSS クラス名やテキストセレクタを使わず、Excel の `@<ui-id>` に対応する `ui(page, '<ui-id>')` だけを使う。
4. **無条件・トップレベルでの検証呼び出し（AST 強制ルール）**:
   - `await expectUi(c, index, () => ...)`, `await expectCss(page, c)`, `await expectApiRequests(api, c)`, `await expectNoRequest(api, method, path)` は必ず `await` を付け、テスト本体（または `test.step`）直下に無条件で記述する。
   - `if`, 三項演算子 `?:`, `&&`, `switch`, `for`/`while`, `try/catch`, 自作ラッパー関数の中に隠すと Gate 4 の AST 検査（`test-structure.ts`）が即座に FAIL にする。
   - ケースに `expectedUi` が $K$ 行あれば、`index = 0 .. K-1` まで 1 行につき 1 つの `await expectUi(c, i, () => ...)` を漏れなく書く。`expectedCss` や `expectedApi` が存在するケースではそれぞれ `await expectCss(page, c)` と `await expectApiRequests(api, c)` を必ず呼ぶ。
5. **リクエスト未送信の検証（確認モーダルのキャンセルやバリデーション阻止時）**:
   - Excel の期待結果に「`POST /api/v1/device/actions` は送信されない」等がある場合は、必ず `await expectNoRequest(api, 'POST', '/api/v1/device/actions')` を呼ぶ。
6. **ミューテーション検査で生き残らない厳密なアサーションを書く**:
   - Gate 4 は初回全件パス後にアプリへ 6 種類の変異（テキスト末尾への `'※'` 付加、input 値変조、`disabled` 強制解除、`checked` 反転、URL 遷移抑止、禁止リクエスト偽装）を注入して再実行する。
   - 「`運転中` と表示される」に対して `toBeVisible()` だけを書くと `text` ミュータントが生き残り **Gate 4 FAIL** になる。必ず意味に一致する厳密マッチャーを使うこと：
     - 表示文字列 → `toHaveText('正確な文字列')`（部分一致が妥当な場合のみ `toContainText`）
     - 入力欄の値 → `toHaveValue('80')`
     - 活性／非活性 → `toBeDisabled()` / `toBeEnabled()`
     - チェック状態 → `toBeChecked()` / `not.toBeChecked()`
     - 画面遷移 → `expect(page).toHaveURL(/\/dashboard$/)`
7. **時間経過（通信途絶 `staleAfter`・タイムアウト）の決定論的テスト（`page.clock`）**:
   - 「5 秒以上ポーリングが失敗し続けたら `@stale-banner` を出す（`SAF-004`）」などの時間依存ケースでは、固定スリープ（`waitForTimeout`）は絶対に使わず、`await page.clock.install()` → `await page.goto(...)` → `await page.clock.fastForward(6000)` でブラウザ時計を即座に進めて検証する。
8. **禁止構文**:
   - `test.skip`, `test.fixme`, `test.only`, `page.waitForTimeout(...)`, `{ force: true }`, `test.info().annotations` の手動操作はすべて AST 検査で即時 FAIL となるため絶対に使わない。

## Verify

- **実装前（Skill `ng12-02` 着手前）**:
  ```bash
  npx playwright test --config .ai-dlc/tools/playwright.subsystem.config.ts --list
  ```
  全ケース ID が構文エラーなく列挙されることを確認する。
- **実装後（Skill `ng12-02` 完了後）**:
  ```bash
  npm run aidlc:gate -- --only subsystem
  ```
  Excel ハッシュ検証・AST 検査・Playwright 実行・ミューテーション検査すべてが `PASS` することを確認する。

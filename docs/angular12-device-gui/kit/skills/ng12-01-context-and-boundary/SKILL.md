---
name: ng12-01-context-and-boundary
description: "Plan an Angular 12 device-control dashboard implementation before writing code. Trace requirements, UI bindings, OpenAPI operations, and Excel subsystem test cases onto NgModules, RxJS state streams, and 5-zone boundary rules using Graphify impact queries, producing change-impact-map.md."
---

# ng12-01 — コンテキスト把握・影響範囲分析・変更影響マップ策定（Angular 12）

## Role

凍結された 5 種インプットと既存 Angular 12 コードベースの参照知識を突き合わせ、実装ステップがそのまま従える **変更影響マップ（`change-impact-map.md`）** を策定する。
**このステップではアプリケーションコードもテストコードも一切書かない**（人間の Plan Approval または次ステップへの入力専用）。

## Read

1. `.ai-dlc/inputs/requirements/*` — 要件 ID（`REQ-*`）、安全インターロック条件、非機能要件。
2. `.ai-dlc/outputs/generated-tests/subsystem-cases.md`（および構造化版 `subsystem-cases.json`） — 人間作成の Excel 受入テスト全ケース（`ST-*`）：前提条件、モック API 応答、操作手順（`@ui-id`）、期待画面表示、期待 CSS、期待送信 JSON。
3. `.ai-dlc/inputs/ui-bindings/ui-bindings.yaml` および `.ai-dlc/outputs/reports/binding-matrix.md` — 画面ルート、全 `data-ui-id`、画面状態（`states`）、`onEnter`、ポーリング `source`、イベント `on`、エラー分岐 `errors`。
4. `.ai-dlc/inputs/ui-design/*.html`, `*.css` および `.ai-dlc/inputs/api-specs/*.openapi.yaml`。
5. `.ai-dlc/config/boundary-policy.yaml` — 5 ゾーン優先順位（`immutable > ignored > extensible > deletable > rebuildable`、未分類は拒否）。
6. `.ai-dlc/references/*.md` — 既存 Angular 12 アーキテクチャ、流用カタログ、装置制約、コーディング＆テスト規約。
7. **必要な既存ファイルのみをピンポイント確認**:
   - `graphify-mcp`（`query_graph`, `get_neighbors`）または `graphify explain` を使って、流用する共通 Service と `extensible` 対象ファイル（`app-routing.module.ts`, メニュー定義）の正確な構造を確認する。`ignored` ゾーンは一切読まない。

## Do

1. **要件 → 実装 → テストの完全紐付け**:
   - すべての `REQ-*` について、それを満たす画面・`data-ui-id`・OpenAPI `operationId`・作成／変更ファイル・検証する Excel ケース ID（`ST-*`）を対応付ける。
2. **Excel 受入基準の設計への逆反映**:
   - 各 `ST-*` ケースが要求する「正確な表示文字列（`expectedUi`）」「計算済み CSS 値（`expectedCss`）」「送信 JSON ボディ（`expectedApi`）」「異常応答（400 / 409 / 503）時の画面挙動」を洗い出し、Component / Service 設計の必須入力とする。
3. **Angular 12 NgModule & RxJS 構成設計**:
   - `rebuildable` ゾーン内に作成するファイル群を決定する（標準: `src/app/api/<resource>/<resource>.model.ts`, `<resource>-api.service.ts`, `<resource>-api.service.spec.ts` および `src/app/features/<feature>/<feature>.module.ts`, `<feature>-routing.module.ts`, `<feature>-page.component.{ts,html,scss,spec.ts}`）。
   - 画面状態ストリーム（`BehaviorSubject`）、アクション二重送信防止（`exhaustMap`）、周期ポーリング（`timer` + `switchMap` + `takeUntil(this.destroy$)`）、編集中フォーム保護（`!form.dirty`）、終端ロック回避（`finalize` で `idle` 復帰）の設計方針を明記する。
4. **流用資産（`immutable`）と追記箇所（`extensible`）の特定**:
   - `reusable-catalog.md` から流用する既存クラスと正確な import パスを列挙する。
   - `extensible` ファイル（`app-routing.module.ts` 等）に挿入する **正確なコード行と挿入位置（必ず `{ path: '**', ... }` の直前）** を書き出す。既存行の削除・変更・フォーマット崩しは一切計画に含めない。
5. **旧モジュール削除（`deletable`）の安全性確認**:
   - 要件で旧画面廃止が指示されている場合のみ `graphify affected` で全参照箇所を確認し、`extensible` ファイル内の単独行 `import`・ルート要素・メニュー要素のみで安全に除去できるかを判定する。テンプレート内 `routerLink` やエイリアス import が残る場合は削除を見送り人間へ報告する。
6. **未確定事項・不整合の検出（`Assumptions`）**:
   - インプット間の不整合（例: Excel ケースが期待するメッセージ文言が `ui-bindings.yaml` や HTML に無い、OpenAPI の必須項目がマッピングされていない等）があればすべて列挙し、最も安全側（保守的）の解釈を記録する。

## Write

`.ai-dlc/outputs/reports/change-impact-map.md` に以下の章立てで出力する:

```markdown
# Change impact map (Angular 12)

## 1. Requirements → implementation → subsystem cases
| Requirement | Screen / data-ui-id | OperationId | Target file(s) | Excel case(s) |
| --- | --- | --- | --- | --- |

## 2. Excel subsystem cases → expected behavior & unit tests
| Case ID | Requirement(s) | Exact UI / CSS / API behavior required | Target file(s) | Planned Jasmine unit test (`it`) |
| --- | --- | --- | --- | --- |

## 3. RxJS state machine & device safety design
- States & transitions (`loading`, `idle`, `confirming-*`, `executing`, `error`)
- Double-submit prevention (`exhaustMap`), polling suppression during command execution, dirty-form protection, `ngOnDestroy` cleanup

## 4. Reuse (`immutable`)
## 5. Extensible edits (exact lines & insertion point before `**`)
## 6. New / rebuilt files (`rebuildable` — NgModule, RoutingModule, Component, Service, Specs)
## 7. Deletions (`deletable`)
## 8. Assumptions & open questions
```

## Done when

- すべての `REQ-*` ID とすべての `ST-*` ケース ID が表に漏れなく記載されている。
- 計画されたすべての新規・変更ファイルパスが `boundary-policy.yaml` の許可ゾーンに合致している。
- Angular 14+ の API（Signals / Standalone / `@if` / `inject()` / `loadComponent`）が計画に一切含まれていない。
- `.ai-dlc/outputs/reports/change-impact-map.md` 以外のファイルが一切変更されていない。

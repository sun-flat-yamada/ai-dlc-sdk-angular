---
name: ng12-05-reverse-spec-doc
description: "Reverse-generate four human-oriented review design documents (reuse/delta architecture, Angular 12 RxJS screen state transitions, REST API sequences, and requirement-to-test traceability) in .ai-dlc/outputs/reverse-docs/ after quality gates pass."
---

# ng12-05 — 人間レビュー 4 軸でのリバース設計書生成（Angular 12）

## Role

すべての品質ゲート（Gate 0〜4）通過後、実際の実装コード（NgModule / Component / RxJS ストリーム / API Service）とテスト結果から、**人間（設計者・安全監査担当・QA・保守担当）が短時間で正確にレビュー・合意形成できる 4 つの設計書** を `.ai-dlc/outputs/reverse-docs/` にリバース生成する。
ファイルごとの単純なコード要約ではなく、**4 つの解釈軸** で Mermaid 図と対応表を用いて記述すること。

## Read

1. `.ai-dlc/outputs/reverse-docs/reverse-doc-facts.json`（ハーネス実行時に生成されている場合）または `git diff <baseRef>...HEAD`。
2. 実装されたソースコードと単体テスト（`src/app/features/<feature>/**`, `src/app/api/<resource>/**`, `src/app/app-routing.module.ts`）。
3. 正本インプット（`.ai-dlc/inputs/requirements/*`, `ui-bindings.yaml`, `api-specs/*`）および `subsystem-cases.json`。
4. `.ai-dlc/outputs/reports/final-quality-gate.md` および `.ai-dlc/outputs/reports/change-impact-map.md`。

## Write

出力先は **`.ai-dlc/outputs/reverse-docs/` 配下のみ** とする（他のファイルは一切編集しない）。記述言語は日本語（コード識別子・パス・HTTP メソッドはそのまま）。

### 1. `01-reuse-and-delta-architecture.md`（既存流用と変更差分アーキテクチャ）
- **ゾーン別コンポーネント関連図（Mermaid `flowchart LR`）**:
  - `immutable`（`CoreModule`, `ApiClientService`, `SharedModule` 等）、`extensible`（`AppRoutingModule` 遅延ロード追記、ナビゲーション追記）、`rebuildable`（新規 `FeatureModule`, `PageComponent`, `ApiService`）、`deletable`（削除した旧モジュール）を subgraph で色分け・明示する。
- **変更ファイル一覧表**: ファイルパス、ゾーン、変更種別（新規／追記／削除）、行数差分、役割。
- **流用インターフェース確認表**: どの既存クラス・メソッドをどのように呼び出しているか。
- **設計上の判断・逸脱記録**: `change-impact-map.md` の `Assumptions` から引き継いだ事項。

### 2. `02-panel-screen-and-state-spec.md`（ダッシュボード画面仕様・RxJS 状態遷移設計書）
- **画面・NgModule・ルート概要**: URL パス、担当 NgModule、Component セレクタ、`ChangeDetectionStrategy.OnPush` 構成。
- **デザイン HTML `data-ui-id` ⇄ Angular 12 テンプレート実装対応表**:
  - 全 `data-ui-id` について、要素種別、バインド先（`vm$` プロパティまたは `formControlName`）、活性条件（インターロック式）、発火メソッドを一覧化する。
- **画面状態遷移図（Mermaid `stateDiagram-v2`）**:
  - `loading`, `idle`, `confirming-*`, `executing`, `saving-*`, `error` の全状態と遷移トリガー・ガード条件を図示し、**行き止まり状態（デッドロック）が存在しないこと** を明示する。
- **装置制御の安全機構まとめ**:
  - 二重送信防止（`exhaustMap`）、周期ポーリングと手動操作の排他制御、編集中フォームの上書き防止（`!form.dirty`）、`ngOnDestroy` での購読解除の実装箇所（`path:line`）。

### 3. `03-rest-api-sequence-spec.md`（REST API アクション連携・シーケンス設計書）
- **API メソッド対応表**: OpenAPI `operationId` × HTTP メソッド＆パス × Angular Service メソッド × リクエスト／レスポンス型。
- **操作別シーケンス図（Mermaid `sequenceDiagram`）**:
  - ① 初期表示＆周期ポーリング、② 運転制御アクション（確認モーダル → 送信 → 200 成功 / 409・503 ビジー / 通信失敗）、③ 設定値変更（クライアント検証 → 送信 → 200 成功 / 400 `fieldErrors`）の `alt` 分岐および通知音をすべて図示する。
- **エラーハンドリング一覧表**: HTTP ステータス / `ApiError.kind` ごとの画面表示メッセージ、CSS 状態クラス、遷移先状態。

### 4. `04-requirement-test-traceability.md`（要件・単体テスト・サブシステムテスト追跡表）
- **要件起点トレーサビリティマトリクス**:
  - `要件 ID (REQ-*)` × `画面 / data-ui-id` × `実装ファイル・メソッド` × `Karma 単体テスト名 (it)` × `Excel サブシステムテスト ID (ST-*)` × `検証結果` の完全な表。
- **未カバー項目・残課題**: 未検証の要件や手動実機確認が必要な物理項目（実ブザー鳴動確認、実機ハードウェア緊急停止スイッチ連動など）があれば正直に列挙する。

## Do not

- `.ai-dlc/outputs/reverse-docs/` 以外のファイルを変更してはならない（Gate 後処理ガードにより自動復元・違反記録される）。
- Mermaid のラベル内に生の HTML タグを書いたり、括弧を含むラベルを引用符なしで書いて構文エラーを起こしてはならない（例: `id["運転中 (running)"]` のように必ずダブルクォートで囲むこと）。

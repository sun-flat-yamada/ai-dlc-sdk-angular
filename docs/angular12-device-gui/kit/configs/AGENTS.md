# AGENTS.md — AI エージェント作業憲法（Angular 12 装置制御 GUI プロジェクト）

このリポジトリは **Angular 12（NgModule / RxJS / TypeScript 4.2〜4.3）で構築された装置制御用 GUI アプリケーション** である。
作業を開始する前に、以下の絶対規則をすべて読み込み、いかなる場合も逸脱してはならない。

---

## 1. 最重要・絶対遵守ルール（Angular 12 バージョンフェンス）

1. **Angular バージョンの厳格維持**:
   - 本プロジェクトは **Angular 12 (`@angular/core` ~12.2.x)** である。フレームワークや依存パッケージのアップグレード（`npm install`, `ng update`）は一切禁止する。
   - **以下の Angular 14〜22 構文・API はコンパイル不能になるため絶対に使用してはならない**:
     - ❌ Standalone Components（`@Component({ standalone: true, imports: [...] })` や `loadComponent`）
     - ❌ Angular Signals（`signal()`, `computed()`, `effect()`, `input()`, `output()`, `model()`, `linkedSignal()`, `resource()`, `httpResource()`）
     - ❌ 新テンプレート制御フロー（`@if`, `@else`, `@for`, `@switch`, `@defer`）
     - ❌ 関数ベース DI（`inject()` 関数）および `takeUntilDestroyed()`
     - ❌ Typed Reactive Forms（`FormGroup<{ ... }>` 型引数、`NonNullableFormBuilder`、`FormRecord`、Signal Forms）
   - **必ず以下の Angular 12 標準構文のみを使用すること**:
     - ✅ `@NgModule`（Feature ごとに `*.module.ts` + `*-routing.module.ts` を作成し、`loadChildren` で遅延ロード）
     - ✅ コンストラクタ DI（`constructor(private readonly fb: FormBuilder, ...) {}`）
     - ✅ `@Component({ ..., changeDetection: ChangeDetectionStrategy.OnPush })` の明示指定
     - ✅ RxJS（`BehaviorSubject`, `Subject`, `combineLatest`, `exhaustMap`, `switchMap`, `takeUntil(this.destroy$)`）＋ テンプレートの `| async` パイプ
     - ✅ 構造ディレクティブ `*ngIf`, `*ngFor`（`trackBy` 必須）, `[ngSwitch]`
     - ✅ Untyped `ReactiveFormsModule`（`FormBuilder`, `FormGroup`, `Validators`、値取得時は無効化項目欠落を防ぐため `getRawValue()` を使用）
     - ✅ `package.json` の `rxjs` が `6.6.x` の場合、`firstValueFrom` / `lastValueFrom` / `throwError(() => err)` は存在しないため使用禁止（Observable パイプラインと `throwError(err)` を使うこと）。

2. **Dual-Node 実行ルール**:
   - Angular 12 CLI（`ng build`, `ng test`, `ng lint`, `ng serve`）をシステムの Node 18/20/22/24 で直接叩くと OpenSSL 3 エラー（`ERR_OSSL_EVP_UNSUPPORTED`）で失敗する。
   - Angular CLI の実行は **必ず `bash scripts/dual-node-ng.sh <subcommand>` を経由** すること。

---

## 2. MCP サーバーとコード探索の運用ルール

1. **Graphify コードグラフ優先探索（Grep より先にグラフを引く）**:
   - `graphify-out/graph.json`（または `graphify-mcp`）が存在する場合、闇雲に `grep` や大量ファイルの `Read` を行わず、最初に `query_graph` / `get_neighbors` / `shortest_path`（または CLI `graphify explain` / `graphify affected`）で対象シンボルの定義位置と呼び出し元（Blast Radius）を特定し、該当行のみを開くこと。
   - `graphify` CLI と `graphify-out/graph.json` が導入されている環境では、TypeScript コードを変更・追加した完了前に `command -v graphify >/dev/null && [ -f graphify-out/graph.json ] && graphify update . || true` で AST グラフを最新化すること（未導入のサンドボックス内ではスキップしてよい）。
   - **注意**: Graphify の `--code-only` グラフには `.html` テンプレートと OpenAPI `.yaml` は含まれない。テンプレート構造は実 HTML ファイル、API 仕様は `.ai-dlc/inputs/api-specs/*.openapi.yaml` を直接確認すること。

2. **Angular CLI MCP（`angular-cli`）の使用制限**:
   - `list_projects` は `angular.json` の構成確認に使用してよい。
   - **`get_best_practices`、`onpush_zoneless_migration`、`ai_tutor` は Angular 22 専用ルールを返しコンテキストを汚染するため呼び出し厳禁**。
   - `search_documentation` を参照した場合でも、Angular 14+ の API が含まれていれば無視し、`.ai-dlc/references/coding-and-test-conventions.md` を優先すること。

---

## 3. 単一正本インプットと境界保護（Gate 0〜4）

1. **仕様の単一正本（推測の禁止）**:
   - 要件: `.ai-dlc/inputs/requirements/*.md`（`REQ-*`）
   - 見た目・DOM・固定文言・`data-ui-id`: `.ai-dlc/inputs/ui-design/*.html`, `*.css`
   - 通信契約・スキーマ・エラーコード: `.ai-dlc/inputs/api-specs/*.openapi.yaml`（`operationId`）
   - 装置状態・安全不変条件・エラー対応表: `.ai-dlc/inputs/device-model/device-model.yaml`（`SAF-*`、生成物: `.ai-dlc/outputs/reports/safety-matrix.md`）
   - 画面状態遷移・イベント・API 紐付け・インターロック条件: `.ai-dlc/inputs/ui-bindings/ui-bindings.yaml`
   - 最終受入基準: `.ai-dlc/inputs/subsystem-tests/*.xlsx`（変換後: `.ai-dlc/outputs/generated-tests/subsystem-cases.md` / `.json`）
   - 既存流用資産: `.ai-dlc/references/*.md`
   - インプットに書かれていない API・フィールド・文言を創作してはならない。矛盾や不足がある場合は `change-impact-map.md` の `Assumptions` に記録する。

2. **5 ゾーン境界ポリシー（`.ai-dlc/config/boundary-policy.yaml`）**:
   - `immutable`: 編集・削除・リネーム厳禁（`import` による流用のみ）。違反は Gate 1 で自動 Revert される。
   - `extensible`: 既存行の変更・削除・並び替え厳禁（新規行の挿入のみ）。特に `app-routing.module.ts` では **ワイルドカード `{ path: '**', ... }` の直前** に新ルートを挿入すること。
   - `rebuildable`: 今回の実装対象 Feature Module / API Service / ローカルシミュレータ / テスト出力領域。
   - `deletable`: 明示的に廃止指定された旧モジュール領域。
   - `ignored`: 参照・変更ともに禁止。

3. **装置制御 GUI の安全設計原則**:
   - **通常コマンドの二重送信抑止と通信鮮度ロックアウト**: 運転開始・停止・リセット・設定適用は必ず `exhaustMap` 等で実行中の二重送信を防止し、`device.stale`（`staleAfter` 超過）時および許可外状態では操作を無効化する（確認モーダル内の実行ボタンも含めて TOCTOU を防ぐ）。
   - **非常停止（`priority: emergency`）の完全独立即時経路**: 非常停止は通常コマンドの `exhaustMap` キューに絶対に入れず、`disabled`・非表示・`device.stale` ロックアウト・確認ダイアログを一切バイパスし、確認モーダル表示中でも前面（`z-index`）から 1 タップで即時発火させる。
   - **画面デッドロック防止**: アクション完了後やエラー発生後は、`finalize` 等で確実に操作可能な待機状態（`ready` / `idle`）へ復帰させ、画面が永久ロックする行き止まり状態を作らない。
   - 周期ポーリング応答受信時、ユーザーが編集中のフォームコントロール（`dirty === true`）の値を上書きしてはならない。
   - `ngOnDestroy()` で全タイマー・ポーリング購読を確実に停止する。

4. **テスト改ざん・スキップの絶対禁止**:
   - `subsystem-cases.json` や `.ai-dlc/inputs/` の書き換えは厳禁。
   - `xit`, `fdescribe`, `fit`, `it.skip`, `test.skip`, `test.only`, `waitForTimeout`, `{ force: true }` は使用禁止（Gate 4 の AST 検査で即座に FAIL となる）。

# 第7章: 段階別レビューチェックリスト・逆引き安全コード監査・実機確認（HIL）手順

[← 第6章: Skills・Prompts・MCP 運用ガイド](06-skills-prompts-and-mcp-guide.md) | [目次へ戻る](README.md)

装置制御用 GUI では、「ビルドと E2E テストが緑になったこと」は出荷の必要条件ではあっても十分条件ではない。
本章では、各ゲートで **機械が確定的に検査する項目（⚙）** と **人間がドメイン・安全の意味を判断する項目（👁）** を分離したチェックリスト、**コマンド送信口から逆にたどる安全コード監査手順**、および最終段階の **ローカルシミュレータ・実機確認（HIL: Hardware-in-the-Loop）署名手順** を定める。

---

## 1. フェーズ・ゲート別チェックリスト

### Phase 1: 既存 Angular 12 逆解析ゲート（着工前ベースライン）

- [ ] ⚙ `graphify extract`（`GRAPHIFY_BACKEND=none`）が完了し、`reverse-spec-flow` の 2 経路検算（`ep-diff` ルート照合・`bnd-diff` HTTP 呼び出し照合）の未説明差分が 0 件である
- [ ] 👁 `.ai-dlc/references/reusable-catalog.md` に、共通 HTTP ラッパー（`ApiClientService` 等）・エラー型（`ApiError`）・装置セッション状態・確認モーダル・通知/ブザーサービスが `path` 付きで漏れなく記載されている
- [ ] 👁 `src/app/app-routing.module.ts` のワイルドカードルート（`{ path: '**', ... }`）の位置と、`karma.conf.js` の `{ type: 'json-summary' }`（`subdir: '.'`）出力が確認済みである
- [ ] 👁 `boundary-policy.yaml` の `immutable` / `extensible` / `rebuildable` / `deletable` 区分にテックリードが合意している

### Phase 2: インプット確定・Gate 0 チェックリスト（AI 実装着手前・最重要）

- [ ] ⚙ `npm run sandbox -- exec npm run aidlc:check-openapi` がエラー 0 件である（たたき台の `x-review` が 1 件も残っていない）
- [ ] ⚙ `npm run sandbox -- exec npm run aidlc:parse-excel && npm run sandbox -- exec npm run aidlc:validate-inputs` が **0 errors** で通過し、`binding-matrix.md` と `safety-matrix.md` が生成されている
- [ ] 👁 **OpenAPI たたき台から起こした場合**: `openapi-review.md` の全項目にファームウェア担当者が回答し、回答記録をコミットした上で `x-review` が削除されている（AI が独断で `x-review` を消していないことを `git log -p` で確認）
- [ ] 👁 **`device-model.yaml` の承認**: 装置の状態一覧（`state.values`）、各コマンドの `allowedIn`、`confirm`、`priority: emergency`、`staleAfter`、およびエラー表（HTTP `409` の `code` 判別を含む）を装置担当者と **安全責任者** が実機仕様と照合して承認した
- [ ] 👁 **`safety-matrix.md` の確認**: すべての安全制約（`SAF-*`）に対応する画面ゲートと Excel サブシステムテストケース（`ST-*`）が紐付いている
- [ ] 👁 **`ui-bindings.yaml` の安全確認**:
  - 非常停止（`priority: emergency`）に `enabledWhen`・`visibleWhen`・`transition`・`confirm` が一切付いていない
  - 確認必須コマンド（`confirm: required`）に確認ダイアログ、`on.press.confirms`、および API を一切呼ばない `on.press.cancels` が揃っている
  - 非常停止以外の全コマンドに肯定形の `device.state` 条件、`!device.stale`、および送信中ロック（`state == 'ready'` + `transition: sending`）が入っている
- [ ] 👁 Excel サブシステムテスト仕様書が QA/設計者によって確定され、否定系（「ボタンが無効であること」「キャンセル時に API が送信されないこと」「範囲外で送信されないこと」）が含まれている

### Phase 3: 変更影響マップ＆テストファースト先行生成ゲート

- [ ] 👁 `change-impact-map.md` で `immutable` ゾーンへの変更予定が 0 件であり、`extensible` ゾーン（`app-routing.module.ts` 等）が純粋な行挿入のみになっている
- [ ] ⚙ 先行生成された Playwright テスト（`.ai-dlc/outputs/generated-tests/subsystem/*.spec.ts`）が `--list` で全 `ST-*` ケースを 1 対 1 で列挙できる
- [ ] 👁 時間経過（通信途絶 `staleAfter`・タイムアウト）を検証する E2E テストが固定スリープ（`waitForTimeout`）ではなく **`page.clock` による決定論的な時計進行** で書かれている

### Phase 4: Angular 12 実装＆品質ゲート（Gate 1〜4）監査

- [ ] ⚙ Gate 1（境界保護＋`node_modules` 改変検知）・Gate 2（Angular 12 本番ビルド＋Lint）・Gate 3（Karma 単体テスト＋カバレッジ 80/70/80/80）・Gate 4（AST 検査＋`aidlc-verified` 実行時証跡＋**6 種ミューテーション検査**）がすべて PASS している
- [ ] ⚙ `git diff` に Angular 14〜22 構文（`standalone:`, `inject(`, `signal(`, `computed(`, `@if (`, `@for (`, `input(`, `takeUntilDestroyed`）が 1 か所も混入していない
- [ ] 👁 実装セッションとは別の新規 AI セッションで「敵対的コード監査プロンプト」（`03-autonomous-loop-and-review.prompts.md`）を実行し、Critical / Major 指摘が 0 件である
- [ ] 👁 次節「2. 安全に関わるコードの逆引き監査手順」の 7 ステップを人間が通した

### Phase 5: ローカルシミュレータ確認＆実機確認（HIL）出荷ゲート

- [ ] 👁 ローカル装置シミュレータ（`tools/device-sim/server.mjs`）を用いた手動通し確認で、202 受付→準備中→運転中遷移、409 コード別エラー表示、通信断→復旧を視覚確認した（※シミュレータの都合に合わせて GUI コードを曲げていないこと）
- [ ] 👁 **実機（または試作コントローラ）で `hil-check.md` の全行を実施し、人間の確認者が結果・氏名・日付を記入した**
- [ ] 👁 実機上で「他コマンド送信中」「確認ダイアログ表示中」「LAN 抜線による通信途絶中」の 3 状態すべてから **非常停止ボタンが 1 タップで即座に発火すること** を確認した

---

## 2. 安全に関わるコードの逆引き監査手順（送信口から逆順にたどる）

PR の差分を画面テンプレートの上から順に読むと、キーボード Enter 送信・別イベント・RxJS 購読連鎖などの思わぬコマンド発火経路を見落とす。**必ず「装置を動かす HTTP メソッド」から逆向きにたどる。**

1. **書き込み API メソッドの全列挙**:
   `src/app/api/**` 内で `post` / `put` / `patch` / `delete` を呼ぶメソッドをすべて列挙する。
2. **呼び出し元の完全特定**:
   各メソッド名を検索し、呼び出し元が対象画面のコマンドストリーム（または確認ダイアログ確定経路）の **1 か所のみ** であることを確認する（`ngOnInit` やデータ取得 `pipe` から絶対に呼ばれていないこと）。
3. **通常コマンドの `exhaustMap` と自動リトライ禁止の確認**:
   - 通常コマンド（`startRun`, `pauseRun`, `stopRun`, `resetAlarm`, `updateSetpoint`）が `exhaustMap` で直列化され、高速連打しても 1 リクエストしか飛ばないことを確認する。
   - **コマンド送信系パイプラインに RxJS の `retry()` / `retryWhen()` が絶対に付いていないこと** を確認する（通信瞬断後に意図しないタイミングで装置が再起動する事故を防ぐため）。
4. **非常停止（`emergencyStop`）の完全独立経路の確認**:
   - テンプレート上で `[disabled]`・`*ngIf`・確認モーダルを一切通らないことを確認する。
   - TypeScript 側でも **通常コマンド用の `actionTrigger$`（`exhaustMap`）と共有せず、独立した `emergencyStopTrigger$`（または直接呼び出し）で即座に送信されること** を確認する（他コマンドのタイムアウト待ち中に非常停止がブロックされてはならない！）。
5. **非同期コマンド受付（`202 Accepted`）と状態確定の分離確認**:
   - `startRun` / `stopRun` 等が `202` を返しただけで「装置が完全に運転/停止完了した」と決め打ちせず、直後に `getDashboardSummary()` の即時再読込（`refreshTrigger$.next()`）を走らせて装置の実状態を反映していることを確認する。
6. **ポーリング鮮度（`stale`）と編集中フォーム保護の確認**:
   - 最終成功時刻 `lastOkAt` と現在時刻の差が `staleAfter`（例: 5000ms）を超えたら `isStale` が真になり、非常停止以外の全操作が無効化されることを確認する。
   - ポーリング応答の `patchValue` が `!form.dirty` でガードされ、入力中のテンキー/キーボード操作を上書きしないこと、および送信時に `form.getRawValue()` を使っていることを確認する。
7. **HTTP `409` のエラー `code` 分岐と購読解除の確認**:
   - HTTP ステータス `409` を一括りにせず、レスポンス本文の `err.code`（`INTERLOCK_LOCKED` vs `STATE_CONFLICT`）で `device-model.yaml` のエラー表通りの文言を出し分けていること、および全購読に `takeUntil(this.destroy$)` があることを確認する。

---

## 3. OpenAPI たたき台・装置モデル検査（Gate 0）のエラー早見表

| 検出メッセージの例 | 意味・原因 | 正しい対処者・修正箇所 |
| --- | --- | --- |
| `OpenAPI spec still has open x-review [safety]: ...` | OpenAPI たたき台に人間未回答の `x-review` が残っている | ファームウェア担当・安全責任者が `openapi-review.md` に回答を記入してコミット後、OpenAPI を更新して `x-review` を削除する |
| `(empty x-review: quote the question, since an unquoted # starts a YAML comment)` | YAML 内で引用符なしの `#` を書いたため `x-review:` の値が空（`null`）になった | `x-review` と `x-draft-source` の文字列を `"..."` で囲む |
| `unresolved template placeholder or UNKNOWN: ...` | `device-model.yaml` に `<...>` または `UNKNOWN` が残っている | 装置担当者が実機仕様を確認して確定値を記入する（AI に推測で埋めさせない） |
| `duplicate operationId "..." across model apiSpecs` | 複数の OpenAPI ファイル間で同一の `operationId` が重複定義されている | OpenAPI 側の `operationId` を一意な `lowerCamelCase` 名に修正する |
| `enabledWhen must positively constrain device.state on every branch` | `device.state != 'running'` のような否定形、または `||` の片側で `device.state` 未指定の抜け道がある | `device.state == 'stopped'` または `['stopped','paused'].includes(device.state)` の肯定形で記述する |
| `SAF-004: ... must be disabled when telemetry is stale; require !device.stale` | `stale` 安全制約があるのにコマンド要素の `enabledWhen` に `!device.stale` が無い | 非常停止以外の全コマンド要素の `enabledWhen` 先頭に `!device.stale &&` を追加する |
| `... is an emergency command and must never be disabled / hidden / transition / confirm` | 非常停止ボタンに `enabledWhen`・`visibleWhen`・`transition`・`confirm` のいずれかが付いている | `ui-bindings.yaml` の非常停止要素から該当プロパティをすべて削除する |
| `confirms: ... must be bound on on.press` / `cancel button ... must not call an API operation` | 確認ダイアログの確定/キャンセルが `press` 以外に付いているか、キャンセルボタンに `call` が付いている | ダイアログの確定ボタンを `on: { press: { confirms: <id> } }`、キャンセルを `on: { press: { cancels: <id> } }`（`call` 無し）に修正する |
| `no subsystem test case verifies safety rule SAF-...` | `device-model.yaml` の `SAF-*` を検証するテストケースが Excel に 1 件も無い | QA/テスト設計者が Excel サブシステムテスト仕様書に該当 `SAF-*` の検証ケースを追加し `aidlc:parse-excel` を再実行する |

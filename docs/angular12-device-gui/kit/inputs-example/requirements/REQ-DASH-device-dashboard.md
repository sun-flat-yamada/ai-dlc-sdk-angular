# REQ-DASH: 装置制御ダッシュボード画面（運転監視・制御アクション・非常停止・目標温度設定）

> 本ファイルは `.ai-dlc/inputs/requirements/` に配置する機能・安全・非機能要件定義書の完全記入サンプルである。
> 安全制約の正本は `../device-model/device-model.yaml` の `SAF-001`〜`SAF-006` に置き、本要件書からは ID で参照する。

## 背景

現行の Angular 12 製装置制御 GUI には監視専用の簡易トップ画面しかなく、運転開始・一時停止・停止・非常停止・アラームリセットおよび目標温度の変更を行うために別画面を何度も往復する必要があった。
UI デザイナーより提供された統合ダッシュボード HTML/CSS モックを基に、`/dashboard` ルートへ装置制御ダッシュボード画面を実装し、装置ファームウェアの REST API コマンドと装置モデル（`device-model.yaml`）の安全制約を統合する。

## 機能要件

| ID | 要件 |
| --- | --- |
| REQ-DASH-001 | `/dashboard` に「装置制御ダッシュボード」画面を新設し、サイドバーナビゲーションに遷移リンクを追加する。画面初期表示時は `getDashboardSummary` を取得し、取得中は読込中インジケーターを表示する。初期取得に失敗した場合はエラー状態とし、「再試行」ボタンで再取得できる。 |
| REQ-DASH-002 | 装置の運転状態（`stopped` / `preparing` / `running` / `paused` / `stopping` / `fault`）、状態 LED、チャンバー現在温度（℃）、チャンバー圧力（kPa）、発生中アラーム一覧を 2 秒周期でポーリング更新する。最終成功取得から 5 秒を超えた場合（`SAF-004`）は通信途絶バナー（`@stale-banner`）を表示し、非常停止以外の全操作を無効化する。 |
| REQ-DASH-003 | 安全インターロック状態（`interlockLocked`）を常時監視・表示し、`interlockLocked == true` の間は非常停止・停止を除く操作を無効化する（`SAF-001`）。 |
| REQ-DASH-004 | 装置が `stopped` または `paused` かつインターロック正常・通信正常・待機中（`ready`）のときのみ「運転開始」ボタンを有効化する。押下時は `POST /api/v1/device/commands/start`（`startRun`）を送信し、`202` 受付後に即時再読込（`getDashboardSummary`）を行って「運転開始を受け付けました」を表示し受付音（`accept`）を鳴らす。 |
| REQ-DASH-005 | 装置が `running` かつインターロック正常・通信正常・待機中のときのみ「一時停止」ボタンを有効化する。押下時は `POST /api/v1/device/commands/pause`（`pauseRun`）を送信し、受付後に「一時停止を受け付けました」を表示して受付音（`accept`）を鳴らす。 |
| REQ-DASH-006 | 装置が `running` または `paused` のとき「停止」ボタンを有効化する。誤操作防止（`SAF-002`）のため押下時は確認ダイアログ（`@stop-confirm-dialog`）を表示し、「キャンセル」押下時は API を一切送信せず閉じる。「停止を実行」押下時のみ `POST /api/v1/device/commands/stop`（`stopRun`）を送信し、受付後に「停止を受け付けました」を表示して受付音（`accept`）を鳴らす。 |
| REQ-DASH-007 | 装置が `fault` かつインターロック解除済みのときのみ「アラームリセット」ボタンを有効化する。押下時は `POST /api/v1/device/commands/reset-alarm`（`resetAlarm`）を送信し、受付後に「アラームリセットを受け付けました」を表示して受付音（`accept`）を鳴らす。 |
| REQ-DASH-008 | 目標温度（℃）入力欄は `20`〜`200` の数値範囲で入力検証（`SAF-006`）し、範囲外または未入力時は直下にエラーを表示して「目標温度を適用」ボタンを無効化する。有効値で押下時は `PUT /api/v1/device/setpoints`（`updateSetpoint`）を送信し、成功時は「目標温度を適用しました」を表示する。オペレーターが入力編集中（`dirty`）の間は、2 秒周期ポーリング応答で入力中の値を上書きしない。 |
| REQ-DASH-009 | コマンドまたは目標温度変更に対し、HTTP 400（`VALIDATION_FAILED` `fieldErrors`）・HTTP 409（`INTERLOCK_LOCKED` / `STATE_CONFLICT` の `code` で文言を出し分け）・HTTP 503（`DEVICE_BUSY`）を受け取った場合はエラー表の文言を一字一句そのまま表示してエラー音（`error`）を鳴らし、画面をロックさせず `ready` 状態へ復帰する。 |
| REQ-DASH-010 | ヘッダーの「非常停止」ボタン（`@emergency-stop-button`）は、画面状態・装置状態・通信途絶（`device.stale`）・他コマンド送信中（`sending`）のいずれであっても一切無効化・非表示・確認待ちにせず、1 回の押下で即座に `POST /api/v1/device/commands/emergency-stop`（`emergencyStop`）を送信する（`SAF-003`）。 |

## 非機能・安全要件

| ID | 要件 |
| --- | --- |
| REQ-DASH-N01 | Angular 12（NgModule / `ChangeDetectionStrategy.OnPush` / RxJS / Untyped Reactive Forms）規約に完全準拠し、既存の `ApiClientService`・`DeviceSessionService`・`HardwareFeedbackService` を流用する。 |
| REQ-DASH-N02 | 通常コマンド実行中（`sending`）は非常停止以外の全アクションを非活性化（`SAF-005`）するとともに、通常コマンド系 Subject の `exhaustMap` により高速連打時の二重送信を抑止する（非常停止は独立経路で即時送信し、決して自動リトライしない）。 |
| REQ-DASH-N03 | 画面破棄時（`ngOnDestroy`）に周期ポーリング購読と鮮度判定タイマーを確実に停止し、リークを残さない。 |
| REQ-DASH-N04 | 新規 Component / Service の Karma + Jasmine 単体テストカバレッジは Statements 80% / Branches 70% / Functions 80% / Lines 80% 以上とする。 |

## 参照

- 画面デザイン: `../ui-design/device-dashboard.html`, `../ui-design/device-dashboard.css`
- REST API 仕様: `../api-specs/device-control.openapi.yaml`
- 装置モデル・安全制約: `../device-model/device-model.yaml`
- UI ⇄ API ⇄ 状態バインディング契約: `../ui-bindings/ui-bindings.yaml`
- サブシステムテスト仕様: `../subsystem-tests/ST-DASH-device-dashboard.xlsx`（仕様表: `../subsystem-tests/ST-DASH-cases-specification.md`）

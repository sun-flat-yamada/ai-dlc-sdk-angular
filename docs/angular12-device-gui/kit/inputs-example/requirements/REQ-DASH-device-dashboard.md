# REQ-DASH: 装置制御ダッシュボード画面（運転監視・制御アクション・目標温度設定）

> 本ファイルは `.ai-dlc/inputs/requirements/` に配置する機能・安全・非機能要件定義書の完全記入サンプルである。

## 背景

現行の Angular 12 製装置制御 GUI には監視専用の簡易トップ画面しかなく、運転開始・一時停止・停止・アラームリセットおよび目標温度の変更を行うために別画面を何度も往復する必要があった。
UI デザイナーより提供された統合ダッシュボード HTML/CSS モックを基に、`/dashboard` ルートへ装置制御ダッシュボード画面を実装し、装置ファームウェアの REST API アクションと安全インターロック制御を統合する。

## 機能要件

| ID | 要件 |
| --- | --- |
| REQ-DASH-001 | `/dashboard` に「装置制御ダッシュボード」画面を新設し、サイドバーナビゲーションに遷移リンクを追加する。画面初期表示時は装置からサマリ情報を取得し、取得中は読込中インジケーターを表示する。初期取得に失敗した場合はエラー状態とし、「再試行」ボタンで再取得できる。 |
| REQ-DASH-002 | 装置の運転状態（`stopped`: 停止中 / `running`: 運転中 / `paused`: 一時停止中 / `fault`: 異常停止）、状態 LED、チャンバー現在温度（℃）、チャンバー圧力（kPa）、および発生中アラーム一覧を 2 秒周期でポーリング更新する。 |
| REQ-DASH-003 | 安全インターロック状態（`interlockLocked`）を常時監視・表示し、`interlockLocked == true`（安全扉開放または緊急停止中）の間は「運転開始」「一時停止」「アラームリセット」「目標温度入力・適用」をすべて無効化（`disabled`）する。 |
| REQ-DASH-004 | 装置が `stopped` または `paused` かつインターロック解除中のみ「運転開始」ボタンを有効化する。押下時は `POST /api/v1/device/actions`（`{"action":"start"}`）を送信し、成功時は「運転を開始しました」を表示して受付音（`accept`）を鳴らす。 |
| REQ-DASH-005 | 装置が `running` かつインターロック解除中のみ「一時停止」ボタンを有効化する。押下時は `POST /api/v1/device/actions`（`{"action":"pause"}`）を送信し、成功時は「運転を一時停止しました」を表示して受付音（`accept`）を鳴らす。 |
| REQ-DASH-006 | 装置が `running` または `paused` のとき「停止」ボタンを有効化する。誤操作防止のため押下時は確認ダイアログ（`confirming-stop` 状態）を表示し、「キャンセル」押下時は API を送信せず通常待機（`idle`）へ戻る。「停止を実行」押下時のみ `POST /api/v1/device/actions`（`{"action":"stop"}`）を送信し、成功時は「運転を停止しました」を表示して受付音（`accept`）を鳴らす。 |
| REQ-DASH-007 | 装置が `fault`（異常停止）かつインターロック解除中のみ「アラームリセット」ボタンを有効化する。押下時は `POST /api/v1/device/actions`（`{"action":"resetAlarm"}`）を送信し、成功時は「アラームをリセットしました」を表示して受付音（`accept`）を鳴らす。 |
| REQ-DASH-008 | 目標温度（℃）入力欄は `20`〜`200` の数値範囲で入力検証し、範囲外または未入力時は直下にエラーを表示して「目標温度を適用」ボタンを無効化する。有効値で押下時は `PUT /api/v1/device/setpoints` を送信し、成功時は「目標温度を適用しました」を表示する。オペレーターが入力編集中（`dirty`）の間は、2 秒周期ポーリング応答で入力中の値を上書きしない。 |
| REQ-DASH-009 | アクションまたは目標温度変更に対し、装置が項目エラー（HTTP 400 `fieldErrors`）を返した場合は該当項目直下に装置メッセージを表示し、装置ビジー（HTTP 409 / 503）を返した場合は「装置がビジー状態のため操作を受け付けられません」を警告表示してエラー音（`error`）を鳴らし、いずれも画面がロックせず `idle` 状態へ復帰する。 |

## 非機能・安全要件

| ID | 要件 |
| --- | --- |
| REQ-DASH-N01 | Angular 12（NgModule / `ChangeDetectionStrategy.OnPush` / RxJS / Untyped Reactive Forms）規約に完全準拠し、既存の `ApiClientService`・`DeviceSessionService`・`HardwareFeedbackService` を流用する。 |
| REQ-DASH-N02 | アクション実行中（`executing` / `saving-setpoint`）は全アクションボタンを非活性化するとともに、RxJS `exhaustMap` により高速連打時のリクエスト二重送信を確実に抑止する。 |
| REQ-DASH-N03 | 画面破棄時（`ngOnDestroy`）に 2 秒周期ポーリング購読を確実に停止し、タイマーリークを残さない。 |
| REQ-DASH-N04 | 新規 Component / Service の Karma + Jasmine 単体テストカバレッジは Statements 80% / Branches 70% / Functions 80% / Lines 80% 以上とする。 |

## 参照

- 画面デザイン: `../ui-design/device-dashboard.html`, `../ui-design/device-dashboard.css`
- REST API 仕様: `../api-specs/device-control.openapi.yaml`
- UI ⇄ API ⇄ 状態バインディング契約: `../ui-bindings/ui-bindings.yaml`
- サブシステムテスト仕様: `../subsystem-tests/ST-DASH-device-dashboard.xlsx`（仕様表: `../subsystem-tests/ST-DASH-cases-specification.md`）

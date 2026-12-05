---
name: ng12-07-device-model-and-simulator
description: Assists humans in structuring device-model.yaml (leaving undecided safety/timing rules as UNKNOWN), builds a zero-dependency local Node HTTP device simulator under tools/device-sim/, and generates a Hardware-in-the-Loop (HIL) sign-off checklist.
---

# Skill ng12-07: 装置モデル（`device-model.yaml`）構造化・ローカル装置シミュレータ・実機確認表生成

## いつ使うか

1. **入力準備（Gate 0 前）**: 要件定義書・取扱説明書・確定済み OpenAPI から `.ai-dlc/inputs/device-model/device-model.yaml` の下書きを起こすとき。
2. **結合・手動確認準備**: 実機が無い環境で手動操作確認やデモを行うため、`device-model.yaml` と OpenAPI に厳密に従うゼロ依存のローカル装置シミュレータ（`tools/device-sim/`）を作るとき。
3. **実機確認（HIL: Hardware-in-the-Loop）前**: 装置モデルから実機検証チェックシート（`hil-check.md`）を生成するとき。

## Part A: `device-model.yaml` の下書きルール

- **推測禁止（`UNKNOWN` の明示）**: 資料から確定できない `allowedIn`・`confirm`・`staleAfter`・`timing`・安全制約は推測で埋めず、文字列 `"UNKNOWN"` を置く。`validate-inputs.ts`（`device-model.ts`）が `"UNKNOWN"` を Gate 0 エラーとして一覧化するため、装置担当と安全責任者が確実に埋めて承認できる。
- **非常停止（`priority: emergency`）の鉄則**:
  - `allowedIn: any` とし、`confirm: required` や `ui: none` を絶対に付けない。
  - 対応する `ui-bindings.yaml` のボタンには `enabledWhen`・`visibleWhen`・`transition`・`confirm` を一切付けない。
- **安全制約 ID（`SAF-*`）の分類**:
  - `interlock`（扉・圧力等の物理条件）、`confirm`（確認ダイアログ必須）、`emergency`（非常停止の常時即応）、`stale`（通信途絶時の操作ロック）、`lockout`（送信中の二重操作防止）、`limit`（設定値上下限）、`permission`（権限）に分類して全件列挙する。

## Part B: ゼロ依存ローカル装置シミュレータ（`tools/device-sim/`）

> **注意**: 自動サブシステムテスト（Gate 4）は Playwright の `mockDeviceApi` モックを使い、シミュレータには依存しない。シミュレータは**人間がブラウザで通し操作を確かめるため**の補助ツールである。

### 生成する構成（`package.json` や `src/` は変更しない）

```text
tools/device-sim/
├── README.md                 起動方法・シナリオ切替・模擬していない実機挙動の一覧
├── server.mjs                Node 標準モジュール（node:http, node:fs, node:url）のみで実装
└── scenarios/
    ├── normal.json           通常遷移（preparing -> running, stopping -> stopped）
    ├── interlock-open.json   インターロック作動（409 INTERLOCK_LOCKED 応答）
    └── comm-drop.json        途絶・遅延（staleAfter 超過確認用）
proxy.conf.device-sim.json    ng serve --proxy-config proxy.conf.device-sim.json 用（/api -> localhost:4310）
```

### シミュレータの実装規約

1. `state.values` の現在状態とインターロックフラグをメモリ保持し、`GET`（`state.source`）で OpenAPI 準拠の JSON を返す。
2. コマンド受信時:
   - `priority: emergency` は現在状態・ビジー状態を問わず即座に `202` を返し、`transitions` に従って遷移させる。
   - `allowedIn` 外の状態なら `409`（`code: "STATE_CONFLICT"`, `errors.state-conflict.message`）を返す。
   - インターロック作動中なら `409`（`code: "INTERLOCK_LOCKED"`, `errors.interlock.message`）を返す。
   - 数値範囲外なら `400`（`code: "VALIDATION_FAILED"`, `fieldErrors`）を返す。
   - 正常受付時は `202`（または OpenAPI 定義の 2xx）を返し、`transitions` の `event:*` 遷移をタイマーで進行させる。
3. **逆転の禁止**: シミュレータの都合に合わせて Angular 側の実装や `ui-bindings.yaml` を書き換えてはならない（正本は常に `device-model.yaml` と OpenAPI）。

## Part C: 実機確認（HIL）記録シートの生成

`device-model.yaml` の全 `SAF-*`・全コマンドの `allowedIn` 境界・非常停止（送信中/確認ダイアログ表示中/通信途絶中の押下）・`staleAfter` 判定時間を網羅した Markdown 表を出力する。**`結果` と `確認者・日付` 欄は必ず空欄のまま出力し、AI が記入してはならない。**

| # | 対象 ID | 確認観点 | 実機での操作手順 | 期待される画面・実機挙動 | 結果 | 確認者・日付 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `SAF-001` | インターロック作動中の開始阻止 | 安全扉を開放した状態で `/dashboard` を開く | `@start-button` が無効化され、実機も起動しない | | |
| 2 | `SAF-003` | 通信途絶・他コマンド送信中の非常停止 | LAN 抜線またはコマンド応答待ち中に `@emergency-stop-button` を押す | 確認ダイアログなしで即時送信が試行される | | |

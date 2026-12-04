# 装置ファームウェア HTTP コマンド仕様メモ（元資料サンプル）

このファイルは、OpenAPI がまだ存在しない現場でファームウェア担当者から渡される非形式メモの例である。
Skill `ng12-06-openapi-draft` はこのような資料から推測を行わずに `openapi-draft-sample.yaml` を生成する。

1. `GET /api/v1/dashboard/summary` — 現在の運転状態（`stopped`, `running`, `paused`, `fault` ほか）、扉インターロック、チャンバー温度・圧力、アラーム配列を返す。
2. `POST /api/v1/device/commands/start` — 運転開始要求。受付時に `202` を返す。安全扉が開いているときは `409`（`code: "INTERLOCK_LOCKED"`）。
3. `POST /api/v1/device/commands/emergency-stop` — 非常停止要求。受付時に `202` を返す（※ビジー時に `503` になり得るかは未確認）。
4. `PUT /api/v1/device/setpoints` — 目標温度 `targetTempC`（数値）を変更する（※許容上下限 ℃ はレシピ仕様書要確認）。

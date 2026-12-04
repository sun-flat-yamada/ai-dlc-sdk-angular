---
name: ng12-06-openapi-draft
description: Drafts an OpenAPI 3.1 contract from raw device sources (command tables, memos, legacy Angular 12 services, captured JSON examples, design HTML) without guessing, marking provenance with x-draft-source and human decisions with x-review, and verifies it with aidlc:check-openapi.
---

# Skill ng12-06: 元資料からの OpenAPI たたき台作成と `x-review` 確定フロー

## いつ使うか

- 対象装置に確定済み OpenAPI 仕様書がまだ存在しない（または一部しか無い）状態で、コマンド一覧表・通信仕様メモ・既存 Angular 12 の `*.service.ts`・実機応答キャプチャ（JSON）・デザイン HTML から `.ai-dlc/inputs/api-specs/<device>.openapi.yaml` の**たたき台**を起こすとき。
- **重要**: たたき台はそのままでは Gate 0 を通過しない（残存する `x-review` が 1 件でもあれば `aidlc:check-openapi` と `aidlc:validate-inputs` が機械的に `ERROR` とする）。人間（ファームウェア・装置担当）が全項目に回答し、印を消して初めて確定版契約になる。

## 入力となる元資料（人間が渡すもの）

| 元資料 | 配置例 | 抽出してよい事実 |
| --- | --- | --- |
| コマンド仕様表・取扱説明書抜粋 | `.ai-dlc/inputs/api-specs/sources/*.md`, `*.csv` | パス・HTTP メソッド・要求/応答項目・拒否条件 |
| 既存 Angular 12 サービス | `src/app/**/*.service.ts`（読み取り専用） | 実際に呼んでいるエンドポイント・リクエスト型 |
| 実機キャプチャ応答 | `.ai-dlc/inputs/api-specs/examples/<operationId>-<status>.json` | 実際の JSON 構造・数値例・エラー `code` 値 |
| 画面デザイン HTML / 要件定義書 | `.ai-dlc/inputs/ui-design/*.html`, `requirements/*.md` | 画面が必要とする操作・数値範囲・単位（API 存在の根拠にはしない） |

## 厳守手順

1. **元資料の棚卸し**: 読み取ったファイル一覧と、判読不能・欠落している資料を書き出す。
2. **操作の正規化（1 コマンド = 1 `operationId`）**:
   - `operationId` は `lowerCamelCase`（「動詞 + 対象」: `getDashboardSummary`, `startRun`, `stopRun`, `emergencyStop`, `updateSetpoint`）とする。
   - 状態読み取り（`GET`）と状態変更コマンド（`POST` / `PUT` / `PATCH` / `DELETE`）を分離する。
   - 受付時点で返り、状態遷移の完了はポーリングで確認する非同期コマンドは、元資料に根拠があれば `202`、不明なら `x-review` を付ける（「`200` 完了応答か `202` 受付応答か」は GUI の実装構造を変えるため推測しない）。
3. **エラー応答と数値境界の明文化**:
   - 装置が返すエラー本文は共通の `Error` スキーマに **`code`（機械判別用列挙値: `INTERLOCK_LOCKED`, `STATE_CONFLICT` 等）** と `message` を持たせる。同じ HTTP `409` でも扉開放インターロックと状態競合を GUI で出し分けるために不可欠である。
   - 元資料に拒否応答の記載が無い書き込みコマンドには、勝手なエラー応答を捏造せず `x-review`（`safety: true`）で「拒否・失敗応答はあるか」を確認する。
   - 設定値などの数値入力には必ず `minimum` / `maximum`（必要なら `multipleOf`）を記載し、元資料に範囲が無ければ `x-review`（`safety: true`）を付ける。
4. **出典（`x-draft-source`）と未決事項（`x-review`）の付与**:
   - 各操作・スキーマに `x-draft-source: "sources/command-list.md #3"` のように出典を書く。
   - **YAML 引用符ルール（最重要）**: `x-draft-source` と `x-review` の文字列は**必ず二重引用符 `"..."` で囲む**。引用符が無いと ` #` 以降が YAML コメントとして消え、空の `x-review:` になる（ハーネスは空の `x-review:` もエラーとして検出する）。

```yaml
paths:
  /device/commands/emergency-stop:
    post:
      operationId: emergencyStop
      x-draft-source: "sources/command-list.md #7"
      responses:
        '202':
          $ref: '#/components/responses/CommandAccepted'
      x-review:
        question: "非常停止コマンドが 503 等で拒否されるケースはあるか、常時 202 受付か"
        options: ["202 のみ", "202 + 503 (DEVICE_BUSY)"]
        safety: true
        owner: "装置ファームウェア担当"
```

5. **機械検査とレビュー表の生成**:
   ```bash
   npm run sandbox -- exec npm run aidlc:check-openapi -- \
     .ai-dlc/inputs/api-specs/<device>.openapi.yaml \
     --review .ai-dlc/outputs/reports/openapi-review.md
   ```
   - `x-review` 以外の構造エラー（`operationId` 欠落・重複、YAML 構文エラー等）をすべて 0 にする。
   - 生成された `openapi-review.md`（`safety: true` が先頭に並ぶ）を人間に提示して停止する。
6. **人間の回答の記録と `x-review` 削除（Commit-Before-Delete 原則）**:
   - 人間が `openapi-review.md` の `Answer` 列を記入したら、**まず回答済みの判断表（回答者名・日付入り）を Git にコミットまたは保管**してから OpenAPI 本体を更新し、回答済み項目の `x-review` のみを削除する。
   - AI が独断で `options` を選んで `x-review` を消すことは厳禁。

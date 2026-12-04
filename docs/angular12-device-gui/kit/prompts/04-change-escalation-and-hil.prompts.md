# プロンプト集 04: OpenAPI たたき台・装置モデル＆シミュレータ・仕様変更・エスカレーション・実機確認（HIL）

このファイルには、OpenAPI が未整備な現場でのたたき台生成、装置モデル（`device-model.yaml`）とローカルシミュレータ・実機確認シートの整備、および開発途中の **仕様変更要求（`R-change-request`）** と **3 ラウンド未収束時のエスカレーション（`R-escalation`）** でそのまま使える定型プロンプトを収録している。

---

## プロンプト 4-1: 元資料からの OpenAPI たたき台生成（Skill `ng12-06-openapi-draft`）

**使う場面**: 確定済みの OpenAPI 仕様書がまだ無く、コマンド仕様メモ・取扱説明書抜粋・既存 Angular 12 の `*.service.ts`・実機 JSON キャプチャから `.ai-dlc/inputs/api-specs/<device>.openapi.yaml` のたたき台を起こすとき。

```markdown
Skill `ng12-06-openapi-draft` を読み込み、以下の元資料から `.ai-dlc/inputs/api-specs/device-control.openapi.yaml` のたたき台を作成してください。

【参照する元資料】
- `.ai-dlc/inputs/api-specs/sources/` 配下の資料一式
- `.ai-dlc/inputs/api-specs/examples/` 配下の実機応答 JSON（存在する場合）
- `.ai-dlc/inputs/ui-design/device-dashboard.html` および `.ai-dlc/inputs/requirements/REQ-DASH-device-dashboard.md`

【厳守事項】
1. 元資料に書かれていない仕様（200 完了か 202 非同期受付か、拒否時の HTTP ステータスとエラー `code`、数値の最小/最大範囲、非常停止の失敗応答有無）は絶対に推測で埋めず、`x-review`（安全に関わるものは `safety: true`）を付与すること。
2. すべての操作・スキーマに `x-draft-source` を付与し、`#` が YAML コメント化しないよう文字列は必ず二重引用符 `"..."` で囲むこと。
3. 作成後に `npm run sandbox -- exec npm run aidlc:check-openapi -- .ai-dlc/inputs/api-specs/device-control.openapi.yaml --review .ai-dlc/outputs/reports/openapi-review.md` を実行し、`x-review` 以外の構造エラーが 0 件であることを確認して `openapi-review.md` の要点を報告して停止すること。
```

---

## プロンプト 4-2: 装置モデル下書き・ゼロ依存シミュレータ・実機確認表生成（Skill `ng12-07`）

**使う場面**: ① 要件と OpenAPI から `device-model.yaml` の下書きを作るとき、または ② 手動通し確認用のローカルシミュレータ（`tools/device-sim/`）と実機確認表（`hil-check.md`）を作るとき。

```markdown
Skill `ng12-07-device-model-and-simulator` を読み込み、確定済みの `.ai-dlc/inputs/api-specs/device-control.openapi.yaml` と `.ai-dlc/inputs/device-model/device-model.yaml` に基づいて以下を作成してください（`src/`、`package.json`、`angular.json`、`.ai-dlc/inputs/` は一切変更しないこと）：

1. `tools/device-sim/server.mjs`（Node 標準 `node:http` のみ・追加パッケージゼロ）と `tools/device-sim/scenarios/*.json`（通常遷移・インターロック作動・通信途絶シナリオ）、および `proxy.conf.device-sim.json`。
2. `.ai-dlc/outputs/reports/hil-check.md`：全 `SAF-*` 安全制約、全コマンドの `allowedIn` 境界、非常停止（通常送信中・確認ダイアログ表示中・通信途絶中の 3 パターン）、および `staleAfter` 判定時間を網羅した実機確認（HIL）記録シート（※「結果」と「確認者・日付」欄は必ず空欄のままにすること）。
```

---

## プロンプト 4-3: 開発途中の仕様変更・API 変更の波及反映（`R-change-request`）

**使う場面**: Gate 0 凍結後や実装途中に、装置ファームウェア側や要件側から仕様変更が入ったとき（チャットで直接「コードだけ直して」と指示すると契約とコードが乖離するため、必ずこのプロンプトで上流から差分整理させる）。

```markdown
以下の仕様変更要求が発生しました。**まだ `src/` のコードは編集せず**、まず上流インプットから実装・テストまでの波及箇所を一覧化して提示してください。

【変更内容】
- <ここに要件・デザイン・API・安全制約の変更点を記述>

【出力してほしい影響調査表】
1. 人間が先に更新・再承認すべき正本ファイル（`requirements/*.md`, `ui-design/*.html`, `api-specs/*.openapi.yaml`, `device-model.yaml`, `ui-bindings.yaml`, `subsystem-tests/*.xlsx`）の具体的な変更箇所案
2. 安全制約（`SAF-*`）への影響有無（安全責任者の再承認が必要か）
3. Gate 0（`aidlc:parse-excel && aidlc:validate-inputs`）再実行後に更新が必要となる Playwright テスト（`subsystem/*.spec.ts`）と Angular 12 実装ファイル（`src/app/**`）の一覧

私がインプットを更新して Gate 0 が `0 errors` になったことを確認してから、実装の更新を指示します。
```

---

## プロンプト 4-4: 3 ラウンド未収束時のエスカレーション整理（`R-escalation`）

**使う場面**: 自律修復（Skill `ng12-04`）を 3 ラウンド回しても同じテストケースやゲートが落ち続けるとき。当て推量の修正ループを止め、人間に判断材料を出させる。

```markdown
同じ失敗が 3 ラウンド解消していないため、コードの試行錯誤を一旦停止してください。
テストの期待値や境界ポリシーを緩めることは厳禁です。現在までの試行結果をもとに、人間が意思決定できるよう以下の形式でエスカレーションレポートを出力して停止してください。

1. **未解消の失敗ゲート・テストケース ID**: （正確なエラーメッセージ抜粋）
2. **分類（B: 境界 / D: デザイン / A: API契約 / R: 流用基盤 / T: テスト実装 / E: 環境）**:
3. **これまで試したアプローチと失敗した理由（事実のみ）**:
4. **根本原因の仮説（インプット間の矛盾・仕様の未定義・既存共通基盤の制約など）**:
5. **人間が選ぶべき解決オプション（2〜3 案、各案のメリット・リスク・推奨案）**:
```

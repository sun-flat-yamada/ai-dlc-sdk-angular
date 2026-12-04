# プロンプト集 01: 人間のインプット整備補助＆Gate 0 解消（Phase 2）

Phase 2 では、**仕様の決定権と最終責任は 100% 人間にある**。ただし、デザイナーから受領した素の HTML への `data-ui-id` 付与作業や、`ui-bindings.yaml` の初期骨格作成という機械的作業に AI を補助利用し、その結果を人間が精査・確定することで準備工数を大幅に圧縮できる。

> **厳守事項**: `.ai-dlc/inputs/subsystem-tests/*.xlsx`（Excel サブシステムテスト仕様書）だけは、AI による自己採点を防ぐ独立した受入基準であるため、**AI にテストケースや期待値を作らせてはならない**（必ず人間が要件書・HTML・OpenAPI から作成する）。

---

## プロンプト 1-1: デザイナー提供の素の HTML への `data-ui-id` 属性付与案の作成

**使う場面**: デザイナーから受領したダッシュボード HTML/CSS を `.ai-dlc/inputs/ui-design/<screen>.raw.html` に置いた状態で、見た目やクラス構造を一切壊さずに `data-ui-id` を付与した `<screen>.html` 案を作らせるとき。

```markdown
以下のファイルを読んで、デザイナーから提供された素の HTML モックに `data-ui-id` 属性を付与した `.ai-dlc/inputs/ui-design/<screen>.html` を作成してください（元の `<screen>.raw.html` と CSS ファイルのクラス名・見た目・文言は一切変更しないこと）。

【参照ファイル】
- 要件定義書: `.ai-dlc/inputs/requirements/<REQファイル>.md`
- 素のデザイン HTML: `.ai-dlc/inputs/ui-design/<screen>.raw.html`
- デザイン CSS: `.ai-dlc/inputs/ui-design/<screen>.css`
- 既存共通 UI カタログ: `.ai-dlc/references/reusable-catalog.md`

【付与ルール】
1. すべての `data-ui-id` は英小文字とハイフンのみの `kebab-case`（例: `start-button`, `chamber-temp-value`, `target-temp-input`, `target-temp-error`, `status-message`）とし、ファイル内で完全に一意にすること。
2. 以下の要素には漏れなく `data-ui-id` を付与すること：
   - 画面ルートのコンテナ要素および画面タイトル見出し（静的ランドマーク用）
   - すべてのボタン、トグル、入力欄、セレクトボックス、確認モーダル内の操作ボタン
   - API 応答やポーリングで値・文言・状態クラスが変わるすべての表示要素（運転状態バッジ、LED インジケーター、各センサー計測値、アラーム件数／リスト）
   - ローディング表示、項目別バリデーションエラー表示（`<field>-error`）、全体ステータスメッセージバナー
3. `<button>` タグに `type` 属性が無い箇所には、意図しない form submit を防ぐため `type="button"` を補うこと。
4. 完了後、付与した全 `data-ui-id` の一覧表（`data-ui-id` / HTML タグ / 画面上のラベル・役割 / 動的バインド対象か `static` か）を出力してください。私がレビューして確定します。
```

---

## プロンプト 1-2: 要件・HTML・OpenAPI からの `ui-bindings.yaml` 初期ドラフト生成

**使う場面**: 人間が確定した要件書・`data-ui-id` 付き HTML・OpenAPI 仕様書から、JSON Schema 準拠の `ui-bindings.yaml` 初期案を生成させるとき（生成後、人間がインターロック条件とエラー遷移を精査・確定する）。

```markdown
以下の正本ファイルと JSON Schema をすべて読み込み、`.ai-dlc/inputs/ui-bindings/ui-bindings.yaml` の初期ドラフトを作成してください。

【参照ファイル】
- スキーマ定義: `.ai-dlc/config/schemas/ui-bindings.schema.json`
- 要件定義書: `.ai-dlc/inputs/requirements/<REQファイル>.md`
- `data-ui-id` 付与済み HTML: `.ai-dlc/inputs/ui-design/<screen>.html`
- OpenAPI 仕様書: `.ai-dlc/inputs/api-specs/<api>.openapi.yaml`
- 装置制御制約: `.ai-dlc/references/device-control-constraints.md`

【厳守すべき設計ルール】
1. 先頭行に `# yaml-language-server: $schema=../../config/schemas/ui-bindings.schema.json` を付与し、スキーマに 100% 準拠させること。
2. `<screen>.html` 内のすべての `data-ui-id` を、`elements:` または `static:` のいずれかに漏れなく・重複なく割り当てること。
3. **デッドロック（行き止まり状態）の禁止**:
   - アクション完了後やエラー発生後に `saved` 等の終端状態へ入ったまま全ボタンが永久に `disabled` になる設計は禁止する。
   - 即時アクション完了時は `transition: idle` に戻しつつ `show: message.<...>` で完了メッセージを表示する閉路設計とすること。
   - 確認ダイアログを伴う危険操作は `idle` → `confirming-<action>` → `executing` → `idle`（キャンセル時は `confirming-<action>` → `idle`）とすること。
4. OpenAPI で定義されている各操作のエラー応答（`400` → `validation` / `fieldErrors`、`409`・`503` → `busy`、その他 → `default`）に対する遷移と表示メッセージを省略せず記述すること。
5. 要件定義書から読み取れない安全インターロック条件やポーリング周期があれば、勝手に創作せずコメント `# TODO(HUMAN): ...` を付けて私に判断を求めてください。
```

---

## プロンプト 1-3: Gate 0（`aidlc:validate-inputs`）エラー・警告の原因特定レポート

**使う場面**: 人間が Excel サブシステムテスト仕様書（`*.xlsx`）も配置し、`npm run aidlc:parse-excel && npm run aidlc:validate-inputs` を実行した際にエラーまたは警告が出たとき（修正案の提示のみを行わせ、インプットの最終編集判断は人間が行う）。

```markdown
`npm run aidlc:parse-excel && npm run aidlc:validate-inputs` を実行したところ、以下の Gate 0 検証結果が出力されました。
`.ai-dlc/inputs/` 配下のファイルは直接書き換えず、各エラー・警告について「どのファイルの何行目がどの相手ファイルと食い違っているか」と「人間がどちらを正として直すべきかの選択肢」を表形式で整理してください（特に Excel テスト仕様書側のタイポか、`ui-bindings.yaml` / OpenAPI 側の定義漏れかを明確に区別すること）。

【Gate 0 出力ログ】
<ここに validate-inputs の出力を貼り付ける>
```

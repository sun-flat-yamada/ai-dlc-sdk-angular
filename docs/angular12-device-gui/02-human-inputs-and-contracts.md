# 第2章: 人間が用意・定義すべきインプットの完全仕様と配置規約

AI エージェントに「デザイン HTML で提供されたダッシュボード画面」と「REST API アクション」を **推測ゼロ・手戻りゼロ** で実装させ、かつ信頼できる自動テストまで一気通貫で整備させる鍵は、**コードを書く前のインプットの構造化** にある。

本章では、「何を・誰が・どの形式で書き・どこに配置し・どの ID で結び付けるか」を完全に定義する。実例ファイル一式は [kit/inputs-example/](kit/inputs-example/) に収録している。

---

## 1. インプットの全体像と責任分界（Human vs. AI vs. Tool）

インプットは、**「プロジェクト初回に 1 度だけ整備する既存コードベース参照知識（4 種）」** と、**「開発する画面・機能ごとに人間が用意して凍結する案件インプット（6 種＋任意 1 種）」** の 2 層に分かれる。

### 1.1 誰が何を作るか（責任分界マトリクス）

| 区分 | ファイルと配置先 | 正本オーナー（最終責任者） | AI の関与可否 | 欠けた場合に起きる事故 |
| --- | --- | --- | --- | --- |
| **案件インプット 1**<br/>機能・安全要件 | `.ai-dlc/inputs/requirements/REQ-<領域>-<機能>.md` | **人間**（PdM / 装置システム設計者） | ドラフト整形のみ可。要件の採否・インターロック条件は人間が確定 | 安全条件（運転中の設定変更禁止等）の実装漏れ |
| **案件インプット 2**<br/>デザイン HTML / CSS | `.ai-dlc/inputs/ui-design/<screen>.html`<br/>`.ai-dlc/inputs/ui-design/<screen>.css` | **人間**（UI デザイナー＋フロント担当が `data-ui-id` を確定） | 素の HTML への `data-ui-id` 付与案作成は AI 補助可（プロンプト有）。最終確認は人間 | セレクタ不一致、文言の勝手な言い換え、レイアウト崩れ |
| **案件インプット 3**<br/>REST API 仕様 | `.ai-dlc/inputs/api-specs/<api>.openapi.yaml` | **人間**（ファームウェア / バックエンド設計者） | Skill `ng12-06` によるたたき台抽出補助可（未確認は `x-review` で保留）。契約確定は人間 | URL パス・HTTP メソッド・リクエスト項目名・400/409/503 形式の不一致 |
| **案件インプット 4**<br/>装置状態・安全不変条件 | `.ai-dlc/inputs/device-model/device-model.yaml` | **人間**（制御・安全設計者） | Skill `ng12-07` で下書き補助可（未決は `UNKNOWN`）。安全ルール `SAF-*`・`allowedIn`・`staleAfter` は人間が確定 | インターロック漏れ、通信途絶中の誤送信、非常停止のブロック |
| **案件インプット 5**<br/>UI ⇄ API ⇄ 状態契約 | `.ai-dlc/inputs/ui-bindings/ui-bindings.yaml` | **人間**（フロント設計者） | HTML と OpenAPI からの初期ドラフト生成は AI 補助可。状態遷移とエラー処理は人間が確定 | 「どのボタンで何を呼び、エラー時にどの状態へ戻るか」を AI が推測して破綻 |
| **案件インプット 6**<br/>サブシステムテスト仕様 | `.ai-dlc/inputs/subsystem-tests/ST-<領域>-<機能>.xlsx` | **人間**（QA / テスト設計者）<br/>※ **AI による編集・生成は厳禁** | **不可**（AI の自己採点を防ぐ独立した受入基準であるため、必ず人間が作成する） | AI の実装バグに合わせてテスト側が甘くなり、欠陥が流出する |
| **案件インプット 7**<br/>人間実績（任意） | `.ai-dlc/inputs/human-baseline/human-qcd.json` | **人間**（PM / リーダー） | 不可 | QCD 定量比較レポートが算出不可になるのみ（開発自体は進行可） |
| **参照知識 1〜4**<br/>既存資産カタログ | `.ai-dlc/references/*.md`（4 ファイル） | **人間承認**（アーキテクト） | Phase 1 で AI（`reverse-spec-flow` / `graphify` / Skill `ng12-00`）が自動抽出し、人間がレビュー確定 | 既存の `ApiClientService` を無視して生 `HttpClient` を直叩きする、Angular 22 構文を書く等 |

---

## 2. 単一正本と「安定 ID（Stable IDs）」の連鎖設計

散文（「運転開始ボタンを押したら開始 API を呼んでエラーなら赤く表示する」）で指示すると、表記ゆれや考慮漏れを機械的に検出できない。すべてのインプットを **4 つの安定した識別子** で結合する。

```mermaid
flowchart LR
  REQ["requirements/*.md<br/>【要件 ID】<br/>REQ-DASH-004"]
  HTML["ui-design/*.html<br/>【要素 ID】<br/>data-ui-id=&quot;start-btn&quot;"]
  OAS["api-specs/*.openapi.yaml<br/>【操作 ID】<br/>operationId: startOperation"]
  BIND["ui-bindings.yaml<br/>screens.device-dashboard<br/>elements.start-btn<br/>on.press.call: startOperation"]
  XLSX["subsystem-tests/*.xlsx<br/>【ケース ID】ST-DASH-003<br/>操作: @start-btn を押す<br/>検証: REQ-DASH-004"]

  REQ -- "requirements: [...]" --> BIND
  HTML -- "data-ui-id 完全一致" --> BIND
  OAS -- "operationId / Schema 完全一致" --> BIND
  XLSX -- "@ui-id / Path / REQ-*" --> BIND
```

### 2.1 各インプットが「決定権を持つこと」の境界（優先順位ルール）

万一インプット間で細部の表現が競合した場合、AI（Skill `ng12-02`）は以下の優先順位に従い、推測せずに `change-impact-map.md` に記録する。

1. **画面の見た目・DOM 階層・クラス名・固定ラベル文言** → `ui-design/*.html` / `*.css` が唯一の正本
2. **エンドポイント URL・HTTP メソッド・JSON ペイロード型・HTTP ステータスコード** → `api-specs/*.openapi.yaml` が唯一の正本
3. **イベント発火条件・活性/非活性条件（インターロック）・画面状態遷移・API エラー時の表示メッセージと遷移先** → `ui-bindings.yaml` が唯一の正本
4. **受入合否の最終判定（具体的な入力値に対する期待表示文言・期待 CSS 計算値・期待送信 JSON）** → `subsystem-tests/*.xlsx` が唯一の正本（矛盾がある場合はインプット不備として人間が修正し、AI がテスト期待値を書き換えることは絶対に許されない）

---

## 3. 各インプットの具体的記述仕様と作成手順

### 3.1 インプット 1: 要件定義書（`.ai-dlc/inputs/requirements/REQ-DASH-device-dashboard.md`）

装置制御ダッシュボードでは、通常の CRUD 画面と異なり **「いつ操作を許可し、いつ操作をブロックするか（安全インターロック）」** と **「ポーリング監視と手動アクションの関係」** を必ず要件 ID 単位で書き下す。

- **必須ルール**:
  - 機能要件は `REQ-<領域3〜4文字>-<3桁連番>`（例: `REQ-DASH-001`）、非機能要件は `REQ-<領域>-N<2桁連番>`（例: `REQ-DASH-N01`）の一意な ID を振る。
  - 1 つの要件 ID に複数の独立した機能を詰め込まず、Excel テストケースと 1 対多で追跡できる粒度にする。
- **装置制御ダッシュボードで必ず定義すべき要件チェックリスト**:
  - [ ] 画面の URL ルート（例: `/dashboard`）と既存ナビゲーションへの組込み方法（新規追加か、旧ダッシュボード置換か）
  - [ ] 初期表示時のデータ取得対象と、取得中（`loading`）・取得失敗時（`error` + 再試行手段）の挙動
  - [ ] 周期ポーリング対象（例: 装置状態・センサー現在値・アラーム一覧を 2 秒周期で更新）と、**画面破棄時（`ngOnDestroy`）の確実な停止**
  - [ ] 危険操作・状態変更アクション（運転開始・停止・リセット等）における **確認ダイアログ有無** と **実行中の二重送信防止**
  - [ ] インターロック条件（例: `emergencyStop == true` または `interlockLocked == true` の間は運転開始・目標値変更を非活性化、緊急停止解除やアラーム確認のみ許可等）
  - [ ] パラメータ入力（目標温度・回転数等）のクライアント側バリデーション範囲と、**編集中にポーリング応答で入力中の値が上書きされないこと**
  - [ ] 装置ビジー応答（HTTP 409 / 503）・バリデーションエラー（HTTP 400 `fieldErrors`）・通信タイムアウト時のメッセージ表示と復帰状態

---

### 3.2 インプット 2: デザイン HTML / CSS（`.ai-dlc/inputs/ui-design/`）

UI デザイナーやモック作成ツールが出力した静的 HTML/CSS に対し、フロントエンド担当者（AI 補助可）が **`data-ui-id` 属性** を付与して配置する。

#### デザイナー提供の素の HTML から正本 HTML を作る手順（Before / After）

```html
<!-- 【Before】デザイナー受領時の素の HTML (device-dashboard.raw.html) -->
<div class="status-card">
  <span class="badge badge--running">運転中</span>
  <div class="metric"><span>チャンバー温度</span><strong>85.4 ℃</strong></div>
  <button class="btn btn--danger">停止</button>
</div>
```

```html
<!-- 【After】data-ui-id を付与した正本 HTML (device-dashboard.html) -->
<div class="status-card" data-ui-id="operation-status-card">
  <span class="badge badge--running" data-ui-id="run-state-badge">運転中</span>
  <div class="metric">
    <span>チャンバー温度</span>
    <strong data-ui-id="chamber-temp-value">85.4 ℃</strong>
  </div>
  <button type="button" class="btn btn--danger" data-ui-id="stop-button">停止</button>
</div>
```

#### `data-ui-id` 付与の 7 原則（Gate 0 が機械検査する規約）

1. **命名規則**: 英小文字とハイフンのみの `kebab-case`（正規表現: `/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/`）。
2. **全画面一意性**: 同一 HTML 内で重複禁止、かつ複数画面がある場合は画面横断でも一意にする。
3. **付与対象**:
   - ユーザーが操作するすべての要素（ボタン、トグル、入力欄、セレクト、確認モーダル内ボタン）
   - API レスポンスや画面状態に応じてテキスト・CSS クラス・表示/非表示・活性/非活性が変化するすべての要素（現在値、LED インジケーター、ステータスメッセージ、項目別エラーメッセージ、ローディング表示）
   - 画面ルートのセクション要素および主要ランドマーク（例: `dashboard-page`, `dashboard-title` → 動的に変化しないものは `ui-bindings.yaml` の `static:` 配列に登録する）
4. **`button` 要素には必ず `type="button"`（または送信時のみ `type="submit"`）を明記**: 未指定の `<button>` は `<form>` 内で意図しない submit を引き起こす。
5. **共通 UI コンポーネントに置き換える箇所の扱い**: 既存の共通コンポーネント（例: `<app-confirm-dialog>` や `<app-status-led>`）を使う場合も、ホスト要素または内部透過属性で同じ `data-ui-id` が実 DOM に出力されるようにする（`.ai-dlc/references/reusable-catalog.md` に受け渡し方を明記する）。
6. **モック内のダミー値と確定ラベルの区別**:
   - `85.4 ℃` のようなセンサー値はプレースホルダーとして扱い、実装時は API レスポンス値にバインドする。
   - ボタン名（`運転開始`、`停止`、`目標値を適用`）や見出し（`装置制御ダッシュボード`）は **一字一句そのまま実装へ転記** されるため、表記ゆれ（「保存」vs「適用」等）をこの段階で確定させる。
7. **CSS のテスト対象スタイル明示**: Excel の「期待 CSS 状態」で検証する色や状態クラス（例: 異常時の赤背景や LED 点灯色）には、CSS 内に `/* (test) */` コメントを添え、ブラウザの計算済みスタイル値（`rgb(...)`）を把握しやすくしておく。

---

### 3.3 インプット 3: REST API 仕様書（`.ai-dlc/inputs/api-specs/*.openapi.yaml`）

装置ファームウェアまたはバックエンドサーバーが公開する REST API を **OpenAPI 3.0.x または 3.1.x** で記述する。

#### 必須記述ルール

1. **`servers:` にベースパスを明記する**（例: `servers: [{ url: /api/v1 }]`）。Gate 0 はこのベースパスと `paths:` を結合して Excel モックの URL パスと照合する。
2. **すべての操作に一意な camelCase の `operationId` を付与する**（例: `getDashboardTelemetry`, `executeDeviceCommand`, `updateSetpoint`, `acknowledgeAlarms`）。AI は `operationId` をそのまま Angular Service のメソッド名として実装する。
3. **画面横断で共通ヘッダー等から呼ばれる API には `x-ui-binding: shared` を付ける**: これにより、対象画面の `ui-bindings.yaml` で直接束縛していなくても Gate 0 の未使用 API 警告を抑制できる。
4. **リクエスト／レスポンスの `required` と型・`enum` を省略しない**:
   - `object` の `properties` を省略すると Gate 0 が `request` マッピングや `source.path`（JSONPath）の実在検査を行えない。
5. **装置が実際に返しうる異常系ステータスコードと機械判別用 `code` をすべて宣言する**:
   - `400`: 入力値・範囲エラー（`code: VALIDATION_FAILED` + 項目別エラー `fieldErrors: { [field]: message }` スキーマを含める）
   - `409`: 装置状態競合（`code: STATE_CONFLICT`）または安全インターロック拒否（`code: INTERLOCK_LOCKED`）— **同じ HTTP `409` でもエラー本文の `code` プロパティで GUI が文言を出し分けられるようにする**
   - `503`: 装置ビジー（`code: DEVICE_BUSY`）
   - `202`: 受付時点で返り、完了をポーリングで確認する非同期コマンド（`startRun`, `stopRun` 等）は `200` 完了応答と混同しないよう `202` を宣言する
6. **設定値・数値フィールドには必ず `minimum` / `maximum` を明記する**（`aidlc:check-openapi` が上下限未定義の数値を警告する）。

#### OpenAPI がまだ存在しない場合の「たたき台生成 → `x-review` 確定」フロー（Skill `ng12-06`）

レガシー装置で OpenAPI 仕様書が未整備な場合は、コマンド一覧表・通信メモ・既存 Angular 12 の `*.service.ts`・実機キャプチャ JSON（`examples/<operationId>-<status>.json`）を `.ai-dlc/inputs/api-specs/sources/` に置き、Skill `ng12-06-openapi-draft` にたたき台を作らせる（サンプル: [kit/inputs-example/api-draft-example/](kit/inputs-example/api-draft-example/)）。

- AI は根拠を `x-draft-source: "sources/command-list.md #3"` に記録し、未確定事項は推測せず **`x-review`（`question`, `options`, `safety: true/false`, `owner`）** を付与する（※ YAML の `#` コメント化を防ぐため文字列は必ず `"..."` で囲む）。
- `npm run sandbox -- exec npm run aidlc:check-openapi`（および Gate 0）は、**`x-review` が 1 件でも残っていると機械的に `ERROR` で停止** し、安全項目（`safety: true`）を先頭に並べた判断表 `.ai-dlc/outputs/reports/openapi-review.md` を出力する。
- ファームウェア担当者が `openapi-review.md` に回答を記入して **先に判断記録をコミット（Commit-Before-Delete）** してから OpenAPI 本体を更新し、`x-review` を削除する。

---

### 3.3b インプット 3b: 装置モデル・安全制約定義（`.ai-dlc/inputs/device-model/device-model.yaml`）

装置制御 GUI には、**画面の状態**（`loading` / `ready` / `sending` / `error`）とは別に、**物理装置側の状態**（`stopped` / `preparing` / `running` / `paused` / `stopping` / `fault`）が存在する。「どの装置状態でどのコマンドを許すか」「確認ダイアログを必須にするか」「非常停止はどう扱うか」「何秒通信が途絶えたら操作をロックするか」を散文の要件書だけに書くと AI が見落とすため、**`device-model.yaml`** に構造化して定義する（完全記入例: [kit/inputs-example/device-model/device-model.yaml](kit/inputs-example/device-model/device-model.yaml)）。

- **`state`**: `values`（装置状態の一覧）、`source`（状態を読む `operationId`・JSONPath・周期）、`staleAfter`（例: `5s` — この時間更新できなければ `device.stale` とする）。
- **`commands`**（OpenAPI の書き込み系 `operationId` ごとに 1 エントリ）:
  - `allowedIn`: 許容する装置状態の配列（例: `[stopped, paused]`）または `any`。
  - `confirm`: `required`（確認モーダル必須）または `none`。
  - `priority`: `normal` または **`emergency`（非常停止専用：`allowedIn: any` かつ確認なし・常時有効を強制）**。
  - `safety`: 紐付く `SAF-*` 安全制約 ID の配列。
  - `expect`: 非同期コマンド受付後に至るべき装置状態と目安時間（例: `{ state: [preparing, running], within: 10s }`）。
- **`safety`（`SAF-001`〜）**: `kind`（`interlock` / `confirm` / `limit` / `emergency` / `stale` / `permission` / `lockout` / `other`）と 1 文の安全規定。**安全責任者がレビュー・承認する。**
- **`errors` / `timing`**: エラー種別ごとの HTTP ステータス・`codes`・一字一句そのまま表示する `message`、およびタイムアウト・ポーリング周期。

---

### 3.4 インプット 4: UI ⇄ API ⇄ 状態バインディング契約（`.ai-dlc/inputs/ui-bindings/ui-bindings.yaml`）

**本開発フローの中核となる最重要ファイルである。** デザイン HTML・OpenAPI・`device-model.yaml` の間にある「画面の状態機械・イベント・確認ダイアログ・リクエスト変換・エラーハンドリング」を 1 ファイルで宣言する。VS Code では先頭行に `# yaml-language-server: $schema=../../config/schemas/ui-bindings.schema.json` を書くことでリアルタイム補完と型検査が効く。

#### 装置制御ダッシュボードにおける状態・安全ゲート設計の鉄則

1. **デッドロック防止（Issue #38 の教訓）**: 通常コマンドの送信中は `transition: sending` とし、成功時・失敗時ともに `transition: ready`（待機・再操作可能状態）へ戻す。
2. **肯定形での `device.state` ゲートと `!device.stale` 必須化**:
   - 制限付きコマンドの `enabledWhen` は `device.state != 'running'` のような否定形ではなく、`(device.state == 'stopped' || device.state == 'paused')` または `['running','paused'].includes(device.state)` の **肯定形** で記述し、先頭に `!device.stale &&` と末尾に `&& state == 'ready'` を付ける。
3. **確認必須コマンド（`confirm: required`）の宣言方法**:
   - コマンドボタン側に `confirm: { dialog: stop-confirm-dialog, message: "装置の運転を停止しますか？" }` と `call: stopRun` を書き、ダイアログ内の確定ボタンに `on: { press: { confirms: stop-button } }`、キャンセルボタンに `on: { press: { cancels: stop-button } }`（API `call` 厳禁）を書く。
4. **非常停止ボタン（`priority: emergency`）の絶対自由則**:
   - 非常停止要素には `enabledWhen`・`visibleWhen`・`transition`・`confirm` を **一切付けてはならない**（Gate 0 が違反を即エラーにする）。

*(完全版は [kit/inputs-example/ui-bindings/ui-bindings.yaml](kit/inputs-example/ui-bindings/ui-bindings.yaml) を参照)*

#### Gate 0（`npm run aidlc:validate-inputs`）が実行前に機械検査する全項目

- OpenAPI 内に未解決の `x-review`（引用符漏れによる空の `x-review:` を含む）が 1 件も残っていないか（残っていれば `openapi-review.md` を出力して停止）
- HTML 内の全 `data-ui-id` が `elements:` または `static:` に漏れなく・重複なく存在するか
- `initial` およびすべての `transition` 先が `states:` に宣言されているか
- すべての `call:` が OpenAPI の `operationId` に実在し、`request:` キーと `source.path` がスキーマと完全一致するか
- **`device-model.yaml` 4 段階安全検査**:
  1. `<...>` / `UNKNOWN` の未記入残存が無いか、非常停止が `allowedIn: any` かつ確認無しになっているか
  2. 複数 OpenAPI 間の `operationId` 重複が無いか、状態変更 API が `commands` から漏れていないか
  3. コマンドが `on.press` 以外から呼ばれていないか、`enabledWhen` が `allowedIn` と `!device.stale` と `lockout` を満たしているか、非常停止が無制限か、確認ダイアログの `on.press.confirms` / `cancels` が揃っているか
  4. **すべての `SAF-*` 安全制約を検証する Excel サブシステムテストケースが存在するか**（追跡表 `safety-matrix.md` を自動生成）
- Excel テスト仕様書の `@ui-id`、モック API パス（`servers` ベースパス込み）、期待送信リクエストのパスと JSON キー、要件 ID カバレッジがすべて整合しているか

---

### 3.5 インプット 5: Excel サブシステムテスト仕様書（`.ai-dlc/inputs/subsystem-tests/*.xlsx`）

QA 担当者または装置仕様設計者が作成する **人間主導の最終受入テスト仕様書** である。`aidlc:parse-excel` が `.xlsx` を読み取り、SHA-256 ハッシュ付きの `subsystem-cases.json` と可読版 `subsystem-cases.md` に変換する。

#### シート列構成と厳密な記法ルール

| 列ヘッダー（日本語 / 英語） | 必須 | 記法ルール | 記述例（装置制御ダッシュボード） |
| --- | --- | --- | --- |
| `テストID` / `Test ID` | 必須 | 一意な ID（推奨: `ST-<領域>-<3桁>`） | `ST-DASH-003` |
| `大項目` / `Category` | 任意 | グループ見出し（下段セル空白時は上の値を引き継ぐ） | `運転制御アクション` |
| `テスト項目` / `Title` | 必須 | 検証シナリオの簡潔な名称 | `停止中かつインターロック解除時に運転開始を実行できる` |
| `優先度` / `Priority` | 任意 | `High` / `Medium` / `Low` | `High` |
| `前提条件` / `Preconditions` | 任意 | 画面遷移前や装置状態の前提 | `装置が停止中（stopped）、インターロック解除状態であること` |
| `機器初期状態` / `Initial Device State` | 任意 | `key=value`（改行区切り） | `operable=true` |
| `API応答(モック)` / `API Responses` | 必須 | 1 行 1 応答、呼び出し順に `METHOD /api/v1/path -> STATUS {JSON}` | `GET /api/v1/dashboard/summary -> 200 {"runState":"stopped","interlockLocked":false,"chamberTempC":25.0,"targetTempC":80.0,"activeAlarms":[]}`<br/>`POST /api/v1/device/commands/start -> 202 {"commandId":"cmd-1","runState":"preparing","acceptedAt":"2026-12-01T00:00:00Z"}` |
| `操作手順` / `Steps` | 必須 | 番号付き手順。画面要素は必ず **`@<ui-id>`** で参照 | `1. /dashboard を開く`<br/>`2. @start-button を押す` |
| `期待画面表示` / `Expected UI` | 必須 | 1 行 1 検証項目。要素を **`@<ui-id>`** で指定し、具体的な表示文字列や活性/非活性を明記（※ ミューテーション検査で検証される） | `@run-state-badge に「運転中」と表示される`<br/>`@status-message に「運転を開始しました」と表示される`<br/>`@start-button が無効化（disabled）されている` |
| `期待CSS状態` / `Expected CSS` | 任意 | `@<ui-id> { css-prop: computed-value }` | `@run-state-led { background-color: rgb(22, 163, 74) }` |
| `期待APIリクエスト` / `Expected API Request` | 任意 | 送信されたことを検証する場合は `METHOD /api/v1/path {期待JSON部分一致}` | `POST /api/v1/device/commands/start {}` |
| `要件ID` / `Requirement ID` | 必須 | カンマまたは改行区切りの `REQ-*` ID | `REQ-DASH-003, REQ-DASH-004` |
| `備考` / `Notes` | 任意 | 補足事項（送信されないことの確認注記など） | `二重送信防止のため実行中はボタン非活性` |

#### 装置制御テストケース設計で必ず網羅すべき 8 パターン

1. **初期表示正常系**: 現在値・運転状態バッジ・目標値初期値が API 応答通りに表示されること。
2. **アクション正常系（即時実行）**: 運転開始（`POST /api/v1/device/commands/start`、操作単位の `operationId: startRun`）送信後、`202 Accepted` に続いて再取得で状態表示と完了メッセージが更新されること。
3. **危険アクション確認モーダル系**: 停止ボタン押下で確認モーダルが開き、「キャンセル」では API が **送信されないこと**、「停止を実行」押下で初めて `POST /api/v1/device/commands/stop`（`stopRun`）が送信されること（また確認モーダル表示中でも `@emergency-stop-button` は押下可能であること）。
4. **パラメータ変更正常系**: 目標温度を入力して「適用」押下時、`PUT /api/v1/device/setpoints` に数値型で正しい JSON が送られること。
5. **クライアント側バリデーション阻止系**: 許容範囲外（例: `250` ℃、上限 `200` ℃）入力時に項目エラーが表示され、「適用」ボタンが無効化され `PUT` が送信されないこと。
6. **インターロック阻止系**: `interlockLocked: true`（扉開放や緊急停止中）の API 応答時、`@start-button` と `@apply-setpoint-button` が `disabled` になり警告インジケーターが点灯すること。
7. **サーバー側バリデーションエラー系（HTTP 400）**: 装置が `400 {"code":"VALIDATION_ERROR","message":"Invalid setpoint","fieldErrors":{"targetTempC":"現在モードでは120℃以下にしてください"}}` を返した際、該当欄直下にその文言が表示され再編集できること。
8. **装置ビジー競合系（HTTP 409 / 503）**: 装置が `503 {"code":"DEVICE_BUSY","message":"Device warming up"}` を返した際、警告メッセージが表示され、画面がフリーズせず `ready` 状態に戻って再試行可能であること。

---

## 4. 既存コードベース参照知識（`.ai-dlc/references/` 4 文書）の定義仕様

Phase 1（逆解析）の成果を凝縮し、毎回の AI プロンプトに常時注入される **簡潔・事実ベース・コード根拠付き** の 4 文書である。長文のポエムではなく、AI がそのまま `import` 文とクラス設計を書けるシグネチャ表として整備する（テンプレート実物は [kit/inputs-example/references/](kit/inputs-example/references/) に収録）。

1. **`existing-architecture.md`（目標 100〜200 行）**:
   - Angular / RxJS / TypeScript / UI ライブラリ（Angular Material v12 / Bootstrap / 自作 CSS 等）の正確なバージョン一覧
   - `AppModule` → `CoreModule`（シングルトン Service・HTTP Interceptor）→ `SharedModule`（共通宣言・再エクスポート）→ `Features`（`loadChildren` 遅延ロード NgModule）の依存図
   - ルーティング追加位置（`src/app/app-routing.module.ts` のワイルドカード直前）とナビゲーション登録位置
2. **`reusable-catalog.md`（目標 100〜250 行）**:
   - **新規作成を禁じ、必ず `import` して使う既存共通資産の正確な公開 API 一覧**:
     - HTTP 通信基盤（例: `ApiClientService` のメソッド型と `ApiError` のエラー分類 `kind`）
     - 装置共通状態サービス（例: `DeviceSessionService` / `PanelStatusService` の Observable プロパティ名）
     - 共通 UI コンポーネント・ディレクティブ・パイプ（例: 確認モーダル、数値フォーマットパイプ、トースト／ブザー通知サービス）と、それをテストする際の `SharedModule` インポート方法
     - CSS カスタムプロパティ／SCSS 変数一覧（色、フォントサイズ、タッチ最小サイズ等）
3. **`device-control-constraints.md`（目標 60〜120 行）**:
   - ターゲット表示解像度（例: フル HD 1920×1080 監視端末、または組込みタッチパネル 1024×768 / 800×480 固定ビューポート）
   - ポーリング周期の下限、タイムアウト秒数、画面非表示時のポーリング停止義務
   - 二重送信防止、確認ダイアログ必須操作、編集中フィールドの上書き禁止ルール
4. **`coding-and-test-conventions.md`（目標 100〜180 行）**:
   - **Angular 12 構文ホワイトリスト／ブラックリスト**（Standalone / Signals / `@if` / `inject()` / Typed Forms 禁止の明文化）
   - `ChangeDetectionStrategy.OnPush` + RxJS `Observable` + `async` パイプの標準テンプレート構造
   - Karma + Jasmine（`TestBed.configureTestingModule`, `HttpClientTestingModule`, `fakeAsync`/`tick` または Marble テスト）の記述規約とカバレッジ閾値

# 第3章: 既存 Angular 12 コードベースの構造解析と仕様抽出（Brownfield Reverse Spec）

既存の Angular 12 プロジェクトに新しい装置制御ダッシュボード画面を追加する際、AI が最も失敗しやすいのは **「既存の共通 HTTP ラッパー・認証／装置状態インターセプター・既存モーダル部品・ルーティング規約を知らないまま、車輪の再発明や既存コード破壊を行うこと」** である。

本章では、[Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify)、[aws-samples/sample-reverse-spec-flow](https://github.com/aws-samples/sample-reverse-spec-flow)（`angular-typescript` Playbook）、および [awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows) Stage 2.1 を組み合わせ、既存 Angular 12 コードベースから **漏れゼロ・ハルシネーションゼロ** で参照知識（`.ai-dlc/references/*.md`）と境界定義（`boundary-policy.yaml`）を構築する手順を定める。

---

## 1. 規模・ドキュメント有無に応じた 2 つの逆解析ルート選択

既存 Angular 12 コードベースの状態に応じて、以下の **ルート A（軽量高速）** または **ルート B（徹底網羅）** を選択する。

| 判断基準 | ルート A: `graphify` + `aidlc-workflows` Stage 2.1 | ルート B: `graphify` + `reverse-spec-flow` (`angular-typescript`) |
| --- | --- | --- |
| **想定規模** | 小〜中規模（コンポーネント数 〜80、単一 CLI アプリ、主要設計者が在籍） | 中〜大規模（コンポーネント数 80〜数千、Nx モノレポ、仕様書不在・ブラックボックス化） |
| **出力先** | 同一リポジトリ内の `aidlc/spaces/default/codekb/<repo>/`（9 文書） | 隣に作られる独立リポジトリ `<repo>-spec/specs/`（ISO/IEC/IEEE 29148 仕様書＋逆引き索引 `source-index.md`） |
| **網羅担保の仕組み** | `graphify` の AST ファイル一覧と `component-inventory.md` の `**Paths**:` 突合（`codebase-atlas` プラグインセンサー） | `angular-typescript` Playbook の **2経路独立列挙（`ep-diff` / `bnd-diff`）** ＋ `graphify` AST 突合 ＋ `gates.sh` 機械判定 |
| **後続工程への接続** | CodeKB から Skill `ng12-00` で `.ai-dlc/references/*.md`（4 文書）と `boundary-policy.yaml` を生成 | `<repo>-spec/specs/` から Skill `ng12-00` で `.ai-dlc/references/*.md` を凝縮生成し、影響調査時は `specs/source-index.md` を併用 |

---

## 2. Step 1（両ルート共通）: Graphify による決定論的 AST コードグラフ構築

AI にコードを読ませる前に、まず LLM を一切使わない Tree-sitter AST パーサーである **Graphify** を実行し、既存コードベースの「確定したファイル・クラス・呼び出し・モジュール依存の地図」を作る。

### 2.1 インストールと初回抽出コマンド

```bash
# 1. MCP サーバー機能付きで graphify をインストール（Python 3.11.5 以上）
uv tool install "graphifyy[mcp]"
# または pipx install "graphifyy[mcp]"

# 2. 既存 Angular 12 リポジトリのルートへ移動（未コミット変更がないことを確認）
git status

# 3. LLM バックエンドを完全無効化し、決定論的 AST のみでコードグラフを生成
GRAPHIFY_BACKEND=none graphify extract . --code-only \
  --exclude "node_modules/**" \
  --exclude "dist/**" \
  --exclude "coverage/**" \
  --exclude ".angular/**" \
  --exclude "e2e/**"
```

> **重要**: `GRAPHIFY_BACKEND=none` を必ず指定する。指定しないと、環境に API キーや `claude` CLI が存在する場合にコミュニティ命名で外部 LLM 呼び出しが走り、機密コード断片の送信や非決定的な出力変化が起きる。

### 2.2 生成物の確認と即座に得られる知見

実行すると `graphify-out/` に以下が生成される（`.gitignore` に `graphify-out/cache/` と `graphify-out/graph.html` を追加するか、`graphify-out/` ごとローカル索引として扱う）。

1. **`graphify-out/GRAPH_REPORT.md`（必読）**:
   - **God Nodes（最高次数シンボル上位）**: 既存 Angular 12 アプリで最も多くの画面から参照されている中核クラス（例: `ApiClientService`, `DeviceStateStore`, `ErrorDialogService`, `AuthInterceptor`）が即座に判明する。これらは **100% `immutable` ゾーンかつ `reusable-catalog.md` 登録対象** となる。
   - **Import Cycles（循環参照）**: 既存の `SharedModule` ⇄ `CoreModule` 等に潜む循環依存が可視化される。新規画面がここに巻き込まれないよう注意喚起に使う。
2. **CLI による事前確認コマンド**:
   ```bash
   # 結合度の高い中核サービス上位 15 件を JSON / テキストで確認
   graphify god-nodes --top 15

   # 既存の共通 HTTP クライアントがどこからどう呼ばれているか確認
   graphify explain "ApiClientService"

   # 既存の旧ダッシュボード画面から通信層までの最短経路を確認
   graphify path "LegacyDashboardComponent" "HttpClient"
   ```

---

## 3. Step 2A（ルート B 選択時）: `reverse-spec-flow` (`angular-typescript`) による完全逆解析

既存コードが大規模、または「どの画面がどの REST API を呼んでいるか誰も全体像を把握していない」場合は、[aws-samples/sample-reverse-spec-flow](https://github.com/aws-samples/sample-reverse-spec-flow) に **`angular-typescript` Playbook** を指定して実行する。

### 3.1 なぜ Angular 12 に `angular-typescript` Playbook が効くのか

Angular 12（NgModule 方式）には、単純な `grep` や Graphify の TypeScript AST だけでは見落とす **3 つの死角** がある。`angular-typescript` Playbook（`gate-snippets.sh`）はこれらを **2 つの独立した経路の集合差分（`comm -3`）** で機械的に炙り出す。

| 対象 | 経路 A（宣言からの列挙） | 経路 B（実体からの列挙） | 差分（`ep-diff` / `bnd-diff`）で発見できるもの |
| --- | --- | --- | --- |
| **画面エントリ (`NODE-EP`)** | `RouterModule.forRoot` / `forChild` の `Routes` 定義（`component:` / `loadChildren:`） | 全 `@Component` のうち、その `selector` が他のどの `.html` / インライン `template` にも埋め込まれていない部品 | ・**経路 B のみに出現**: `MatDialog.open(ConfirmModalComponent)` 等で動的生成される確認ダイアログや、ルートから外れた **デッドコンポーネント（削除候補 `deletable`）** |
| **REST 外部境界 (`NODE-BND`)** | `.get(` / `.post(` / `.put(` / `.delete(` / `.patch(` で第 1 引数に `/` パス文字列を持つ呼び出し | コンストラクタ DI で `HttpClient` または **自前 URL ラッパー型** を受け取るクラスの呼び出し | ・**経路 B のみに出現**: テンプレートリテラルや定数結合で URL を組み立てる API 呼び出し、および **`HttpClient` を直接隠蔽している共通ラッパー（`ApiClientService` 等）の存在** |
| **永続化・設定キー (`G-IDENT`)** | `localStorage` / `sessionStorage` / `IndexedDB` のキー文字列抽出 | `environment*.ts` のエンドポイント・ポーリング設定値抽出 | ・トークン保持キーや、未保存設定を誤ってブラウザストレージに残している箇所の特定 |

### 3.2 実行手順（既存ソース無改変・別リポジトリ方式）

```bash
# 1. 既存 Angular 12 リポジトリ（例: device-gui-ng12/）の親ディレクトリへ移動
cd <workspace>
git clone https://github.com/aws-samples/sample-reverse-spec-flow.git

# 2. 保守・機能追加目的（maintenance）＋ angular-typescript Playbook で仕様リポジトリを初期化
./sample-reverse-spec-flow/init.sh ./device-gui-ng12 device-gui maintenance \
  --playbook angular-typescript \
  --host claude-code   # kiro-ide / kiro-cli / codex も選択可

# 3. 生成された隣のリポジトリ device-gui-ng12-spec/ を新しい AI セッションで開く
#    （※ 既存ソース ./device-gui-ng12 は読み取り専用として指紋保護される）
```

`<workspace>/device-gui-ng12-spec/` を AI ツールで開き、[kit/prompts/00-setup-and-reverse-spec.prompts.md](kit/prompts/00-setup-and-reverse-spec.prompts.md) のプロンプト 0-2 を投入して Phase 0 → Phase 4（`bash spec-extraction/03-audit/gates.sh phase4` が `exit 0` になるまで）を完走させる。

#### 人間が Phase 区切りで判断する項目（Angular 12 固有の 4 点）

1. **`e2e/`（Protractor 等）の扱い（Phase 0/1）**: Angular 12 CLI 既定の `e2e/`（廃止済みの Protractor）は `SOURCE_EXCLUDE` に入れて解析対象外とし、ADR に記録する。
2. **OpenAPI 自動生成クライアントの有無（Phase 0）**: `openapi-generator` 等で自動生成されたコードが `src/app/api-generated/` にある場合は、生成コードではなく元の OpenAPI YAML を正本とし、生成ディレクトリは `SCAN_EXCLUDE` に指定する。
3. **動的生成ダイアログの扱い（Phase 1）**: 装置操作の「確認ダイアログ（`ConfirmDialogComponent` 等）」はダッシュボードから流用するため、除外せず共通 UI 資産として記録させる。
4. **画面状態の保持方式の確認（Phase 2）**: 既存画面が「コンポーネントのプロパティ＋手動 `markForCheck()`」「RxJS `BehaviorSubject` サービス」「NgRx（`@ngrx/store` v12）」のどれを採用しているかを特定させる。

---

## 4. Step 2B（ルート A 選択時）: `aidlc-workflows` Stage 2.1 + Graphify による逆解析

小〜中規模プロジェクトでは、対象リポジトリ内で `aidlc-workflows` を初期化し、Stage 2.1 `reverse-engineering` を実行する。

```bash
# 対象リポジトリ内で aidlc-workflows を初期化（ハーネスに応じ claude / copilot / kiro / cursor を指定）
aidlc config --harness claude --project-dir . --yes

# 既存のハードウェア仕様書や運用ルール文書があれば DocumentKB に登録
# （AI セッション内で以下を実行）
# /aidlc knowledge onboard docs/hardware-spec.md
# /aidlc --project-type brownfield --stage reverse-engineering --single
```

これにより `aidlc/spaces/default/codekb/<repo>/` に 9 つの標準ドキュメント（`architecture.md`, `code-structure.md`, `api-documentation.md`, `component-inventory.md`, `technology-stack.md`, `dependencies.md`, `code-quality-assessment.md` 等）が生成される。承認前に必ず `graphify` が検出した `src/app/` 配下の全 `.ts` ファイルがいずれかのモジュール（`component-inventory.md`）に割り当てられていることを確認する。

---

## 5. Step 3: 逆解析結果から `.ai-dlc/references/` と `boundary-policy.yaml` への凝縮

逆解析で得られた膨大な仕様書をそのまま毎回の実装プロンプトに入れると、コンテキストウィンドウを圧迫し注意力が散漫になる。そこで **Skill `ng12-00-brownfield-reverse-spec`** を実行し、AI が実装時に毎回参照する **4 つの高密度リファレンス（`.ai-dlc/references/`）** と **5 ゾーン境界ポリシー（`.ai-dlc/config/boundary-policy.yaml`）** を生成し、**人間がレビューして確定（Git コミット）** する。

### 5.1 既存 Angular 12 コードで必ず調査・明記すべき 10 大チェック項目

人間が `.ai-dlc/references/*.md` をレビューする際、以下の 10 項目が具体的なファイルパスと型シグネチャ付きで書かれているかを必ず確認する。

| # | 確認項目 | 記載先ファイル | 曖昧なまま進めた場合の失敗例 |
| --- | --- | --- | --- |
| 1 | **正確なバージョンとコンパイラ設定** | `existing-architecture.md` | `@angular/core`（例: `12.2.17`）、`enableIvy`（`true`/`false`）、`strict` / `strictTemplates` の有無、`rxjs` が `6.6.x`（`of`/`combineLatest` の import 元や `lastValueFrom` 非存在！）か `7.x` かを取り違える |
| 2 | **HTTP 通信ラッパーと Base URL 付与箇所** | `reusable-catalog.md` | 既存の `ApiPrefixInterceptor` が自動で `/api/v1` を付けるのに Service 側でも `/api/v1` を二重付与し `/api/v1/api/v1/...` になる |
| 3 | **HTTP エラー正規化の仕組み** | `reusable-catalog.md` | グローバル `HttpErrorInterceptor` が自動でエラートーストを出すのか、Service/Component へ `ApiError` オブジェクトをスローするのかを取り違える |
| 4 | **認証・CSRF・装置ロックヘッダー** | `reusable-catalog.md` | 装置制御コマンドに必要なセッショントークンや排他ロック ID ヘッダーの付与機構をバイパスしてしまう |
| 5 | **共通 UI モジュール（`SharedModule`）の公開部品** | `reusable-catalog.md` | 既存の `<app-confirm-modal>` や `<app-loading-spinner>` があるのに独自モーダル HTML を新規実装してしまう |
| 6 | **ルート登録構造とワイルドカード位置** | `existing-architecture.md` | `app-routing.module.ts` の `{ path: '**', redirectTo: '/error' }` の **後ろ** に新ルートを足して画面遷移不能になる |
| 7 | **ナビゲーションメニューの定義箇所** | `existing-architecture.md` | サイドバーやヘッダーのメニュー項目配列がどのファイル（`extensible` 対象）にあるか分からず導線が作られない |
| 8 | **グローバル CSS 変数・テーマ構成** | `reusable-catalog.md` | Angular 12 の SCSS `@import 'variables'` パスや CSS カスタムプロパティ名（`--color-*` 等）を外してハードコード色を書く |
| 9 | **テストランナーとヘルパー** | `coding-and-test-conventions.md` | Karma + Jasmine なのに `jest.fn()` や `vi.fn()` を出力して全単体テストがコンパイルエラーになる |
| 10 | **Lint 実行コマンド** | `coding-and-test-conventions.md` | `@angular-eslint`（`ng lint`）なのか `npx eslint src/` なのかを誤り Gate 2 が動かない |

> **RxJS 6.6 vs 7.x の超重要トラップ**: Angular 12 の標準生成プロジェクトは **`rxjs: ~6.6.0`** であることが多い。RxJS 6.6 には **`firstValueFrom` / `lastValueFrom` が存在しない**（RxJS 7 で導入）ほか、`throwError(() => err)` の関数渡しシグネチャも RxJS 7 記法であり RxJS 6.6 では `throwError(err)` である！必ず `package.json` の `rxjs` バージョンを `coding-and-test-conventions.md` の冒頭に太字で記録すること。

---

### 5.2 Angular 12 向け `boundary-policy.yaml` のゾーン分類基準

NgModule 構成の Angular 12 リポジトリでは、以下の基準で 5 ゾーンを設定する（実物テンプレートは [kit/configs/boundary-policy.ng12.yaml](kit/configs/boundary-policy.ng12.yaml)）。

1. **`immutable`（変更厳禁・import 流用のみ）**:
   - `src/app/core/**`、`src/app/shared/**`、`src/styles/**`、`src/environments/environment.prod.ts`
   - `angular.json`、`karma.conf.js`、`tsconfig*.json`、`package.json`、`package-lock.json`
   - `.ai-dlc/{config,inputs,references,tools}/**`、`AGENTS.md`、`CLAUDE.md`、`.github/skills/**`、`.claude/skills/**`、`.kiro/skills/**`、`scripts/dual-node-ng.sh`
2. **`extensible`（既存行の削除・改変禁止、追記のみ許可）**:
   - `src/app/app-routing.module.ts`（新ダッシュボードの `loadChildren` 遅延ロード定義の挿入のみ）
   - `src/app/layout/nav-items.ts` 等のメニュー定義ファイル（新画面へのメニューエントリ追記のみ）
   - ※ 遅延ロード NgModule（`DeviceDashboardModule`）として実装するため、**ルートの `src/app/app.module.ts` は原則 `immutable` に置いてよい**（ルートプロバイダ追加が本当に必要な案件のみ `extensible` に移す）。
3. **`rebuildable`（AI が自由に新規作成・再構築してよい領域）**:
   - `src/app/features/device-dashboard/**`（`device-dashboard.module.ts`, `device-dashboard-routing.module.ts`, `device-dashboard-page.component.{ts,html,scss,spec.ts}`, 状態管理 Service 等）
   - `src/app/api/device-control/**`（OpenAPI 対応モデル型 `*.model.ts`、通信サービス `*-api.service.ts`、`*.spec.ts`）
   - メニュー単体テスト `src/app/layout/nav-items.spec.ts`（メニュー項目数アサーション更新が必要な場合）
   - `.ai-dlc/outputs/**`
4. **`deletable`（旧画面を廃止・置換する場合のみ指定）**:
   - `src/app/features/legacy-dashboard/**`
5. **`ignored`（プロンプト除外・変更禁止）**:
   - 今回無関係な他の業務画面 `src/app/features/<other-feature>/**`
   - `node_modules/**`、`dist/**`、`coverage/**`、`e2e/**`、`graphify-out/**`、`aidlc/**`、`docs/**`

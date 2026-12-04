# 既存コードベース アーキテクチャ定義（Angular 12 見本テンプレート）

> Phase 1（Skill `ng12-00-brownfield-reverse-spec`）で自プロジェクトの実態に合わせて書き換え、`.ai-dlc/references/existing-architecture.md` として配置する。

## 1. 技術スタック（厳守バージョン）

| 項目 | バージョン / 設定 | 根拠ファイル |
| --- | --- | --- |
| Angular Core / CLI | `@angular/core@12.2.17` / `@angular/cli@12.2.18` | `package.json` |
| コンパイラ / テンプレート検査 | Ivy 有効（`enableIvy: true`）、`strictTemplates: true` | `tsconfig.json` |
| TypeScript | `~4.3.5`（`strict: true`） | `package.json`, `tsconfig.json` |
| RxJS | `~6.6.7`（※ **`firstValueFrom` / `lastValueFrom` / `throwError(() => err)` は未対応**） | `package.json` |
| 単体テスト / カバレッジ | Karma `~6.3.0` + Jasmine `~3.8.0`（`karma-coverage` `json-summary` 有効） | `karma.conf.js` |
| 静的解析（Lint） | `@angular-eslint/schematics@12.7.0`（`bash scripts/dual-node-ng.sh lint`） | `angular.json`, `.eslintrc.json` |
| Node.js 実行ランタイム | **Node 16.20.2 LTS**（必ず `bash scripts/dual-node-ng.sh` 経由で実行） | `scripts/dual-node-ng.sh` |

## 2. モジュール階層と依存ルール

```mermaid
flowchart TB
  App["AppModule (src/app/app.module.ts) [immutable]"]
  Route["AppRoutingModule (src/app/app-routing.module.ts) [extensible]"]
  Core["CoreModule (src/app/core/) [immutable]<br/>ApiClientService / HttpErrorInterceptor / DeviceSessionService"]
  Shared["SharedModule (src/app/shared/) [immutable]<br/>共通 Pipe / FeedbackService / スタイル変数"]
  Feat["Feature Modules (src/app/features/<feature>/) [rebuildable]<br/>遅延ロード (loadChildren)"]
  Api["Domain API Services (src/app/api/<resource>/) [rebuildable]<br/>providedIn: 'root'"]

  App --> Core
  App --> Route
  Route -. "loadChildren" .-> Feat
  Feat --> Shared
  Feat --> Api
  Api --> Core
```

## 3. 新規画面の配置・命名・ルーティング規約

1. **Feature ディレクトリ**: `src/app/features/<kebab-name>/`
   - `<kebab-name>.module.ts`（`CommonModule`, `ReactiveFormsModule`, `SharedModule`, `<PascalName>RoutingModule` を `imports`）
   - `<kebab-name>-routing.module.ts`（`RouterModule.forChild([{ path: '', component: <PascalName>PageComponent }])`）
   - `<kebab-name>-page.component.{ts,html,scss,spec.ts}`（セレクタ接頭辞: `app-`）
2. **REST API ディレクトリ**: `src/app/api/<resource>/`
   - `<resource>.model.ts`、` <resource>-api.service.ts`、`<resource>-api.service.spec.ts`
3. **ルート登録位置（重要）**:
   - `src/app/app-routing.module.ts` の `routes` 配列末尾には `{ path: '**', redirectTo: 'home' }` が存在する。新規遅延ロードルートは **必ずこのワイルドカード行の直前** に挿入すること。
4. **ナビゲーション登録位置**:
   - `src/app/layout/nav-items.ts` の `NAV_ITEMS` 配列末尾に `{ id: '...', label: '...', route: '/...' }` を追記する。

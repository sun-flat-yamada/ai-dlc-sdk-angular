# 流用可能モジュール・共通資産カタログ（Angular 12 見本テンプレート）

> Phase 1（Skill `ng12-00-brownfield-reverse-spec`）で自プロジェクトの実クラス・実シグネチャに書き換え、`.ai-dlc/references/reusable-catalog.md` として配置する。ここに記載された資産はすべて **`immutable`（編集禁止・import 流用必須）** である。

## 1. HTTP 通信基盤（`src/app/core/http/`）

Feature Service から `@angular/common/http` の `HttpClient` を直接呼ばず、必ず `ApiClientService` をコンストラクタ DI して使用すること。

- **Base URL 自動付与**: `ApiClientService` が内部で `/api/v1` プレフィックスを自動付与する。**呼び出し側は `'/dashboard/summary'` のように `/api/v1` を除いた相対パスを渡すこと**（二重付与注意）。
- **エラー正規化**: HTTP エラー発生時、`ApiClientService` は RxJS エラーチャネルへ `ApiError` インスタンスを送出する。

```typescript
// src/app/core/http/api-error.ts
export type ApiErrorKind =
  | 'validation' // HTTP 400, 422
  | 'busy'       // HTTP 409, 503
  | 'not-found'  // HTTP 404
  | 'timeout'    // TimeoutError / HTTP 504
  | 'offline'    // status === 0
  | 'server';    // HTTP 500+ / その他

export interface ApiError {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly message: string;
  readonly fieldErrors?: Readonly<Record<string, string>>;
}
```

```typescript
// src/app/core/http/api-client.service.ts
@Injectable({ providedIn: 'root' })
export class ApiClientService {
  get<T>(path: string, params?: Record<string, string | number | boolean>): Observable<T>;
  post<T>(path: string, body: unknown): Observable<T>;
  put<T>(path: string, body: unknown): Observable<T>;
  delete<T>(path: string): Observable<T>;
}
```

## 2. 装置全体状態監視サービス（`src/app/core/device-session/`）

`ui-bindings.yaml` の `device.isOperable` は、`DeviceSessionService.isOperable$` から取得する。

```typescript
// src/app/core/device-session/device-session.service.ts
@Injectable({ providedIn: 'root' })
export class DeviceSessionService {
  /** 装置と通信可能かつ操作権限があるとき true を流すホット Observable (ReplaySubject(1) 相当) */
  readonly isOperable$: Observable<boolean>;
}
```

## 3. ハードウェア操作音・通知サービス（`src/app/shared/feedback/`）

`ui-bindings.yaml` の `feedback: accept | error | click` に対応する。

```typescript
// src/app/shared/feedback/hardware-feedback.service.ts
export type FeedbackTone = 'click' | 'accept' | 'error';

@Injectable({ providedIn: 'root' })
export class HardwareFeedbackService {
  beep(tone: FeedbackTone): void;
}
```

## 4. 共通デザイントークン（`src/styles/_tokens.scss` / `:root` CSS 変数）

コンポーネント SCSS/CSS ではハードコード色を避け、以下の CSS カスタムプロパティを使用する：
`--panel-bg`, `--panel-surface`, `--panel-border`, `--panel-text`, `--panel-muted`, `--panel-primary`, `--panel-success`, `--panel-warning`, `--panel-danger`, `--panel-touch-min`（`48px`）。

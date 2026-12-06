# 第5章: Angular 12 装置制御ダッシュボード実装＆テスト標準パターン集

本章では、AI エージェントがコード生成する際（Skill `ng12-02` / `ng12-04`）および人間がコードレビューする際に基準となる、**Angular 12（TypeScript 4.2〜4.3 / RxJS 6.6〜7.x / NgModule / Karma + Jasmine）完全準拠の設計・実装リファレンス** を定義する。

---

## 1. Angular 12 構文ホワイトリスト vs. 絶対禁止ブラックリスト

最新の LLM は、明示的なコード例でアンカリングしない限り無意識に Angular 14〜22 の API を混入させる。以下の対照表をプロジェクトの絶対基準とする。

| 機能領域 | ❌ 絶対禁止（Angular 14〜22 構文：コンパイル不可） | ✅ Angular 12 正規構文（必ずこちらを使う） |
| --- | --- | --- |
| **コンポーネント宣言** | `standalone: true`、または `standalone` 省略（v19+ 既定）、`@Component({ imports: [...] })` | `@NgModule({ declarations: [XComponent], imports: [CommonModule, ReactiveFormsModule, ...] })` |
| **変更検知戦略** | Zoneless 前提（`provideZonelessChangeDetection`）、`OnPush` 省略（v22+ 既定） | `@Component({ ..., changeDetection: ChangeDetectionStrategy.OnPush })` を **明示指定** |
| **DI（依存性注入）** | `private readonly api = inject(DeviceApiService);`（v14+） | `constructor(private readonly api: DeviceApiService) {}` |
| **入出力プロパティ** | `val = input.required<number>()`、`pressed = output<void>()`、`model()`（v17+） | `@Input() val!: number;`、`@Output() readonly pressed = new EventEmitter<void>();` |
| **テンプレート制御構文** | `@if (...) { }`、`@for (x of list; track x.id) { }`、`@switch`、`@defer`（v17+） | `*ngIf="...; else loadingTpl"`、`*ngFor="let x of list; trackBy: trackById"`、`[ngSwitch]` |
| **リアクティブ状態管理** | `signal()`, `computed()`, `effect()`, `linkedSignal()`, `resource()`, `httpResource()`（v16〜20+） | RxJS `BehaviorSubject<T>`, `Subject<T>`, `combineLatest`, `map`, `distinctUntilChanged` + テンプレート `\| async` パイプ |
| **Reactive Forms** | `FormGroup<{ temp: FormControl<number> }>`、`NonNullableFormBuilder`、`FormRecord`、Signal Forms（v14〜22+） | Untyped `FormGroup` / `FormBuilder`（`this.fb.group({ targetTempC: [80, [Validators.required, ...]] })`） |
| **遅延ロードルート** | `loadComponent: () => import('./x').then(m => m.XComponent)`（v14+） | `loadChildren: () => import('./features/x/x.module').then(m => m.XModule)` |
| **ライフサイクル購読解除** | `takeUntilDestroyed()`（`@angular/core/rxjs-interop`、v16+） | `private readonly destroy$ = new Subject<void>();` + `takeUntil(this.destroy$)` + `ngOnDestroy()` で `.next(); .complete();` |
| **RxJS 6.6 / 7.x 互換性** | `firstValueFrom()`, `lastValueFrom()`, `throwError(() => err)`（※ `rxjs` が `~6.6.0` の場合コンパイルエラー） | Observable パイプラインで完結させる。`rxjs` 6.6 なら `throwError(err)`、7.x なら非推奨警告を避けて `throwError(() => err)` を `package.json` の版に合わせて選択 |

---

## 2. ルーティング追加時の「ワイルドカード罠」回避パターン

既存の `src/app/app-routing.module.ts` には、ほぼ確実に末尾に 404 リダイレクト用のワイルドカードルート `{ path: '**', redirectTo: '...' }` が存在する。

```typescript
// ❌ 誤り: 配列の末尾に単純追記すると '**' に吸い込まれ、/dashboard に絶対到達できない！
const routes: Routes = [
  { path: 'home', loadChildren: () => import('./features/home/home.module').then((m) => m.HomeModule) },
  { path: '**', redirectTo: 'home' },
  // ここに足すと NG！
];
```

### 安全な設計パターン（Phase 0/1 で確認）

1. **既存ルート配列にワイルドカードがある場合**:
   - `app-routing.module.ts` を `extensible` に置く際、ワイルドカード行の **直前** に 1 エントリだけ独立行として挿入する（既存行は 1 文字も変更しないため `boundary-guard.ts` の `deleted === 0` 条件を満たし PASS する！）。
   ```typescript
   const routes: Routes = [
     { path: 'home', loadChildren: () => import('./features/home/home.module').then((m) => m.HomeModule) },
     {
       path: 'dashboard',
       loadChildren: () =>
         import('./features/device-dashboard/device-dashboard.module').then(
           (m) => m.DeviceDashboardModule,
         ),
     },
     { path: '**', redirectTo: 'home' },
   ];
   ```
2. **認証ガード（`CanActivate`）がある場合**:
   - 既存他画面に `canActivate: [AuthGuard]` が付いているかを `.ai-dlc/references/existing-architecture.md` で確認し、同じガードを付与する（ただしサブシステムテスト時にモック環境でどう通過するかも `reusable-catalog.md` に明記しておく）。

---

## 3. REST API アクション Service の標準実装パターン（Angular 12）

OpenAPI の `operationId` と 1 対 1 に対応する型安全な通信サービスを実装する。既存の `ApiClientService`（共通ラッパー）がある場合は必ずそちらを DI し、無い場合のみ `HttpClient` を使用する。

```typescript
// src/app/api/device-control/device-control.model.ts
export type DeviceRunState = 'stopped' | 'running' | 'paused' | 'fault';
export type DeviceActionType = 'start' | 'stop' | 'pause' | 'resetAlarm';

export interface AlarmItem {
  readonly code: string;
  readonly severity: 'warning' | 'critical';
  readonly message: string;
}

export interface DashboardSummary {
  readonly runState: DeviceRunState;
  readonly interlockLocked: boolean;
  readonly chamberTempC: number;
  readonly pressureKpa: number;
  readonly targetTempC: number;
  readonly activeAlarms: readonly AlarmItem[];
}

export interface DeviceActionRequest {
  readonly action: DeviceActionType;
}

export interface DeviceActionResponse {
  readonly runState: DeviceRunState;
  readonly acceptedAt: string;
}

export interface SetpointUpdateRequest {
  readonly targetTempC: number;
}
```

```typescript
// src/app/api/device-control/device-control-api.service.ts
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClientService } from '../../core/http/api-client.service';
import {
  DashboardSummary,
  DeviceActionRequest,
  DeviceActionResponse,
  SetpointUpdateRequest,
} from './device-control.model';

@Injectable({ providedIn: 'root' })
export class DeviceControlApiService {
  constructor(private readonly api: ApiClientService) {}

  /** operationId: getDashboardSummary */
  getDashboardSummary(): Observable<DashboardSummary> {
    return this.api.get<DashboardSummary>('/dashboard/summary');
  }

  /** operationId: executeDeviceAction */
  executeDeviceAction(body: DeviceActionRequest): Observable<DeviceActionResponse> {
    return this.api.post<DeviceActionResponse>('/device/actions', body);
  }

  /** operationId: updateSetpoint */
  updateSetpoint(body: SetpointUpdateRequest): Observable<DashboardSummary> {
    return this.api.put<DashboardSummary>('/device/setpoints', body);
  }
}
```

---

## 4. 装置制御ダッシュボード Component の RxJS 状態機械パターン（最重要）

装置制御ダッシュボードには、一般の Web フォームにはない **4 つの同時並行要件** がある：
1. **周期ポーリング（`timer(0, 2000)`）** で現在温度・圧力・運転状態・インターロック状態を更新し続ける。
2. **アクション実行中（`executing` / `saving-setpoint`）** は、オペレーターの連打による **二重 POST/PUT を `exhaustMap`（または状態ガード）で完全に遮断** する。
3. **ポーリング応答が返ってきても、オペレーターが編集中の目標温度入力欄（`dirty` な FormControl）を勝手に上書きしない**。
4. **`OnPush` 変更検知下でも、単一の `vm$`（ViewModel Observable）をテンプレート側で `*ngIf="vm$ | async as vm"` で購読する** ことで、`markForCheck()` の呼び忘れバグと購読リークを根絶する。

### 標準実装骨格（`device-dashboard-page.component.ts`）

```typescript
import { ChangeDetectionStrategy, Component, OnDestroy, OnInit } from '@angular/core';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { BehaviorSubject, EMPTY, Observable, Subject, combineLatest, merge, timer } from 'rxjs';
import {
  catchError,
  exhaustMap,
  filter,
  finalize,
  map,
  startWith,
  switchMap,
  takeUntil,
  tap,
} from 'rxjs/operators';
import { ApiError } from '../../core/http/api-error';
import { DeviceSessionService } from '../../core/device-session/device-session.service';
import { HardwareFeedbackService } from '../../shared/feedback/hardware-feedback.service';
import { DashboardSummary, DeviceActionType } from '../../api/device-control/device-control.model';
import { DeviceControlApiService } from '../../api/device-control/device-control-api.service';

export type DashboardScreenState =
  | 'loading'
  | 'idle'
  | 'confirming-stop'
  | 'executing'
  | 'saving-setpoint'
  | 'error';

export interface StatusBanner {
  readonly kind: 'success' | 'warning' | 'error';
  readonly text: string;
}

export interface DashboardViewModel {
  readonly state: DashboardScreenState;
  readonly summary: DashboardSummary | null;
  readonly banner: StatusBanner | null;
  readonly serverFieldErrors: Readonly<Record<string, string>>;
  readonly canStart: boolean;
  readonly canPause: boolean;
  readonly canRequestStop: boolean;
  readonly canResetAlarm: boolean;
  readonly canEditSetpoint: boolean;
  readonly canApplySetpoint: boolean;
}

const POLL_INTERVAL_MS = 2000;

@Component({
  selector: 'app-device-dashboard-page',
  templateUrl: './device-dashboard-page.component.html',
  styleUrls: ['./device-dashboard-page.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeviceDashboardPageComponent implements OnInit, OnDestroy {
  readonly setpointForm: FormGroup;

  private readonly state$ = new BehaviorSubject<DashboardScreenState>('loading');
  private readonly summary$ = new BehaviorSubject<DashboardSummary | null>(null);
  private readonly banner$ = new BehaviorSubject<StatusBanner | null>(null);
  private readonly serverFieldErrors$ = new BehaviorSubject<Readonly<Record<string, string>>>({});
  private readonly actionTrigger$ = new Subject<DeviceActionType>();
  private readonly saveSetpointTrigger$ = new Subject<void>();
  private readonly retryTrigger$ = new Subject<void>();
  private readonly refreshTrigger$ = new Subject<void>();
  private readonly destroy$ = new Subject<void>();

  readonly vm$: Observable<DashboardViewModel>;

  constructor(
    private readonly fb: FormBuilder,
    private readonly api: DeviceControlApiService,
    private readonly session: DeviceSessionService,
    private readonly feedback: HardwareFeedbackService,
  ) {
    this.setpointForm = this.fb.group({
      targetTempC: [
        null,
        [Validators.required, Validators.min(20), Validators.max(200)],
      ],
    });

    const formStatus$ = this.setpointForm.statusChanges.pipe(startWith(this.setpointForm.status));

    this.vm$ = combineLatest([
      this.state$,
      this.summary$,
      this.banner$,
      this.serverFieldErrors$,
      this.session.isOperable$,
      formStatus$,
    ]).pipe(
      map(([state, summary, banner, serverFieldErrors, isOperable]) => {
        const idleAndOperable = state === 'idle' && isOperable && summary !== null;
        const unlocked = idleAndOperable && !summary!.interlockLocked;
        return {
          state,
          summary,
          banner,
          serverFieldErrors,
          canStart: unlocked && (summary!.runState === 'stopped' || summary!.runState === 'paused'),
          canPause: unlocked && summary!.runState === 'running',
          canRequestStop:
            idleAndOperable && (summary!.runState === 'running' || summary!.runState === 'paused'),
          canResetAlarm:
            idleAndOperable && summary!.runState === 'fault' && !summary!.interlockLocked,
          canEditSetpoint: unlocked,
          canApplySetpoint: unlocked && this.setpointForm.valid,
        };
      }),
    );
  }

  ngOnInit(): void {
    this.startPolling();
    this.bindDeviceActions();
    this.bindSetpointSave();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  onStart(): void {
    this.actionTrigger$.next('start');
  }

  onPause(): void {
    this.actionTrigger$.next('pause');
  }

  onRequestStop(): void {
    if (this.state$.value !== 'idle') return;
    this.state$.next('confirming-stop');
  }

  onCancelStop(): void {
    if (this.state$.value === 'confirming-stop') {
      this.state$.next('idle');
    }
  }

  onConfirmStop(): void {
    this.actionTrigger$.next('stop');
  }

  onResetAlarm(): void {
    this.actionTrigger$.next('resetAlarm');
  }

  onApplySetpoint(): void {
    this.saveSetpointTrigger$.next();
  }

  onRetryLoad(): void {
    this.state$.next('loading');
    this.banner$.next(null);
    this.retryTrigger$.next();
  }

  onTargetTempInput(): void {
    // Clear stale HTTP 400 server error on user edit so editing can continue smoothly
    if (this.serverFieldErrors$.value['targetTempC']) {
      this.serverFieldErrors$.next({});
    }
  }

  private startPolling(): void {
    merge(this.retryTrigger$, this.refreshTrigger$)
      .pipe(
        startWith(undefined),
        switchMap(() =>
          timer(0, POLL_INTERVAL_MS).pipe(
            // Skip background poll while a command/setpoint write is in flight to avoid race overwrites
            filter(() => {
              const s = this.state$.value;
              return s !== 'executing' && s !== 'saving-setpoint';
            }),
            switchMap(() =>
              this.api.getDashboardSummary().pipe(
                tap((summary) => {
                  const isInitialLoad = this.state$.value === 'loading';
                  this.summary$.next(summary);
                  // Never overwrite user's in-progress edits on background poll!
                  // Keep emitEvent: true (default) so statusChanges updates vm$.canApplySetpoint.
                  if (isInitialLoad || !this.setpointForm.dirty) {
                    this.setpointForm.patchValue({ targetTempC: summary.targetTempC });
                    this.setpointForm.markAsPristine();
                  }
                  if (isInitialLoad || this.state$.value === 'error') {
                    this.state$.next('idle');
                  }
                }),
                catchError(() => {
                  if (this.state$.value === 'loading') {
                    this.state$.next('error');
                    this.banner$.next({ kind: 'error', text: '装置状態の取得に失敗しました' });
                  }
                  return EMPTY;
                }),
              ),
            ),
          ),
        ),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  private bindDeviceActions(): void {
    this.actionTrigger$
      .pipe(
        // exhaustMap guarantees double-taps cannot fire duplicate REST commands while executing
        exhaustMap((action) => {
          this.state$.next('executing');
          this.banner$.next(null);
          return this.api.executeDeviceAction({ action }).pipe(
            tap(() => {
              // DP-03: 202 Accepted only means the controller accepted the request; re-poll real state.
              this.banner$.next({ kind: 'success', text: this.successMessageFor(action) });
              this.feedback.beep('accept');
              this.refreshTrigger$.next();
            }),
            catchError((err: ApiError) => {
              this.handleApiError(err, 'コマンドの実行に失敗しました');
              return EMPTY;
            }),
            finalize(() => {
              this.state$.next('idle');
            }),
          );
        }),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  private bindSetpointSave(): void {
    this.saveSetpointTrigger$
      .pipe(
        filter(() => this.state$.value === 'idle' && this.setpointForm.valid),
        exhaustMap(() => {
          this.state$.next('saving-setpoint');
          this.banner$.next(null);
          this.serverFieldErrors$.next({});
          const raw = this.setpointForm.getRawValue() as { targetTempC: number | string };
          const targetTempC = Number(raw.targetTempC);
          return this.api.updateSetpoint({ targetTempC }).pipe(
            tap((updated) => {
              this.summary$.next(updated);
              this.setpointForm.patchValue({ targetTempC: updated.targetTempC });
              this.setpointForm.markAsPristine();
              this.banner$.next({ kind: 'success', text: '目標温度を適用しました' });
              this.feedback.beep('accept');
            }),
            catchError((err: ApiError) => {
              this.handleApiError(err, '目標温度の適用に失敗しました');
              return EMPTY;
            }),
            finalize(() => {
              this.state$.next('idle');
            }),
          );
        }),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  private handleApiError(err: ApiError, fallbackMessage: string): void {
    this.feedback.beep('error');
    if (err.kind === 'validation' && err.fieldErrors) {
      this.serverFieldErrors$.next(err.fieldErrors);
      return;
    }
    if (err.kind === 'busy') {
      this.banner$.next({
        kind: 'warning',
        text: '装置がビジー状態のため操作を受け付けられません',
      });
      return;
    }
    this.banner$.next({ kind: 'error', text: fallbackMessage });
  }

  private successMessageFor(action: DeviceActionType): string {
    switch (action) {
      case 'start':
        return '運転を開始しました';
      case 'pause':
        return '運転を一時停止しました';
      case 'stop':
        return '運転を停止しました';
      case 'resetAlarm':
        return 'アラームをリセットしました';
    }
  }
}
```

### 装置制御 GUI で厳守すべき 10 の実装鉄則（`DP-01` 〜 `DP-10`）

1. **`DP-01`（通常コマンドの `exhaustMap` 二重送信抑止）**: ボタン無効化の DOM 反映より先に高速連打されても、進行中の HTTP リクエストが完了するまで後続トリガーは無視される。
2. **`DP-02`（非常停止 `emergencyStop` の完全独立即時経路）**: 非常停止（`priority: emergency`）だけは **通常コマンドの `exhaustMap` キューに絶対に入れてはならない**。別コマンドの応答タイムアウト待ち中でも 1 タップで即発火するよう、独立した `emergencyStopTrigger$`（または直接呼び出し）とし、`[disabled]`・`*ngIf`・確認ダイアログを一切付けない。
3. **`DP-03`（`202 Accepted` と状態遷移完了の分離）**: 非同期コマンド（`startRun`, `stopRun` 等）の `202` 応答は「コントローラが要求を受け付けた」ことしか意味しない。ローカルで勝手に「完了」と決め打ちせず、成功直後に `refreshTrigger$.next()` で `getDashboardSummary()` を即時再取得し、実機の `preparing` → `running` 遷移を追跡する。
4. **`DP-04`（コマンド通信の自動リトライ厳禁）**: 装置を動かす `POST` / `PUT` / `PATCH` / `DELETE` に RxJS の `retry()` や `retryWhen()` を絶対に付けない（通信瞬断回復後に意図せぬタイミングで装置が動き出す重大事故を防ぐ）。
5. **`DP-05`（通信鮮度 `device.stale` の時刻差判定）**: 最終成功時刻 `lastOkAt` を保持し、`timer(0, 1000)` で `Date.now() - lastOkAt > STALE_AFTER_MS`（例: 5000ms）を判定する。`stale` 中は `@stale-banner` を表示し、非常停止以外の全操作を無効化する（Playwright テストでは `page.clock.fastForward(6000)` で決定論的に検証する）。
6. **`DP-06`（`finalize` による画面デッドロック防止）**: 成功・HTTP 400・409・503・通信切断のいずれで終わっても `finalize(() => this.state$.next('idle'))`（`ui-bindings.yaml` で `ready` を採用する場合は `'ready'`）で待機状態へ復帰させ、画面が永久ロックしないようにする。
7. **`DP-07`（HTTP `409` エラー `code` の厳密判別）**: 同じ HTTP `409` でもレスポンス本文の `err.code`（`INTERLOCK_LOCKED` vs `STATE_CONFLICT`）で `device-model.yaml` のエラー表通りの文言を一字一句違えず出し分ける。
8. **`DP-08`（`!setpointForm.dirty` ガードによる編集中フィールド保護）**: オペレーターがタッチパネルのテンキーで目標温度を入力している最中に周期ポーリングが返ってきても、編集中の値が巻き戻らないようにする。
9. **`DP-09`（`getRawValue()` による無効化フィールド欠落防止）**: 条件付きで一部コントロールを `disable()` する画面では `form.value` から当該キーが消えて OpenAPI `required` 違反を起こすため、常に `form.getRawValue()` を使用する。
10. **`DP-10`（Reactive Forms の `[disabled]` 警告回避と `takeUntil` 破棄）**: `formControlName` 要素の有効/無効は TS 側 `enable/disable({ emitEvent: false })` または `<fieldset [disabled]>` で制御し、`ngOnDestroy` で全タイマー・購読を確実に停止する。

---

## 5. Karma + Jasmine 単体テスト（Gate 3）の設定とテスト定石

### 5.1 `karma.conf.js` の必須設定（`coverage-summary.json` 出力）

Gate 3 がカバレッジ閾値を機械判定するため、`karma.conf.js` に `json-summary` が含まれていることを必ず確認する。

```javascript
// karma.conf.js (抜粋)
coverageReporter: {
  dir: require('path').join(__dirname, './coverage/your-project-name'),
  subdir: '.',
  reporters: [
    { type: 'html' },
    { type: 'text-summary' },
    { type: 'json-summary' } // ← これが無いと Gate 3 が coverage-summary.json を読めない！
  ]
},
customLaunchers: {
  ChromeHeadlessCI: {
    base: 'ChromeHeadless',
    flags: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
  }
}
```

### 5.2 `timer(0, 2000)` ポーリングを含む Component の `fakeAsync` テスト定石

ポーリングを持つコンポーネントの単体テストで `fakeAsync` を使う際、**テスト末尾で `fixture.destroy()` を呼ばずに抜けると `Error: 1 periodic timer(s) still in the queue.` で失敗する**。必ず以下のイディオムを守る。

```typescript
it('executes start action and updates badge to 運転中 (ST-DASH-002)', fakeAsync(() => {
  fixture.detectChanges(); // ngOnInit -> timer(0, 2000) 即時初回発火
  tick(0);

  const initReq = httpMock.expectOne('/api/v1/dashboard/summary');
  initReq.flush({
    runState: 'stopped',
    interlockLocked: false,
    chamberTempC: 25.0,
    pressureKpa: 101.3,
    targetTempC: 80.0,
    activeAlarms: [],
  });
  fixture.detectChanges();

  const startBtn = fixture.nativeElement.querySelector(
    '[data-ui-id="start-button"]',
  ) as HTMLButtonElement;
  expect(startBtn.disabled).toBeFalse();
  startBtn.click();

  const actReq = httpMock.expectOne('/api/v1/device/actions');
  expect(actReq.request.method).toBe('POST');
  expect(actReq.request.body).toEqual({ action: 'start' });
  actReq.flush({ runState: 'running', acceptedAt: '2026-12-01T00:00:00Z' });

  // DP-03: refreshTrigger$.next() により装置実状態を再取得する GET を応答させる
  const refreshReq = httpMock.expectOne('/api/v1/device/dashboard/summary');
  refreshReq.flush({
    runState: 'running',
    interlockLocked: false,
    chamberTempC: 25.0,
    pressureKpa: 101.3,
    targetTempC: 80.0,
    activeAlarms: [],
  });
  fixture.detectChanges();

  const badge = fixture.nativeElement.querySelector('[data-ui-id="run-state-badge"]') as HTMLElement;
  const msg = fixture.nativeElement.querySelector('[data-ui-id="status-message"]') as HTMLElement;
  expect(badge.textContent?.trim()).toBe('運転中');
  expect(msg.textContent?.trim()).toBe('運転を開始しました');

  // ★ 必須: ngOnDestroy を発火させ timer(0, 2000) を停止してから fakeAsync を抜ける
  fixture.destroy();
  discardPeriodicTasks();
}));
```

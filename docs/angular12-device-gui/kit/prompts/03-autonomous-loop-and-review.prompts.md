# プロンプト集 03: 自律ループ実行＆人間主導の安全性・PR 監査プロンプト

このファイルには、非対話バッチでの一気通貫実行テンプレート、および PR マージ前に **実装担当とは別の新しい AI セッション（コンテキスト隔離されたレビュアー役）** を使って装置制御特有の欠陥を徹底監査するプロンプトを収録している。

---

## プロンプト 3-1: 単一セッション自律完走プロンプト（小〜中規模の定型ダッシュボード用）

**使う場面**: Gate 0（`aidlc:validate-inputs`）が `0 errors` で通過し、インプット一式がコミット凍結された状態で、Claude Code や Copilot CLI にテストファースト実装〜Gate 1〜4 突破〜リバース設計書生成までを自律完走させるとき。

```markdown
`AGENTS.md` を最初に完読してください。`.ai-dlc/inputs/` 配下の 5 種インプットは Gate 0 検証済み・凍結済みです。

以下の Skills を **必ずこの順番（テストファースト）** で読み込み、各 Skill の完了条件を満たしながら最後まで自律的に完遂してください：

1. **Skill `ng12-01-context-and-boundary`**:
   - Graphify と `.ai-dlc/references/*.md` を用いて影響範囲を特定し、`.ai-dlc/outputs/reports/change-impact-map.md` を出力する。
2. **Skill `ng12-03-excel-subsystem-gate`（実装より先に実行）**:
   - `subsystem-cases.json` と `ui-bindings.yaml` から `.ai-dlc/outputs/generated-tests/subsystem/` に Playwright テストを作成し、`--list` で全ケース収集を確認する。
3. **Skill `ng12-02-dashboard-action-impl`**:
   - Angular 12（NgModule, コンストラクタ DI, `OnPush`, RxJS `BehaviorSubject`/`exhaustMap`/`switchMap`/`takeUntil`, Untyped `ReactiveFormsModule` + `getRawValue()`）で API Service・Component・Karma 単体テストを実装する。
4. **品質ゲート一括検証と自律修復（最大 5 イテレーションまで）**:
   - `npm run aidlc:gate` を実行する。失敗したゲートがあれば **Skill `ng12-04-self-healing-fix`** で原因を分類（B/D/A/R/T/E）し、期待値や境界を一切緩めずに修復して全ゲート PASS させる。
5. **事後処理**:
   - `graphify update .` でコードグラフを更新し、**Skill `ng12-05-reverse-spec-doc`** で `.ai-dlc/outputs/reverse-docs/01〜04-*.md` を生成する。
   - `git commit` や `git push` は行わず、最終ゲート結果と変更ファイル一覧を報告して終了すること。
```

---

## プロンプト 3-2: 独立レビュアーセッションによる「装置制御 GUI 敵対的コード監査」プロンプト

**使う場面**: 実装が完了し Gate 1〜4 が通った後、**実装を行った AI セッションとは別の新しい AI セッション（バイアスなし）** を開き、人間が最終承認する前に装置制御固有の潜在バグを洗い出させるとき。

```markdown
あなたは装置制御用 Angular 12 GUI の独立したシニア安全・品質監査官です。コードを一切編集せず、`git diff main...HEAD`、`.ai-dlc/inputs/**`、および `.ai-dlc/outputs/generated-tests/subsystem-cases.md` を突き合わせて、以下の 8 観点で厳格に監査し、問題があれば `重大度 (Critical/Major/Minor) | ファイル:行番号 | 事象と再現シナリオ | 修正案` の表で報告してください。問題が無い観点も根拠となる行番号を示して確認済みを明記してください。

【監査 8 観点】
1. **Angular 12 純粋性**: Angular 14+ の API、または `package.json` の RxJS バージョンと非互換な演算子・関数（RxJS 6 環境での `firstValueFrom` 等）や `any` 型キャストが残っていないか。
2. **物理アクションの二重送信防止**: 運転開始・停止・リセット・目標値適用のボタン高速連打時に、`exhaustMap` 等により確実に 1 リクエストしか飛ばない構造になっているか（`mergeMap` や素の `.subscribe()` になっていないか）。
3. **ポーリングと手動操作・編集の競合**:
   - 2 秒等の周期ポーリング応答が、オペレーターが編集途中のフォーム値（`dirty`）を上書きしてしまわないか。
   - コマンド送信中（`executing`）に古いポーリング応答が遅れて到着し、画面状態を古い状態へ巻き戻す競合（Race Condition）が無いか。
4. **状態機械のデッドロック不在**: HTTP 400 / 409 / 503 / ネットワーク切断（ステータス 0）/ 確認モーダルキャンセルのすべての経路で、画面が永久操作不能にならず `idle`（または再試行可能状態）へ復帰するか。
5. **無効化コントロールとペイロード欠落**: `control.disable()` を使っている箇所で `form.value` を使ってしまい、必須プロパティが欠落するバグが無いか（`getRawValue()` が使われているか）。
6. **メモリ・タイマーリーク**: すべての `subscribe()` または `timer()` が `takeUntil(this.destroy$)` もしくはテンプレートの `async` パイプで管理され、画面離脱後にバックグラウンド通信が残り続けないか。
7. **境界・ルーティング安全性**: `app-routing.module.ts` でワイルドカード `**` より前に登録されているか、既存他画面への意図しない副作用が無いか（`graphify affected` で確認）。
8. **テストの実効性**: Karma 単体テストと Playwright テストに、形だけの検証や条件スキップ、モックと本番パスの乖離が無いか。
```

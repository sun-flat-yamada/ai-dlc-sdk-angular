# 実戦投入キット（`kit/`）配置ガイド＆ファイル対応表

本ディレクトリには、既存の **Angular 12 リポジトリ** へそのままコピーして利用できる **設定ファイル・Dual-Node ラッパー・MCP 定義・Agent Skills・段階別プロンプト集・Gate 0 検証済みインプット実例** を収録している。

---

## 1. 既存 Angular 12 リポジトリへのファイル配置マッピング表

`<KIT>` を本ディレクトリ（`docs/angular12-device-gui/kit`）、`<TARGET>` を既存の Angular 12 リポジトリルートとする。

| コピー元（`<KIT>/...`） | コピー先（`<TARGET>/...`） | 役割・編集ポイント |
| --- | --- | --- |
| `configs/AGENTS.md` | `<TARGET>/AGENTS.md`<br/>（※ Claude Code 併用時は `@AGENTS.md` と記載した `<TARGET>/CLAUDE.md` も作成） | AI エージェント共通憲法。Angular 12 構文フェンス・Graphify 優先探索・MCP 制限を強制 |
| `configs/dual-node-ng.sh` | `<TARGET>/scripts/dual-node-ng.sh`（`chmod +x` 必須） | Node 22/24 環境から Angular 12 用 Node 14/16 へ切り替えて `ng` を実行するラッパー |
| `configs/aidlc.config.ng12.yaml` | `<TARGET>/.ai-dlc/ng12-kit/aidlc.config.ng12.yaml`（マージ参照雛形） | `aidlc:install` が生成した `.ai-dlc/config/aidlc.config.yaml` を丸ごと上書きせず、`skills:` や `copilot.promptTemplate` 等をマージする |
| `configs/boundary-policy.ng12.yaml` | `<TARGET>/.ai-dlc/config/boundary-policy.yaml` | 既存フォルダ構成と今回実装する `features/<screen>` / `api/<resource>` パスに合わせて調整する |
| `configs/mcp/vscode-mcp.json` | `<TARGET>/.vscode/mcp.json`（VS Code / GitHub Copilot 利用時） | `graphify-mcp` と `@angular/cli@22 mcp --read-only --local-only`（`NG_DISABLE_VERSION_CHECK=true`）の登録 |
| `configs/mcp/claude-mcp.json` | `<TARGET>/.mcp.json`（Claude Code 利用時） | 同上（Claude Code 形式） |
| `configs/mcp/kiro-mcp.json` | `<TARGET>/.kiro/settings/mcp.json`（Kiro IDE / CLI 利用時） | 同上（Kiro 形式） |
| `configs/aidlc-memory/project.md` | `<TARGET>/aidlc/spaces/default/memory/project.md` | `awslabs/aidlc-workflows` 利用時のプロジェクト恒久ルール |
| `configs/aidlc-memory/phases-construction.md` | `<TARGET>/aidlc/spaces/default/memory/phases/construction.md` | `awslabs/aidlc-workflows` 利用時の Construction フェーズ専用ルール |
| `skills/ng12-*/SKILL.md`（全 8 種） | ・Copilot: `<TARGET>/.github/skills/`<br/>・Claude: `<TARGET>/.claude/skills/`<br/>・Kiro: `<TARGET>/.kiro/skills/`<br/>（※ `install.sh --host ...` で自動配置） | Angular 12 装置制御ダッシュボード専用の Agent Skills（00〜07：OpenAPI たたき台・装置モデル＆シミュレータ含む） |
| `inputs-example/references/*.md` | `<TARGET>/.ai-dlc/references/`（`*.ng12.md` の `.ng12` を外して配置） | Phase 1 逆解析（Skill `ng12-00`）で自プロジェクトの実態に合わせて書き換える雛形 |
| `inputs-example/{requirements,ui-design,api-specs,api-draft-example,device-model,ui-bindings,subsystem-tests}/` | `<TARGET>/.ai-dlc/inputs/` 作成時のリファレンス見本 | 装置制御ダッシュボード（`device-dashboard`）の完全記載サンプル（Gate 0 ＋ 4 段階装置モデル検査エラー 0 件検証済み） |
| `prompts/00〜04-*.prompts.md` | `<TARGET>/.ai-dlc/prompts/`（`install.sh` が自動配置） | Phase 0〜5・OpenAPI たたき台・仕様変更（`R-change-request`）・エスカレーション（`R-escalation`）・実機確認（HIL）のプロンプト集 |

---

## 2. セットアップ・ワンライナー手順例（`install.sh` 活用）

`ai-dlc-sdk-angular` の基本ハーネスを対象の Angular 12 リポジトリへ導入した上で、`kit/install.sh` で Angular 12 用 Skills・ラッパー・プロンプト・テンプレートを一括配置する手順例を示す。

```bash
# 1. SDK ベース（.ai-dlc/tools, schemas 等）を対象リポジトリへコピー（src/ は一切変更されない）
npm run aidlc:install -- --target ../your-ng12-device-gui --dry-run
npm run aidlc:install -- --target ../your-ng12-device-gui

# 2. マルチホスト対応インストーラで全 8 Skills・dual-node-ng.sh・prompts・雛形を安全配置
KIT=docs/angular12-device-gui/kit
TARGET=../your-ng12-device-gui

bash "$KIT/install.sh" "$TARGET" --host claude,copilot,kiro --dry-run
bash "$KIT/install.sh" "$TARGET" --host claude,copilot,kiro

# 3. Angular 12 専用設定・AGENTS.md・copilot-instructions.md をプロジェクト設定として反映
cp "$KIT/configs/AGENTS.md" "$TARGET/AGENTS.md"
cp "$KIT/configs/copilot-instructions.ng12.md" "$TARGET/.github/copilot-instructions.md"
cp "$KIT/configs/boundary-policy.ng12.yaml" "$TARGET/.ai-dlc/config/boundary-policy.yaml"
# ※ `aidlc:install` が Angular 12 を自動検出し、`.ai-dlc/package.json` 隔離・`PROJECT_NODE_VERSION`・
#    `gates.lint.enabled`・`gates.subsystem` 等を `.ai-dlc/config/aidlc.config.yaml` に生成済み。
#    丸ごと上書きせず、`.ai-dlc/ng12-kit/aidlc.config.ng12.yaml` から `skills:` や `copilot.promptTemplate` 等をマージする。

# 4. 参照ドキュメント初期雛形の配置（その後 Phase 1 で実コードに合わせて更新する）
cp "$KIT/inputs-example/references/existing-architecture.ng12.md" "$TARGET/.ai-dlc/references/existing-architecture.md"
cp "$KIT/inputs-example/references/reusable-catalog.ng12.md" "$TARGET/.ai-dlc/references/reusable-catalog.md"
cp "$KIT/inputs-example/references/device-control-constraints.md" "$TARGET/.ai-dlc/references/device-control-constraints.md"
cp "$KIT/inputs-example/references/coding-and-test-conventions.ng12.md" "$TARGET/.ai-dlc/references/coding-and-test-conventions.md"
```

> **補足（Dual-Node 隔離）**: `aidlc:install` は Angular 12 などの旧バージョンを自動検出し、ハーネス依存を `.ai-dlc/package.json` に隔離するため、対象リポジトリのルート `package.json` の `dependencies` / `devDependencies` や `package-lock.json` は一切変更されない（ルート `package.json` には `aidlc:*` / `sandbox` スクリプトのみ追記されるため `git checkout -- package.json` は実行しないこと）。ホスト側で直接 `ng` を叩く補助用途には `scripts/dual-node-ng.sh`（Node 14 優先）を併用できる。

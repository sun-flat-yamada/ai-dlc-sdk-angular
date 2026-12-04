# 実戦投入キット（`kit/`）配置ガイド＆ファイル対応表

本ディレクトリには、既存の **Angular 12 リポジトリ** へそのままコピーして利用できる **設定ファイル・Dual-Node ラッパー・MCP 定義・Agent Skills・段階別プロンプト集・Gate 0 検証済みインプット実例** を収録している。

---

## 1. 既存 Angular 12 リポジトリへのファイル配置マッピング表

`<KIT>` を本ディレクトリ（`docs/angular12-device-gui/kit`）、`<TARGET>` を既存の Angular 12 リポジトリルートとする。

| コピー元（`<KIT>/...`） | コピー先（`<TARGET>/...`） | 役割・編集ポイント |
| --- | --- | --- |
| `configs/AGENTS.md` | `<TARGET>/AGENTS.md`<br/>（※ Claude Code 併用時は `@AGENTS.md` と記載した `<TARGET>/CLAUDE.md` も作成） | AI エージェント共通憲法。Angular 12 構文フェンス・Graphify 優先探索・MCP 制限を強制 |
| `configs/dual-node-ng.sh` | `<TARGET>/scripts/dual-node-ng.sh`（`chmod +x` 必須） | Node 22/24 環境から Angular 12 用 Node 14/16 へ切り替えて `ng` を実行するラッパー |
| `configs/aidlc.config.ng12.yaml` | `<TARGET>/.ai-dlc/config/aidlc.config.yaml` | `project.name` / `angularProject` と `summaryFile` 内のプロジェクト名を `<TARGET>/angular.json` に合わせる |
| `configs/boundary-policy.ng12.yaml` | `<TARGET>/.ai-dlc/config/boundary-policy.yaml` | 既存フォルダ構成と今回実装する `features/<screen>` / `api/<resource>` パスに合わせて調整する |
| `configs/mcp/vscode-mcp.json` | `<TARGET>/.vscode/mcp.json`（VS Code / GitHub Copilot 利用時） | `graphify-mcp` と `@angular/cli mcp --read-only` の登録 |
| `configs/mcp/claude-mcp.json` | `<TARGET>/.mcp.json`（Claude Code 利用時） | 同上（Claude Code 形式） |
| `configs/mcp/kiro-mcp.json` | `<TARGET>/.kiro/settings/mcp.json`（Kiro IDE / CLI 利用時） | 同上（Kiro 形式） |
| `configs/aidlc-memory/project.md` | `<TARGET>/aidlc/spaces/default/memory/project.md` | `awslabs/aidlc-workflows` 利用時のプロジェクト恒久ルール |
| `configs/aidlc-memory/phases-construction.md` | `<TARGET>/aidlc/spaces/default/memory/phases/construction.md` | `awslabs/aidlc-workflows` 利用時の Construction フェーズ専用ルール |
| `skills/ng12-*/SKILL.md`（全 6 種） | ・Copilot: `<TARGET>/.github/skills/`<br/>・Claude: `<TARGET>/.claude/skills/`<br/>・Kiro: `<TARGET>/.kiro/skills/` | Angular 12 装置制御ダッシュボード専用の Agent Skills（00〜05） |
| `inputs-example/references/*.md` | `<TARGET>/.ai-dlc/references/`（`*.ng12.md` の `.ng12` を外して配置） | Phase 1 逆解析（Skill `ng12-00`）で自プロジェクトの実態に合わせて書き換える雛形 |
| `inputs-example/{requirements,ui-design,api-specs,ui-bindings,subsystem-tests}/` | `<TARGET>/.ai-dlc/inputs/` 作成時のリファレンス見本 | 装置制御ダッシュボード（`device-dashboard`）の完全記載サンプル（Gate 0 エラー 0 件検証済み） |
| `prompts/*.prompts.md` | 手元参照用（リポジトリ外のドキュメントまたは `.ai-dlc/prompts/` に保管可） | Phase 0〜5 で人間が AI チャットへ投入するプロンプト集 |

---

## 2. セットアップ・ワンライナー手順例

`ai-dlc-sdk-angular` の基本ハーネスを対象の Angular 12 リポジトリへ導入した上で、本キットで Angular 12 用設定・Skills を上書き適用する手順例を示す。

```bash
# 1. SDK ベース（.ai-dlc/tools, schemas 等）を対象リポジトリへコピー（src/ は一切変更されない）
npm run aidlc:install -- --target ../your-ng12-device-gui --dry-run
npm run aidlc:install -- --target ../your-ng12-device-gui

# 2. Angular 12 専用設定・Dual-Node ラッパー・AGENTS.md を適用
KIT=docs/angular12-device-gui/kit
TARGET=../your-ng12-device-gui

cp "$KIT/configs/AGENTS.md" "$TARGET/AGENTS.md"
mkdir -p "$TARGET/scripts"
cp "$KIT/configs/dual-node-ng.sh" "$TARGET/scripts/dual-node-ng.sh"
chmod +x "$TARGET/scripts/dual-node-ng.sh"

cp "$KIT/configs/aidlc.config.ng12.yaml" "$TARGET/.ai-dlc/config/aidlc.config.yaml"
cp "$KIT/configs/boundary-policy.ng12.yaml" "$TARGET/.ai-dlc/config/boundary-policy.yaml"

# 3. 使用する AI ハーネス向けに Angular 12 専用 Skills (ng12-00 〜 ng12-05) を配置
mkdir -p "$TARGET/.github/skills" "$TARGET/.claude/skills"
cp -R "$KIT/skills/"ng12-* "$TARGET/.github/skills/"
cp -R "$KIT/skills/"ng12-* "$TARGET/.claude/skills/"

# 4. 参照ドキュメント初期雛形の配置（その後 Phase 1 で実コードに合わせて更新する）
cp "$KIT/inputs-example/references/existing-architecture.ng12.md" "$TARGET/.ai-dlc/references/existing-architecture.md"
cp "$KIT/inputs-example/references/reusable-catalog.ng12.md" "$TARGET/.ai-dlc/references/reusable-catalog.md"
cp "$KIT/inputs-example/references/device-control-constraints.md" "$TARGET/.ai-dlc/references/device-control-constraints.md"
cp "$KIT/inputs-example/references/coding-and-test-conventions.ng12.md" "$TARGET/.ai-dlc/references/coding-and-test-conventions.md"
```

> **注意**: `aidlc:install` が対象リポジトリのルート `package.json` に Node 22+ 向けの `devDependencies` を追記した場合、Angular 12 側で `npm ci`（Node 14/16）を回す構成では `git checkout -- package.json` でルート `package.json` の依存追加だけ戻し、ハーネスツール実行は Node 22/24 環境の `.ai-dlc/tools/`（または親ワークスペース）から行うと既存の `package-lock.json` を完全に無傷のまま維持できる。

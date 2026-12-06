# Adoption guide

## 1. Install into your repository

The installer (`aidlc:install`) and the read-only environment inspector (`aidlc:env`) are the only
harness commands that run on the host: they execute no project code, and `aidlc:install` is how the
sandbox gets into your repository. Install the SDK's own dependencies without running their install scripts:

```bash
git clone https://github.com/sun-flat-yamada/ai-dlc-sdk-angular.git
cd ai-dlc-sdk-angular && npm ci --ignore-scripts
npm run aidlc:install -- --target ../your-panel-app --dry-run
npm run aidlc:install -- --target ../your-panel-app          # add --with-sample to copy the sample inputs
cd ../your-panel-app && npm run sandbox -- up                # builds the sandbox and syncs dependencies inside it
```

The installer copies the sandbox (`.devcontainer/`, `scripts/sandbox.ts`) together with the harness,
never overwrites existing files without `--force` and never touches `src/`. On the first `sandbox -- up`
after `aidlc:install` adds harness devDependencies to `package.json`, the sandbox automatically syncs
`package-lock.json` via `npm install` if `npm ci` detects a lockfile mismatch (commit the updated
`package-lock.json` afterwards so subsequent runs use strict `npm ci`). From here on every command
runs in the target's sandbox: `npm run sandbox -- shell`, or **Reopen in Container** in VS Code.
If your project needs extra hosts (private npm registry, internal APIs) add them to
`.devcontainer/allowed-domains.txt` — see [sandbox.md](sandbox.md).

## 2. Describe your code base (once)

1. **`boundary-policy.yaml`** — classify your folders. Start strict: shared/core code `immutable`,
   route and provider files `extensible`, only the feature folders of the pilot `rebuildable`.
   Run `npm run aidlc:guard -- --snapshot` and edit a few files to see the classification.
2. **`.ai-dlc/references/`** — replace the sample documents with your architecture, the public API of
   reusable modules (signatures + usage), device constraints and test conventions. Keep them short and
   factual: they are injected into every prompt.
3. **`aidlc.config.yaml` & `angular.json` coverage reporter** — verify the Angular project name, gate
   commands (match your `package.json`), coverage file and thresholds, Copilot CLI permissions, and QCD
   unit costs. For Angular 21+ (`@angular/build:unit-test` with Vitest), ensure `@vitest/coverage-v8` is
   installed and `"coverageReporters": ["text", "json-summary"]` is configured in `angular.json` so Gate 3
   can read `coverage/<project>/coverage-summary.json` (Karma / Jest projects fall back to text summary or
   `lcov.info`).
4. **`playwright.subsystem.config.ts`** — dev-server command (Gate 4 picks the port itself).
5. **Replacing `deletable` code** — `extensible` files are append-only, except for the parts that only
   reference `deletable` files deleted in the same change (`removeReferencesToDeleted: true` in
   `boundary-policy.yaml`, the default). When the agent deletes an old screen it may remove or rewrite
   its `import`, the array entry or top-level statement that loads or uses it (a lazy route), and the
   array entries that link to a route removed that way (a menu item with `route: '/old-path'`). Every
   other existing line must stay. The guard finds these parts with the TypeScript AST, so they must
   start and end on their own lines (one route object per line range, as Prettier formats them), and
   only relative import paths are followed (not path aliases such as `@app/...`). References it cannot
   attribute — a `routerLink` in a template, an alias import, an entry sharing a line with other code
   — are still violations: remove those yourself before the run and commit. Set the option to `false`
   to keep `extensible` files strictly append-only.

## 3. Prepare one development item

Put requirements, design HTML/CSS (with `data-ui-id`), OpenAPI (with `operationId`), `ui-bindings.yaml`,
the Excel test specification and `human-qcd.json` into `.ai-dlc/inputs/`. Iterate on
`npm run aidlc:parse-excel && npm run aidlc:validate-inputs` until it reports 0 errors and review
`binding-matrix.md` with the team.

## 4. Run (inside the sandbox)

```bash
npm run aidlc:run -- --max-iterations 3 --dry-run   # rehearsal: prompts, Gate 0/1, reports
git status                                          # must be clean for a real run
npm run aidlc:run -- --max-iterations 5
```

Review in this order: `final-quality-gate.md` → `unresolved-issues.md` (if any) → `git diff` →
`reverse-docs/` → `qcd-comparison-report.md`. The harness does not commit; you decide what to keep.

## 5. Pilot checklist

- [ ] Same requirement already developed by humans, with effort, lead time and defect records (`human-qcd.json`).
- [ ] Inputs frozen before the run (they are the controlled variable).
- [ ] Runs only in the sandbox (`npm run aidlc:sandbox-check` is OK); Copilot policy allows the documents you send.
- [ ] Record the human time spent on input preparation and review in `qcd.aiDlcHumanHours`.
- [ ] Repeat with 2-3 requirements before drawing conclusions (one run is an anecdote).

## Older Angular versions

The SDK's sample is Angular 22 and the sandbox runs Node.js 24, but the installer adapts to the Angular
the target uses (checked with Angular 12 on Node 14). `npm run aidlc:env` (also `-- --target <path>` from
the SDK, or `-- --json`) shows what a workspace needs:

```text
Angular: 12.2.17
Node.js the project needs: ^12.14.0 || ^14.15.0
  project commands run on: v14.21.3 (fits)
  harness runs on: v24.15.0 (does not fit: the project needs its own Node, e.g. PROJECT_NODE_VERSION "14")
Unit tests: karma (@angular-devkit/build-angular:karma)
Gate commands that fit:
  unit:  npx ng test --watch=false --code-coverage --browsers=ChromeHeadless
```

What the installer does from that:

| Topic | Current Angular | Older Angular (example: 12) |
| --- | --- | --- |
| Gate commands | defaults | from `angular.json`: Karma `--watch=false --code-coverage --browsers=ChromeHeadless`, Jest `--coverage`; the lint gate is turned off when there is no lint target (Angular 12+ ships without one) |
| Node.js | one: the sandbox's | two: `PROJECT_NODE_VERSION` in `devcontainer.json` puts the project's Node first on `PATH` for `npm ci`, `ng build / lint / test / serve` and for the agent's own commands; the harness, Playwright and Copilot CLI run on the sandbox's Node (`aidlc-node`) |
| Harness dependencies | devDependencies of the project | `.ai-dlc/package.json` (installed with the sandbox's Node, in its own volume); the project's `package.json` gets only the `aidlc:*` scripts, its lockfile stays untouched |
| Subsystem tests | `npx playwright test …` | `npm run aidlc:subsystem` (Playwright on the sandbox's Node, `ng serve` on the project's) |
| Coverage | `coverage-summary.json` | the same, else the text summary Karma prints, else `lcov.info` |
| Karma's browser | - | `CHROME_BIN` is the sandbox's Playwright Chromium (`aidlc-chrome`) |
| Agent | skills as written | the prompt's **Project toolchain** section names the version, the exact commands and which APIs exist; on Angular 12 it writes constructor injection, `NgModule` components, `*ngIf` and RxJS state instead of `inject()`, standalone, `@if` and signals |

Notes:

- `npm run aidlc:init-check` fails with the exact `PROJECT_NODE_VERSION` to set when the project's Node
  does not fit its Angular (on Angular 12-13, Node 17+ also fails the build with
  `ERR_OSSL_EVP_UNSUPPORTED`).
- The host launcher (`npm run sandbox`) still needs Node.js `22.22+`, `24.15+`, or `26+` on the host. If the host's default
  Node is the project's old one, start the launcher with a newer Node (nvm, volta or fnm) for that command.
- A Protractor or TSLint setup is kept as it is: the loop does not migrate the toolchain inside a feature.

### Choosing between the standard SDK and the Angular 12 device-control GUI kit

| Scenario | Recommended starting point |
| --- | --- |
| Standard Angular 12–21 repository using the default autonomous loop | Follow steps 1–4 above (`npm run aidlc:install` adapts Node, Karma/Jest, and prompts automatically). |
| Brownfield Angular 12 industrial / embedded device-control GUI needing reverse-spec, OpenAPI drafting (`x-review`), `device-model.yaml` 4-level safety checks, local simulator / HIL, and Angular 12 dedicated skills (`ng12-00`–`ng12-07`) + MCP | Also follow the [Angular 12 Device-Control GUI Guide & Kit (Japanese)](angular12-device-gui/README.md) and install the kit with `bash docs/angular12-device-gui/kit/install.sh <target> --host claude,copilot,kiro`. |

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `… must run inside the AI-DLC sandbox` | Run the command in the sandbox: `npm run sandbox -- exec <command>` or a sandbox shell. See [sandbox.md](sandbox.md). |
| `egress firewall is stale / missing` | Restart the container (`npm run sandbox -- down && npm run sandbox -- up`) and read `/run/aidlc-sandbox/firewall.log`. |
| `git credential helper bridged to the host` | VS Code forwarded your git credentials. Set `dev.containers.gitCredentialHelperConfigLocation` to `none` and rebuild, or use `npm run sandbox`. |
| `npm ci` / Copilot cannot reach a host in the sandbox | Add the host to `.devcontainer/allowed-domains.txt` (or `AIDLC_FIREWALL_EXTRA_DOMAINS`) and restart. |
| `Working tree has N uncommitted change(s)` | Commit / stash, or `--allow-dirty` (pre-existing changes then count as changes of the run). |
| Gate 1 keeps reverting the same file | The policy and the requirement conflict: allow the change explicitly (zone) or change the requirement. |
| Gate 4: `No test titled with [ID]` | The test title must contain `[<case ID>]`. |
| Gate 4: `Expectation never verified by a passing test` | Each `expectedApi` / `expectedCss` entry needs `expectApiRequests` / `expectCss`, each `expectedUi` line its own `expectUi(c, index, …)` (skill 03). |
| Gate 4: `Mutation check: the test still passes` | The assertion for that `expectedUi` line is too weak (for example `toBeVisible()` for a text). Assert the exact text, value, state or URL. Mutants that cannot affect a property (`gates.subsystem.mutation.mutants`) can be removed for your app. |
| Gate 2: `angular.json budgets` | The production bundle exceeds a budget: lazy-load the screen or drop the heavy dependency. |
| Gate 4: `Expected values were modified` | `subsystem-cases.json` was edited. Run `npm run aidlc:parse-excel`; never edit the JSON. |
| Copilot CLI asks for permissions / does nothing | Non-interactive mode denies tools without an allow rule: add `--allow-tool` rules in `copilot.args`. |
| QCD tokens marked "estimated" | The Copilot CLI version did not write `--usage-output-file`; numbers fall back to characters ÷ 4. |

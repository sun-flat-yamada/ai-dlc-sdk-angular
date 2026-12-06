[English](README.md) | [日本語](README.ja.md)

# ai-dlc-sdk-angular

[![CI](https://github.com/sun-flat-yamada/ai-dlc-sdk-angular/actions/workflows/ci.yml/badge.svg)](https://github.com/sun-flat-yamada/ai-dlc-sdk-angular/actions/workflows/ci.yml)
[![Security](https://github.com/sun-flat-yamada/ai-dlc-sdk-angular/actions/workflows/security.yml/badge.svg)](https://github.com/sun-flat-yamada/ai-dlc-sdk-angular/actions/workflows/security.yml)
[![Angular 22](https://img.shields.io/badge/Angular-22-dd0031?logo=angular)](https://angular.dev)
[![GitHub Copilot CLI](https://img.shields.io/badge/GitHub%20Copilot%20CLI-1.0-000?logo=githubcopilot)](https://docs.github.com/copilot/how-tos/copilot-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**An in-repository AI-DLC (AI-driven development life cycle) SDK for Angular GUIs of embedded device front panels.**
GitHub Copilot CLI implements a screen from requirements, an HTML/CSS design and a REST API specification,
writes and passes the unit tests, and keeps iterating — at most **N** times — until automated tests derived
from the **human-written Excel subsystem test specification** pass. Afterwards it reverse-generates design
documents along human interpretation axes and compares **QCD** (quality, cost, delivery) with the human
development of the same requirement.

```mermaid
flowchart LR
  subgraph inputs["Human inputs (.ai-dlc/inputs)"]
    R[Requirements]
    D["HTML/CSS design<br/>data-ui-id"]
    A["OpenAPI<br/>operationId"]
    B["ui-bindings.yaml<br/>UI ⇄ API ⇄ states"]
    X["Excel subsystem tests<br/>@ui-id"]
  end
  G0{{"Gate 0<br/>input consistency"}}
  subgraph loop["Self-healing loop (i = 1..N)"]
    C["GitHub Copilot CLI<br/>skills 01-04"]
    G1{{"Gate 1 boundary"}}
    G2{{"Gate 2 build + lint"}}
    G3{{"Gate 3 unit + coverage"}}
    G4{{"Gate 4 Excel-derived<br/>Playwright = final gate"}}
  end
  P["Reverse design docs (skill 05)<br/>QCD report (skill 06)"]
  inputs --> G0 --> C --> G1 --> G2 --> G3 --> G4
  G4 -- fail: structured failures --> C
  G4 -- pass or i = N --> P
```

## Why

| Problem when an AI develops embedded GUIs | What this SDK does |
| --- | --- |
| HTML/CSS and OpenAPI do not say *which button calls which API* or *what the screen does on 503* — the AI guesses | **`ui-bindings.yaml`** binds design elements (`data-ui-id`) to API operations (`operationId`), request / response mapping, screen states and error handling; **Gate 0** checks it against the HTML, OpenAPI and Excel before any AI work |
| The AI rewrites code it should only reuse | **Boundary policy** with five zones (`immutable`, `extensible` = append-only, `rebuildable`, `deletable`, `ignored`) enforced with `git diff` and automatic revert |
| "Tests pass" is decided by the AI itself | The **final gate is the human Excel specification**: every case must have a passing Playwright test that verifiably checked each of its expectations, expected values are hashed and protected, skipped tests fail the gate |
| The acceptance criteria are only checked at the very end, so the AI implements against a guess | **Test-first with the Excel specification**: the cases are an input of every development step — the change impact map traces requirement → case → file, the Playwright tests are written *before* the implementation, and unit tests name the case they cover. Gate 0 checks the cases' API notation against OpenAPI and that every screen requirement has a case |
| The agent runs arbitrary commands with your credentials | Every operation runs in the bundled **sandbox** (dev container): non-root, no-new-privileges, default-deny egress firewall, no host credentials. The harness **refuses to run outside it** |
| Unbounded agent loops | **Max N iterations** with structured failure feedback, then an unresolved-issues summary |
| AI output is hard to review | **Reverse design docs** on four human axes (reuse/delta architecture, screen & state spec, API sequences, requirement ↔ test traceability) |
| "Is it worth it?" | **QCD report**: pass-rate trend, coverage, defects, AI credits / tokens, human effort and lead time vs. the human baseline |

## Quick start

Everything runs in the bundled **sandbox** ([docs/sandbox.md](docs/sandbox.md)). The host needs only
Docker and Node.js (`22.22+`, `24.15+`, or `26+`) — no `npm ci` on the host. In VS Code, **Reopen in Container** does the same.

```bash
npm run sandbox -- up            # build + start the sandbox (firewall, npm ci, Copilot CLI, Chromium)
npm run sandbox -- shell         # a shell inside the sandbox; the commands below run there

npm run aidlc:parse-excel        # Excel -> .ai-dlc/outputs/generated-tests/subsystem-cases.json
npm run aidlc:validate-inputs    # Gate 0 + binding matrix (.ai-dlc/outputs/reports/binding-matrix.md)
npm run aidlc:init-check -- --dry-run
npm run aidlc:run -- --max-iterations 3 --dry-run   # whole pipeline without calling Copilot
```

Real run (needs a [GitHub Copilot](https://docs.github.com/copilot/how-tos/copilot-cli) subscription and a
clean git tree). Copilot CLI is already installed in the sandbox:

```bash
copilot login                    # once, inside the sandbox (or COPILOT_GITHUB_TOKEN on the host)
npm run aidlc:init-check
npm run aidlc:run -- --max-iterations 5
```

Single commands can also be run from the host: `npm run sandbox -- exec npm run aidlc:run -- --max-iterations 5`.

Results: `.ai-dlc/outputs/reports/` (final gate, unresolved issues, QCD), `.ai-dlc/outputs/reverse-docs/`,
`.ai-dlc/outputs/telemetry/run-history.json`.

> Read [SECURITY.md](SECURITY.md) before a real run: the agent runs with tool permissions. Every `aidlc:*`
> command refuses to run outside the sandbox (`sandbox.enforce: strict` in `aidlc.config.yaml`).

After CI has passed, `npm run pr:finish -- <PR number>` (on the host) approves and rebase-merges a pull
request (PR Auto-Pilot, on by default; [docs/pr-auto-merge.md](docs/pr-auto-merge.md)).

## Use it in your existing Angular repository

```bash
npm run aidlc:install -- --target ../your-panel-app --dry-run   # preview
npm run aidlc:install -- --target ../your-panel-app
```

The installer copies the harness, skills, input skeleton and the sandbox (`.devcontainer/`,
`scripts/sandbox.ts`), adds the `aidlc:*` / `sandbox` scripts and devDependencies, and never touches `src/`.
Then run `npm run sandbox -- up` in the target. Then adapt `boundary-policy.yaml` and `.ai-dlc/references/` to your code base.
See [docs/adoption-guide.md](docs/adoption-guide.md).

Older Angular (12 and later) works too. The installer reads the target's Angular version and `angular.json`
and picks gate commands that fit (Karma `--watch=false --code-coverage`, the lint gate off without a lint
target). When that Angular cannot run on the sandbox's Node.js (Angular 12 needs Node 12 or 14), the
sandbox gets a second Node.js for the project's own commands (`PROJECT_NODE_VERSION`), while the harness,
Playwright and Copilot CLI keep the sandbox's Node and their dependencies move to `.ai-dlc/package.json`.
`npm run aidlc:env` shows what a workspace needs; the prompts tell the agent which Angular APIs the
version has. Details: [docs/adoption-guide.md](docs/adoption-guide.md#older-angular-versions).

## Input design (approach B: binding definitions)

HTML/CSS describes *what is on the screen*, OpenAPI *what the device accepts*. What connects them — which
element, event, API call, state and error handling belong together — is written in one place,
`ui-bindings.yaml`, with the stable IDs of both sides (`data-ui-id` and `operationId`). The Excel cases
refer to elements with `@ui-id` as well, so requirements, design, API and tests can be traced
mechanically. Details and rationale: [docs/input-format.md](docs/input-format.md).

## Commands

| Command | Purpose |
| --- | --- |
| `npm run sandbox -- <up\|exec …\|shell\|status\|down\|rebuild>` | Start / use / remove the sandbox from the host (Docker + Node.js only) |
| `npm run aidlc:sandbox-check` | Is this process inside the sandbox (container, egress firewall, no host credentials)? |
| `npm run aidlc:init-check` | Environment check (Node, git, Copilot CLI, Angular CLI, Playwright, inputs, skills) |
| `npm run aidlc:parse-excel` | Excel subsystem tests → structured JSON + checklist |
| `npm run aidlc:check-openapi` | Standalone OpenAPI contract & `x-review` draft check (`openapi-review.md`) |
| `npm run aidlc:validate-inputs` | Gate 0: `ui-bindings.yaml` ⇄ HTML ⇄ OpenAPI ⇄ `device-model.yaml` ⇄ requirements ⇄ Excel; writes `binding-matrix.md` (`safety-matrix.md`) |
| `npm run aidlc:guard` | Boundary check against the baseline (`--revert`, `--snapshot`, `--baseline <ref>`) |
| `npm run aidlc:gate` | Gates 0-4 (`--only build,unit`, `--mutation`, `--json`) |
| `npm run aidlc:run` | Full loop (`--max-iterations N`, `--dry-run`, `--skip-post`, `--allow-dirty`, `--no-revert`) |
| `npm run aidlc:reverse-doc` | Reverse design documents only |
| `npm run aidlc:qcd` | QCD comparison report (`--run-id`) |
| `npm run aidlc:schemas` | Regenerate the JSON Schema of `ui-bindings.yaml` |
| `npm run aidlc:install` | Install the SDK into another Angular repository |
| `npm run aidlc:env` | Angular / TypeScript / Node.js versions the workspace needs, its test runner, the gate commands that fit and the Angular APIs it has |
| `npm run pr:mode` / `npm run pr:finish -- <pr>` | PR Auto-Pilot on the host: wait for CI, approve and rebase-merge a pull request ([docs/pr-auto-merge.md](docs/pr-auto-merge.md)) |
| `npm run gate` | Repository quality gate (sandbox check, format, typecheck, lint, unit, harness tests, secret scan, build) |

## Repository layout

```text
.devcontainer/   sandbox: Dockerfile, devcontainer.json, egress firewall, allow-list
.ai-dlc/
  config/        aidlc.config.yaml, boundary-policy.yaml, schemas/
  inputs/        requirements/ ui-design/ api-specs/ device-model/ ui-bindings/ subsystem-tests/ human-baseline/  (sample: REQ-NET)
  references/    existing-architecture, reusable-catalog, panel-hardware-constraints, coding-and-test-conventions
  tools/         orchestrator, copilot-cli-adapter, boundary-guard, excel-to-test-ast, check-openapi, validate-inputs,
                 gate-runner, qcd-calculator, subsystem-kit, install, tests/
  outputs/       generated-tests/ reverse-docs/ telemetry/ reports/   (generated, git-ignored)
.github/skills/  01-context-and-boundary … 06-qcd-benchmark (Agent Skills for Copilot CLI)
src/             sample "existing" Angular 22 front-panel app (800×480, zoneless, signals)
scripts/         sandbox.ts (host launcher of the sandbox), pr-autopilot.ts (PR Auto-Pilot), scan-secrets.ts
docs/            sandbox, pr-auto-merge, architecture, input format, adoption guide, angular12-device-gui/
```

## Documentation

- [Sandbox](docs/sandbox.md) — the isolated environment every command runs in, and how it is enforced
- [Merging pull requests](docs/pr-auto-merge.md) — PR Auto-Pilot: CI check, approval and rebase merge
- [Architecture](docs/architecture.md) — loop, gates, telemetry, safety model
- [Input format](docs/input-format.md) — why and how to bind HTML/CSS to the REST API (`ui-bindings.yaml`, Excel notation)
- [Adoption guide](docs/adoption-guide.md) — install into an existing repository, tune the boundary policy, run a pilot
- [Angular 12 device-control GUI guide & kit](docs/angular12-device-gui/README.md) — end-to-end brownfield workflow, human inputs, skills, prompts and templates for Angular 12 dashboard GUIs (Japanese)
- [Original specification](specs/2026-11-18_scaffolding-ai-dlc-sdk-angular/spec.md) (Japanese)

## Status

`0.1.0` — the harness, skills, input validation and dry-run pipeline are tested in CI. Gates 0-4 were also
verified end to end against a reference implementation of the sample screen (not committed, because the
sample code base must stay in its "before" state): build, lint, 37 unit tests at 99 % line coverage and 8/8
Excel-derived Playwright cases passed, and wrong texts, skipped tests and append-only violations were
rejected. Real Copilot CLI runs depend on your Copilot plan and environment; please report results and issues.

## License

[MIT](LICENSE)

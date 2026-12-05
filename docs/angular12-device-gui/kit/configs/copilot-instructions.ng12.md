# GitHub Copilot instructions (Angular 12 Device-Control GUI)

Follow the root `AGENTS.md` (installed from `.ai-dlc/ng12-kit/AGENTS.ng12.md`) in full.

Key reminders for this Angular 12 workspace:

- **Angular 12 / NgModule / RxJS only**: Do NOT use standalone components, Signals (`signal`, `computed`, `effect`), `@if`/`@for`, `inject()`, `DestroyRef`, `takeUntilDestroyed`, or Vitest. Use `NgModule`, `ChangeDetectionStrategy.OnPush`, `*ngIf`/`*ngFor`, constructor DI, `takeUntil(this.destroy$)`, and Karma + Jasmine.
- **Inputs are the source of truth**: Read `.ai-dlc/inputs/` (requirements, HTML/CSS design with `data-ui-id`, OpenAPI, `device-model.yaml`, `ui-bindings.yaml`, Excel subsystem cases) and `.ai-dlc/references/` before editing code.
- **Safety invariants**: Normal commands use `exhaustMap` + `device.stale` lockout + confirmation modal when `confirm: required`. Emergency stop (`priority: emergency`) bypasses `exhaustMap`, `disabled`, `stale`, and confirmation dialogs, and stays above modal backdrops (`z-index`).
- **Boundaries & commands**: Obey `.ai-dlc/config/boundary-policy.yaml`. Run Angular CLI via `bash scripts/dual-node-ng.sh` (Node 14) or the sandbox toolchain configured by `aidlc:install`.

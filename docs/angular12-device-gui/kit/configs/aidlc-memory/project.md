# Project Memory Rules — Angular 12 Device Control GUI (`aidlc/spaces/default/memory/project.md`)

Copy this file to `aidlc/spaces/default/memory/project.md` when orchestrating with `awslabs/aidlc-workflows`.

## Mandated

- ALWAYS keep the application strictly compatible with Angular 12 (`@angular/core` ~12.2.x), NgModules (`@NgModule` + `RouterModule.forChild` + `loadChildren`), constructor dependency injection, `ChangeDetectionStrategy.OnPush`, `*ngIf` / `*ngFor` (with `trackBy`), RxJS (`BehaviorSubject`, `Subject`, `combineLatest`, `exhaustMap`, `switchMap`, `takeUntil`) + `async` pipe, and untyped `ReactiveFormsModule` (`FormBuilder`, `FormGroup`, `getRawValue()`).
- ALWAYS run Angular CLI commands (`build`, `lint`, `test`, `serve`) via `bash scripts/dual-node-ng.sh ...` so Angular 12 executes on Node 14/16 without OpenSSL 3 errors.
- ALWAYS query the local Graphify AST graph (`graphify-mcp` or `graphify explain` / `graphify affected`) before broad `grep` or full-file reads when investigating existing services, components, or blast radius, and run `graphify update .` after TypeScript edits.
- ALWAYS treat `.ai-dlc/inputs/` (`requirements/`, `ui-design/` with `data-ui-id`, `api-specs/` with `operationId`, `ui-bindings/ui-bindings.yaml`, and `subsystem-tests/*.xlsx`) as the single source of truth, and require `npm run aidlc:validate-inputs` (Gate 0) to pass with 0 errors before Construction code generation.
- ALWAYS prevent duplicate device-control REST requests with `exhaustMap` (or state lock), protect dirty user form inputs from background polling overwrites, return screen state to `idle` in `finalize`, and clean up all polling timers in `ngOnDestroy`.
- ALWAYS obey `.ai-dlc/config/boundary-policy.yaml` (`immutable`, `extensible`, `rebuildable`, `deletable`, `ignored`) and insert new lazy routes in `app-routing.module.ts` immediately BEFORE the wildcard `{ path: '**', ... }` route.

## Forbidden

- NEVER use Angular 14–22 features (`standalone`, `signal`, `computed`, `effect`, `input()`, `output()`, `model()`, `inject()`, `takeUntilDestroyed()`, `@if`, `@for`, `@switch`, `@defer`, `loadComponent`, or Typed `FormGroup<T>`).
- NEVER call `get_best_practices`, `onpush_zoneless_migration`, or `ai_tutor` on the Angular CLI MCP server (they emit Angular 22 rules incompatible with Angular 12).
- NEVER modify `.ai-dlc/inputs/**`, `subsystem-cases.json`, or `immutable` zone files, and NEVER use `xit`, `fit`, `test.skip`, `test.only`, `waitForTimeout`, or `{ force: true }` in tests.

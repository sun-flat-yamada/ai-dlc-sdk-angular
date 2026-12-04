# Construction Phase Memory Rules (`aidlc/spaces/default/memory/phases/construction.md`)

Copy this file to `aidlc/spaces/default/memory/phases/construction.md` when orchestrating with `awslabs/aidlc-workflows`.

## Mandated

- ALWAYS execute test-first during Construction: generate Playwright subsystem tests from `subsystem-cases.json` (Skill `ng12-03-excel-subsystem-gate`) BEFORE implementing Angular 12 feature components and services (Skill `ng12-02-dashboard-action-impl`).
- ALWAYS include covered Excel case IDs (`ST-*`) in Karma/Jasmine `it(...)` test descriptions and end any `fakeAsync` test that starts periodic polling with `fixture.destroy(); discardPeriodicTasks();`.
- ALWAYS verify every Unit with `npm run aidlc:gate` (Gate 0 inputs → Gate 1 boundary → Gate 2 Angular 12 production build & lint → Gate 3 Karma coverage summary → Gate 4 Playwright subsystem tests + browser mutation check).

## Forbidden

- NEVER weaken an expectation in Playwright or Jasmine tests to make a failing gate pass; fix the Angular 12 implementation or selector timing instead (Skill `ng12-04-self-healing-fix`).

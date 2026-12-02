---
name: 03-excel-subsystem-gate
description: Turn the human-written Excel subsystem test specification (converted to subsystem-cases.json) into Playwright tests that drive the implementation (test-first) and form the AI-DLC final quality gate. Use before the screens are implemented, and whenever a subsystem case has no test.
---

# 03 — Excel subsystem tests as the final quality gate

## Role

Write one automated Playwright test per Excel case **before the screens are implemented** (test-first).
The cases are the acceptance criteria written by humans; your tests must check exactly what they say —
no more lenient, no stricter. The implementation step (skill 02) then works until these tests pass, and
the harness runs them again as the final quality gate (Gate 4).

Write the tests from the cases, `ui-bindings.yaml` (routes, ui-ids) and the change impact map only — not from
the implementation. A test that fails because the screen does not exist yet is expected at this point.

## Inputs

- `.ai-dlc/outputs/generated-tests/subsystem-cases.json` (from `npm run aidlc:parse-excel`; **read-only**)
  and the readable list `subsystem-cases.md`.
- `.ai-dlc/inputs/ui-bindings/ui-bindings.yaml` — `@ui-id` in the cases are its element IDs; `route:` gives the URL.
- `.ai-dlc/tools/subsystem-kit.ts` — the only helpers you need.

Each case has: `id`, `title`, `preconditions`, `initialDeviceState`, `mockApi` (responses to serve),
`steps`, `expectedUi` (free text with `@ui-id`), `expectedCss`, `expectedApi`, `uiRefs`.

## Write

`.ai-dlc/outputs/generated-tests/subsystem/<feature>.spec.ts`:

```ts
import { expect, expectApiRequests, expectCss, expectNoRequest, expectUi, loadCase, mockDeviceApi, test, ui } from '../../../tools/subsystem-kit';

test.describe('ネットワーク設定', () => {
  const c = loadCase('ST-NET-003');
  test(`[${c.id}] ${c.title}`, async ({ page }) => {
    const api = await mockDeviceApi(page, c);           // serves c.mockApi, records requests
    await page.goto('/settings/network');                // step 1 (route from ui-bindings.yaml)
    await ui(page, 'ip-address').fill('192.168.0.20');   // step 2
    await ui(page, 'save-button').click();               // step 3
    await expectUi(c, 0, () => expect(ui(page, 'status-message')).toHaveText('保存しました')); // expectedUi[0]
    await expectCss(page, c);                            // expectedCss
    await expectApiRequests(api, c);                     // expectedApi
  });
});
```

Rules:

1. Title starts with `[<case ID>]`. One case → at least one test; a test may cover only one case.
2. Steps in order, one statement (or a small group) per step. Elements only via `ui(page, '<ui-id>')`.
3. Literal values in steps (text to type, URL) come from the case text. Expected values come from the case:
   use `expectApiRequests` / `expectCss` for the structured columns and translate each `expectedUi` line
   into an assertion (`toHaveText`, `toContainText`, `toBeDisabled`, `toBeVisible`, `toHaveURL`, ...)
   wrapped in `await expectUi(c, <line index>, () => …)` — one call per line.
   A line such as "PUT ... は送信されない" becomes `await expectNoRequest(api, 'PUT', '/api/v1/...')`
   (it watches for a while, because requests are recorded asynchronously — always `await` it).
4. Never `test.skip`, `test.fixme`, `test.only`, `waitForTimeout`, or `force: true` clicks.
   Import `test` and every helper from the subsystem kit, load cases with `loadCase('<literal ID>')`,
   and call the kit assertions (`expectApiRequests`, `expectCss`, `expectUi`, `expectNoRequest`) with
   `await`, directly in the test body or in a `test.step` — never behind `if`, `?:`, `&&`, a loop, a
   `catch` or a helper function. Each `expectUi` callback must contain a real assertion.
5. If a case cannot be automated as written, still write the test with the closest faithful assertion
   and explain why in a comment. Never weaken or delete an expectation.

## Run

```bash
npx playwright test --config .ai-dlc/tools/playwright.subsystem.config.ts
```

When the prompt's **Project toolchain** section names another subsystem command (an older Angular on its
own Node.js: `npm run aidlc:subsystem`), use that one.

Before the implementation exists, only check that every case is collected (add `--list`); run them for
real at the end of skill 02.

The harness (Gate 4) passes only when **every** case ID has a passing test, no test is skipped,
`subsystem-cases.json` still matches the Excel snapshot **and every expectation of every case was
verified**, checked three ways:

- **Structure (AST)** before the tests run: rule 4 above, plus one `expectApiRequests` / `expectCss` per
  case that has those columns and one `expectUi(c, i, …)` with an assertion for every `expectedUi` line.
- **Run-time records**: the kit records each expectation it verified in a passing test; a missing
  record fails the gate. Tests must not touch test annotations.
- **Mutation check**, once per run — the first time all cases pass: the tests run again against
  mutants of the app (texts and input values changed, disabled / checked state broken, URL changes
  blocked, a forbidden request pretended). Every `expectedUi` line must fail under at least one mutant.
  An assertion such as `toBeVisible()` for "shows 保存しました" survives and fails the gate: assert the
  exact text, value, state or URL the line describes.

## When a test fails

Decide whether the implementation or the test is wrong (skill 04). The expectation is right by
definition; only selectors / timing in the test may be fixed.

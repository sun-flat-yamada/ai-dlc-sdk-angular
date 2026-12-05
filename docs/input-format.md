# Input format: binding the HTML/CSS design to the REST API

## Principle

An AI implements reliably when every kind of information has **exactly one owner** and the owners are
connected by **stable IDs** instead of prose.

| Information | Owner | Stable ID |
| --- | --- | --- |
| Why / what (requirements) | `requirements/*.md` | `REQ-xxx-nnn` |
| Structure and look | `ui-design/*.html` + `*.css` | `data-ui-id="<ui-id>"` |
| External contract | `api-specs/*.openapi.yaml` | `operationId` |
| **UI ⇄ API ⇄ state** | **`ui-bindings/ui-bindings.yaml`** | references both IDs |
| Device state & safety (optional) | `device-model/device-model.yaml` | `SAF-nnn`, `operationId` |
| Acceptance | `subsystem-tests/*.xlsx` | case ID, `@ui-id` |

HTML/CSS and OpenAPI alone leave the binding, the state transitions and the error behaviour implicit; the
model fills the gap by guessing. The binding file makes them explicit and machine-checkable (Gate 0).

### Background

- Spec-driven development (GitHub Spec Kit) moves the source of truth from chat to versioned spec artifacts
  that the agent executes against.
- Arazzo 1.1 (OpenAPI Initiative, May 2026) standardizes *API-call sequences* and can reference AsyncAPI,
  but it has no notion of UI elements — the UI binding still needs its own artifact.
- Making states and transitions explicit before code (statecharts / SCXML) improves the state consistency
  of LLM-generated code (arXiv:2510.24019), which is why `states` / `transition` are first-class here.

## `ui-bindings.yaml`

JSON Schema: [`.ai-dlc/config/schemas/ui-bindings.schema.json`](../.ai-dlc/config/schemas/ui-bindings.schema.json)
(VS Code validates and completes it with the YAML extension; see `.vscode/settings.json`).

```yaml
version: 1
apiSpecs: [device-api.openapi.yaml]
screens:
  network-settings:                    # screen id
    title: ネットワーク設定
    route: /settings/network
    requirements: [REQ-NET-001, ...]
    design: network-settings.html      # in inputs/ui-design/
    states: [loading, editing, saving, saved, error]
    initial: loading
    onEnter: { call: getIpv4Settings, success: { transition: editing }, errors: { default: { transition: error } } }
    static: [network-settings-page]    # decorative data-ui-ids
    elements:
      ip-address:
        kind: input                    # button | toggle | input | select | indicator | text | list | container
        bind: body.address             # form field -> form.address
        validate: ipv4
        enabledWhen: "state == 'editing' && !form.dhcp"
      link-led:
        kind: indicator
        source: { call: getNetworkLink, poll: 5s, path: $.link }
        map: { up: led--on, down: led--off }      # value -> CSS class
      save-button:
        kind: button
        enabledWhen: "state == 'editing' && form.valid && device.isOperable"
        on:
          press:
            call: putIpv4Settings
            request: { address: form.address, ... }
            transition: saving
            success: { transition: saved, show: message.saved, feedback: accept }
            errors:                                 # keys = ApiError.kind (+ default)
              validation: { transition: editing, show: fieldErrors, feedback: error }
              busy:       { transition: editing, show: message.busy, feedback: error }
              default:    { transition: editing, show: message.failed }
```

Expression vocabulary (for the implementer, not evaluated by the harness): `state`, `form.<field>`,
`form.valid`, `form.<field>.invalid`, `device.isOperable`, `device.state`, `device.stale`, `confirming`,
`response.<path>`.

### What Gate 0 checks

| Check | Level |
| --- | --- |
| Schema (kinds, kebab-case IDs, events, error kinds, poll format, JSONPath form) | error |
| Every bound element exists as `data-ui-id` in the design; every `data-ui-id` is bound or `static`; no duplicates; IDs unique across screens | error |
| `initial` / every `transition` is a declared state | error |
| `call` exists as `operationId`; `request` keys exist in the request schema; `source.path` exists in the response schema | error |
| Open `x-review` markers in OpenAPI specs (use `npm run aidlc:check-openapi` to list and resolve them) | error |
| Required request properties not mapped; error outcomes without a matching OpenAPI response; OpenAPI error responses without an outcome | warning |
| Operation not bound anywhere (mark shared ones with `x-ui-binding: shared`) | warning |
| Requirement IDs not found in `requirements/` | warning |
| Device model 4-level checks (when `device-model/device-model.yaml` exists): model integrity, OpenAPI state `enum` & mutating operations, `ui-bindings.yaml` interlocks / `!device.stale` / lockout / `confirm: required` (including `confirms` button TOCTOU guard) / emergency bypass, and `SAF-*` Excel coverage; writes `safety-matrix.md` | error / warning |
| Excel `@ui-id` references that do not exist | error |
| Excel API responses / expected requests that match no OpenAPI operation (under the `servers` base path); expected request properties missing from the request schema | error |
| Excel API response status not declared for the operation | warning |
| Excel case without a requirement ID; requirement ID of a case not found in `requirements/`; screen requirement (`requirements:` in `ui-bindings.yaml`) not verified by any case | warning |

## Design HTML

- A static mock per screen. Put `data-ui-id` on every element the implementation must reproduce.
- Use the design tokens (`var(--panel-*)`) in the CSS; mark values that tests assert, e.g. `/* (test) */`.
- Placeholder values are fine; texts (labels, messages) are copied verbatim by the implementation.

## OpenAPI

- An `operationId` on every operation, JSON request / response schemas, and every error response the device
  really returns (400 with `fieldErrors`, 409 with `code`, 503 busy, 404).
- When drafting an OpenAPI file from legacy materials, mark unconfirmed items with `x-review` (and trace
  provenance with `x-draft-source`). Run `npm run aidlc:check-openapi` to generate
  `.ai-dlc/outputs/reports/openapi-review.md` sorted by `safety: true` first; Gate 0 blocks until every
  `x-review` marker is resolved and removed.

## Device model (optional)

- For industrial / embedded device-control GUIs, add `.ai-dlc/inputs/device-model/device-model.yaml` to
  declare device states, transitions, `staleAfter`, command `allowedIn` / `confirm` / `priority: emergency`,
  `SAF-*` safety rules, and HTTP + error `code` mappings.
- Gate 0 runs 4-level safety checks, writes `.ai-dlc/outputs/reports/safety-matrix.md`, and injects both
  into agent prompts. See [Angular 12 device-control GUI guide §3.3b](angular12-device-gui/02-human-inputs-and-contracts.md)
  and [kit/inputs-example/device-model/device-model.yaml](angular12-device-gui/kit/inputs-example/device-model/device-model.yaml)
  for a complete example.

## Excel subsystem tests

| Column (EN / JA) | Notation |
| --- | --- |
| Test ID / テストID | Unique, e.g. `ST-NET-003` |
| Category / 大項目 | May be left blank below the first row of a group |
| Steps / 操作手順 | Numbered lines; refer to elements as `@ui-id` |
| API responses / API応答(モック) | `GET /api/v1/x -> 200 {json}` per line, in call order |
| Expected UI / 期待画面表示 | Free text with `@ui-id` |
| Expected CSS / 期待CSS状態 | `@ui-id { property: computed-value }` |
| Expected API request / 期待APIリクエスト | `PUT /api/v1/x {json subset}` |
| Requirement ID / 要件ID | Requirement IDs this case verifies, comma- or line-separated (`REQ-NET-006`) |
| Notes / 備考 | Free text. Without a requirement ID column, `REQ-…` IDs written here are used instead |

The cases are used during development, not only as the final gate: skill 01 traces requirement → case →
file in the change impact map, skill 03 writes the Playwright tests before skill 02 implements, and the
unit tests name the case IDs they cover.

Other header names can be added in `aidlc.config.yaml` → `excel.headerAliases`.

## Alternatives considered

| Option | Verdict |
| --- | --- |
| A. HTML/CSS + OpenAPI + a Markdown screen specification | Easy to write, but not machine-checkable; the AI still interprets prose. |
| **B. Binding file with stable IDs (adopted)** | Small learning cost; Gate 0, binding matrix, traceability and deterministic test selectors come for free. |
| C. OpenAPI + Arazzo + AsyncAPI + SCXML / XState + HTML | Standards-based but four formats, and the UI binding is still missing. Can be layered on later (`source` → AsyncAPI channel, `states` → SCXML export). |

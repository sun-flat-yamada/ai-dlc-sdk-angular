import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';
import { parseWorkbook } from '../excel-to-test-ast.js';
import { AidlcPaths, resolvePaths } from '../lib/config.js';
import { gateRequires, gateStates, validateDeviceModel } from '../lib/device-model.js';
import {
  checkOpenApiDraft,
  renderOpenApiReviewMarkdown,
  reviewMarks,
} from '../lib/openapi-draft.js';
import { SubsystemCase, hashCases } from '../lib/subsystem-cases.js';
import { buildSampleWorkbook } from '../samples/generate-sample-excel.js';
import { uiBindingsJsonSchema } from '../write-schemas.js';
import {
  extractUiIds,
  findOperationForRequest,
  inputsGate,
  loadOperations,
  openApiPathMatches,
  renderBindingMatrix,
  serverBasePath,
  schemaHasPath,
  validateInputs,
} from '../validate-inputs.js';
import { REPO_ROOT, copyHarness, tempRepo } from './helpers.js';

describe('validateInputs', () => {
  let cleanup = () => {};
  afterEach(() => cleanup());

  const setup = () => {
    const repo = tempRepo();
    cleanup = repo.cleanup;
    copyHarness(repo.dir);
    return resolvePaths(repo.dir);
  };
  const edit = (file: string, from: string | RegExp, to: string) => {
    const text = readFileSync(file, 'utf8');
    const next = text.replace(from, to);
    expect(next).not.toBe(text);
    writeFileSync(file, next, 'utf8');
  };

  it('accepts the sample inputs without errors (warns only when subsystem-cases.json is absent)', () => {
    const { findings, bindings, operations } = validateInputs(resolvePaths(REPO_ROOT));
    expect(findings.filter((f) => f.level === 'error')).toEqual([]);
    const nonExcelWarnings = findings.filter(
      (f) => !f.message.includes('subsystem-cases.json not found'),
    );
    expect(nonExcelWarnings).toEqual([]);
    const matrix = renderBindingMatrix(bindings!, operations);
    expect(matrix).toContain('`save-button`');
    expect(matrix).toContain('PUT /network/ipv4');
  });

  it('warns when Excel workbooks exist without subsystem-cases.json or are newer than it (issue #44)', () => {
    const paths = setup();
    const missingWarnings = validateInputs(paths)
      .findings.filter((f) => f.level === 'warning')
      .map((f) => f.message);
    expect(missingWarnings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/subsystem-cases\.json not found for ST-NET-network-settings\.xlsx/),
      ]),
    );
    mkdirSync(path.dirname(paths.subsystemCases), { recursive: true });
    writeFileSync(
      paths.subsystemCases,
      JSON.stringify({
        schemaVersion: 1,
        generatedAt: '2020-01-01T00:00:00.000Z',
        sources: [],
        casesSha256: '',
        cases: [],
        warnings: [],
      }),
      'utf8',
    );
    const xlsxPath = path.join(paths.inputs.subsystemTests, 'ST-NET-network-settings.xlsx');
    const future = new Date(Date.now() + 60_000);
    utimesSync(xlsxPath, future, future);
    const staleWarnings = validateInputs(paths)
      .findings.filter((f) => f.level === 'warning')
      .map((f) => f.message);
    expect(staleWarnings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/subsystem-cases\.json is older than ST-NET-network-settings\.xlsx/),
      ]),
    );
  });

  it('detects unknown operations, request fields, states and response paths', () => {
    const paths = setup();
    const file = path.join(paths.inputs.uiBindings, 'ui-bindings.yaml');
    edit(file, 'call: putIpv4Settings', 'call: putIpv4Setting');
    edit(file, 'subnetMask: form.subnetMask', 'subnetMsk: form.subnetMask');
    edit(file, 'success: { transition: saved,', 'success: { transition: done,');
    edit(
      file,
      'path: $.link }\n        map: { up: led--on',
      'path: $.lnk }\n        map: { up: led--on',
    );
    const messages = validateInputs(paths)
      .findings.filter((f) => f.level === 'error')
      .map((f) => f.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/operationId "putIpv4Setting" not found/),
        expect.stringMatching(/transition "done" is not in states/),
        expect.stringMatching(/\$\.lnk is not in the getNetworkLink response schema/),
      ]),
    );
  });

  it('detects request properties missing from the OpenAPI schema', () => {
    const paths = setup();
    edit(
      path.join(paths.inputs.uiBindings, 'ui-bindings.yaml'),
      'dhcp: form.dhcp',
      'dhcpFlag: form.dhcp',
    );
    const findings = validateInputs(paths).findings;
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'error',
          message: expect.stringMatching(/"dhcpFlag" is not a property/),
        }),
      ]),
    );
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 'warning',
          message: expect.stringMatching(/required request property "dhcp"/),
        }),
      ]),
    );
  });

  it('detects HTML / binding mismatches in both directions', () => {
    const paths = setup();
    edit(
      path.join(paths.inputs.uiDesign, 'network-settings.html'),
      'data-ui-id="gateway-error"',
      'data-ui-id="gw-error"',
    );
    const errors = validateInputs(paths)
      .findings.filter((f) => f.level === 'error')
      .map((f) => f.message);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/data-ui-id="gw-error" is neither bound/),
        expect.stringMatching(/no data-ui-id="gateway-error"/),
      ]),
    );
  });

  const writeCases = async (paths: AidlcPaths, change: (cases: SubsystemCase[]) => void) => {
    const cases = parseWorkbook(await buildSampleWorkbook()).cases;
    change(cases);
    mkdirSync(path.dirname(paths.subsystemCases), { recursive: true });
    writeFileSync(
      paths.subsystemCases,
      JSON.stringify({
        schemaVersion: 1,
        generatedAt: '2026-11-01T00:00:00.000Z',
        sources: [],
        casesSha256: hashCases(cases),
        cases,
        warnings: [],
      }),
      'utf8',
    );
  };
  const byId = (cases: SubsystemCase[], id: string) => cases.find((c) => c.id === id)!;

  it('accepts the sample Excel cases without errors or warnings', async () => {
    const paths = setup();
    await writeCases(paths, () => {});
    expect(validateInputs(paths).findings).toEqual([]);
  });

  it('checks the API notation of Excel cases against OpenAPI', async () => {
    const paths = setup();
    await writeCases(paths, (cases) => {
      const c = byId(cases, 'ST-NET-003');
      c.mockApi.push({ method: 'GET', path: '/api/v1/network/ipv6', status: 200, raw: 'x' });
      c.mockApi.push({ method: 'PUT', path: '/api/v1/network/ipv4', status: 418, raw: 'y' });
      c.expectedApi.push({ method: 'POST', path: '/api/v1/network/ipv4', raw: 'z' });
      c.expectedApi.push({
        method: 'PUT',
        path: '/api/v1/network/ipv4',
        body: { adress: '192.168.0.20' },
        raw: 'w',
      });
    });
    const findings = validateInputs(paths).findings.map((f) => `${f.level}: ${f.message}`);
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^error: API response "GET \/api\/v1\/network\/ipv6" matches no operation/,
        ),
        expect.stringMatching(
          /^warning: API response status 418 is not declared for putIpv4Settings/,
        ),
        expect.stringMatching(
          /^error: expected API request "POST \/api\/v1\/network\/ipv4" matches no/,
        ),
        expect.stringMatching(
          /^error: "adress" in the expected putIpv4Settings request is not a property/,
        ),
      ]),
    );
  });

  it('traces requirement IDs between requirements, ui-bindings and Excel cases', async () => {
    const paths = setup();
    await writeCases(paths, (cases) => {
      byId(cases, 'ST-NET-008').requirements = [];
      byId(cases, 'ST-NET-002').requirements = ['REQ-NET-099'];
    });
    const warnings = validateInputs(paths)
      .findings.filter((f) => f.level === 'warning')
      .map((f) => `${f.where}: ${f.message}`);
    expect(warnings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/ST-NET-008: no requirement ID/),
        expect.stringMatching(/ST-NET-002: REQ-NET-099 not found in inputs\/requirements/),
        expect.stringMatching(/REQ-NET-009 is not verified by any Excel subsystem case/),
        expect.stringMatching(/REQ-NET-004 is not verified by any Excel subsystem case/),
      ]),
    );
  });

  it('rejects schema violations with their path', () => {
    const paths = setup();
    edit(path.join(paths.inputs.uiBindings, 'ui-bindings.yaml'), 'kind: indicator', 'kind: lamp');
    const errors = validateInputs(paths).findings;
    expect(errors[0]?.where).toMatch(/elements\.link-led\.kind/);
  });
});

describe('helpers', () => {
  it('ignores ui-ids in HTML comments', () => {
    expect(
      extractUiIds('<!-- data-ui-id="x" --><b data-ui-id="a"></b><i data-ui-id=\'b\'></i>'),
    ).toEqual(['a', 'b']);
  });

  it('resolves response paths through $ref and allOf', () => {
    const doc = {
      components: {
        schemas: {
          A: {
            allOf: [{ $ref: '#/components/schemas/B' }, { properties: { c: { type: 'string' } } }],
          },
          B: { properties: { b: { properties: { d: {} } } } },
        },
      },
    };
    const schema = { $ref: '#/components/schemas/A' };
    expect(schemaHasPath(doc, schema, '$.c')).toBe(true);
    expect(schemaHasPath(doc, schema, '$.b.d')).toBe(true);
    expect(schemaHasPath(doc, schema, '$.x')).toBe(false);
    expect(schemaHasPath(doc, schema, '$')).toBe(true);
  });

  it('matches concrete requests to OpenAPI operations under the server base path', () => {
    expect(serverBasePath('/api/v1/')).toBe('/api/v1');
    expect(serverBasePath('https://device.example.invalid/api/v2')).toBe('/api/v2');
    expect(serverBasePath(undefined)).toBe('');
    expect(openApiPathMatches('/api/v1/items/{id}', '/api/v1/items/42?x=1')).toBe(true);
    expect(openApiPathMatches('/api/v1/items/{id}', '/api/v1/items/42/sub')).toBe(false);
    const { operations } = loadOperations(
      path.join(REPO_ROOT, '.ai-dlc/inputs/api-specs/device-api.openapi.yaml'),
    );
    expect(findOperationForRequest(operations, 'put', '/api/v1/network/ipv4')?.operationId).toBe(
      'putIpv4Settings',
    );
    expect(findOperationForRequest(operations, 'PUT', '/network/ipv4')).toBeUndefined();
  });

  it('keeps the committed JSON Schema in sync with the zod schema', () => {
    const committed = JSON.parse(
      readFileSync(path.join(REPO_ROOT, '.ai-dlc/config/schemas/ui-bindings.schema.json'), 'utf8'),
    );
    expect(committed).toEqual(JSON.parse(JSON.stringify(uiBindingsJsonSchema())));
  });
});

describe('OpenAPI draft review gate (x-draft-source / x-review)', () => {
  let cleanup = () => {};
  afterEach(() => cleanup());

  it('blocks Gate 0 when x-review marks remain (including empty # comment marks) and renders safety-first review markdown', () => {
    const repo = tempRepo();
    cleanup = repo.cleanup;
    copyHarness(repo.dir);
    const paths = resolvePaths(repo.dir);
    const specFile = path.join(paths.inputs.apiSpecs, 'device-api.openapi.yaml');
    const draftSpec = readFileSync(specFile, 'utf8').replace(
      '\ncomponents:\n',
      `\n  /device/emergency-stop:
    post:
      operationId: emergencyStop
      x-draft-source: "sources/command-list.md #7"
      responses:
        '202':
          description: Accepted
      x-review:
        question: "Can emergencyStop ever return 409 or 503?"
        options: ["202 only", "202 + 503"]
        safety: true
        owner: FirmwareLead
  /device/calibrate:
    post:
      operationId: calibrate_sensor
      x-draft-source: "sources/memo.txt"
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                offset: { type: number }
      responses:
        '200':
          description: OK
      x-review: # unquoted hash turns value into null!
components:
`,
    );
    writeFileSync(specFile, draftSpec, 'utf8');

    const doc = parse(draftSpec);
    const marks = reviewMarks(doc, 'device-api.openapi.yaml');
    expect(marks).toHaveLength(2);
    expect(marks.find((m) => m.safety)?.source).toBe('sources/command-list.md #7');
    expect(marks.find((m) => !m.safety)?.question).toMatch(/empty x-review/);

    const draftReport = checkOpenApiDraft([{ file: 'device-api.openapi.yaml', doc }]);
    const msgs = draftReport.findings.map((f) => `${f.level}: ${f.message}`);
    expect(msgs).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/warning:.*"calibrate_sensor" is not lowerCamelCase/),
        expect.stringMatching(/warning:.*write command declares no error response/),
        expect.stringMatching(/warning:.*numeric field "offset" has no minimum and maximum/),
        expect.stringMatching(/error:.*open x-review \[safety\]/),
      ]),
    );

    const md = renderOpenApiReviewMarkdown(marks);
    const lines = md.split('\n').filter((l) => l.startsWith('| 1 |') || l.startsWith('| 2 |'));
    expect(lines[0]).toContain('| 1 | yes |');
    expect(lines[1]).toContain('empty x-review');

    const gate = inputsGate(paths);
    expect(gate.status).toBe('fail');
    expect(existsSync(path.join(paths.outputs.reports, 'openapi-review.md'))).toBe(true);
  });
});

describe('device-model.yaml 4-level safety validator', () => {
  let cleanup = () => {};
  afterEach(() => cleanup());

  it('parses positive device.state gates and rejects negations or unrelated expressions', () => {
    expect([...(gateStates("device.state == 'idle' && !device.stale") ?? [])]).toEqual(['idle']);
    expect([
      ...(gateStates(
        "!device.stale && (device.state == 'running' || ['paused'].includes(device.state))",
      ) ?? []),
    ]).toEqual(['running', 'paused']);
    expect(gateStates("device.state != 'running'")).toBeNull();
    expect(gateStates('device.isOperable')).toBeNull();
    expect(gateRequires("!device.stale && state == 'ready'", /^!\s*device\.stale$/)).toBe(true);
    expect(gateRequires("!device.stale || state == 'ready'", /^!\s*device\.stale$/)).toBe(false);
  });

  it('enforces emergency freedom, positive state gating, press-only confirm/cancel, duplicate operationId detection, and SAF-* coverage', () => {
    const repo = tempRepo();
    cleanup = repo.cleanup;
    copyHarness(repo.dir);
    const paths = resolvePaths(repo.dir);
    mkdirSync(paths.inputs.deviceModel, { recursive: true });

    // Second spec with a duplicate operationId to test Level 2 duplicate detection
    writeFileSync(
      path.join(paths.inputs.apiSpecs, 'extra.openapi.yaml'),
      `openapi: 3.1.0
info: { title: Extra, version: 1.0.0 }
servers: [{ url: /api/v1 }]
paths:
  /dup:
    post:
      operationId: putIpv4Settings
      responses: { '200': { description: OK } }
`,
      'utf8',
    );

    writeFileSync(
      path.join(paths.inputs.deviceModel, 'device-model.yaml'),
      `version: 1
device: UNKNOWN
apiSpecs:
  - device-api.openapi.yaml
  - extra.openapi.yaml
state:
  values: [ready, busy, error]
  source: { call: getPanelStatus, path: $.state, poll: 2s }
  staleAfter: 5s
commands:
  putIpv4Settings:
    allowedIn: [ready]
    confirm: required
    safety: [SAF-001, SAF-002]
  getIpv4Settings:
    allowedIn: any
    priority: emergency
safety:
  SAF-001:
    kind: confirm
    statement: Require confirmation before applying settings
  SAF-002:
    kind: stale
    statement: Disable writes while status is stale
`,
      'utf8',
    );

    // Deliberately break confirm/cancel on ui-bindings.yaml: put confirms on `change`, put `call` on cancels,
    // and gate emergency command with enabledWhen!
    writeFileSync(
      path.join(paths.inputs.uiDesign, 'network-settings.html'),
      `<div data-ui-id="panel">
        <span data-ui-id="state-badge"></span>
        <button data-ui-id="save-btn"></button>
        <div data-ui-id="confirm-dlg">
          <button data-ui-id="ok-btn"></button>
          <button data-ui-id="cancel-btn"></button>
        </div>
        <button data-ui-id="estop-btn"></button>
      </div>`,
      'utf8',
    );
    writeFileSync(
      path.join(paths.inputs.uiBindings, 'ui-bindings.yaml'),
      `version: 1
apiSpecs: [device-api.openapi.yaml]
screens:
  net:
    title: Net
    route: /network
    design: network-settings.html
    states: [ready, saving]
    initial: ready
    static: [panel]
    elements:
      state-badge:
        kind: text
        source: { call: getPanelStatus, poll: 2s, path: $.state }
      save-btn:
        kind: button
        enabledWhen: "device.state != 'busy'"
        on:
          press:
            confirm: { dialog: confirm-dlg, message: "Apply?" }
            call: putIpv4Settings
            request:
              dhcp: "'true'"
              address: "'192.168.0.10'"
              subnetMask: "'255.255.255.0'"
              gateway: "'192.168.0.1'"
            errors:
              default: { show: toast.err }
      confirm-dlg:
        kind: container
      ok-btn:
        kind: button
        on:
          change: { confirms: save-btn }
      cancel-btn:
        kind: button
        on:
          press:
            cancels: save-btn
            call: getNetworkLink
      estop-btn:
        kind: button
        enabledWhen: "state == 'ready'"
        on:
          press:
            call: getIpv4Settings
            errors:
              default: { show: toast.err }
`,
      'utf8',
    );

    mkdirSync(path.dirname(paths.subsystemCases), { recursive: true });
    writeFileSync(
      paths.subsystemCases,
      JSON.stringify({
        schemaVersion: 1,
        generatedAt: '2026-11-01T00:00:00.000Z',
        sources: [],
        casesSha256: 'x',
        cases: [
          {
            id: 'ST-001',
            sheet: 'S',
            row: 2,
            category: 'C',
            title: 'T',
            priority: 'High',
            requirements: ['SAF-001'],
            preconditions: [],
            initialDeviceState: {},
            mockApi: [],
            steps: [],
            expectedUi: [],
            expectedCss: [],
            // Wrong prefix /wrong/network/ipv4 must NOT match /api/v1/network/ipv4
            expectedApi: [
              { method: 'PUT', path: '/wrong/network/ipv4', raw: 'PUT /wrong/network/ipv4' },
            ],
            uiRefs: [],
            notes: '',
          },
        ],
        warnings: [],
      }),
      'utf8',
    );

    const out = validateDeviceModel({
      modelFile: path.join(paths.inputs.deviceModel, 'device-model.yaml'),
      paths,
      bindings: validateInputs(paths).bindings,
      cases: JSON.parse(readFileSync(paths.subsystemCases, 'utf8')),
    });
    const errs = out.findings.filter((f) => f.level === 'error').map((f) => f.message);
    const warns = out.findings.filter((f) => f.level === 'warning').map((f) => f.message);

    expect(errs).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/unresolved template placeholder or UNKNOWN/),
        expect.stringMatching(/duplicate operationId "putIpv4Settings" across model apiSpecs/),
        expect.stringMatching(/enabledWhen must positively constrain device\.state/),
        expect.stringMatching(/SAF-002: putIpv4Settings must be disabled when telemetry is stale/),
        expect.stringMatching(/confirms: save-btn must be bound on on\.press, not on\.change/),
        expect.stringMatching(/cancel button "cancel-btn".*must not call an API operation/),
        expect.stringMatching(/getIpv4Settings is an emergency command and must never be disabled/),
        expect.stringMatching(/no subsystem test case verifies safety rule SAF-002/),
      ]),
    );
    expect(warns).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /no subsystem test case asserts expected request PUT \/api\/v1\/network\/ipv4/,
        ),
      ]),
    );
  });

  it('fails closed in gateStates on non-literal or uppercase includes elements (issue #56)', () => {
    expect(gateStates("['idle', 'RUNNING'].includes(device.state)")).toBeNull();
    expect(gateStates("['idle', ...allStates].includes(device.state)")).toBeNull();
    expect(gateStates('[].includes(device.state)')).toBeNull();
    expect(gateStates("['idle', 'paused'].includes(device.state)")).toEqual(
      new Set(['idle', 'paused']),
    );
  });

  it('catches missing operationId, OpenAPI enum drift, and missing confirms enabledWhen (issue #56)', () => {
    const tmp = tempRepo();
    cleanup = tmp.cleanup;
    const paths = resolvePaths(tmp.dir);
    mkdirSync(paths.inputs.apiSpecs, { recursive: true });
    mkdirSync(paths.inputs.deviceModel, { recursive: true });
    mkdirSync(paths.inputs.uiDesign, { recursive: true });
    mkdirSync(paths.inputs.uiBindings, { recursive: true });

    writeFileSync(
      path.join(paths.inputs.apiSpecs, 'dev.openapi.yaml'),
      `openapi: 3.1.0
info: { title: Dev, version: 1.0.0 }
servers: [{ url: /api/v1 }]
paths:
  /status:
    get:
      operationId: getStatus
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema:
                type: object
                properties:
                  runState:
                    type: string
                    enum: [stopped, running, maintenance]
  /commands/stop:
    post:
      operationId: stopRun
      responses:
        '202': { description: accepted }
  /commands/purge:
    post:
      responses:
        '202': { description: accepted }
`,
      'utf8',
    );
    writeFileSync(
      path.join(paths.inputs.deviceModel, 'device-model.yaml'),
      `version: 1
device: { name: TestDev }
apiSpecs: [dev.openapi.yaml]
state:
  values: [stopped, running]
  initial: stopped
  source: { call: getStatus, path: $.runState, poll: 2s, staleAfter: 5s }
  transitions:
    - { from: running, to: stopped, by: stopRun }
commands:
  stopRun:
    allowedIn: [running]
    confirm: required
    safety: [SAF-001]
safety:
  SAF-001:
    kind: stale
    description: Disable commands when telemetry is stale
`,
      'utf8',
    );
    writeFileSync(
      path.join(paths.inputs.uiDesign, 'dash.html'),
      `<div data-ui-id="root"><button data-ui-id="stop-btn"></button><div data-ui-id="dlg"><button data-ui-id="ok-btn"></button><button data-ui-id="cancel-btn"></button></div></div>`,
      'utf8',
    );
    writeFileSync(
      path.join(paths.inputs.uiBindings, 'ui-bindings.yaml'),
      `version: 1
apiSpecs: [dev.openapi.yaml]
screens:
  dash:
    title: Dash
    route: /dash
    design: dash.html
    states: [ready, sending]
    initial: ready
    static: [root]
    elements:
      stop-btn:
        kind: button
        enabledWhen: "!device.stale && device.state == 'running' && state == 'ready'"
        on:
          press:
            confirm: { dialog: dlg, message: "Stop?" }
            call: stopRun
            transition: sending
            errors: { default: { transition: ready } }
      dlg:
        kind: container
      ok-btn:
        kind: button
        on:
          press: { confirms: stop-btn }
      cancel-btn:
        kind: button
        on:
          press: { cancels: stop-btn }
`,
      'utf8',
    );

    const out = validateDeviceModel({
      modelFile: path.join(paths.inputs.deviceModel, 'device-model.yaml'),
      paths,
      bindings: validateInputs(paths).bindings,
    });
    const errs = out.findings.filter((f) => f.level === 'error').map((f) => f.message);
    expect(errs).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/missing operationId/),
        expect.stringMatching(
          /OpenAPI enum.*declares states \[maintenance\] missing from device-model\.yaml/,
        ),
        expect.stringMatching(
          /confirm button "ok-btn" for stopRun must positively constrain device\.state/,
        ),
        expect.stringMatching(
          /SAF-001: confirm button "ok-btn" for stopRun must require `!device\.stale`/,
        ),
      ]),
    );
  });

  it('fails closed on contradictory gateStates, resolves allOf/anyOf OpenAPI enums, and rejects call on confirms (issue #63)', () => {
    expect(gateStates("device.state == 'running' && device.state == 'idle'")).toBeNull();
    expect(
      gateStates("['running', 'paused'].includes(device.state) && device.state == 'idle'"),
    ).toBeNull();

    const tmp = tempRepo();
    cleanup = tmp.cleanup;
    const paths = resolvePaths(tmp.dir);
    mkdirSync(paths.inputs.apiSpecs, { recursive: true });
    mkdirSync(paths.inputs.deviceModel, { recursive: true });
    mkdirSync(paths.inputs.uiDesign, { recursive: true });
    mkdirSync(paths.inputs.uiBindings, { recursive: true });

    writeFileSync(
      path.join(paths.inputs.apiSpecs, 'dev.openapi.yaml'),
      `openapi: 3.1.0
info: { title: Dev, version: 1.0.0 }
servers: [{ url: /api/v1 }]
components:
  schemas:
    RunState:
      type: string
      enum: [stopped, running, fault]
paths:
  /status:
    get:
      operationId: getStatus
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema:
                type: object
                properties:
                  runState:
                    anyOf:
                      - $ref: '#/components/schemas/RunState'
                      - type: 'null'
  /commands/stop:
    post:
      operationId: stopRun
      responses:
        '202': { description: accepted }
`,
      'utf8',
    );
    writeFileSync(
      path.join(paths.inputs.deviceModel, 'device-model.yaml'),
      `version: 1
device: { name: TestDev }
apiSpecs: [dev.openapi.yaml]
state:
  values: [stopped, running]
  initial: stopped
  source: { call: getStatus, path: $.runState, poll: 2s, staleAfter: 5s }
  transitions:
    - { from: running, to: stopped, by: stopRun }
commands:
  stopRun:
    allowedIn: [running]
    confirm: required
    safety: [SAF-001]
safety:
  SAF-001:
    kind: stale
    description: Disable commands when telemetry is stale
`,
      'utf8',
    );
    writeFileSync(
      path.join(paths.inputs.uiDesign, 'dash.html'),
      `<div data-ui-id="root"><button data-ui-id="stop-btn"></button><div data-ui-id="dlg"><button data-ui-id="ok-btn"></button><button data-ui-id="cancel-btn"></button></div></div>`,
      'utf8',
    );
    writeFileSync(
      path.join(paths.inputs.uiBindings, 'ui-bindings.yaml'),
      `version: 1
apiSpecs: [dev.openapi.yaml]
screens:
  dash:
    title: Dash
    route: /dash
    design: dash.html
    states: [ready, sending]
    initial: ready
    static: [root]
    elements:
      stop-btn:
        kind: button
        enabledWhen: "!device.stale && device.state == 'running' && state == 'ready'"
        on:
          press:
            confirm: { dialog: dlg, message: "Stop?" }
            call: stopRun
            transition: sending
            errors: { default: { transition: ready } }
      dlg:
        kind: container
      ok-btn:
        kind: button
        enabledWhen: "!device.stale && device.state == 'running' && state == 'ready'"
        on:
          press:
            confirms: stop-btn
            call: stopRun
      cancel-btn:
        kind: button
        on:
          press: { cancels: stop-btn }
`,
      'utf8',
    );

    const out = validateDeviceModel({
      modelFile: path.join(paths.inputs.deviceModel, 'device-model.yaml'),
      paths,
      bindings: validateInputs(paths).bindings,
    });
    const errs = out.findings.filter((f) => f.level === 'error').map((f) => f.message);
    expect(errs).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /OpenAPI enum.*declares states \[fault\] missing from device-model\.yaml/,
        ),
        expect.stringMatching(
          /confirm button "ok-btn" \(confirms: stop-btn\) must not also call an API operation/,
        ),
      ]),
    );
  });

  it('rejects empty apiSpecs, handles multi-decl CSS, SAF-* requirement IDs, and {param} apiKey (issue #67)', async () => {
    const { parseDeviceModel } = await import('../lib/device-model.js');
    const { parseCss, parseRequirementIds } = await import('../lib/subsystem-cases.js');
    const { apiKey } = await import('../lib/reverse-doc-render.js');

    const errs: string[] = [];
    parseDeviceModel(
      {
        device: 'test-dev',
        state: { values: ['stopped', 'running'], source: { call: 'getState', path: 'state' } },
        commands: {},
      },
      'device-model.yaml',
      (_w, m) => errs.push(m),
      () => undefined,
    );
    expect(errs.some((m) => /apiSpecs/.test(m))).toBe(true);

    expect(parseCss('@btn { color: red; background-color: blue }')).toEqual([
      {
        selector: '@btn',
        property: 'color',
        value: 'red',
        raw: '@btn { color: red; background-color: blue }',
      },
      {
        selector: '@btn',
        property: 'background-color',
        value: 'blue',
        raw: '@btn { color: red; background-color: blue }',
      },
    ]);

    expect(parseRequirementIds('', 'See SAF-001 and FR-002')).toEqual(['SAF-001', 'FR-002']);
    expect(parseRequirementIds('REQ-NET-001 (保存)')).toEqual(['REQ-NET-001']);

    expect(apiKey('/api/v1/items/{id}')).toBe('items/{param}');
    expect(apiKey('/api/v1/items/${itemId}')).toBe('items/{param}');
  });
});

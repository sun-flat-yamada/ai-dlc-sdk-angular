/**
 * Gate 0 — input validation. Checks that the human inputs are consistent BEFORE any AI work:
 *
 *   ui-bindings.yaml  <->  HTML design (data-ui-id)  <->  OpenAPI (operationId, schemas, x-review)
 *                     <->  device-model.yaml (SAF-*) <->  requirements (REQ IDs)
 *                     <->  Excel cases (@ui-id, API, REQ/SAF IDs)
 *
 *   npm run aidlc:validate-inputs
 *
 * Writes .ai-dlc/outputs/reports/binding-matrix.md (and safety-matrix.md / openapi-review.md when
 * applicable).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { type AidlcPaths, findRepoRoot, loadConfig, resolvePaths } from './lib/config.js';
import { isMain, log, rel, runCli } from './lib/cli.js';
import {
  parseDeviceModel,
  renderDeviceSafetyMatrix,
  validateDeviceModel,
} from './lib/device-model.js';
import {
  type Finding,
  type OperationInfo,
  type ReviewMark,
  findOperationForRequest,
  loadOperations,
  openApiPathMatches,
  propertiesOf,
  renderOpenApiReviewMarkdown,
  requiredOf,
  reviewMarks,
  schemaHasPath,
  serverBasePath,
} from './lib/openapi-draft.js';
import { enforceSandbox } from './lib/sandbox.js';
import { REQUIREMENT_ID, type SubsystemCaseFile } from './lib/subsystem-cases.js';
import type { GateResult } from './lib/telemetry.js';
import {
  type ActionBinding,
  ERROR_KINDS,
  type UiBindings,
  referencedOperations,
  uiBindingsSchema,
} from './lib/ui-bindings.js';

export type { Finding, OperationInfo, ReviewMark };
export {
  findOperationForRequest,
  loadOperations,
  openApiPathMatches,
  referencedOperations,
  schemaHasPath,
  serverBasePath,
};

/** Extracts `data-ui-id` values from HTML (duplicates included, in document order). */
export function extractUiIds(html: string): string[] {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
  return [...withoutComments.matchAll(/data-ui-id\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]!);
}

const ERROR_CODES: Record<string, string[]> = {
  validation: ['400', '422'],
  busy: ['409', '503'],
  'not-found': ['404'],
};

const BUILTIN_ERROR_KINDS = new Set<string>([...ERROR_KINDS, 'default']);

export interface ValidationResult {
  findings: Finding[];
  bindings?: UiBindings;
  operations: Map<string, OperationInfo>;
  reviewMarks?: ReviewMark[];
  deviceMatrix?: string;
}

export function validateInputs(paths: AidlcPaths): ValidationResult {
  const findings: Finding[] = [];
  const err = (where: string, message: string) => findings.push({ level: 'error', where, message });
  const warn = (where: string, message: string) =>
    findings.push({ level: 'warning', where, message });
  const operations = new Map<string, OperationInfo>();
  const allReviewMarks: ReviewMark[] = [];

  const bindingsFile = path.join(paths.inputs.uiBindings, 'ui-bindings.yaml');
  const relB = rel(paths.root, bindingsFile);
  if (!existsSync(bindingsFile)) {
    err(relB, 'ui-bindings.yaml not found');
    return { findings, operations };
  }
  let rawBindings: unknown;
  try {
    rawBindings = parse(readFileSync(bindingsFile, 'utf8'));
  } catch (e) {
    err(relB, `failed to parse YAML: ${e instanceof Error ? e.message : String(e)}`);
    return { findings, operations };
  }
  const parsed = uiBindingsSchema.safeParse(rawBindings);
  if (!parsed.success) {
    for (const i of parsed.error.issues) err(`${relB}#${i.path.join('.')}`, i.message);
    return { findings, operations };
  }
  const bindings = parsed.data;
  const deviceModelFile = path.join(paths.inputs.deviceModel, 'device-model.yaml');
  const hasDeviceModel = existsSync(deviceModelFile);
  const errorCodes: Record<string, string[]> = { ...ERROR_CODES };
  if (hasDeviceModel) {
    try {
      const noop = () => undefined;
      const dm = parseDeviceModel(
        parse(readFileSync(deviceModelFile, 'utf8')),
        rel(paths.root, deviceModelFile),
        noop,
        noop,
      );
      if (dm) {
        const overriddenHttp = new Set<string>();
        for (const [kind, def] of dm.errors) {
          if (def.http.length) {
            errorCodes[kind] = [...def.http];
            for (const h of def.http) overriddenHttp.add(h);
          }
        }
        // Remove HTTP codes from built-in defaults if device-model.yaml reassigned them to another kind.
        for (const kind of Object.keys(ERROR_CODES)) {
          if (!dm.errors.has(kind)) {
            errorCodes[kind] = (errorCodes[kind] ?? []).filter((c) => !overriddenHttp.has(c));
          }
        }
      }
    } catch {
      // Detailed device-model errors are reported by validateDeviceModel below.
    }
  }

  // OpenAPI contracts & x-review draft check
  const docs = new Map<string, unknown>();
  for (const spec of bindings.apiSpecs) {
    const file = path.join(paths.inputs.apiSpecs, spec);
    if (!existsSync(file)) {
      err(relB, `apiSpecs: ${spec} not found in inputs/api-specs/`);
      continue;
    }
    const relSpec = rel(paths.root, file);
    let doc: unknown;
    let ops: OperationInfo[];
    try {
      ({ doc, operations: ops } = loadOperations(file));
    } catch (e) {
      err(relSpec, `failed to parse OpenAPI spec: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    for (const m of reviewMarks(doc, relSpec)) {
      allReviewMarks.push(m);
      err(
        `${m.file}#${m.where}`,
        `OpenAPI spec still has open x-review${m.safety ? ' [safety]' : ''}: ${m.question}`,
      );
    }
    for (const op of ops) {
      if (operations.has(op.operationId)) err(relSpec, `duplicate operationId "${op.operationId}"`);
      operations.set(op.operationId, op);
      docs.set(op.operationId, doc);
    }
  }

  // Requirement IDs mentioned in requirement documents.
  const reqText = existsSync(paths.inputs.requirements)
    ? readdirSync(paths.inputs.requirements)
        .filter((f) => /\.(md|ya?ml|txt)$/i.test(f))
        .map((f) => readFileSync(path.join(paths.inputs.requirements, f), 'utf8'))
        .join('\n')
    : '';

  const allUiIds = new Set<string>();
  const usedOps = new Set<string>();
  for (const [screenId, screen] of Object.entries(bindings.screens)) {
    const where = (suffix = '') => `${relB}#screens.${screenId}${suffix}`;
    const states = new Set(screen.states);
    const elementIds = new Set(Object.keys(screen.elements));
    if (!states.has(screen.initial)) err(where('.initial'), `"${screen.initial}" is not in states`);
    for (const req of screen.requirements) {
      if (!reqText.includes(req))
        warn(where('.requirements'), `${req} not found in inputs/requirements/`);
    }
    // Design HTML
    const designFile = path.join(paths.inputs.uiDesign, screen.design);
    let htmlIds: string[] = [];
    if (!existsSync(designFile)) {
      err(where('.design'), `${screen.design} not found in inputs/ui-design/`);
    } else {
      htmlIds = extractUiIds(readFileSync(designFile, 'utf8'));
      const dup = htmlIds.filter((x, i) => htmlIds.indexOf(x) !== i);
      for (const d of new Set(dup)) err(rel(paths.root, designFile), `duplicate data-ui-id="${d}"`);
      const declared = new Set([...Object.keys(screen.elements), ...screen.static]);
      for (const h of new Set(htmlIds)) {
        if (!declared.has(h))
          err(
            rel(paths.root, designFile),
            `data-ui-id="${h}" is neither bound in elements nor listed in static`,
          );
      }
      for (const e of declared) {
        if (!htmlIds.includes(e))
          err(where(`.elements.${e}`), `no data-ui-id="${e}" in ${screen.design}`);
      }
    }
    for (const e of [...Object.keys(screen.elements), ...screen.static]) {
      if (allUiIds.has(e))
        err(
          where(`.elements.${e}`),
          `ui-id "${e}" is used by more than one screen; ui-ids must be globally unique`,
        );
      allUiIds.add(e);
    }

    const checkAction = (a: ActionBinding | undefined, at: string) => {
      if (!a) return;
      for (const t of [
        a.transition,
        a.success?.transition,
        ...Object.values(a.errors ?? {}).map((o) => o.transition),
      ]) {
        if (t && !states.has(t)) err(where(at), `transition "${t}" is not in states`);
      }
      if (a.confirm) {
        if (!elementIds.has(a.confirm.dialog)) {
          err(
            where(`${at}.confirm.dialog`),
            `"${a.confirm.dialog}" is not a bound element in screens.${screenId}.elements`,
          );
        }
      }
      if (a.confirms) {
        const target = screen.elements[a.confirms];
        if (!target || !target.on?.['press']?.confirm) {
          err(
            where(`${at}.confirms`),
            `"${a.confirms}" is not an element with on.press.confirm on screen ${screenId}`,
          );
        }
      }
      if (a.cancels) {
        const target = screen.elements[a.cancels];
        if (!target || !target.on?.['press']?.confirm) {
          err(
            where(`${at}.cancels`),
            `"${a.cancels}" is not an element with on.press.confirm on screen ${screenId}`,
          );
        }
      }
      if (!hasDeviceModel) {
        for (const kind of Object.keys(a.errors ?? {})) {
          if (!BUILTIN_ERROR_KINDS.has(kind)) {
            warn(
              where(`${at}.errors.${kind}`),
              `unknown error kind "${kind}" (declare custom error kinds in inputs/device-model/device-model.yaml)`,
            );
          }
        }
      }
      if (!a.call) return;
      const op = operations.get(a.call);
      usedOps.add(a.call);
      if (!op) {
        err(where(at), `operationId "${a.call}" not found in ${bindings.apiSpecs.join(', ')}`);
        return;
      }
      const pathParams = new Set([...op.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!));
      for (const pName of Object.keys(a.params ?? {})) {
        if (!pathParams.has(pName)) {
          err(where(`${at}.params.${pName}`), `"${pName}" is not a path parameter of ${op.path}`);
        }
      }
      for (const reqParam of pathParams) {
        if (!(a.params && reqParam in a.params)) {
          warn(where(at), `path parameter "{${reqParam}}" of ${op.path} is not mapped in params`);
        }
      }
      const doc = docs.get(a.call);
      if (a.request) {
        const props = propertiesOf(doc, op.requestSchema);
        if (!op.requestSchema) err(where(`${at}.request`), `${a.call} has no JSON request body`);
        for (const k of Object.keys(a.request)) {
          if (op.requestSchema && props.size && !props.has(k))
            err(
              where(`${at}.request.${k}`),
              `"${k}" is not a property of the ${a.call} request body`,
            );
        }
        for (const r of requiredOf(doc, op.requestSchema)) {
          if (!(r in a.request))
            warn(
              where(`${at}.request`),
              `required request property "${r}" of ${a.call} is not mapped`,
            );
        }
      } else if (op.requestSchema && op.method !== 'GET') {
        warn(where(at), `${a.call} expects a request body but no request mapping is given`);
      }
      for (const kind of Object.keys(a.errors ?? {})) {
        const codes = errorCodes[kind];
        if (codes && codes.length && !codes.some((c) => op.responseCodes.includes(c))) {
          warn(
            where(`${at}.errors.${kind}`),
            `${a.call} declares no ${codes.join('/')} response in OpenAPI`,
          );
        }
      }
      for (const [kind, codes] of Object.entries(errorCodes)) {
        if (
          codes.length &&
          codes.some((c) => op.responseCodes.includes(c)) &&
          !a.errors?.[kind] &&
          !a.errors?.['default']
        ) {
          warn(
            where(at),
            `${a.call} can answer ${codes.filter((c) => op.responseCodes.includes(c)).join('/')} but no "${kind}" (or "default") error outcome is bound`,
          );
        }
      }
    };
    checkAction(screen.onEnter, '.onEnter');
    for (const [elId, el] of Object.entries(screen.elements)) {
      if (el.kind === 'indicator' && !el.source && !el.map)
        warn(where(`.elements.${elId}`), 'indicator without source / map');
      if (['button'].includes(el.kind) && !el.on)
        warn(where(`.elements.${elId}`), 'button without an "on" event');
      if (['input', 'toggle', 'select'].includes(el.kind) && !el.bind)
        warn(where(`.elements.${elId}`), `${el.kind} without "bind"`);
      if (el.source) {
        const op = operations.get(el.source.call);
        usedOps.add(el.source.call);
        if (!op)
          err(where(`.elements.${elId}.source`), `operationId "${el.source.call}" not found`);
        else {
          const has = schemaHasPath(docs.get(el.source.call), op.responseSchema, el.source.path);
          if (has === false)
            err(
              where(`.elements.${elId}.source.path`),
              `${el.source.path} is not in the ${el.source.call} response schema`,
            );
        }
      }
      for (const [event, action] of Object.entries(el.on ?? {}))
        checkAction(action, `.elements.${elId}.on.${event}`);
    }
  }

  const excelFiles = existsSync(paths.inputs.subsystemTests)
    ? readdirSync(paths.inputs.subsystemTests)
        .filter((f) => f.endsWith('.xlsx') && !f.startsWith('~$'))
        .map((f) => path.join(paths.inputs.subsystemTests, f))
    : [];

  let loadedCases: SubsystemCaseFile | undefined;
  if (existsSync(paths.subsystemCases)) {
    try {
      const parsedCases = JSON.parse(
        readFileSync(paths.subsystemCases, 'utf8'),
      ) as Partial<SubsystemCaseFile>;
      if (!parsedCases || !Array.isArray(parsedCases.cases)) {
        err(
          rel(paths.root, paths.subsystemCases),
          'invalid subsystem-cases.json: missing "cases" array',
        );
      } else {
        loadedCases = parsedCases as SubsystemCaseFile;
        const casesMtime = statSync(paths.subsystemCases).mtimeMs;
        for (const xlsx of excelFiles) {
          if (statSync(xlsx).mtimeMs > casesMtime) {
            warn(
              rel(paths.root, paths.subsystemCases),
              `subsystem-cases.json is older than ${rel(paths.root, xlsx)} — re-run "npm run aidlc:parse-excel"`,
            );
          }
        }
      }
    } catch (e) {
      err(
        rel(paths.root, paths.subsystemCases),
        `failed to parse subsystem-cases.json: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  } else if (excelFiles.length > 0) {
    warn(
      rel(paths.root, paths.subsystemCases),
      `subsystem-cases.json is missing while ${excelFiles.length} Excel workbook(s) exist — run "npm run aidlc:parse-excel" before "npm run aidlc:validate-inputs"`,
    );
  }

  // Optional device-model.yaml 4-level validation (safety rules, allowedIn, emergency stop, confirm, cases)
  let deviceMatrix: string | undefined;
  const knownSafetyIds = new Set<string>();
  if (hasDeviceModel) {
    const deviceOut = validateDeviceModel({
      modelFile: deviceModelFile,
      paths,
      bindings,
      ...(loadedCases ? { cases: loadedCases } : {}),
    });
    if (deviceOut.model) {
      for (const id of deviceOut.model.safety.keys()) knownSafetyIds.add(id);
      for (const cmd of deviceOut.model.commands.values()) {
        if (cmd.ui === 'none') usedOps.add(cmd.operationId);
      }
      deviceMatrix = renderDeviceSafetyMatrix(deviceOut);
    }
    const existingKeys = new Set(findings.map((f) => `${f.level}|${f.where}|${f.message}`));
    for (const f of deviceOut.findings) {
      const key = `${f.level}|${f.where}|${f.message}`;
      if (!existingKeys.has(key)) {
        findings.push(f);
        existingKeys.add(key);
      }
    }
  }

  for (const op of operations.values()) {
    if (!usedOps.has(op.operationId) && !op.shared)
      warn(
        rel(paths.root, op.file),
        `operationId "${op.operationId}" (${op.method} ${op.path}) is not bound to any screen`,
      );
  }

  // Excel cases: @ui-id references, API notation against OpenAPI, requirement traceability.
  if (loadedCases) {
    const relCases = rel(paths.root, paths.subsystemCases);
    for (const w of loadedCases.warnings ?? []) {
      warn(relCases, w);
    }
    const knownReqs = new Set([
      ...[...reqText.matchAll(REQUIREMENT_ID)].map((m) => m[0]),
      ...knownSafetyIds,
    ]);
    const covered = new Set<string>();
    for (const c of loadedCases.cases) {
      const at = `${c.sheet}!R${c.row} ${c.id}`;
      for (const ref of c.uiRefs ?? []) {
        if (!allUiIds.has(ref)) err(at, `@${ref} is not a ui-id in ui-bindings.yaml`);
      }
      for (const m of c.mockApi ?? []) {
        if (typeof m.body === 'string' && /^[{[]/.test(m.body)) {
          err(at, `malformed JSON body in API mock "${m.raw}"`);
        }
        const op = findOperationForRequest(operations.values(), m.method, m.path);
        if (!op) {
          err(at, `API response "${m.method} ${m.path}" matches no operation in the OpenAPI spec`);
        } else if (
          !op.responseCodes.includes(String(m.status)) &&
          !op.responseCodes.includes(`${String(m.status)[0]}XX`) &&
          !op.responseCodes.includes('default')
        ) {
          warn(
            at,
            `API response status ${m.status} is not declared for ${op.operationId} (${op.method} ${op.path})`,
          );
        }
      }
      for (const r of c.expectedApi ?? []) {
        if (typeof r.body === 'string' && /^[{[]/.test(r.body)) {
          err(at, `malformed JSON body in expected API "${r.raw}"`);
        }
        const op = findOperationForRequest(operations.values(), r.method, r.path);
        if (!op) {
          err(
            at,
            `expected API request "${r.method} ${r.path}" matches no operation in the OpenAPI spec`,
          );
          continue;
        }
        const props = propertiesOf(docs.get(op.operationId), op.requestSchema);
        if (r.body && typeof r.body === 'object' && !Array.isArray(r.body) && props.size) {
          for (const k of Object.keys(r.body)) {
            if (!props.has(k))
              err(
                at,
                `"${k}" in the expected ${op.operationId} request is not a property of its request body`,
              );
          }
        }
      }
      const reqs = c.requirements ?? [];
      if (!reqs.length) warn(at, 'no requirement ID (requirement ID column or REQ-… in the notes)');
      for (const req of reqs) {
        covered.add(req);
        if (!knownReqs.has(req)) warn(at, `${req} not found in inputs/requirements/`);
      }
    }
    for (const [screenId, screen] of Object.entries(bindings.screens)) {
      for (const req of screen.requirements) {
        if (!covered.has(req))
          warn(
            `${relB}#screens.${screenId}.requirements`,
            `${req} is not verified by any Excel subsystem case`,
          );
      }
    }
  }
  return {
    findings,
    bindings,
    operations,
    ...(allReviewMarks.length ? { reviewMarks: allReviewMarks } : {}),
    ...(deviceMatrix ? { deviceMatrix } : {}),
  };
}

/** Element x event x API x state matrix for humans and for the implementing agent. */
export function renderBindingMatrix(
  bindings: UiBindings,
  operations: Map<string, OperationInfo>,
): string {
  const api = (call?: string) => {
    if (!call) return '—';
    const op = operations.get(call);
    return op ? `\`${call}\`<br>\`${op.method} ${op.path}\`` : `\`${call}\` ⚠`;
  };
  const targetCell = (a: ActionBinding) => {
    if (a.navigate) return `navigate \`${a.navigate}\``;
    if (a.confirms) return `confirms \`${a.confirms}\``;
    if (a.cancels) return `cancels \`${a.cancels}\``;
    return api(a.call);
  };
  const lines = ['# UI ⇄ REST API binding matrix (generated from ui-bindings.yaml)', ''];
  for (const [id, s] of Object.entries(bindings.screens)) {
    lines.push(`## ${s.title} (\`${id}\`, route \`${s.route}\`)`, '');
    lines.push(
      `States: ${s.states.map((x) => (x === s.initial ? `**${x}** (initial)` : x)).join(' → ')}`,
      '',
    );
    lines.push(
      '| ui-id | kind | trigger | API | request | success | errors | conditions |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    const cond = (el: { enabledWhen?: string; visibleWhen?: string }) =>
      [
        el.enabledWhen && `enabled: ${el.enabledWhen}`,
        el.visibleWhen && `visible: ${el.visibleWhen}`,
      ]
        .filter(Boolean)
        .join('<br>')
        .replace(/\|/g, '\\|') || '—';
    const out = (o?: { transition?: string; show?: string }) =>
      [o?.transition && `→ ${o.transition}`, o?.show].filter(Boolean).join(' / ') || '—';
    if (s.onEnter) {
      lines.push(
        `| _(screen)_ | — | enter | ${api(s.onEnter.call)} | — | ${out(s.onEnter.success)} | ${
          Object.entries(s.onEnter.errors ?? {})
            .map(([k, v]) => `${k}: ${out(v)}`)
            .join('<br>') || '—'
        } | — |`,
      );
    }
    for (const [elId, el] of Object.entries(s.elements)) {
      const rows = Object.entries(el.on ?? {});
      if (el.source) {
        lines.push(
          `| \`${elId}\` | ${el.kind} | ${el.source.poll ? `poll ${el.source.poll}` : 'load'} | ${api(el.source.call)} | \`${el.source.path}\` | ${
            Object.entries(el.map ?? {})
              .map(([k, v]) => `${k}→${v}`)
              .join(', ') || '—'
          } | — | ${cond(el)} |`,
        );
      }
      for (const [event, a] of rows) {
        if (!a) continue;
        const trig = a.confirm ? `${event} (confirm \`${a.confirm.dialog}\`)` : event;
        lines.push(
          `| \`${elId}\` | ${el.kind} | ${trig} | ${targetCell(a)} | ${
            Object.entries(a.request ?? {})
              .map(([k, v]) => `${k}=${v}`)
              .join('<br>') || '—'
          } | ${out(a.success ?? a)} | ${
            Object.entries(a.errors ?? {})
              .map(([k, v]) => `${k}: ${out(v)}`)
              .join('<br>') || '—'
          } | ${cond(el)} |`,
        );
      }
      if (!el.source && rows.length === 0) {
        lines.push(
          `| \`${elId}\` | ${el.kind} | ${el.bind ? `bind \`${el.bind}\`` : '—'} | — | ${el.validate ? `validate ${[el.validate].flat().join(', ')}` : '—'} | — | — | ${cond(el)} |`,
        );
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

function writeValidationReports(paths: AidlcPaths, res: ValidationResult): string[] {
  const written: string[] = [];
  if (res.bindings || res.reviewMarks?.length || res.deviceMatrix) {
    mkdirSync(paths.outputs.reports, { recursive: true });
  }
  if (res.bindings) {
    const file = path.join(paths.outputs.reports, 'binding-matrix.md');
    writeFileSync(file, renderBindingMatrix(res.bindings, res.operations), 'utf8');
    written.push(file);
  }
  if (res.reviewMarks?.length) {
    const file = path.join(paths.outputs.reports, 'openapi-review.md');
    writeFileSync(file, renderOpenApiReviewMarkdown(res.reviewMarks), 'utf8');
    written.push(file);
  }
  if (res.deviceMatrix) {
    const file = path.join(paths.outputs.reports, 'safety-matrix.md');
    writeFileSync(file, res.deviceMatrix, 'utf8');
    written.push(file);
  }
  return written;
}

export function inputsGate(paths: AidlcPaths): GateResult {
  const started = Date.now();
  const res = validateInputs(paths);
  writeValidationReports(paths, res);
  const errors = res.findings.filter((f) => f.level === 'error');
  const warnings = res.findings.filter((f) => f.level === 'warning');
  return {
    gate: 'inputs',
    status: errors.length ? 'fail' : 'pass',
    durationMs: Date.now() - started,
    summary: `${errors.length} error(s), ${warnings.length} warning(s) in the inputs`,
    failures: errors.map((f) => ({ where: f.where, message: f.message })),
    metrics: { errors: errors.length, warnings: warnings.length },
  };
}

async function main(): Promise<number> {
  const root = findRepoRoot();
  const paths = resolvePaths(root);
  await enforceSandbox(loadConfig(paths.config), 'aidlc:validate-inputs', 'tool');
  const res = validateInputs(paths);
  for (const f of res.findings)
    (f.level === 'error' ? log.warn : log.info)(
      `${f.level.toUpperCase()} ${f.where}: ${f.message}`,
    );
  for (const file of writeValidationReports(paths, res)) {
    log.info(`Report: ${rel(root, file)}`);
  }
  const errors = res.findings.filter((f) => f.level === 'error').length;
  log.info(`${errors} error(s), ${res.findings.length - errors} warning(s)`);
  return errors ? 1 : 0;
}

if (isMain(import.meta.url)) {
  runCli(main);
}

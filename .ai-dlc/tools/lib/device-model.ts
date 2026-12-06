/**
 * Device model & safety invariant validation (`device-model.yaml`).
 *
 * A device-control GUI has two state machines:
 *   1. Screen state (`ui-bindings.yaml`: loading, ready, sending, error, ...)
 *   2. Device state (`device-model.yaml`: stopped, running, paused, fault, ...)
 *
 * `validateDeviceModel` mechanically checks 4 levels:
 *   1. Model integrity: no `<...>` / `UNKNOWN` placeholders, valid IDs/durations, valid state
 *      transitions, emergency command rules (`allowedIn: any`, `confirm: none`, `ui != none`).
 *   2. OpenAPI contract (`apiSpecs`): no duplicate `operationId`s across specs, no open `x-review`
 *      marks, write error `code` / bounded numbers, `state.source` path in response schema,
 *      every mutating operation accounted for in `commands`.
 *   3. `ui-bindings.yaml`: commands sent only from `on.press` (never `onEnter`/`source`/other events),
 *      emergency command never disabled/hidden/delayed/confirmed, restricted commands positively
 *      gated on `device.state`, `!device.stale` required when a `stale` safety rule exists,
 *      in-flight lockout enforced when `lockout` applies, and `confirm: required` verified with
 *      `on.press.confirms` and non-calling `on.press.cancels` on the same screen.
 *   4. Subsystem test cases (`subsystem-cases.json`): every `SAF-*` safety rule verified by at
 *      least one case, and every UI-bound command asserted via `expectedApi` under `servers` basePath.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { rel } from './cli.js';
import type { AidlcPaths } from './config.js';
import {
  type Finding,
  type OpenApiDoc,
  type OperationInfo,
  checkOpenApiDraft,
  enumOf,
  errorCodeEnumsForStatus,
  findOperationForRequest,
  loadOperationsFromDoc,
  schemaAtPath,
} from './openapi-draft.js';
import type { SubsystemCaseFile } from './subsystem-cases.js';
import { ERROR_KINDS, type UiBindings } from './ui-bindings.js';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

const KEBAB_RE = /^[a-z][a-z0-9-]*$/;
const OPERATION_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SAFETY_ID_RE = /^[A-Z][A-Z0-9]*-[A-Za-z0-9][A-Za-z0-9-]*$/;
const DURATION_RE = /^\d+(ms|s|min)$/;
const JSON_PATH_RE = /^\$(\.[A-Za-z_][\w]*)*$/;
const PLACEHOLDER_RE = /<[^<>\n]+>|^UNKNOWN$/;

export const SAFETY_KINDS = [
  'interlock',
  'confirm',
  'limit',
  'emergency',
  'stale',
  'permission',
  'lockout',
  'other',
] as const;

export type SafetyKind = (typeof SAFETY_KINDS)[number];

export interface DeviceCommand {
  operationId: string;
  allowedIn: string[] | 'any';
  confirm: 'required' | 'none';
  priority: 'normal' | 'emergency';
  safety: string[];
  requirements: string[];
  ui?: 'none';
  expect?: { state?: string[]; within?: string };
}

export interface DeviceModel {
  device: string;
  apiSpecs: string[];
  states: string[];
  stateSource: { call: string; path?: string; poll?: string } | null;
  staleAfter?: string;
  commands: Map<string, DeviceCommand>;
  safety: Map<string, { kind: SafetyKind; statement: string; requirements: string[] }>;
  errors: Map<string, { http: string[]; codes: string[]; message?: string }>;
}

export interface CommandUse {
  screen: string;
  element: string;
  event: string;
}

export interface DeviceValidationOutput {
  findings: Finding[];
  model: DeviceModel | null;
  operations: Map<string, OperationInfo>;
  uses: Map<string, CommandUse[]>;
  safetyCases: Map<string, string[]>;
  commandCases: Map<string, string[]>;
}

/** Splits an expression at top-level occurrences of `&&` or `||`, ignoring parens, brackets, and quotes. */
function splitTop(expr: string, op: '&&' | '||'): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i]!;
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth--;
    } else if (depth === 0 && expr.startsWith(op, i)) {
      parts.push(expr.slice(start, i).trim());
      start = i + op.length;
      i++;
    }
  }
  parts.push(expr.slice(start).trim());
  return parts;
}

function unwrapParens(expr: string): string {
  let e = expr.trim();
  for (;;) {
    if (!e.startsWith('(') || !e.endsWith(')')) return e;
    let depth = 0;
    for (let i = 0; i < e.length; i++) {
      if (e[i] === '(') depth++;
      else if (e[i] === ')') depth--;
      if (depth === 0 && i < e.length - 1) return e;
    }
    e = e.slice(1, -1).trim();
  }
}

const STATE_EQ_RE =
  /^device\.state\s*===?\s*(['"])([a-z0-9-]+)\1$|^(['"])([a-z0-9-]+)\3\s*===?\s*device\.state$/;
const STATE_IN_RE = /^\[([^\]]*)\]\.includes\(\s*device\.state\s*\)$/;

/**
 * Returns the exact set of device states allowed by `gate`, or `null` if `gate` does not positively
 * constrain `device.state` on every branch. Negations (`!=`) or unrelated flags return `null`.
 */
export function gateStates(gate: string): Set<string> | null {
  const e = unwrapParens(gate);
  const disjuncts = splitTop(e, '||');
  if (disjuncts.length > 1) {
    const union = new Set<string>();
    for (const d of disjuncts) {
      const st = gateStates(d);
      if (!st) return null;
      for (const x of st) union.add(x);
    }
    return union;
  }
  const conjuncts = splitTop(e, '&&');
  if (conjuncts.length > 1) {
    const sets = conjuncts.map(gateStates).filter((st): st is Set<string> => st !== null);
    if (sets.length === 0) return null;
    const inter = new Set([...sets[0]!].filter((x) => sets.every((st) => st.has(x))));
    return inter.size > 0 ? inter : null;
  }
  const eq = STATE_EQ_RE.exec(e);
  if (eq) return new Set([(eq[2] ?? eq[4])!]);
  const inn = STATE_IN_RE.exec(e);
  if (inn) {
    const rawItems = inn[1]!.split(',');
    const values = new Set<string>();
    for (const raw of rawItems) {
      const m = /^\s*(['"])([a-z0-9-]+)\1\s*$/.exec(raw);
      if (!m) return null;
      values.add(m[2]!);
    }
    return values.size > 0 ? values : null;
  }
  return null;
}

/** True when `gate` cannot evaluate to true unless `term` holds on every `||` branch. */
export function gateRequires(gate: string, term: RegExp): boolean {
  const e = unwrapParens(gate);
  const disjuncts = splitTop(e, '||');
  if (disjuncts.length > 1) return disjuncts.every((d) => gateRequires(d, term));
  const conjuncts = splitTop(e, '&&');
  if (conjuncts.length > 1) return conjuncts.some((c) => gateRequires(c, term));
  return term.test(e);
}

const NOT_STALE_RE = /^!\s*device\.stale$/;
const READY_STATE_RE = /^state\s*===?\s*(['"])(ready|idle)\1$/;

function collectPlaceholders(v: unknown, at: string, out: string[]): void {
  if (typeof v === 'string') {
    if (PLACEHOLDER_RE.test(v.trim())) out.push(`${at}: "${v}"`);
  } else if (Array.isArray(v)) {
    for (const [i, x] of v.entries()) collectPlaceholders(x, `${at}[${i}]`, out);
  } else if (isObj(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (PLACEHOLDER_RE.test(k)) out.push(`${at ? `${at}.` : ''}${k}`);
      collectPlaceholders(x, at ? `${at}.${k}` : k, out);
    }
  }
}

export function parseDeviceModel(
  raw: unknown,
  wherePrefix: string,
  err: (where: string, message: string) => void,
  warn: (where: string, message: string) => void,
): DeviceModel | null {
  const loc = (suffix = '') => (suffix ? `${wherePrefix}#${suffix}` : wherePrefix);
  if (!isObj(raw)) {
    err(loc(), 'device-model.yaml must be a YAML map');
    return null;
  }

  const left: string[] = [];
  collectPlaceholders(raw, '', left);
  for (const p of left) {
    err(loc(p.split(':')[0] || ''), `unresolved template placeholder or UNKNOWN: ${p}`);
  }

  const model: DeviceModel = {
    device: typeof raw['device'] === 'string' ? raw['device'] : '',
    apiSpecs: strings(raw['apiSpecs']),
    states: [],
    stateSource: null,
    commands: new Map(),
    safety: new Map(),
    errors: new Map(),
  };

  if (!model.device) err(loc('device'), 'declare `device: <kebab-case-id>`');
  if (!model.apiSpecs.length) {
    err(loc('apiSpecs'), 'declare at least one OpenAPI spec in `apiSpecs:`');
  }

  const state = isObj(raw['state']) ? raw['state'] : null;
  if (!state) {
    err(loc('state'), 'declare `state:` with `values:` and `source:`');
  } else {
    model.states = strings(state['values']);
    if (model.states.length === 0) err(loc('state.values'), 'declare at least one device state');
    for (const s of model.states) {
      if (!KEBAB_RE.test(s)) err(loc('state.values'), `device state "${s}" must be kebab-case`);
    }
    const dups = model.states.filter((x, i) => model.states.indexOf(x) !== i);
    for (const d of new Set(dups)) err(loc('state.values'), `duplicate device state "${d}"`);

    const src = isObj(state['source']) ? state['source'] : null;
    if (!src || typeof src['call'] !== 'string') {
      err(
        loc('state.source'),
        'declare `state.source: { call: <operationId>, path: $.<field>, poll: <duration> }`',
      );
    } else {
      const pathVal = src['path'];
      const pollVal = src['poll'];
      if (pathVal !== undefined && (typeof pathVal !== 'string' || !JSON_PATH_RE.test(pathVal))) {
        err(loc('state.source.path'), 'path must be a JSONPath such as `$.runState`');
      }
      if (pollVal !== undefined && (typeof pollVal !== 'string' || !DURATION_RE.test(pollVal))) {
        err(loc('state.source.poll'), 'poll must be a duration such as `1s` or `500ms`');
      }
      model.stateSource = {
        call: src['call'],
        ...(typeof pathVal === 'string' ? { path: pathVal } : {}),
        ...(typeof pollVal === 'string' ? { poll: pollVal } : {}),
      };
    }

    const staleAfter = state['staleAfter'];
    if (staleAfter !== undefined) {
      if (typeof staleAfter !== 'string' || !DURATION_RE.test(staleAfter)) {
        err(loc('state.staleAfter'), 'staleAfter must be a duration such as `3s`');
      } else {
        model.staleAfter = staleAfter;
      }
    }
  }

  const validStates = new Set(model.states);

  const safetyRaw = raw['safety'] === undefined ? {} : raw['safety'];
  if (!isObj(safetyRaw)) {
    err(loc('safety'), '`safety` must map rule IDs (SAF-001) to rule definitions');
  } else {
    for (const [id, rule] of Object.entries(safetyRaw)) {
      const at = `safety.${id}`;
      if (!SAFETY_ID_RE.test(id)) err(loc(at), `safety rule ID "${id}" must match SAF-001 format`);
      if (!isObj(rule)) {
        err(loc(at), 'rule must be an object with `kind` and `statement`');
        continue;
      }
      const kind = typeof rule['kind'] === 'string' ? rule['kind'] : '';
      if (!(SAFETY_KINDS as readonly string[]).includes(kind)) {
        err(loc(`${at}.kind`), `kind must be one of ${SAFETY_KINDS.join(', ')}`);
        continue;
      }
      const statement = typeof rule['statement'] === 'string' ? rule['statement'].trim() : '';
      if (!statement) err(loc(`${at}.statement`), 'safety rule requires a non-empty statement');
      model.safety.set(id, {
        kind: kind as SafetyKind,
        statement,
        requirements: strings(rule['requirements']),
      });
    }
  }

  const commandsRaw = raw['commands'];
  if (!isObj(commandsRaw) || Object.keys(commandsRaw).length === 0) {
    err(loc('commands'), 'declare at least one device command keyed by OpenAPI operationId');
  } else {
    for (const [op, c] of Object.entries(commandsRaw)) {
      const at = `commands.${op}`;
      if (!OPERATION_KEY_RE.test(op)) err(loc(at), `"${op}" must be a valid operationId`);
      if (!isObj(c)) {
        err(loc(at), 'command definition must be a map');
        continue;
      }
      let allowedIn: string[] | 'any' = 'any';
      if (c['allowedIn'] === 'any') {
        allowedIn = 'any';
      } else if (Array.isArray(c['allowedIn'])) {
        allowedIn = strings(c['allowedIn']);
        if (allowedIn.length === 0) {
          err(loc(`${at}.allowedIn`), 'list at least one device state, or `any`');
        }
        for (const s of allowedIn) {
          if (!validStates.has(s)) err(loc(`${at}.allowedIn`), `"${s}" is not in state.values`);
        }
      } else {
        err(loc(`${at}.allowedIn`), 'specify `allowedIn: [<state>, ...]` or `any`');
      }

      const confirm = c['confirm'] === undefined ? 'none' : c['confirm'];
      if (confirm !== 'required' && confirm !== 'none') {
        err(loc(`${at}.confirm`), 'confirm must be `required` or `none`');
      }

      const priority = c['priority'] === undefined ? 'normal' : c['priority'];
      if (priority !== 'normal' && priority !== 'emergency') {
        err(loc(`${at}.priority`), 'priority must be `normal` or `emergency`');
      }
      if (priority === 'emergency' && allowedIn !== 'any') {
        err(
          loc(`${at}.allowedIn`),
          'an emergency command must allow every state (`allowedIn: any`)',
        );
      }
      if (priority === 'emergency' && confirm === 'required') {
        err(loc(`${at}.confirm`), 'an emergency command must never require confirmation');
      }

      const ruleIds = strings(c['safety']);
      for (const r of ruleIds) {
        if (!model.safety.has(r)) err(loc(`${at}.safety`), `${r} is not declared in safety`);
      }

      if (c['ui'] !== undefined && c['ui'] !== 'none') {
        err(loc(`${at}.ui`), 'ui may only be `none` (when the command has no screen element)');
      }
      if (priority === 'emergency' && c['ui'] === 'none') {
        err(loc(`${at}.ui`), 'an emergency command must have a screen element');
      }

      let expectCfg: { state?: string[]; within?: string } | undefined;
      if (isObj(c['expect'])) {
        const expStates = strings(c['expect']['state']);
        for (const s of expStates) {
          if (!validStates.has(s)) err(loc(`${at}.expect.state`), `"${s}" is not in state.values`);
        }
        const within = c['expect']['within'];
        if (within !== undefined && (typeof within !== 'string' || !DURATION_RE.test(within))) {
          err(loc(`${at}.expect.within`), 'within must be a duration such as `10s`');
        }
        expectCfg = {
          ...(expStates.length ? { state: expStates } : {}),
          ...(typeof within === 'string' ? { within } : {}),
        };
      }

      model.commands.set(op, {
        operationId: op,
        allowedIn,
        confirm: confirm === 'required' ? 'required' : 'none',
        priority: priority === 'emergency' ? 'emergency' : 'normal',
        safety: ruleIds,
        requirements: strings(c['requirements']),
        ...(c['ui'] === 'none' ? { ui: 'none' } : {}),
        ...(expectCfg ? { expect: expectCfg } : {}),
      });
    }
  }

  if (Array.isArray(raw['transitions'])) {
    for (const [i, t] of raw['transitions'].entries()) {
      const at = `transitions[${i}]`;
      if (!isObj(t)) {
        err(loc(at), 'transition must be a map with `from`, `to`, and `by`');
        continue;
      }
      for (const end of ['from', 'to'] as const) {
        const v = t[end];
        const list = v === '*' ? [] : typeof v === 'string' ? [v] : strings(v);
        for (const s of list) {
          if (!validStates.has(s)) err(loc(`${at}.${end}`), `"${s}" is not in state.values`);
        }
      }
      const by = t['by'];
      if (typeof by !== 'string') {
        err(loc(`${at}.by`), '`by` must be a command operationId or `event:<name>`');
      } else if (!by.startsWith('event:') && !model.commands.has(by)) {
        err(
          loc(`${at}.by`),
          `"${by}" is not a declared command (write autonomous device transitions as event:<name>)`,
        );
      }
    }
  }

  if (raw['errors'] !== undefined) {
    if (!isObj(raw['errors'])) {
      err(loc('errors'), '`errors` must map kebab-case error kinds to `{ http, codes, message }`');
    } else {
      for (const [kind, e] of Object.entries(raw['errors'])) {
        const at = `errors.${kind}`;
        if (kind !== 'default' && !KEBAB_RE.test(kind)) {
          err(loc(at), 'error kind must be kebab-case or `default`');
        }
        if (!isObj(e)) {
          err(loc(at), 'error entry must be a map');
          continue;
        }
        const http = (Array.isArray(e['http']) ? e['http'] : []).map(String);
        for (const code of http) {
          if (!/^[1-5]\d\d$/.test(code)) err(loc(`${at}.http`), `"${code}" is not an HTTP status`);
        }
        if (kind !== 'default' && http.length === 0) {
          warn(loc(at), 'no HTTP status code mapped to this error kind');
        }
        if (typeof e['message'] !== 'string' || !e['message'].trim()) {
          warn(loc(`${at}.message`), 'missing verbatim error message text');
        }
        model.errors.set(kind, {
          http,
          codes: strings(e['codes']),
          ...(typeof e['message'] === 'string' ? { message: e['message'] } : {}),
        });
      }
    }
  }

  if (isObj(raw['timing'])) {
    for (const [k, v] of Object.entries(raw['timing'])) {
      if (typeof v !== 'string' || !DURATION_RE.test(v)) {
        err(loc(`timing.${k}`), 'timing value must be a duration such as `5s`, `500ms`, or `2min`');
      }
    }
  }

  const referencedSafety = new Set([...model.commands.values()].flatMap((c) => c.safety));
  for (const [id, rule] of model.safety) {
    if (
      !referencedSafety.has(id) &&
      !['stale', 'permission', 'other', 'limit'].includes(rule.kind)
    ) {
      warn(loc(`safety.${id}`), `${rule.kind} rule ${id} is not referenced by any command`);
    }
  }
  if (![...model.commands.values()].some((c) => c.priority === 'emergency')) {
    warn(
      loc('commands'),
      'no command has `priority: emergency`; document in a comment if emergency stop is hardware-only',
    );
  }

  return model;
}

function resolveSpecPath(paths: AidlcPaths, spec: string): string {
  if (path.isAbsolute(spec)) return spec;
  const inApiSpecs = path.join(paths.inputs.apiSpecs, spec);
  if (existsSync(inApiSpecs)) return inApiSpecs;
  return path.join(paths.root, spec);
}

function caseSearchText(c: SubsystemCaseFile['cases'][number]): string {
  return [
    (c.requirements ?? []).join(' '),
    c.notes ?? '',
    c.title ?? '',
    (c.preconditions ?? []).join(' '),
  ].join(' ');
}

export function validateDeviceModel(input: {
  modelFile: string;
  paths: AidlcPaths;
  bindings?: UiBindings;
  cases?: SubsystemCaseFile;
}): DeviceValidationOutput {
  const { modelFile, paths, bindings, cases } = input;
  const findings: Finding[] = [];
  const err = (where: string, message: string) => findings.push({ level: 'error', where, message });
  const warn = (where: string, message: string) =>
    findings.push({ level: 'warning', where, message });

  const relModel = rel(paths.root, modelFile);
  const operations = new Map<string, OperationInfo>();
  const docsByOp = new Map<string, unknown>();
  const uses = new Map<string, CommandUse[]>();
  const safetyCases = new Map<string, string[]>();
  const commandCases = new Map<string, string[]>();

  let rawModel: unknown;
  try {
    rawModel = parse(readFileSync(modelFile, 'utf8'));
  } catch (e) {
    err(relModel, `YAML parse error: ${e instanceof Error ? e.message : String(e)}`);
    return { findings, model: null, operations, uses, safetyCases, commandCases };
  }

  // Level 1: model self-consistency
  const model = parseDeviceModel(rawModel, relModel, err, warn);
  if (!model) return { findings, model: null, operations, uses, safetyCases, commandCases };

  // Level 2: OpenAPI contract alignment (including draft quality & duplicate operationId check)
  const openApiDocs: OpenApiDoc[] = [];
  for (const spec of model.apiSpecs) {
    const file = resolveSpecPath(paths, spec);
    if (!existsSync(file)) {
      err(`${relModel}#apiSpecs`, `OpenAPI spec "${spec}" not found`);
      continue;
    }
    try {
      const text = readFileSync(file, 'utf8');
      const doc: unknown = file.endsWith('.json') ? JSON.parse(text) : parse(text);
      const relSpec = rel(paths.root, file);
      openApiDocs.push({ file: relSpec, doc });
      for (const op of loadOperationsFromDoc(doc, file)) {
        const existing = operations.get(op.operationId);
        if (existing) {
          err(
            relSpec,
            `duplicate operationId "${op.operationId}" across model apiSpecs (first declared in ${rel(paths.root, existing.file)})`,
          );
        } else {
          operations.set(op.operationId, op);
          docsByOp.set(op.operationId, doc);
        }
      }
    } catch (e) {
      err(
        `${relModel}#apiSpecs`,
        `${spec} failed to parse: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  if (bindings) {
    const modelSpecFiles = new Set(
      model.apiSpecs.map((s) => path.resolve(resolveSpecPath(paths, s))),
    );
    for (const bSpec of bindings.apiSpecs) {
      const bFile = path.resolve(path.join(paths.inputs.apiSpecs, bSpec));
      if (!modelSpecFiles.has(bFile)) {
        err(
          `${relModel}#apiSpecs`,
          `ui-bindings.yaml declares apiSpec "${bSpec}" which is missing from device-model.yaml apiSpecs`,
        );
      }
    }
  }

  if (openApiDocs.length > 0) {
    // Run device-GUI OpenAPI contract checks (missing operationId, empty responses, error `code`,
    // bounded request numbers, x-review). Skip only duplicate operationId errors already emitted above.
    const draftCheck = checkOpenApiDraft(openApiDocs);
    for (const f of draftCheck.findings) {
      if (f.level === 'error' && f.message.startsWith('duplicate operationId ')) continue;
      findings.push(f);
    }
  }

  if (operations.size > 0) {
    for (const opId of model.commands.keys()) {
      const op = operations.get(opId);
      if (!op) err(`${relModel}#commands.${opId}`, `operationId "${opId}" not found in apiSpecs`);
      else if (op.method === 'GET') {
        warn(
          `${relModel}#commands.${opId}`,
          `${opId} is a GET; device commands should mutate state`,
        );
      }
    }
    if (model.stateSource) {
      const srcOp = operations.get(model.stateSource.call);
      if (!srcOp) {
        err(
          `${relModel}#state.source`,
          `operationId "${model.stateSource.call}" not found in apiSpecs`,
        );
      } else if (model.stateSource.path) {
        const targetSchema = schemaAtPath(
          docsByOp.get(srcOp.operationId),
          srcOp.responseSchema,
          model.stateSource.path,
        );
        if (targetSchema === false) {
          err(
            `${relModel}#state.source.path`,
            `${model.stateSource.path} is not in the ${srcOp.operationId} response schema`,
          );
        } else if (targetSchema) {
          const targetEnum = enumOf(docsByOp.get(srcOp.operationId), targetSchema);
          if (targetEnum && targetEnum.length) {
            const openApiStates = new Set(
              targetEnum.filter((v): v is string => typeof v === 'string'),
            );
            const modelStateSet = new Set(model.states);
            const missingInOpenApi = model.states.filter((s) => !openApiStates.has(s));
            const missingInModel = [...openApiStates].filter((s) => !modelStateSet.has(s));
            if (missingInOpenApi.length > 0) {
              err(
                `${relModel}#state.values`,
                `states [${missingInOpenApi.join(', ')}] are not declared in ${srcOp.operationId} (${model.stateSource.path}) OpenAPI enum`,
              );
            }
            if (missingInModel.length > 0) {
              err(
                `${relModel}#state.values`,
                `OpenAPI enum at ${srcOp.operationId} (${model.stateSource.path}) declares states [${missingInModel.join(', ')}] missing from device-model.yaml`,
              );
            }
          }
        }
      }
    }
    const allCodes = new Set([...operations.values()].flatMap((o) => o.responseCodes));
    for (const [kind, e] of model.errors) {
      for (const code of e.http) {
        if (!allCodes.has(code)) {
          warn(`${relModel}#errors.${kind}`, `no operation in apiSpecs declares HTTP ${code}`);
        }
      }
      if (e.codes.length > 0 && e.http.length > 0) {
        const declaredErrorCodes = errorCodeEnumsForStatus(openApiDocs, e.http);
        if (declaredErrorCodes.length > 0) {
          const declaredSet = new Set(declaredErrorCodes);
          for (const c of e.codes) {
            if (!declaredSet.has(c)) {
              err(
                `${relModel}#errors.${kind}.codes`,
                `error code "${c}" is not in the OpenAPI HTTP ${e.http.join('/')} error \`code\` enum [${declaredErrorCodes.join(', ')}]`,
              );
            }
          }
        }
      }
    }
    for (const op of operations.values()) {
      if (op.method !== 'GET' && !op.shared && !model.commands.has(op.operationId)) {
        warn(
          rel(paths.root, op.file),
          `${op.method} ${op.path} (${op.operationId}) mutates the device but is missing from device-model.yaml commands`,
        );
      }
    }
  }

  // Level 3: ui-bindings.yaml safety gating & confirmation wiring
  if (bindings) {
    const relBindings = rel(paths.root, path.join(paths.inputs.uiBindings, 'ui-bindings.yaml'));
    const validErrorKinds = new Set<string>([...ERROR_KINDS, 'default', ...model.errors.keys()]);
    let stateShown = false;

    for (const [screenId, screen] of Object.entries(bindings.screens)) {
      const elementIds = new Set(Object.keys(screen.elements));
      const whereScreen = (suffix = '') => `${relBindings}#screens.${screenId}${suffix}`;

      if (screen.onEnter?.call && model.commands.has(screen.onEnter.call)) {
        err(
          whereScreen('.onEnter.call'),
          `${screen.onEnter.call} is a device command and must only be triggered by on.press, never onEnter`,
        );
      }
      for (const errKind of Object.keys(screen.onEnter?.errors ?? {})) {
        if (!validErrorKinds.has(errKind)) {
          err(
            whereScreen(`.onEnter.errors.${errKind}`),
            `error kind "${errKind}" is neither a built-in ApiError kind nor declared in device-model.yaml errors`,
          );
        }
      }

      for (const [elId, el] of Object.entries(screen.elements)) {
        const at = whereScreen(`.elements.${elId}`);
        if (el.source) {
          if (model.commands.has(el.source.call)) {
            err(
              `${at}.source.call`,
              `${el.source.call} is a device command and must never be polled as a data source`,
            );
          }
          if (model.stateSource && el.source.call === model.stateSource.call) {
            stateShown = true;
          }
        }

        for (const [event, action] of Object.entries(el.on ?? {})) {
          if (!action) continue;
          for (const errKind of Object.keys(action.errors ?? {})) {
            if (!validErrorKinds.has(errKind)) {
              err(
                `${at}.on.${event}.errors.${errKind}`,
                `error kind "${errKind}" is neither a built-in ApiError kind nor declared in device-model.yaml errors`,
              );
            }
          }
          if (!action.call) continue;
          const cmd = model.commands.get(action.call);
          if (!cmd) {
            const op = operations.get(action.call);
            if (op && op.method !== 'GET' && !op.shared) {
              warn(
                `${at}.on.${event}.call`,
                `calls ${action.call}, which mutates the device but is not declared in device-model.yaml commands`,
              );
            }
            continue;
          }

          const list = uses.get(cmd.operationId) ?? [];
          list.push({ screen: screenId, element: elId, event });
          uses.set(cmd.operationId, list);

          if (event !== 'press') {
            err(
              `${at}.on.${event}`,
              `${cmd.operationId} is a device command and may only be bound to on.press`,
            );
          }

          const gate = el.enabledWhen?.trim() ?? '';
          if (cmd.priority === 'emergency') {
            if (el.enabledWhen !== undefined) {
              err(
                `${at}.enabledWhen`,
                `${cmd.operationId} is an emergency command and must never be disabled (remove enabledWhen)`,
              );
            }
            if (el.visibleWhen !== undefined) {
              err(
                `${at}.visibleWhen`,
                `${cmd.operationId} is an emergency command and must always be visible (remove visibleWhen)`,
              );
            }
            if (action.transition !== undefined) {
              err(
                `${at}.on.${event}.transition`,
                `${cmd.operationId} is an emergency command and must not block on a screen state transition`,
              );
            }
            if (action.confirm !== undefined) {
              err(
                `${at}.on.${event}.confirm`,
                `${cmd.operationId} is an emergency command and must never require confirmation`,
              );
            }
            continue;
          }

          if (cmd.allowedIn !== 'any') {
            const allowed = cmd.allowedIn;
            const st = gate ? gateStates(gate) : null;
            if (!gate) {
              err(
                `${at}.enabledWhen`,
                `${cmd.operationId} is allowed only in [${allowed.join(', ')}]; add enabledWhen testing device.state`,
              );
            } else if (!st) {
              err(
                `${at}.enabledWhen`,
                `${cmd.operationId} is allowed only in [${allowed.join(', ')}]; enabledWhen must positively constrain device.state on every branch`,
              );
            } else {
              for (const x of st) {
                if (!allowed.includes(x)) {
                  err(
                    `${at}.enabledWhen`,
                    `enabledWhen permits ${cmd.operationId} in device.state '${x}', which is outside allowedIn [${allowed.join(', ')}]`,
                  );
                }
              }
              for (const x of allowed) {
                if (!st.has(x)) {
                  warn(
                    `${at}.enabledWhen`,
                    `enabledWhen excludes '${x}', though ${cmd.operationId} allows it in device-model.yaml`,
                  );
                }
              }
            }
          }

          const rulesOfKind = (k: SafetyKind) =>
            [...model.safety].filter(([, r]) => r.kind === k).map(([id]) => id);

          const staleRules = rulesOfKind('stale');
          if (staleRules.length > 0 && !gateRequires(gate, NOT_STALE_RE)) {
            err(
              `${at}.enabledWhen`,
              `${staleRules.join(', ')}: ${cmd.operationId} must be disabled when telemetry is stale; require \`!device.stale\` in enabledWhen`,
            );
          }

          const lockoutRules = rulesOfKind('lockout').filter((id) => cmd.safety.includes(id));
          if (lockoutRules.length > 0) {
            if (!gateRequires(gate, READY_STATE_RE)) {
              err(
                `${at}.enabledWhen`,
                `${lockoutRules.join(', ')}: ${cmd.operationId} must prevent concurrent command dispatch; require \`state == 'ready'\` (or \`state == 'idle'\`) in enabledWhen`,
              );
            }
            if (!action.transition || /^(ready|idle)$/.test(action.transition)) {
              err(
                `${at}.on.${event}.transition`,
                `${lockoutRules.join(', ')}: ${cmd.operationId} must transition screen state to an in-flight state (e.g. \`transition: sending\`) while awaiting response`,
              );
            }
          }

          if (cmd.confirm === 'required') {
            const c = action.confirm;
            if (!c) {
              err(
                `${at}.on.${event}`,
                `${cmd.operationId} requires confirmation: add \`confirm: { dialog: <ui-id>, message: "<verbatim>" }\``,
              );
            } else {
              if (!elementIds.has(c.dialog)) {
                err(
                  `${at}.on.${event}.confirm.dialog`,
                  `"${c.dialog}" is not a bound element in screens.${screenId}.elements (cannot be static or missing)`,
                );
              }
              if (!c.message?.trim()) {
                warn(
                  `${at}.on.${event}.confirm.message`,
                  'missing verbatim confirmation prompt message',
                );
              }
              // Strict check: confirms and cancels must be bound on `on.press` of elements on the SAME screen,
              // and `cancels` must never also invoke an API `call`.
              let hasPressConfirm = false;
              let hasPressCancel = false;
              for (const [otherId, otherEl] of Object.entries(screen.elements)) {
                for (const [otherEv, otherAct] of Object.entries(otherEl.on ?? {})) {
                  if (!otherAct) continue;
                  if (otherAct.confirms === elId && otherAct.cancels === elId) {
                    err(
                      whereScreen(`.elements.${otherId}.on.${otherEv}`),
                      `element "${otherId}" cannot both confirm and cancel "${elId}"`,
                    );
                  }
                  if (otherAct.confirms === elId) {
                    if (otherEv === 'press') {
                      hasPressConfirm = true;
                      const confirmGate = otherEl.enabledWhen ?? '';
                      const confirmAt = whereScreen(`.elements.${otherId}.enabledWhen`);
                      if (cmd.allowedIn !== 'any') {
                        const allowed = new Set(cmd.allowedIn);
                        const gated = confirmGate ? gateStates(confirmGate) : null;
                        if (!gated) {
                          err(
                            confirmAt,
                            `confirm button "${otherId}" for ${cmd.operationId} must positively constrain device.state in enabledWhen to [${cmd.allowedIn.join(', ')}] (prevents TOCTOU while dialog is open)`,
                          );
                        } else {
                          const extra = [...gated].filter((x) => !allowed.has(x));
                          if (extra.length > 0) {
                            err(
                              confirmAt,
                              `confirm button "${otherId}" enables ${cmd.operationId} in forbidden device state(s): ${extra.join(', ')} (allowedIn: [${cmd.allowedIn.join(', ')}])`,
                            );
                          }
                        }
                      }
                      if (staleRules.length > 0 && !gateRequires(confirmGate, NOT_STALE_RE)) {
                        err(
                          confirmAt,
                          `${staleRules.join(', ')}: confirm button "${otherId}" for ${cmd.operationId} must require \`!device.stale\` in enabledWhen`,
                        );
                      }
                      if (lockoutRules.length > 0 && !gateRequires(confirmGate, READY_STATE_RE)) {
                        err(
                          confirmAt,
                          `${lockoutRules.join(', ')}: confirm button "${otherId}" for ${cmd.operationId} must require \`state == 'ready'\` (or \`state == 'idle'\`) in enabledWhen`,
                        );
                      }
                    } else {
                      err(
                        whereScreen(`.elements.${otherId}.on.${otherEv}.confirms`),
                        `confirms: ${elId} must be bound on on.press, not on.${otherEv}`,
                      );
                    }
                    if (otherAct.call) {
                      err(
                        whereScreen(`.elements.${otherId}.on.${otherEv}.call`),
                        `confirm button "${otherId}" (confirms: ${elId}) must not also call an API operation`,
                      );
                    }
                  }
                  if (otherAct.cancels === elId) {
                    if (otherEv === 'press') hasPressCancel = true;
                    else {
                      err(
                        whereScreen(`.elements.${otherId}.on.${otherEv}.cancels`),
                        `cancels: ${elId} must be bound on on.press, not on.${otherEv}`,
                      );
                    }
                    if (otherAct.call) {
                      err(
                        whereScreen(`.elements.${otherId}.on.${otherEv}.call`),
                        `cancel button "${otherId}" (cancels: ${elId}) must not call an API operation`,
                      );
                    }
                  }
                }
              }
              if (!hasPressConfirm) {
                err(
                  `${at}.on.${event}.confirm`,
                  `no element on screen ${screenId} has \`on.press.confirms: ${elId}\``,
                );
              }
              if (!hasPressCancel) {
                err(
                  `${at}.on.${event}.confirm`,
                  `no element on screen ${screenId} has \`on.press.cancels: ${elId}\``,
                );
              }
            }
          }
        }
      }
    }

    for (const cmd of model.commands.values()) {
      if (!uses.has(cmd.operationId) && cmd.priority === 'emergency') {
        err(
          `${relModel}#commands.${cmd.operationId}`,
          'no screen element sends the emergency command',
        );
      } else if (!uses.has(cmd.operationId) && cmd.ui !== 'none') {
        warn(
          `${relModel}#commands.${cmd.operationId}`,
          'no screen element calls this command; bind it or set `ui: none` with a rationale comment',
        );
      }
    }
    if (model.stateSource && !stateShown) {
      warn(
        `${relModel}#state.source`,
        `no screen element displays device state from ${model.stateSource.call}`,
      );
    }
  }

  // Level 4: Subsystem test cases coverage (SAF-* rules and command expectedApi under server basePath)
  if (cases) {
    for (const id of model.safety.keys()) {
      const escaped = id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
      const re = new RegExp(`(^|[^A-Za-z0-9-])${escaped}(?![A-Za-z0-9-])`);
      const hits = cases.cases.filter((c) => re.test(caseSearchText(c))).map((c) => c.id);
      safetyCases.set(id, hits);
      if (hits.length === 0) {
        err(
          `${relModel}#safety.${id}`,
          `no subsystem test case verifies safety rule ${id} (list ${id} in the case's requirement IDs)`,
        );
      }
    }
    for (const cmd of model.commands.values()) {
      if (cmd.ui === 'none') continue;
      const op = operations.get(cmd.operationId);
      if (!op) continue;
      const hits = cases.cases
        .filter((c) =>
          (c.expectedApi ?? []).some(
            (r) => findOperationForRequest([op], r.method, r.path)?.operationId === cmd.operationId,
          ),
        )
        .map((c) => c.id);
      commandCases.set(cmd.operationId, hits);
      if (hits.length === 0) {
        warn(
          `${relModel}#commands.${cmd.operationId}`,
          `no subsystem test case asserts expected request ${op.method} ${op.basePath}${op.path}`,
        );
      }
    }
  }

  return { findings, model, operations, uses, safetyCases, commandCases };
}

const escapeCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Renders the safety traceability matrix (`SAF-*` x Command x UI element x Subsystem test case). */
export function renderDeviceSafetyMatrix(out: DeviceValidationOutput): string {
  const { model } = out;
  if (!model) return '';
  const lines = [
    `# Device safety matrix: ${model.device}`,
    '',
    '| Rule | Kind | Statement | Commands | Screen elements | Subsystem cases |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const [id, rule] of model.safety) {
    const cmds = [...model.commands.values()].filter((c) => c.safety.includes(id));
    const els = cmds.flatMap((c) =>
      (out.uses.get(c.operationId) ?? []).map((u) => `\`${u.element}\``),
    );
    const cases = out.safetyCases.get(id);
    lines.push(
      `| ${id} | ${rule.kind} | ${escapeCell(rule.statement)} | ${cmds.map((c) => `\`${c.operationId}\``).join(', ') || '—'} | ${[...new Set(els)].join(', ') || '—'} | ${cases ? cases.join(', ') || '**none**' : 'not checked'} |`,
    );
  }
  lines.push(
    '',
    '| Command | Allowed in | Confirm | Priority | Screen elements | Cases asserting request |',
    '| --- | --- | --- | --- | --- | --- |',
  );
  for (const c of model.commands.values()) {
    const els = (out.uses.get(c.operationId) ?? []).map((u) => `\`${u.element}\` (${u.screen})`);
    const cases = out.commandCases.get(c.operationId);
    lines.push(
      `| \`${c.operationId}\` | ${c.allowedIn === 'any' ? 'any' : c.allowedIn.join(', ')} | ${c.confirm} | ${c.priority} | ${els.join(', ') || (c.ui === 'none' ? 'none (ui: none)' : '—')} | ${cases ? cases.join(', ') || '—' : 'not checked'} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

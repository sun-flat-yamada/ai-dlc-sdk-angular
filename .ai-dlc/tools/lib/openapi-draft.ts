/**
 * OpenAPI contract utilities and draft review gate (`x-draft-source` / `x-review`).
 *
 * When a device-control GUI project starts without an authored OpenAPI spec, an agent drafts one
 * from human sources (`api/sources/`, `api/examples/`, legacy services, design HTML) and records:
 *   - `x-draft-source`: provenance of an operation/schema/field
 *   - `x-review`: an undecided question (`string` or `{ question, options, safety, owner }`)
 *
 * Every remaining `x-review` key (including an empty `x-review:` caused by an unquoted `#` YAML
 * comment) fails Gate 0 so an unconfirmed draft never enters code generation.
 */
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

export interface Finding {
  level: 'error' | 'warning';
  where: string;
  message: string;
}

export interface JsonSchema {
  $ref?: string;
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number | boolean;
  exclusiveMaximum?: number | boolean;
  allOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  anyOf?: JsonSchema[];
}

export interface OperationInfo {
  operationId: string;
  method: string;
  path: string;
  requestSchema?: JsonSchema;
  responseSchema?: JsonSchema;
  responseCodes: string[];
  /** Path prefix from the first OpenAPI `servers` entry (`/api/v1`); requests on the wire carry it. */
  basePath: string;
  /** `x-ui-binding: shared` — used by shared modules (e.g. the status bar), not bound per screen. */
  shared: boolean;
  file: string;
}

export interface ReviewMark {
  file: string;
  where: string;
  question: string;
  options: string[];
  safety: boolean;
  owner: string;
  source: string;
}

export interface OpenApiDoc {
  file: string;
  doc: unknown;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const METHODS = ['get', 'put', 'post', 'patch', 'delete', 'head', 'options', 'trace'] as const;
const WRITE_METHODS = new Set(['put', 'post', 'patch', 'delete']);
const OPERATION_ID_RE = /^[a-z][A-Za-z0-9]*$/;

export function resolveRef(
  doc: unknown,
  schema: JsonSchema | undefined,
  depth = 0,
): JsonSchema | undefined {
  if (!schema || depth > 20) return schema;
  if (schema.$ref?.startsWith('#/')) {
    const target = schema.$ref
      .slice(2)
      .split('/')
      .reduce<unknown>(
        (node, key) =>
          (node as Record<string, unknown> | undefined)?.[
            key.replace(/~1/g, '/').replace(/~0/g, '~')
          ],
        doc,
      );
    return resolveRef(doc, target as JsonSchema | undefined, depth + 1);
  }
  return schema;
}

/** Property names of an object schema, following $ref and allOf / oneOf / anyOf. */
export function propertiesOf(
  doc: unknown,
  schema: JsonSchema | undefined,
  seen = new Set<JsonSchema>(),
): Map<string, JsonSchema> {
  const out = new Map<string, JsonSchema>();
  const s = resolveRef(doc, schema);
  if (!s || seen.has(s)) return out;
  seen.add(s);
  for (const [k, v] of Object.entries(s.properties ?? {})) out.set(k, v);
  for (const part of [...(s.allOf ?? []), ...(s.oneOf ?? []), ...(s.anyOf ?? [])]) {
    for (const [k, v] of propertiesOf(doc, part, seen)) out.set(k, v);
  }
  return out;
}

export function requiredOf(
  doc: unknown,
  schema: JsonSchema | undefined,
  seen = new Set<JsonSchema>(),
): string[] {
  const s = resolveRef(doc, schema);
  if (!s || seen.has(s)) return [];
  seen.add(s);
  return [...(s.required ?? []), ...(s.allOf ?? []).flatMap((p) => requiredOf(doc, p, seen))];
}

/** Resolves the JsonSchema at `$.a.b`. Returns `false` if missing, or `undefined` if untyped. */
export function schemaAtPath(
  doc: unknown,
  schema: JsonSchema | undefined,
  jsonPath: string,
): JsonSchema | false | undefined {
  const parts = jsonPath
    .replace(/^\$\.?/, '')
    .split('.')
    .filter(Boolean);
  let current = resolveRef(doc, schema);
  for (const part of parts) {
    if (!current) return undefined;
    const props = propertiesOf(doc, current);
    if (props.size === 0) return undefined;
    const next = props.get(part);
    if (!next) return false;
    current = resolveRef(doc, next);
  }
  return current;
}

/** Collects enum values from a schema, following $ref and allOf / oneOf / anyOf safely. */
export function enumOf(
  doc: unknown,
  schema: JsonSchema | undefined,
  seen = new Set<JsonSchema>(),
): unknown[] | undefined {
  const s = resolveRef(doc, schema);
  if (!s || seen.has(s)) return undefined;
  seen.add(s);
  const values: unknown[] = [];
  const add = (v: unknown) => {
    if (!values.includes(v)) values.push(v);
  };
  if (Array.isArray(s.enum)) {
    for (const v of s.enum) add(v);
  }
  for (const part of [...(s.allOf ?? []), ...(s.oneOf ?? []), ...(s.anyOf ?? [])]) {
    const nested = enumOf(doc, part, seen);
    if (nested) for (const v of nested) add(v);
  }
  return values.length > 0 ? values : undefined;
}

/** Checks that `$.a.b` exists in the schema. Returns undefined when it cannot be decided. */
export function schemaHasPath(
  doc: unknown,
  schema: JsonSchema | undefined,
  jsonPath: string,
): boolean | undefined {
  const resolved = schemaAtPath(doc, schema, jsonPath);
  if (resolved === false) return false;
  return resolved ? true : undefined;
}

/** Path part of an OpenAPI server URL (`/api/v1`, `https://host/api/v1`); '' when absent. */
export function serverBasePath(url: string | undefined): string {
  if (!url) return '';
  let p = url;
  try {
    p = new URL(url).pathname;
  } catch {
    // relative server URL such as /api/v1
  }
  return p.replace(/\/+$/, '');
}

/** Matches `/items/{id}` style OpenAPI path templates against a concrete path (query string ignored). */
export function openApiPathMatches(template: string, actual: string): boolean {
  const pattern = template
    .split(/(\{[^}]+\})/)
    .map((part) => (part.startsWith('{') ? '[^/]+' : part.replace(/[.*+?^$()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${pattern}/?$`).test(actual.split('?')[0]!);
}

/** The operation a concrete request (`PUT /api/v1/network/ipv4`) is sent to, if any. */
export function findOperationForRequest(
  operations: Iterable<OperationInfo>,
  method: string,
  requestPath: string,
): OperationInfo | undefined {
  for (const op of operations) {
    if (
      op.method === method.toUpperCase() &&
      openApiPathMatches(op.basePath + op.path, requestPath)
    )
      return op;
  }
  return undefined;
}

export function loadOperationsFromDoc(doc: unknown, file: string): OperationInfo[] {
  const typed = (isObj(doc) ? doc : {}) as {
    paths?: Record<string, Record<string, unknown>>;
    servers?: { url?: string }[];
  };
  const basePath = serverBasePath(typed.servers?.[0]?.url);
  const operations: OperationInfo[] = [];
  for (const [p, rawItem] of Object.entries(typed.paths ?? {})) {
    const item = derefAny(doc, rawItem);
    if (!isObj(item)) continue;
    for (const method of ['get', 'put', 'post', 'patch', 'delete']) {
      const op = item[method] as
        | {
            operationId?: string;
            'x-ui-binding'?: string;
            requestBody?: { content?: Record<string, { schema?: JsonSchema }> };
            responses?: Record<string, unknown>;
          }
        | undefined;
      if (!op?.operationId) continue;
      const responses = op.responses ?? {};
      const okCode = Object.keys(responses).find((c) => /^2\d\d$/.test(c));
      const okResp = okCode
        ? (derefAny(doc, responses[okCode]) as
            { content?: Record<string, { schema?: JsonSchema }> } | undefined)
        : undefined;
      const reqBody = derefAny(doc, op.requestBody) as
        { content?: Record<string, { schema?: JsonSchema }> } | undefined;
      operations.push({
        operationId: op.operationId,
        method: method.toUpperCase(),
        path: p,
        requestSchema: reqBody?.content?.['application/json']?.schema,
        responseSchema: okResp?.content?.['application/json']?.schema,
        responseCodes: Object.keys(responses),
        basePath,
        shared: op['x-ui-binding'] === 'shared',
        file,
      });
    }
  }
  return operations;
}

export function loadOperations(file: string): { doc: unknown; operations: OperationInfo[] } {
  const text = readFileSync(file, 'utf8');
  const doc: unknown = file.endsWith('.json') ? JSON.parse(text) : parse(text);
  return { doc, operations: loadOperationsFromDoc(doc, file) };
}

/**
 * Collects string `enum` values declared on the `code` property of JSON error responses for the
 * given HTTP status code(s) across OpenAPI documents. Returns an empty array when no `code` enum
 * is declared (e.g. free-form `type: string`).
 */
export function errorCodeEnumsForStatus(
  docs: readonly OpenApiDoc[],
  httpStatuses: readonly string[],
): string[] {
  const want = new Set(httpStatuses);
  const out = new Set<string>();
  for (const { doc } of docs) {
    const typed = (isObj(doc) ? doc : {}) as { paths?: Record<string, unknown> };
    for (const rawItem of Object.values(typed.paths ?? {})) {
      const item = derefAny(doc, rawItem);
      if (!isObj(item)) continue;
      for (const method of ['get', 'put', 'post', 'patch', 'delete']) {
        const op = item[method] as { responses?: Record<string, unknown> } | undefined;
        if (!op?.responses) continue;
        for (const [status, rawResp] of Object.entries(op.responses)) {
          if (!want.has(status)) continue;
          const resp = derefAny(doc, rawResp) as
            { content?: Record<string, { schema?: JsonSchema }> } | undefined;
          const schema = resp?.content?.['application/json']?.schema;
          if (!schema) continue;
          const codeSchema = schemaAtPath(doc, schema, 'code');
          if (!codeSchema) continue;
          const vals = enumOf(doc, codeSchema);
          if (vals) {
            for (const v of vals) if (typeof v === 'string') out.add(v);
          }
        }
      }
    }
  }
  return [...out];
}

const seg = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`);

function derefAny(doc: unknown, v: unknown, seen = new Set<string>()): unknown {
  if (!isObj(doc) || !isObj(v) || typeof v['$ref'] !== 'string') return v;
  const ref = v['$ref'];
  if (!ref.startsWith('#/') || seen.has(ref)) return v;
  seen.add(ref);
  let cur: unknown = doc;
  for (const part of ref.slice(2).split('/')) {
    cur = isObj(cur) ? cur[part.replace(/~1/g, '/').replace(/~0/g, '~')] : undefined;
  }
  return derefAny(doc, cur, seen);
}

/**
 * Collects every open `x-review` mark in an OpenAPI document, inheriting the nearest
 * `x-draft-source` provenance from ancestors or siblings.
 */
export function reviewMarks(doc: unknown, file: string): ReviewMark[] {
  const marks: ReviewMark[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown, at: string, source: string, sourceAt: string) => {
    if (typeof v === 'object' && v !== null) {
      if (seen.has(v)) return;
      seen.add(v);
    }
    if (Array.isArray(v)) {
      for (const [i, x] of v.entries()) walk(x, `${at}[${i}]`, source, sourceAt);
      return;
    }
    if (!isObj(v)) return;
    const own = typeof v['x-draft-source'] === 'string';
    const here = own ? (v['x-draft-source'] as string) : source;
    const hereAt = own ? at : sourceAt;
    if ('x-review' in v) {
      const r = v['x-review'];
      const m = isObj(r) ? r : {};
      const empty = r === null || r === undefined || r === false || r === '';
      const list = (x: unknown) =>
        Array.isArray(x) ? x.map(String) : x === undefined ? [] : [String(x)];
      marks.push({
        file,
        where: at.replace(/^\./, '') || '(document)',
        question: empty
          ? '(empty x-review: quote the question, since an unquoted # starts a YAML comment)'
          : typeof r === 'string'
            ? r
            : typeof m['question'] === 'string'
              ? m['question']
              : JSON.stringify(r),
        options: list(m['options']),
        safety: m['safety'] === true,
        owner: typeof m['owner'] === 'string' ? m['owner'] : '',
        source:
          own || !here ? here : `${here} (from ${hereAt.replace(/^\./, '') || 'the document'})`,
      });
    }
    for (const [k, x] of Object.entries(v)) {
      if (k !== 'x-review') walk(x, `${at}${seg(k)}`, here, hereAt);
    }
  };
  walk(doc, '', '', '');
  return marks;
}

function unboundedNumbers(doc: Obj, schema: unknown, at: string, out: string[], depth = 0): void {
  const s = derefAny(doc, schema);
  if (!isObj(s) || depth > 6) return;
  const rawType = s['type'];
  const types = Array.isArray(rawType) ? rawType : [rawType];
  const low = s['minimum'] !== undefined || typeof s['exclusiveMinimum'] === 'number';
  const high = s['maximum'] !== undefined || typeof s['exclusiveMaximum'] === 'number';
  if (
    types.some((t) => t === 'number' || t === 'integer') &&
    !Array.isArray(s['enum']) &&
    s['const'] === undefined &&
    (!low || !high)
  ) {
    out.push(at || '(body)');
  }
  if (isObj(s['properties'])) {
    for (const [k, p] of Object.entries(s['properties'])) {
      unboundedNumbers(doc, p, at ? `${at}.${k}` : k, out, depth + 1);
    }
  }
  if (s['items'] !== undefined) unboundedNumbers(doc, s['items'], `${at}[]`, out, depth + 1);
  for (const key of ['allOf', 'oneOf', 'anyOf']) {
    const arr = s[key];
    if (Array.isArray(arr)) {
      for (const x of arr) unboundedNumbers(doc, x, at, out, depth + 1);
    }
  }
}

function hasErrorCodeProperty(doc: Obj, response: unknown): boolean {
  const r = derefAny(doc, response);
  if (!isObj(r) || !isObj(r['content'])) return false;
  for (const media of Object.values(r['content'])) {
    const s = derefAny(doc, isObj(media) ? media['schema'] : undefined);
    const seen = new Set<unknown>();
    const check = (x: unknown): boolean => {
      const t = derefAny(doc, x);
      if (!isObj(t) || seen.has(t)) return false;
      seen.add(t);
      if (isObj(t['properties']) && 'code' in t['properties']) return true;
      return ['allOf', 'oneOf', 'anyOf'].some(
        (k) => Array.isArray(t[k]) && (t[k] as unknown[]).some(check),
      );
    };
    if (check(s)) return true;
  }
  return false;
}

/**
 * Standalone OpenAPI readiness & draft check for device-control GUIs.
 * Reports missing/duplicate `operationId`s, write commands without error responses or error `code`,
 * unbounded numeric request fields, missing `servers`, and any remaining `x-review` marks.
 */
export function checkOpenApiDraft(docs: OpenApiDoc[]): {
  findings: Finding[];
  marks: ReviewMark[];
  operations: number;
} {
  const findings: Finding[] = [];
  const err = (where: string, message: string) => findings.push({ level: 'error', where, message });
  const warn = (where: string, message: string) =>
    findings.push({ level: 'warning', where, message });
  const ids = new Map<string, string>();
  const marks: ReviewMark[] = [];
  let operations = 0;

  for (const { file, doc } of docs) {
    if (!isObj(doc)) {
      err(file, 'OpenAPI document must be a YAML or JSON object');
      continue;
    }
    if (typeof doc['openapi'] !== 'string' || !/^3\./.test(doc['openapi'])) {
      err(`${file}#openapi`, 'declare `openapi: 3.0.3` or `3.1.x`');
    }
    if (!Array.isArray(doc['servers']) || doc['servers'].length === 0) {
      warn(
        `${file}#servers`,
        'no servers declared: specify the base path called by the GUI (e.g. servers: [{ url: /api/v1 }])',
      );
    }
    const pathsObj = doc['paths'];
    if (!isObj(pathsObj) || Object.keys(pathsObj).length === 0) {
      err(`${file}#paths`, 'no paths declared');
      marks.push(...reviewMarks(doc, file));
      continue;
    }
    for (const [p, raw] of Object.entries(pathsObj)) {
      const item = derefAny(doc, raw);
      if (!isObj(item)) continue;
      for (const method of METHODS) {
        const op = item[method];
        if (!isObj(op)) continue;
        operations++;
        const at = `${file}#paths${seg(p)}.${method}`;
        const opId = op['operationId'];
        if (typeof opId !== 'string' || !opId.trim()) {
          err(
            at,
            'missing operationId: UI bindings, device model, and tests reference operations by operationId',
          );
        } else {
          if (!OPERATION_ID_RE.test(opId)) {
            warn(`${at}.operationId`, `"${opId}" is not lowerCamelCase (e.g. startRun)`);
          }
          const prev = ids.get(opId);
          if (prev) {
            err(`${at}.operationId`, `duplicate operationId "${opId}" (already used by ${prev})`);
          } else {
            ids.set(opId, `${method.toUpperCase()} ${p}`);
          }
        }
        const responses = isObj(op['responses']) ? op['responses'] : {};
        const codes = Object.keys(responses);
        if (codes.length === 0) {
          err(`${at}.responses`, 'no responses declared');
        } else if (!codes.some((c) => /^2(\d\d|XX)$/i.test(c))) {
          warn(`${at}.responses`, 'no 2xx response declared');
        }
        if (WRITE_METHODS.has(method)) {
          const errorCodes = codes.filter((c) => /^[45](\d\d|XX)$/i.test(c) || c === 'default');
          if (errorCodes.length === 0) {
            warn(
              `${at}.responses`,
              'write command declares no error response (409 for state/interlock conflict, 400 for validation, 503 when busy)',
            );
          }
          for (const c of errorCodes) {
            if (!hasErrorCodeProperty(doc, responses[c])) {
              warn(
                `${at}.responses.${c}`,
                'error response schema has no `code` property: GUI cannot distinguish different refusals sharing the same HTTP status',
              );
            }
          }
          const body = derefAny(doc, op['requestBody']);
          if (isObj(body) && isObj(body['content'])) {
            for (const media of Object.values(body['content'])) {
              const unbounded: string[] = [];
              unboundedNumbers(doc, isObj(media) ? media['schema'] : undefined, '', unbounded);
              for (const field of unbounded) {
                warn(
                  `${at}.requestBody`,
                  `numeric field "${field}" has no minimum and maximum bounds`,
                );
              }
            }
          }
        }
      }
    }
    marks.push(...reviewMarks(doc, file));
  }

  for (const m of marks) {
    err(
      `${m.file}#${m.where}`,
      `OpenAPI spec still has open x-review${m.safety ? ' [safety]' : ''}: ${m.question}`,
    );
  }

  return { findings, marks, operations };
}

const escapeCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Renders open `x-review` marks as a Markdown decision sheet (`safety: true` sorted first). */
export function renderOpenApiReviewMarkdown(marks: ReviewMark[]): string {
  const rows = [...marks].sort((a, b) => Number(b.safety) - Number(a.safety));
  const lines = [
    '# OpenAPI: open review items',
    '',
    `${rows.length} item(s). Answer each item, update the OpenAPI spec, and delete its \`x-review\` key.`,
    '',
    '| # | Safety | File | Where | Question | Options | Owner | Source | Answer |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  rows.forEach((m, i) => {
    lines.push(
      `| ${i + 1} | ${m.safety ? 'yes' : ''} | ${escapeCell(m.file)} | \`${escapeCell(m.where)}\` | ${escapeCell(m.question)} | ${escapeCell(m.options.join(' / '))} | ${escapeCell(m.owner)} | ${escapeCell(m.source)} |  |`,
    );
  });
  return `${lines.join('\n')}\n`;
}

/**
 * What the target workspace's Angular version needs and allows: the Node.js range, the test runner
 * and linter angular.json wires, the gate commands that fit them, and which Angular APIs exist.
 *
 * The harness itself runs on its own Node.js (22.22+ / 24.15+ / 26+). An older Angular (12 needs
 * Node 12 or 14) cannot be built on that Node, so the sandbox can carry a second, "project" Node
 * (`PROJECT_NODE_VERSION` in .devcontainer/devcontainer.json). Read-only: files and `node --version`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type Version = [number, number, number];

export function parseVersion(text: string): Version | null {
  const m = /^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(text);
  if (!m) return null;
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
}

export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

interface Comparator {
  op: '>=' | '>' | '<=' | '<' | '=';
  v: Version;
}

const isWild = (p: string | undefined) => p === undefined || p === '*' || p === 'x' || p === 'X';

/** One node-semver comparator token (^, ~, >=, >, <=, <, =, bare and x-ranges) as plain comparators. */
function expandToken(token: string): Comparator[] | null {
  const m =
    /^(\^|~|>=|<=|>|<|=)?\s*v?(\*|x|X|\d+)(?:\.(\*|x|X|\d+))?(?:\.(\*|x|X|\d+))?(?:[-+][0-9A-Za-z.-]*)?$/.exec(
      token,
    );
  if (!m) return null;
  const op = m[1] ?? '';
  if (isWild(m[2])) return [];
  const major = Number(m[2]);
  const minorWild = isWild(m[3]);
  const patchWild = isWild(m[4]);
  const minor = minorWild ? 0 : Number(m[3]);
  const patch = patchWild ? 0 : Number(m[4]);
  const base: Version = [major, minor, patch];
  const partialUpper: Version = minorWild ? [major + 1, 0, 0] : [major, minor + 1, 0];
  switch (op) {
    case '^': {
      const upper: Version =
        major > 0 ? [major + 1, 0, 0] : minor > 0 || minorWild ? partialUpper : [0, 0, patch + 1];
      return [
        { op: '>=', v: base },
        { op: '<', v: upper },
      ];
    }
    case '~':
      return [
        { op: '>=', v: base },
        { op: '<', v: minorWild ? [major + 1, 0, 0] : [major, minor + 1, 0] },
      ];
    case '>=':
    case '<':
      return [{ op, v: base }];
    case '>':
      return patchWild ? [{ op: '>=', v: partialUpper }] : [{ op: '>', v: base }];
    case '<=':
      return patchWild ? [{ op: '<', v: partialUpper }] : [{ op: '<=', v: base }];
    default:
      return patchWild
        ? [
            { op: '>=', v: base },
            { op: '<', v: partialUpper },
          ]
        : [{ op: '=', v: base }];
  }
}

/** A range as alternatives (`||`) of comparator sets; null when it cannot be parsed. */
export function parseRange(range: string): Comparator[][] | null {
  const sets: Comparator[][] = [];
  for (const alt of range.split('||')) {
    let text = alt.trim();
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(text);
    if (hyphen) text = `>=${hyphen[1]} <=${hyphen[2]}`;
    const tokens = text
      .replace(/(\^|~|>=|<=|>|<|=)\s+/g, '$1')
      .split(/\s+/)
      .filter(Boolean);
    const set: Comparator[] = [];
    for (const token of tokens.length ? tokens : ['*']) {
      const expanded = expandToken(token);
      if (!expanded) return null;
      set.push(...expanded);
    }
    sets.push(set);
  }
  return sets;
}

export function satisfies(version: Version, range: string): boolean | null {
  const sets = parseRange(range);
  if (!sets) return null;
  return sets.some((set) =>
    set.every(({ op, v }) => {
      const c = compareVersions(version, v);
      if (op === '>=') return c >= 0;
      if (op === '>') return c > 0;
      if (op === '<=') return c <= 0;
      if (op === '<') return c < 0;
      return c === 0;
    }),
  );
}

/** The lowest version a dependency range allows (`~12.2.0` → 12.2.0). */
export function minVersion(range: string): Version | null {
  const sets = parseRange(range);
  if (!sets) return null;
  let best: Version | null = null;
  for (const set of sets) {
    const lows: Version[] = [];
    for (const c of set) {
      if (c.op === '>=' || c.op === '=') lows.push(c.v);
      else if (c.op === '>') lows.push([c.v[0], c.v[1], c.v[2] + 1]);
    }
    const low = lows.length
      ? lows.reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b))
      : ([0, 0, 0] as Version);
    if (!best || compareVersions(low, best) < 0) best = low;
  }
  return best;
}

/**
 * Node.js and TypeScript per Angular major, from angular.dev "Version compatibility" (12-21) and
 * @angular/core 22's engines. The first source: the packages' own `engines` leave the top open
 * (Angular 12 says `^12.14.1 || >=14.0.0`, yet does not build on Node 17+).
 */
export const NODE_BY_ANGULAR: Record<number, { node: string; typescript: string }> = {
  12: { node: '^12.14.0 || ^14.15.0', typescript: '>=4.2.3 <4.4.0' },
  13: { node: '^12.20.0 || ^14.15.0 || ^16.10.0', typescript: '>=4.4.3 <4.7.0' },
  14: { node: '^14.15.0 || ^16.10.0', typescript: '>=4.6.2 <4.9.0' },
  15: { node: '^14.20.0 || ^16.13.0 || ^18.10.0', typescript: '>=4.8.2 <5.0.0' },
  16: { node: '^16.14.0 || ^18.10.0', typescript: '>=4.9.3 <5.2.0' },
  17: { node: '^18.13.0 || ^20.9.0', typescript: '>=4.9.3 <5.5.0' },
  18: { node: '^18.19.1 || ^20.11.1 || ^22.0.0', typescript: '>=5.4.0 <5.6.0' },
  19: { node: '^18.19.1 || ^20.11.1 || ^22.0.0', typescript: '>=5.5.0 <5.9.0' },
  20: { node: '^20.19.0 || ^22.12.0 || ^24.0.0', typescript: '>=5.8.0 <6.0.0' },
  21: { node: '^20.19.0 || ^22.12.0 || ^24.0.0', typescript: '>=5.9.0 <6.0.0' },
  22: { node: '^22.22.3 || ^24.15.0 || >=26.0.0', typescript: '>=6.0.0 <6.1.0' },
};

/** Angular APIs the skills name, with the release a project needs before using them. */
export const ANGULAR_FEATURES: { id: string; since: Version; use: string; before: string }[] = [
  { id: 'inject', since: [14, 0, 0], use: '`inject()`', before: 'constructor injection' },
  {
    id: 'standalone',
    since: [15, 0, 0],
    use: 'standalone components',
    before: 'components declared in an `NgModule`',
  },
  {
    id: 'loadComponent',
    since: [15, 0, 0],
    use: 'routes with `loadComponent`',
    before: 'routes with `component` (or `loadChildren` to an `NgModule`)',
  },
  {
    id: 'provideHttpClient',
    since: [15, 0, 0],
    use: '`provideHttpClient()` / `provideHttpClientTesting()`',
    before: '`HttpClientModule` / `HttpClientTestingModule`',
  },
  {
    id: 'signals',
    since: [17, 0, 0],
    use: '`signal` / `computed` for state',
    before: 'component fields, RxJS `BehaviorSubject` and the `async` pipe',
  },
  {
    id: 'controlFlow',
    since: [17, 0, 0],
    use: 'built-in control flow (`@if`, `@for` with `track`)',
    before: '`*ngIf` / `*ngFor` with `trackBy`',
  },
  {
    id: 'signalIO',
    since: [17, 3, 0],
    use: '`input()` / `output()` functions',
    before: '`@Input()` / `@Output()` decorators',
  },
];

export type UnitRunner = 'karma' | 'unit-test' | 'jest' | 'other' | 'none';

export interface AngularEnv {
  angularWorkspace: boolean;
  project: string | null;
  angular: { version: string | null; major: number | null; installed: boolean };
  typescript: { version: string | null; required: string | null; fits: boolean | null };
  node: {
    /** Range the Angular version needs; null when unknown. */
    required: string | null;
    /** `node --version` of the Node the project commands run on. */
    project: string | null;
    projectFits: boolean | null;
    /** The harness's own Node.js. */
    harness: string;
    harnessFits: boolean | null;
    /** Major to install as the project Node when the harness Node does not fit. */
    recommended: string | null;
  };
  unitRunner: UnitRunner;
  unitBuilder: string | null;
  lintConfigured: boolean;
  /** Gate commands that fit this workspace. lint is null when no linter is configured. */
  commands: { build: string[]; lint: string[] | null; unit: string[] };
  /** Default coverage directory of the unit runner (`coverage/<project>`). */
  coverageDir: string | null;
  features: { id: string; available: boolean; use: string }[];
  warnings: string[];
}

function readJson(file: string): Record<string, unknown> | null {
  if (!existsSync(file)) return null;
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

function dependencyRange(pkg: Record<string, unknown> | null, name: string): string | null {
  if (!pkg) return null;
  return str(obj(pkg['dependencies'])[name]) ?? str(obj(pkg['devDependencies'])[name]);
}

/** The newest even (LTS) major inside `required`. */
export function recommendNode(required: string | null): string | null {
  if (!required) return null;
  for (let major = 30; major >= 4; major -= 2)
    if (satisfies([major, 999, 999], required)) return String(major);
  return null;
}

/** `node --version` on PATH (the Node the project commands use). */
export function nodeOnPath(cwd: string): string | null {
  const r = spawnSync('node', ['--version'], {
    cwd,
    encoding: 'utf8',
    timeout: 10_000,
    shell: process.platform === 'win32',
  });
  return r.status === 0 ? str(r.stdout) : null;
}

/** The application project angular.json builds: `preferred`, defaultProject or the first application. */
export function angularProjectOf(
  angularJson: Record<string, unknown> | null,
  preferred?: string,
): string | null {
  const projects = obj(angularJson?.['projects']);
  const names = Object.keys(projects);
  const fallback = str(angularJson?.['defaultProject']);
  return (
    (preferred && projects[preferred] ? preferred : null) ??
    (fallback && projects[fallback] ? fallback : null) ??
    names.find((n) => obj(projects[n])['projectType'] === 'application') ??
    names[0] ??
    null
  );
}

export interface InspectOptions {
  /** angular.json project to read (config `project.angularProject`). */
  angularProject?: string;
  /** Version of the Node.js the project commands run on (default: `node --version` on PATH). */
  projectNode?: string | null;
  /** Version of the harness's own Node.js (default: this process). */
  harnessNode?: string;
}

export function inspectAngular(root: string, options: InspectOptions = {}): AngularEnv {
  const pkg = readJson(path.join(root, 'package.json'));
  const angularJson = readJson(path.join(root, 'angular.json'));
  const warnings: string[] = [];

  const installedCore = readJson(
    path.join(root, 'node_modules', '@angular', 'core', 'package.json'),
  );
  const installedVersion = str(installedCore?.['version']);
  const declared = dependencyRange(pkg, '@angular/core');
  const version: Version | null =
    (installedVersion ? parseVersion(installedVersion) : null) ??
    (declared ? minVersion(declared) : null);
  const major = version ? version[0] : null;

  const table = major !== null ? NODE_BY_ANGULAR[major] : undefined;
  const engines = str(obj(installedCore?.['engines'])['node']);
  let required: string | null = table?.node ?? null;
  if (!required && engines && parseRange(engines)) {
    required = engines;
    warnings.push(
      `Angular ${major} is newer than the built-in table; using @angular/core's engines (${engines}). Check angular.dev/reference/versions.`,
    );
  } else if (!required && major !== null) {
    warnings.push(
      `Angular ${major} is not in the built-in table and its dependencies are not installed; the Node.js it needs is unknown.`,
    );
  }

  const harness = options.harnessNode ?? process.versions.node;
  const harnessVersion = parseVersion(harness);
  const harnessFits = required && harnessVersion ? satisfies(harnessVersion, required) : null;
  const projectNode =
    options.projectNode === undefined ? nodeOnPath(root) : (options.projectNode ?? null);
  const projectVersion = projectNode ? parseVersion(projectNode) : null;
  const projectFits = required && projectVersion ? satisfies(projectVersion, required) : null;
  const recommended = harnessFits === false ? recommendNode(required) : null;
  if (projectFits === false) {
    let line = `The project commands run on Node ${projectNode}, outside the ${required} that Angular ${major} needs. Set PROJECT_NODE_VERSION in .devcontainer/devcontainer.json (e.g. "${recommendNode(required) ?? ''}") and rebuild the sandbox (docs/adoption-guide.md).`;
    if (major !== null && major <= 13 && projectVersion && projectVersion[0] >= 17)
      line += ' On this Node the build fails with ERR_OSSL_EVP_UNSUPPORTED.';
    warnings.push(line);
  }

  const tsInstalled = str(
    readJson(path.join(root, 'node_modules', 'typescript', 'package.json'))?.['version'],
  );
  const tsDeclared = dependencyRange(pkg, 'typescript');
  const tsMin = tsDeclared ? minVersion(tsDeclared) : null;
  const tsVersion = tsInstalled ?? (tsMin ? tsMin.join('.') : null);
  const tsRequired = table?.typescript ?? null;
  const tsParsed = tsVersion ? parseVersion(tsVersion) : null;
  const tsFits = tsParsed && tsRequired ? satisfies(tsParsed, tsRequired) : null;
  if (tsFits === false)
    warnings.push(
      `TypeScript ${tsVersion} is outside the ${tsRequired} that Angular ${major} supports.`,
    );

  const project = angularProjectOf(angularJson, options.angularProject);
  const projectDef = obj(obj(angularJson?.['projects'])[project ?? '']);
  const architect = obj(projectDef['architect'] ?? projectDef['targets']);
  const builderOf = (target: string) => str(obj(architect[target])['builder']);
  const testBuilder = builderOf('test');
  const lintBuilder = builderOf('lint');

  let unitRunner: UnitRunner = 'none';
  let unit: string[] = ['npx', 'ng', 'test', '--no-watch', '--coverage'];
  if (testBuilder?.endsWith(':karma')) {
    unitRunner = 'karma';
    // karma.conf.js of a generated project launches a visible Chrome; the sandbox has no display.
    unit = ['npx', 'ng', 'test', '--watch=false', '--code-coverage', '--browsers=ChromeHeadless'];
  } else if (testBuilder === '@angular/build:unit-test') {
    unitRunner = 'unit-test';
  } else if (testBuilder?.includes('jest')) {
    unitRunner = 'jest';
    unit = ['npx', 'ng', 'test', '--coverage'];
  } else if (testBuilder) {
    unitRunner = 'other';
    warnings.push(
      `angular.json's test target uses ${testBuilder}; set gates.unit.command to its coverage command.`,
    );
  }

  const features = ANGULAR_FEATURES.map((f) => {
    const available = version !== null && compareVersions(version, f.since) >= 0;
    return {
      id: f.id,
      available,
      use: available
        ? f.use
        : `${f.before} (${f.use} only from Angular ${f.since[0]}.${f.since[1]})`,
    };
  });

  return {
    angularWorkspace: angularJson !== null,
    project,
    angular: {
      version: installedVersion ?? (version ? version.join('.') : null),
      major,
      installed: installedVersion !== null,
    },
    typescript: { version: tsVersion, required: tsRequired, fits: tsFits },
    node: { required, project: projectNode, projectFits, harness, harnessFits, recommended },
    unitRunner,
    unitBuilder: testBuilder,
    lintConfigured: lintBuilder !== null,
    commands: {
      build: ['npx', 'ng', 'build', '--configuration', 'production'],
      lint: lintBuilder ? ['npx', 'ng', 'lint'] : null,
      unit,
    },
    coverageDir: project ? `coverage/${project}` : null,
    features,
    warnings,
  };
}

/** Plain-text report (`npm run aidlc:env`) and the toolchain section of the agent prompts. */
export function renderAngularEnv(env: AngularEnv): string {
  const n = env.node;
  const lines = [
    `Angular: ${env.angular.version ?? 'unknown'}${env.angular.installed ? '' : ' (lowest version package.json allows; dependencies not installed)'}`,
    `TypeScript: ${env.typescript.version ?? 'unknown'}${env.typescript.required ? ` (supported: ${env.typescript.required})` : ''}`,
    `Node.js the project needs: ${n.required ?? 'unknown'}`,
    `  project commands run on: ${n.project ?? 'not found'}${n.projectFits === false ? '  <- outside the needed range' : n.projectFits ? ' (fits)' : ''}`,
    `  harness runs on: v${n.harness.replace(/^v/, '')}${n.harnessFits === false ? ` (does not fit: the project needs its own Node${n.recommended ? `, e.g. PROJECT_NODE_VERSION "${n.recommended}"` : ''})` : ''}`,
    `Unit tests: ${env.unitRunner}${env.unitBuilder ? ` (${env.unitBuilder})` : ''}`,
    `Lint: ${env.lintConfigured ? 'configured' : 'none configured (the lint gate stays off)'}`,
    'Gate commands that fit:',
    `  build: ${env.commands.build.join(' ')}`,
    `  lint:  ${env.commands.lint?.join(' ') ?? '-'}`,
    `  unit:  ${env.commands.unit.join(' ')}`,
    'Write code with:',
    ...env.features.map((f) => `  - ${f.use}`),
  ];
  if (env.warnings.length) lines.push('Warnings:', ...env.warnings.map((w) => `  ! ${w}`));
  return `${lines.join('\n')}\n`;
}

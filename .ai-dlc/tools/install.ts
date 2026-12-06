/**
 * Installs the AI-DLC SDK into an EXISTING Angular repository without touching its source code.
 *
 *   npm run aidlc:install -- --target ../my-panel-app [--dry-run] [--with-sample] [--force]
 *
 * Copies .ai-dlc/{tools,config,references,inputs,outputs} skeletons, .github/skills/ and the
 * sandbox (.devcontainer/ + scripts/sandbox.ts), adds the aidlc:* and sandbox npm scripts and the
 * harness devDependencies, and appends .gitignore rules. Existing files are kept unless --force
 * is given. Then start the sandbox in the target (npm run sandbox -- up): it installs the
 * dependencies inside the container.
 *
 * The installer is the only harness command that does not require the sandbox: it executes no
 * project code and is how the sandbox gets into the target repository.
 *
 * Older Angular (lib/angular-env.ts): the gate commands follow the test runner and linter that
 * angular.json wires (Karma: `--watch=false --code-coverage`; no lint target: lint gate off). When
 * the Angular version cannot run on the sandbox's Node (Angular 12 needs Node 12 / 14), the sandbox
 * gets a second, project Node (PROJECT_NODE_VERSION) and the harness dependencies go to their own
 * `.ai-dlc/package.json`, installed with the harness Node, so the project's lockfile and Node stay
 * as they are.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parseDocument } from 'yaml';
import { findRepoRoot } from './lib/config.js';
import { AngularEnv, inspectAngular } from './lib/angular-env.js';
import { isMain, log, runCli } from './lib/cli.js';

export const HARNESS_DEV_DEPENDENCIES = [
  '@playwright/test',
  '@types/cross-spawn',
  '@types/picomatch',
  'cross-spawn',
  'exceljs',
  'picomatch',
  'tsx',
  'typescript',
  'vitest',
  'yaml',
  'zod',
] as const;

const GITIGNORE_BLOCK = `
# AI-DLC harness outputs (generated)
/.ai-dlc/outputs/**
!/.ai-dlc/outputs/**/
!/.ai-dlc/outputs/README.md
!/.ai-dlc/outputs/**/.gitkeep
/test-results/
/playwright-report/
# Vitest cache of the AI-DLC harness tests
/.ai-dlc/tools/node_modules/
# AI-DLC harness dependencies installed apart from the project (older Angular)
/.ai-dlc/node_modules/
# Extra CA certificates for the AI-DLC sandbox image (local only)
/.devcontainer/certs/*
!/.devcontainer/certs/README.md
`;

/** Runs a harness script on the sandbox's own Node when a project Node is first on PATH. */
const HARNESS_TSX = 'aidlc-node .ai-dlc/node_modules/tsx/dist/cli.mjs';
const SUBSYSTEM_CONFIG = '.ai-dlc/tools/playwright.subsystem.config.ts';
const ISOLATED_SUBSYSTEM_COMMAND = [
  'node',
  '.ai-dlc/node_modules/@playwright/test/cli.js',
  'test',
  '--config',
  SUBSYSTEM_CONFIG,
];

export interface InstallAction {
  kind:
    | 'copy'
    | 'skip'
    | 'package.json'
    | '.gitignore'
    | 'config'
    | '.ai-dlc/package.json'
    | 'devcontainer';
  target: string;
  detail: string;
}

function listFiles(
  dir: string,
  filter: (rel: string) => boolean = () => true,
  base = dir,
): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const abs = path.join(dir, name);
    const rel = path.relative(base, abs).split(path.sep).join('/');
    if (statSync(abs).isDirectory()) return listFiles(abs, filter, base);
    return filter(rel) ? [rel] : [];
  });
}

/** The Node.js version of the sandbox image (`ARG NODE_IMAGE=node:24-…`), as `24.99.0`. */
export function sandboxNodeVersion(sourceRoot: string): string {
  const file = path.join(sourceRoot, '.devcontainer', 'Dockerfile');
  const major = existsSync(file)
    ? /^ARG NODE_IMAGE=node:(\d+)/m.exec(readFileSync(file, 'utf8'))?.[1]
    : undefined;
  return `${major ?? process.versions.node.split('.')[0]}.99.0`;
}

/** The target's Angular toolchain as the sandbox will see it (before the project Node exists). */
export function inspectTarget(sourceRoot: string, targetRoot: string): AngularEnv {
  const harnessNode = sandboxNodeVersion(sourceRoot);
  return inspectAngular(targetRoot, { harnessNode, projectNode: null });
}

/** True when the target's Angular cannot run on the sandbox's Node: it gets a project Node. */
export function needsProjectNode(env: AngularEnv): boolean {
  return env.node.harnessFits === false;
}

export function planInstall(
  sourceRoot: string,
  targetRoot: string,
  options: { withSample: boolean; force: boolean },
): InstallAction[] {
  const env = inspectTarget(sourceRoot, targetRoot);
  const projectNode = needsProjectNode(env);
  const actions: InstallAction[] = [];
  const copy = (srcRel: string) => {
    const dst = path.join(targetRoot, srcRel);
    if (existsSync(dst) && !options.force)
      actions.push({ kind: 'skip', target: srcRel, detail: 'exists (use --force)' });
    else actions.push({ kind: 'copy', target: srcRel, detail: '' });
  };
  const groups: [string, (rel: string) => boolean][] = [
    ['.ai-dlc/tools', (r) => !r.startsWith('tests/') && !r.startsWith('node_modules/')],
    ['.ai-dlc/config', () => true],
    ['.ai-dlc/references', () => true],
    ['.ai-dlc/outputs', (r) => r === 'README.md' || r.endsWith('.gitkeep')],
    ['.ai-dlc/inputs', (r) => options.withSample || r.endsWith('README.md')],
    ['.github/skills', () => true],
    // The sandbox: never copy local CA certificates.
    ['.devcontainer', (r) => !r.startsWith('certs/') || r === 'certs/README.md'],
  ];
  for (const [dir, filter] of groups) {
    for (const rel of listFiles(path.join(sourceRoot, dir), filter)) copy(`${dir}/${rel}`);
  }
  copy('scripts/sandbox.ts');
  actions.push({
    kind: 'package.json',
    target: 'package.json',
    detail: projectNode
      ? 'add aidlc:* scripts (run on the sandbox Node); no devDependencies'
      : 'add aidlc:* scripts and missing harness devDependencies',
  });
  if (projectNode) {
    actions.push({
      kind: '.ai-dlc/package.json',
      target: '.ai-dlc/package.json',
      detail: 'harness dependencies, installed apart from the project with the sandbox Node',
    });
    actions.push({
      kind: 'devcontainer',
      target: '.devcontainer/devcontainer.json',
      detail: `PROJECT_NODE_VERSION "${env.node.recommended}" (Angular ${env.angular.version} needs Node ${env.node.required})`,
    });
  }
  actions.push({ kind: '.gitignore', target: '.gitignore', detail: 'append AI-DLC output rules' });
  actions.push({
    kind: 'config',
    target: '.ai-dlc/config/aidlc.config.yaml',
    detail: `set project name from angular.json; gates for ${env.unitRunner} unit tests${env.lintConfigured ? '' : ', lint off (no lint target)'}`,
  });
  return actions;
}

/**
 * Adds the aidlc:* and sandbox scripts and the harness devDependencies. With `projectNode` the
 * harness dependencies live in .ai-dlc/package.json instead, and the scripts start tsx with the
 * sandbox's own Node (`aidlc-node`), since `node` on PATH is the project's.
 */
export function mergePackageJson(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  options: { projectNode?: boolean } = {},
): Record<string, unknown> {
  const srcScripts = (source['scripts'] ?? {}) as Record<string, string>;
  const scripts = { ...((target['scripts'] ?? {}) as Record<string, string>) };
  for (const [k, v] of Object.entries(srcScripts)) {
    if (
      (k.startsWith('aidlc:') || k === 'sandbox') &&
      k !== 'aidlc:install' &&
      k !== 'aidlc:sample-excel' &&
      !(k in scripts)
    )
      scripts[k] = options.projectNode ? v.replace(/^tsx /, `${HARNESS_TSX} `) : v;
  }
  if (options.projectNode) {
    if (!('aidlc:subsystem' in scripts))
      scripts['aidlc:subsystem'] =
        `aidlc-node .ai-dlc/node_modules/@playwright/test/cli.js test --config ${SUBSYSTEM_CONFIG}`;
    return { ...target, scripts };
  }
  const devDependencies = { ...((target['devDependencies'] ?? {}) as Record<string, string>) };
  const deps = (target['dependencies'] ?? {}) as Record<string, string>;
  const srcDev = (source['devDependencies'] ?? {}) as Record<string, string>;
  for (const name of HARNESS_DEV_DEPENDENCIES) {
    if (!(name in devDependencies) && !(name in deps) && srcDev[name]) {
      // Pin @playwright/test to an exact version matching the Chromium baked into the sandbox image.
      devDependencies[name] =
        name === '@playwright/test' ? srcDev[name].replace(/^[^0-9]*/, '') : srcDev[name];
    }
  }
  const srcOverrides = (source['overrides'] ?? {}) as Record<string, unknown>;
  const overrides = { ...((target['overrides'] ?? {}) as Record<string, unknown>) };
  if ('exceljs' in devDependencies && !('exceljs' in overrides) && srcOverrides['exceljs']) {
    overrides['exceljs'] = srcOverrides['exceljs'];
  }
  return Object.keys(overrides).length > 0
    ? { ...target, scripts, devDependencies, overrides }
    : { ...target, scripts, devDependencies };
}

/** .ai-dlc/package.json: the harness dependencies (versions of this SDK), ESM like the tools. */
export function harnessPackageJson(source: Record<string, unknown>): Record<string, unknown> {
  const srcDev = (source['devDependencies'] ?? {}) as Record<string, string>;
  const devDependencies: Record<string, string> = {};
  for (const name of HARNESS_DEV_DEPENDENCIES) {
    if (srcDev[name]) {
      devDependencies[name] =
        name === '@playwright/test' ? srcDev[name].replace(/^[^0-9]*/, '') : srcDev[name];
    }
  }
  const srcOverrides = (source['overrides'] ?? {}) as Record<string, unknown>;
  return {
    name: 'aidlc-harness',
    private: true,
    description:
      'AI-DLC harness dependencies, installed with the sandbox Node (not the project Node).',
    type: 'module',
    devDependencies,
    ...(srcOverrides['exceljs'] ? { overrides: { exceljs: srcOverrides['exceljs'] } } : {}),
  };
}

/**
 * Gate commands for the target's test runner and linter, and the project-Node settings. Edits the
 * YAML document in place so that the comments stay.
 */
export function configureGates(text: string, env: AngularEnv, projectNode: boolean): string {
  const doc = parseDocument(text);
  doc.setIn(['gates', 'unit', 'command'], env.commands.unit);
  doc.setIn(['gates', 'lint', 'enabled'], env.lintConfigured);
  if (projectNode) {
    doc.setIn(['gates', 'subsystem', 'command'], ISOLATED_SUBSYSTEM_COMMAND);
    doc.setIn(['gates', 'subsystem', 'node'], 'harness');
    doc.setIn(['loop', 'dependencyGuard', 'paths'], ['node_modules', '.ai-dlc/node_modules']);
    doc.setIn(
      ['loop', 'dependencyGuard', 'restoreCommand'],
      ['bash', '.devcontainer/install-deps.sh'],
    );
  }
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/** Sets the PROJECT_NODE_VERSION build argument of .devcontainer/devcontainer.json (JSONC). */
export function setProjectNodeVersion(devcontainer: string, version: string): string {
  const re = /("PROJECT_NODE_VERSION":\s*)"[^"]*"/;
  if (!re.test(devcontainer))
    throw new Error('devcontainer.json has no PROJECT_NODE_VERSION build arg');
  return devcontainer.replace(re, `$1"${version}"`);
}

/** Sets the PLAYWRIGHT_VERSION build argument in devcontainer.json or Dockerfile. */
export function setPlaywrightVersion(text: string, version: string): string {
  if (/("PLAYWRIGHT_VERSION":\s*)"[^"]*"/.test(text)) {
    return text.replace(/("PLAYWRIGHT_VERSION":\s*)"[^"]*"/, `$1"${version}"`);
  }
  if (/^(ARG PLAYWRIGHT_VERSION=).+$/m.test(text)) {
    return text.replace(/^(ARG PLAYWRIGHT_VERSION=).+$/m, `$1${version}`);
  }
  return text;
}

export function runInstall(
  sourceRoot: string,
  targetRoot: string,
  options: { withSample: boolean; force: boolean; dryRun: boolean },
): InstallAction[] {
  if (!existsSync(path.join(targetRoot, 'angular.json'))) {
    throw new Error(`${targetRoot} has no angular.json — the target must be an Angular workspace.`);
  }
  const actions = planInstall(sourceRoot, targetRoot, options);
  if (options.dryRun) return actions;
  const env = inspectTarget(sourceRoot, targetRoot);
  const projectNode = needsProjectNode(env);
  for (const a of actions) {
    if (a.kind === 'copy') {
      const dst = path.join(targetRoot, a.target);
      mkdirSync(path.dirname(dst), { recursive: true });
      // cpSync keeps the executable bit of the sandbox shell scripts.
      cpSync(path.join(sourceRoot, a.target), dst);
    }
  }
  for (const dir of [
    'requirements',
    'ui-design',
    'api-specs',
    'ui-bindings',
    'device-model',
    'subsystem-tests',
    'human-baseline',
  ]) {
    mkdirSync(path.join(targetRoot, '.ai-dlc', 'inputs', dir), { recursive: true });
  }
  const pkgFile = path.join(targetRoot, 'package.json');
  const sourcePkg = JSON.parse(
    readFileSync(path.join(sourceRoot, 'package.json'), 'utf8'),
  ) as Record<string, unknown>;
  const targetPkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as Record<string, unknown>;
  const existingPlaywright =
    ((targetPkg['devDependencies'] as Record<string, string> | undefined)?.['@playwright/test'] ??
      (targetPkg['dependencies'] as Record<string, string> | undefined)?.['@playwright/test']) ||
    undefined;
  const merged = mergePackageJson(targetPkg, sourcePkg, { projectNode });
  writeFileSync(pkgFile, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
  if (projectNode) {
    writeFileSync(
      path.join(targetRoot, '.ai-dlc', 'package.json'),
      `${JSON.stringify(harnessPackageJson(sourcePkg), null, 2)}\n`,
      'utf8',
    );
    const devcontainer = path.join(targetRoot, '.devcontainer', 'devcontainer.json');
    if (existsSync(devcontainer) && env.node.recommended)
      writeFileSync(
        devcontainer,
        setProjectNodeVersion(readFileSync(devcontainer, 'utf8'), env.node.recommended),
        'utf8',
      );
  } else if (existingPlaywright) {
    // Keep the baked Chromium in .devcontainer synced with the target's existing @playwright/test.
    const pwVersion = /^\d+\.\d+\.\d+$/.exec(existingPlaywright.replace(/^[^0-9]*/, ''))?.[0];
    if (pwVersion) {
      for (const relFile of ['.devcontainer/devcontainer.json', '.devcontainer/Dockerfile']) {
        if (actions.some((a) => a.kind === 'copy' && a.target === relFile)) {
          const abs = path.join(targetRoot, relFile);
          if (existsSync(abs)) {
            writeFileSync(abs, setPlaywrightVersion(readFileSync(abs, 'utf8'), pwVersion), 'utf8');
          }
        }
      }
    }
  }
  const gitignore = path.join(targetRoot, '.gitignore');
  const current = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
  if (!current.includes('/.ai-dlc/outputs/**'))
    writeFileSync(gitignore, `${current.trimEnd()}\n${GITIGNORE_BLOCK}`, 'utf8');
  const project = env.project;
  const configRel = '.ai-dlc/config/aidlc.config.yaml';
  const configFile = path.join(targetRoot, configRel);
  const configCopied = actions.some((a) => a.kind === 'copy' && a.target === configRel);
  if (project && configCopied && existsSync(configFile)) {
    const text = readFileSync(configFile, 'utf8')
      .replace(/^(\s*name:\s*).*$/m, `$1${project}`)
      .replace(/^(\s*angularProject:\s*).*$/m, `$1${project}`)
      .replace(/coverage\/front-panel\//g, `coverage/${project}/`);
    writeFileSync(configFile, configureGates(text, env, projectNode), 'utf8');
  }
  return actions;
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      target: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'with-sample': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
    },
  });
  if (!values.target) throw new Error('--target <path to an Angular repository> is required');
  const source = findRepoRoot();
  const target = path.resolve(values.target);
  const actions = runInstall(source, target, {
    dryRun: values['dry-run'],
    withSample: values['with-sample'],
    force: values.force,
  });
  for (const a of actions)
    log.info(`${a.kind.padEnd(12)} ${a.target}${a.detail ? ` — ${a.detail}` : ''}`);
  const env = inspectTarget(source, target);
  for (const w of env.warnings) log.warn(w);
  if (needsProjectNode(env))
    log.info(
      `Angular ${env.angular.version} needs Node ${env.node.required}: the sandbox gets Node ${env.node.recommended} for the project commands (PROJECT_NODE_VERSION), the harness keeps its own (docs/adoption-guide.md).`,
    );
  log.info(
    values['dry-run'] ? 'Dry-run: nothing written.' : 'Installed. Next steps in the target:',
  );
  if (!values['dry-run']) {
    log.info(
      '  1. npm run sandbox -- up   (Docker; builds the sandbox and syncs dependencies / lockfile inside)',
    );
    log.info(
      '  2. Edit .ai-dlc/config/boundary-policy.yaml and regenerate .ai-dlc/references/ for YOUR code base',
    );
    log.info(
      '  3. Put the inputs into .ai-dlc/inputs/ and run npm run sandbox -- exec bash -c "npm run aidlc:parse-excel && npm run aidlc:validate-inputs"',
    );
    log.info(
      '  4. npm run sandbox -- exec npm run aidlc:run -- --max-iterations 3 --dry-run   (docs/sandbox.md)',
    );
  }
  return 0;
}

if (isMain(import.meta.url)) {
  runCli(main);
}

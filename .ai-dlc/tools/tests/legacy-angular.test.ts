import { chmodSync, existsSync, readFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  inspectAngular,
  minVersion,
  parseVersion,
  recommendNode,
  satisfies,
} from '../lib/angular-env.js';
import { loadConfig, parseConfig, resolvePaths } from '../lib/config.js';
import {
  parseCoverageTextSummary,
  parseKarmaFailures,
  parseKarmaTotals,
  parseLcov,
  parseLintErrors,
} from '../lib/output-parsers.js';
import { harnessCommand, projectNodeActive } from '../lib/toolchain.js';
import {
  buildImplementPrompt,
  resolveReverseDocTemplatesDir,
  toolchainSection,
} from '../lib/prompts.js';
import { loadBoundaryPolicy } from '../lib/boundary.js';
import { gateCommand } from '../gate-runner.js';
import { resolveServeCommand } from '../playwright.subsystem.config.js';
import {
  HARNESS_DEV_DEPENDENCIES,
  configureGates,
  mergePackageJson,
  planInstall,
  runInstall,
  sandboxNodeVersion,
  setProjectNodeVersion,
} from '../install.js';
import { REPO_ROOT, tempRepo, write } from './helpers.js';

/** An Angular 12 workspace as `ng new` generated it (Karma, TSLint), dependencies not installed. */
function angular12(dir: string, name = 'legacy-panel'): void {
  write(
    dir,
    'angular.json',
    JSON.stringify({
      version: 1,
      projects: {
        [name]: {
          projectType: 'application',
          architect: {
            build: { builder: '@angular-devkit/build-angular:browser' },
            test: { builder: '@angular-devkit/build-angular:karma' },
            lint: { builder: '@angular-devkit/build-angular:tslint' },
          },
        },
        [`${name}-e2e`]: {
          architect: { e2e: { builder: '@angular-devkit/build-angular:protractor' } },
        },
      },
      defaultProject: name,
    }),
  );
  write(
    dir,
    'package.json',
    JSON.stringify({
      name,
      scripts: { build: 'ng build' },
      dependencies: { '@angular/core': '~12.2.0' },
      devDependencies: { typescript: '~4.3.5', karma: '~6.3.0' },
    }),
  );
}

describe('Angular version detection', () => {
  let cleanup = () => {};
  afterEach(() => cleanup());

  it('reads node-semver ranges', () => {
    expect(satisfies(parseVersion('14.21.3')!, '^12.14.0 || ^14.15.0')).toBe(true);
    expect(satisfies(parseVersion('16.20.0')!, '^12.14.0 || ^14.15.0')).toBe(false);
    expect(satisfies(parseVersion('24.15.0')!, '^22.22.3 || ^24.15.0 || >=26.0.0')).toBe(true);
    expect(minVersion('~12.2.0')).toEqual([12, 2, 0]);
    expect(minVersion('^12.2.17')).toEqual([12, 2, 17]);
    expect(minVersion('>12.0.0')).toEqual([12, 0, 1]);
    expect(recommendNode('^12.14.0 || ^14.15.0')).toBe('14');
    expect(recommendNode('^16.14.0 || ^18.10.0')).toBe('18');
  });

  it('finds what an Angular 12 workspace needs: Node 12/14, Karma flags, no signals', () => {
    const repo = tempRepo();
    cleanup = repo.cleanup;
    angular12(repo.dir);
    const env = inspectAngular(repo.dir, { harnessNode: '24.15.0', projectNode: 'v14.21.3' });
    expect(env.angular.major).toBe(12);
    expect(env.project).toBe('legacy-panel');
    expect(env.node.required).toBe('^12.14.0 || ^14.15.0');
    expect(env.node.harnessFits).toBe(false);
    expect(env.node.projectFits).toBe(true);
    expect(env.node.recommended).toBe('14');
    expect(env.typescript.fits).toBe(true);
    expect(env.unitRunner).toBe('karma');
    expect(env.commands.unit).toEqual([
      'npx',
      'ng',
      'test',
      '--watch=false',
      '--code-coverage',
      '--browsers=ChromeHeadless',
    ]);
    expect(env.lintConfigured).toBe(true);
    expect(env.features.find((f) => f.id === 'signals')?.available).toBe(false);
    expect(env.features.find((f) => f.id === 'signals')?.use).toContain('BehaviorSubject');
    expect(env.warnings).toEqual([]);
  });

  it('warns when the project commands run on a Node the Angular version cannot use', () => {
    const repo = tempRepo();
    cleanup = repo.cleanup;
    angular12(repo.dir);
    const env = inspectAngular(repo.dir, { harnessNode: '24.15.0', projectNode: 'v24.15.0' });
    expect(env.node.projectFits).toBe(false);
    expect(env.warnings.join('\n')).toMatch(/PROJECT_NODE_VERSION.*"14"/);
    expect(env.warnings.join('\n')).toContain('ERR_OSSL_EVP_UNSUPPORTED');
  });

  it('keeps the defaults for this SDK (Angular 22, @angular/build:unit-test)', () => {
    const env = inspectAngular(REPO_ROOT, { harnessNode: '24.15.0', projectNode: 'v24.15.0' });
    expect(env.angular.major).toBe(22);
    expect(env.node.harnessFits).toBe(true);
    expect(env.unitRunner).toBe('unit-test');
    expect(env.commands.unit).toEqual(['npx', 'ng', 'test', '--no-watch', '--coverage']);
    expect(env.features.every((f) => f.available)).toBe(true);
  });
});

describe('older test runners and linters in the gate output', () => {
  it('reads the Karma totals and failures', () => {
    const out = [
      'Chrome Headless 120.0.0 (Linux x86_64) AppComponent should render title FAILED',
      "\tError: Expected 'a' to be 'b'.",
      'Chrome Headless 120.0.0 (Linux x86_64): Executed 3 of 3 (1 FAILED) (0.2 secs / 0.1 secs)',
      'TOTAL: 1 FAILED, 2 SUCCESS',
    ].join('\n');
    expect(parseKarmaTotals(out)).toEqual({ passed: 2, failed: 1, skipped: 0 });
    expect(parseKarmaFailures(out)).toEqual([
      { where: 'AppComponent should render title', message: "Error: Expected 'a' to be 'b'." },
    ]);
    expect(parseKarmaTotals('Executed 4 of 4 SUCCESS (0.1 secs / 0.05 secs)')).toEqual({
      passed: 4,
      failed: 0,
      skipped: 0,
    });
    expect(parseKarmaTotals('Executed 2 of 4 (skipped 2) SUCCESS (0.1 secs / 0.05 secs)')).toEqual({
      passed: 2,
      failed: 0,
      skipped: 2,
    });
    expect(parseKarmaTotals('Tests  4 passed (4)')).toBeUndefined();
  });

  it('reads the coverage text summary and lcov', () => {
    const text = [
      '=============================== Coverage summary ===============================',
      'Statements   : 85.71% ( 6/7 )',
      'Branches     : Unknown% ( 0/0 )',
      'Functions    : 66.67% ( 2/3 )',
      'Lines        : 83.33% ( 5/6 )',
    ].join('\n');
    expect(parseCoverageTextSummary(text)).toEqual({
      statements: 85.71,
      branches: 100,
      functions: 66.67,
      lines: 83.33,
    });
    expect(parseCoverageTextSummary('no coverage here')).toBeUndefined();
    const lcov =
      'SF:a.ts\nFNF:4\nFNH:1\nLF:10\nLH:5\nBRF:0\nBRH:0\nend_of_record\nSF:b.ts\nLF:10\nLH:10\nend_of_record\n';
    expect(parseLcov(lcov)).toEqual({ statements: 75, branches: 100, functions: 25, lines: 75 });
  });

  it('reads TSLint errors', () => {
    const out = [
      'Linting "legacy-panel"...',
      '/w/src/app/app.component.ts:1:35',
      'ERROR: 1:35   quotemark   " should be \'',
      'WARNING: 3:1   no-console  Calls to console.log are not allowed.',
      'Lint errors found in the listed files.',
    ].join('\n');
    const r = parseLintErrors(out);
    expect(r.errors).toBe(1);
    expect(r.warnings).toBe(1);
    expect(r.failures[0]).toEqual({
      where: '/w/src/app/app.component.ts:1:35',
      message: '" should be \' (quotemark)',
    });
  });
});

describe('two Node.js runtimes (lib/toolchain.ts)', () => {
  let cleanup = () => {};
  afterEach(() => cleanup());

  /** A PATH whose `node` is not this process, plus a Node shim and a shell tool. */
  function projectPath(dir: string): string {
    const bin = path.join(dir, 'project-bin');
    write(dir, 'project-bin/node', '#!/bin/sh\necho v14.21.3\n');
    write(dir, 'tools/copilot.js', '#!/usr/bin/env node\nconsole.log(1);\n');
    write(dir, 'project-bin/tool.sh', '#!/bin/sh\necho tool\n');
    for (const f of ['project-bin/node', 'tools/copilot.js', 'project-bin/tool.sh'])
      chmodSync(path.join(dir, f), 0o755);
    symlinkSync(path.join(dir, 'tools/copilot.js'), path.join(bin, 'copilot'));
    return bin;
  }

  it.skipIf(process.platform === 'win32')(
    'starts harness tools on the harness Node when a project Node is first on PATH',
    () => {
      const repo = tempRepo();
      cleanup = repo.cleanup;
      const envPath = `${projectPath(repo.dir)}${path.delimiter}${process.env['PATH']}`;
      expect(projectNodeActive(envPath)).toBe(true);
      expect(harnessCommand(['node', 'cli.js', 'test'], envPath)).toEqual([
        process.execPath,
        'cli.js',
        'test',
      ]);
      const copilot = harnessCommand(['copilot', '--version'], envPath);
      expect(copilot[0]).toBe(process.execPath);
      expect(copilot[1]).toMatch(/copilot\.js$/);
      expect(harnessCommand(['tool.sh', 'x'], envPath)).toEqual(['tool.sh', 'x']);
    },
  );

  it('changes nothing when node on PATH is the harness Node', () => {
    const envPath = `${path.dirname(process.execPath)}${path.delimiter}${process.env['PATH']}`;
    expect(projectNodeActive(envPath)).toBe(false);
    expect(harnessCommand(['npx', 'playwright', 'test'], envPath)).toEqual([
      'npx',
      'playwright',
      'test',
    ]);
  });

  it('runs Playwright on the harness Node and the other gates on the project Node', () => {
    const config = loadConfig(resolvePaths(REPO_ROOT).config);
    expect(config.gates.subsystem.node).toBe('harness');
    expect(config.gates.build.node).toBe('project');
    expect(gateCommand({ command: ['npx', 'ng', 'build'], node: 'project' })).toEqual([
      'npx',
      'ng',
      'build',
    ]);
  });
});

describe('installing into an older Angular workspace', () => {
  let cleanup = () => {};
  afterEach(() => cleanup());

  it('gives the sandbox a project Node and keeps the harness dependencies apart', () => {
    const repo = tempRepo();
    cleanup = repo.cleanup;
    angular12(repo.dir);
    expect(sandboxNodeVersion(REPO_ROOT)).toMatch(/^\d+\.99\.0$/);
    const plan = planInstall(REPO_ROOT, repo.dir, { withSample: false, force: false });
    expect(plan.find((a) => a.kind === '.ai-dlc/package.json')).toBeDefined();
    expect(plan.find((a) => a.kind === 'devcontainer')?.detail).toContain('"14"');

    runInstall(REPO_ROOT, repo.dir, { withSample: false, force: false, dryRun: false });
    const pkg = JSON.parse(readFileSync(path.join(repo.dir, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.devDependencies).toEqual({ typescript: '~4.3.5', karma: '~6.3.0' });
    expect(pkg.scripts['aidlc:run']).toBe(
      'aidlc-node .ai-dlc/node_modules/tsx/dist/cli.mjs .ai-dlc/tools/orchestrator.ts --mode full-loop',
    );
    expect(pkg.scripts['aidlc:subsystem']).toContain('@playwright/test/cli.js test --config');
    expect(pkg.scripts['build']).toBe('ng build');

    const harness = JSON.parse(
      readFileSync(path.join(repo.dir, '.ai-dlc/package.json'), 'utf8'),
    ) as { type: string; devDependencies: Record<string, string> };
    expect(harness.type).toBe('module');
    expect(Object.keys(harness.devDependencies)).toEqual(
      expect.arrayContaining(['tsx', 'zod', 'yaml', '@playwright/test', 'exceljs']),
    );

    const config = loadConfig(path.join(repo.dir, '.ai-dlc/config/aidlc.config.yaml'));
    expect(config.project.angularProject).toBe('legacy-panel');
    expect(config.gates.unit.command).toContain('--code-coverage');
    expect(config.gates.unit.coverage?.summaryFile).toBe(
      'coverage/legacy-panel/coverage-summary.json',
    );
    expect(config.gates.lint.enabled).toBe(true);
    expect(config.gates.subsystem.command.slice(0, 2)).toEqual([
      'node',
      '.ai-dlc/node_modules/@playwright/test/cli.js',
    ]);
    expect(config.loop.dependencyGuard.paths).toEqual(['node_modules', '.ai-dlc/node_modules']);
    expect(config.loop.dependencyGuard.restoreCommand).toEqual([
      'bash',
      '.devcontainer/install-deps.sh',
    ]);
    // The comments of the YAML survive the edit.
    expect(readFileSync(path.join(repo.dir, '.ai-dlc/config/aidlc.config.yaml'), 'utf8')).toContain(
      '# AI-DLC harness configuration.',
    );
    expect(readFileSync(path.join(repo.dir, '.devcontainer/devcontainer.json'), 'utf8')).toMatch(
      /"PROJECT_NODE_VERSION":\s*"14"/,
    );
    expect(readFileSync(path.join(repo.dir, '.gitignore'), 'utf8')).toContain(
      '/.ai-dlc/node_modules/',
    );
    expect(existsSync(path.join(repo.dir, '.devcontainer/install-deps.sh'))).toBe(true);

    const prompt = toolchainSection(resolvePaths(repo.dir), config);
    expect(prompt).toContain('Angular 12.2.0');
    expect(prompt).toContain('`npm run aidlc:subsystem`');
    expect(prompt).toMatch(/does not have .*signals/);
  });

  it('turns the lint gate off when angular.json has no lint target (Angular 12+ without TSLint)', () => {
    const base = readFileSync(path.join(REPO_ROOT, '.ai-dlc/config/aidlc.config.yaml'), 'utf8');
    const repo = tempRepo();
    cleanup = repo.cleanup;
    angular12(repo.dir);
    const json = JSON.parse(readFileSync(path.join(repo.dir, 'angular.json'), 'utf8')) as {
      projects: Record<string, { architect: Record<string, unknown> }>;
    };
    delete json.projects['legacy-panel']!.architect['lint'];
    write(repo.dir, 'angular.json', JSON.stringify(json));
    const env = inspectAngular(repo.dir, { harnessNode: '24.15.0', projectNode: null });
    const config = parseConfig(configureGates(base, env, false));
    expect(config.gates.lint.enabled).toBe(false);
    expect(config.gates.subsystem.command[1]).toBe('playwright');
  });

  it('leaves a current Angular workspace on one Node with the harness devDependencies', () => {
    const merged = mergePackageJson(
      { name: 'x', scripts: {} },
      JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')),
    );
    expect((merged['scripts'] as Record<string, string>)['aidlc:env']).toBe(
      'tsx .ai-dlc/tools/angular-env.ts',
    );
    expect((merged['scripts'] as Record<string, string>)['aidlc:subsystem']).toBeUndefined();
    expect(merged['devDependencies']).toHaveProperty('tsx');
  });

  it('pins the project Node through a build argument of the sandbox', () => {
    const devcontainer = readFileSync(
      path.join(REPO_ROOT, '.devcontainer/devcontainer.json'),
      'utf8',
    );
    expect(devcontainer).toMatch(/"PROJECT_NODE_VERSION":\s*""/);
    expect(setProjectNodeVersion(devcontainer, '14')).toMatch(/"PROJECT_NODE_VERSION":\s*"14"/);
    const dockerfile = readFileSync(path.join(REPO_ROOT, '.devcontainer/Dockerfile'), 'utf8');
    expect(dockerfile).toContain('ARG PROJECT_NODE_VERSION=');
    expect(dockerfile).toContain('install-project-node.sh "${PROJECT_NODE_VERSION}"');
    expect(dockerfile).toContain('PATH=/opt/project-node/bin:${PATH}');
    expect(dockerfile).toContain('CHROME_BIN=/usr/local/bin/aidlc-chrome');
    expect(
      readFileSync(path.join(REPO_ROOT, '.devcontainer/install-project-node.sh'), 'utf8'),
    ).toContain('sha256sum -c');
  });

  it('includes typescript in isolated harness dependencies and honors config.skills & device-model prompts (issues #56, #57, #58)', () => {
    expect(HARNESS_DEV_DEPENDENCIES).toContain('typescript');
    const ng12Config = parseConfig(
      readFileSync(
        path.join(REPO_ROOT, 'docs/angular12-device-gui/kit/configs/aidlc.config.ng12.yaml'),
        'utf8',
      ),
    );
    expect(ng12Config.skills.implement).toBe('ng12-02-dashboard-action-impl');
    expect(ng12Config.gates.subsystem.node).toBe('harness');

    const repo = tempRepo();
    cleanup = repo.cleanup;
    angular12(repo.dir);
    write(repo.dir, '.ai-dlc/inputs/device-model/device-model.yaml', 'version: 1\n');
    const paths = resolvePaths(repo.dir);
    const policy = loadBoundaryPolicy(path.join(REPO_ROOT, '.ai-dlc/config/boundary-policy.yaml'));
    const prompt = buildImplementPrompt({
      paths,
      config: ng12Config,
      policy,
      iteration: 1,
      maxIterations: 3,
      caseCount: 1,
    });
    expect(prompt).toContain('ng12-01-context-and-boundary');
    expect(prompt).toContain('ng12-02-dashboard-action-impl');
    expect(prompt).toContain('device-model.yaml');
    expect(prompt).toContain('safety-matrix.md');
  });

  it('rejects path traversal in config.skills, resolves reverseDoc templates fallback, and resolves Gate 4 serve command (issues #62, #64)', () => {
    const baseYaml = `version: 1
project: { name: t, angularProject: t }
loop: { maxIterations: 1 }
copilot: { command: copilot, args: [], promptTemplate: "" }
gates:
  build: { command: [echo, ok] }
  lint: { command: [echo, ok] }
  unit: { command: [echo, ok] }
  subsystem: { command: [echo, ok], reportFile: r.json }
qcd: { humanHourlyRate: 1, aiCreditUnitCost: 1 }
`;
    expect(() => parseConfig(`${baseYaml}skills:\n  implement: ../outside\n`)).toThrow();
    expect(() => parseConfig(`${baseYaml}skills:\n  implement: nested/skill\n`)).toThrow();
    expect(() => parseConfig(`${baseYaml}skills:\n  implement: a..b\n`)).toThrow();

    const repo = tempRepo();
    cleanup = repo.cleanup;
    const paths = resolvePaths(repo.dir);
    const ng12Config = parseConfig(
      readFileSync(
        path.join(REPO_ROOT, 'docs/angular12-device-gui/kit/configs/aidlc.config.ng12.yaml'),
        'utf8',
      ),
    );
    // Falls back to default 05-reverse-spec-doc/templates when custom skill has no templates dir
    expect(resolveReverseDocTemplatesDir(paths, ng12Config)).toBe(
      path.join(paths.skills, '05-reverse-spec-doc', 'templates'),
    );
    write(repo.dir, '.github/skills/ng12-05-reverse-spec-doc/templates/01.md', '# Custom\n');
    expect(resolveReverseDocTemplatesDir(paths, ng12Config)).toBe(
      path.join(paths.skills, 'ng12-05-reverse-spec-doc', 'templates'),
    );

    // Gate 4 serve command resolution: explicit env > dual-node-ng.sh > npx ng serve
    expect(resolveServeCommand(repo.dir, 4310, {})).toBe('npx ng serve --port 4310');
    write(repo.dir, 'scripts/dual-node-ng.sh', '#!/usr/bin/env bash\n');
    expect(resolveServeCommand(repo.dir, 4310, {})).toBe(
      'bash scripts/dual-node-ng.sh serve --port 4310',
    );
    expect(
      resolveServeCommand(repo.dir, 4310, { AIDLC_SERVE_COMMAND: 'npm run start -- --port 4310' }),
    ).toBe('npm run start -- --port 4310');
  });
});

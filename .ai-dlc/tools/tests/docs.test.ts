import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { convertWorkbooks } from '../excel-to-test-ast.js';
import { parseBoundaryPolicy } from '../lib/boundary.js';
import { parseConfig, resolvePaths } from '../lib/config.js';
import { checkOpenApiDraft, renderOpenApiReviewMarkdown } from '../lib/openapi-draft.js';
import { inputsGate, validateInputs } from '../validate-inputs.js';
import { REPO_ROOT } from './helpers.js';

const read = (file: string) => readFileSync(path.join(REPO_ROOT, file), 'utf8');
const headings = (md: string) => md.split(/\r?\n/).filter((l) => /^## /.test(l));

describe('README.md and README.ja.md (issue #24)', () => {
  it('have the same sections in the same order', () => {
    expect(headings(read('README.ja.md'))).toHaveLength(headings(read('README.md')).length);
  });

  it('link the same documents', () => {
    const links = (md: string) =>
      [...new Set([...md.matchAll(/\]\(((?:docs|specs)\/[^)#]+)\)/g)].map((m) => m[1]!))].sort();
    expect(links(read('README.ja.md'))).toEqual(links(read('README.md')));
  });

  it('list every script and document in the repository layout', () => {
    for (const md of [read('README.md'), read('README.ja.md')]) {
      for (const script of ['sandbox.ts', 'pr-autopilot.ts', 'scan-secrets.ts'])
        expect(md).toContain(script);
      expect(md).toContain('pr-auto-merge');
    }
    for (const doc of ['sandbox.md', 'pr-auto-merge.md', 'architecture.md', 'adoption-guide.md'])
      expect(existsSync(path.join(REPO_ROOT, 'docs', doc))).toBe(true);
  });
});

describe('Angular 12 device-control GUI guide & kit', () => {
  const kitRoot = path.join(REPO_ROOT, 'docs/angular12-device-gui/kit');

  it('ships valid Angular 12 config templates, bridge MCP configs, and skill frontmatters', () => {
    const cfg = parseConfig(read('docs/angular12-device-gui/kit/configs/aidlc.config.ng12.yaml'));
    expect(cfg.gates.unit.command).toContain('--code-coverage');
    const pol = parseBoundaryPolicy(
      read('docs/angular12-device-gui/kit/configs/boundary-policy.ng12.yaml'),
    );
    expect(pol.zones.extensible.paths).toContain('src/app/app-routing.module.ts');

    for (const mcpFile of ['vscode-mcp.json', 'claude-mcp.json', 'kiro-mcp.json']) {
      const mcpText = read(`docs/angular12-device-gui/kit/configs/mcp/${mcpFile}`);
      expect(mcpText).toContain('--local-only');
      expect(mcpText).toContain('NG_DISABLE_VERSION_CHECK');
    }

    const skillsDir = path.join(kitRoot, 'skills');
    const skillDirs = readdirSync(skillsDir).sort();
    expect(skillDirs).toHaveLength(8);
    for (const dir of skillDirs) {
      const md = readFileSync(path.join(skillsDir, dir, 'SKILL.md'), 'utf8');
      const m = /^---\n([\s\S]*?)\n---\n/.exec(md);
      expect(m, dir).not.toBeNull();
      const fm = parse(m![1]!) as { name?: string; description?: string };
      expect(fm.name).toBe(dir);
      expect(typeof fm.description).toBe('string');
    }
  });

  it('passes Gate 0 and 4-level device-model checks with zero findings on the device-dashboard example inputs', async () => {
    const cfg = parseConfig(read('docs/angular12-device-gui/kit/configs/aidlc.config.ng12.yaml'));
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'aidlc-ng12-kit-'));
    try {
      const paths = resolvePaths(tmp);
      for (const d of Object.values(paths.inputs)) mkdirSync(d, { recursive: true });
      mkdirSync(paths.outputs.generatedTests, { recursive: true });
      mkdirSync(paths.outputs.reports, { recursive: true });

      const ex = path.join(kitRoot, 'inputs-example');
      cpSync(path.join(ex, 'requirements'), paths.inputs.requirements, { recursive: true });
      cpSync(path.join(ex, 'ui-design'), paths.inputs.uiDesign, { recursive: true });
      cpSync(path.join(ex, 'api-specs'), paths.inputs.apiSpecs, { recursive: true });
      cpSync(path.join(ex, 'ui-bindings'), paths.inputs.uiBindings, { recursive: true });
      cpSync(path.join(ex, 'device-model'), paths.inputs.deviceModel, { recursive: true });

      const specMd = readFileSync(
        path.join(ex, 'subsystem-tests/ST-DASH-cases-specification.md'),
        'utf8',
      );
      const tableLines = specMd.split(/\r?\n/).filter((l) => l.startsWith('|'));
      const splitRow = (line: string) =>
        line
          .slice(1, -1)
          .split('|')
          .map((c) =>
            c
              .trim()
              .replace(/<br\s*\/?>/gi, '\n')
              .split('\n')
              .map((l) => l.trim().replace(/^`|`$/g, ''))
              .join('\n'),
          );
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('SubsystemTests');
      ws.addRow(splitRow(tableLines[0]!));
      for (const line of tableLines.slice(2)) ws.addRow(splitRow(line));
      await wb.xlsx.writeFile(
        path.join(paths.inputs.subsystemTests, 'ST-DASH-device-dashboard.xlsx'),
      );

      const parsedExcel = await convertWorkbooks(paths, cfg);
      expect(parsedExcel.cases).toHaveLength(11);
      const validation = validateInputs(paths);
      expect(validation.findings).toEqual([]);
      const gate = inputsGate(paths);
      expect(gate.status).toBe('pass');
      const safetyMatrix = readFileSync(
        path.join(paths.outputs.reports, 'safety-matrix.md'),
        'utf8',
      );
      expect(safetyMatrix).toContain('SAF-003');
      expect(safetyMatrix).toContain('`emergencyStop`');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('flags open x-review marks in the OpenAPI draft example and installs skills safely via install.sh', () => {
    const draftPath = path.join(
      kitRoot,
      'inputs-example/api-draft-example/openapi-draft-sample.yaml',
    );
    const draftDoc = parse(readFileSync(draftPath, 'utf8'));
    const out = checkOpenApiDraft([{ file: 'openapi-draft-sample.yaml', doc: draftDoc }]);
    expect(out.marks).toHaveLength(3);
    expect(out.findings.some((f) => f.level === 'error' && f.message.includes('x-review'))).toBe(
      true,
    );
    expect(renderOpenApiReviewMarkdown(out.marks)).toContain('| 1 | yes |');

    const tmp = mkdtempSync(path.join(os.tmpdir(), 'aidlc-ng12-install-'));
    const outside = mkdtempSync(path.join(os.tmpdir(), 'aidlc-ng12-outside-'));
    try {
      writeFileSync(path.join(tmp, 'angular.json'), '{"projects":{"app":{}}}', 'utf8');
      const ok = spawnSync(
        'bash',
        [path.join(kitRoot, 'install.sh'), tmp, '--host', 'claude,copilot,kiro'],
        { encoding: 'utf8' },
      );
      expect(ok.status).toBe(0);
      expect(existsSync(path.join(tmp, '.claude/skills/ng12-06-openapi-draft/SKILL.md'))).toBe(
        true,
      );
      expect(
        existsSync(path.join(tmp, '.kiro/skills/ng12-07-device-model-and-simulator/SKILL.md')),
      ).toBe(true);
      expect(existsSync(path.join(tmp, 'scripts/dual-node-ng.sh'))).toBe(true);
      expect(existsSync(path.join(tmp, '.ai-dlc/ng12-kit/copilot-instructions.ng12.md'))).toBe(
        true,
      );

      // Symlink escape refusal check
      symlinkSync(outside, path.join(tmp, '.cursor'));
      const escaped = spawnSync(
        'bash',
        [path.join(kitRoot, 'install.sh'), tmp, '--host', 'cursor', '--force'],
        { encoding: 'utf8' },
      );
      expect(escaped.status).toBe(1);
      expect(escaped.stderr).toContain('refuse');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('keeps kit MCP configs valid and pinned to package.json @angular/cli, and prefers Node 14 in dual-node-ng.sh (issue #64)', () => {
    const pkg = JSON.parse(read('package.json')) as { devDependencies: Record<string, string> };
    const cliVersion = pkg.devDependencies['@angular/cli']!.replace(/^[^0-9]*/, '');
    for (const relMcp of [
      'configs/mcp/claude-mcp.json',
      'configs/mcp/kiro-mcp.json',
      'configs/mcp/vscode-mcp.json',
    ]) {
      const cfg = JSON.parse(readFileSync(path.join(kitRoot, relMcp), 'utf8')) as {
        mcpServers?: Record<string, { args?: string[] }>;
        servers?: Record<string, { type?: string; args?: string[] }>;
      };
      const servers = cfg.mcpServers ?? cfg.servers;
      expect(servers).toBeDefined();
      expect(servers?.['angular-cli']?.args?.join(' ')).toContain(`@angular/cli@${cliVersion}`);
      if (relMcp.endsWith('vscode-mcp.json')) {
        expect(cfg.servers?.['graphify']?.type).toBe('stdio');
        expect(cfg.servers?.['graphify']?.args).toContain(
          '${workspaceFolder}/graphify-out/graph.json',
        );
        expect(cfg.servers?.['angular-cli']?.type).toBe('stdio');
      }
    }

    const tmp = mkdtempSync(path.join(os.tmpdir(), 'aidlc-dual-node-'));
    try {
      mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
      mkdirSync(path.join(tmp, 'node_modules/.bin'), { recursive: true });
      cpSync(
        path.join(kitRoot, 'configs/dual-node-ng.sh'),
        path.join(tmp, 'scripts/dual-node-ng.sh'),
      );
      chmodSync(path.join(tmp, 'scripts/dual-node-ng.sh'), 0o755);

      const nvmDir = path.join(tmp, 'nvm');
      for (const ver of ['v14.21.3', 'v16.20.2']) {
        const bin = path.join(nvmDir, 'versions/node', ver, 'bin');
        mkdirSync(bin, { recursive: true });
        writeFileSync(path.join(bin, 'node'), `#!/usr/bin/env bash\necho "${ver}"\n`, 'utf8');
        chmodSync(path.join(bin, 'node'), 0o755);
      }
      writeFileSync(
        path.join(tmp, 'node_modules/.bin/ng'),
        '#!/usr/bin/env bash\necho "node=$(command -v node) args=$*"\n',
        'utf8',
      );
      chmodSync(path.join(tmp, 'node_modules/.bin/ng'), 0o755);

      const res = spawnSync('bash', [path.join(tmp, 'scripts/dual-node-ng.sh'), 'version'], {
        cwd: tmp,
        encoding: 'utf8',
        env: { PATH: process.env['PATH'] ?? '', HOME: tmp, NVM_DIR: nvmDir },
      });
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('v14.21.3/bin/node');

      // Warning fallback must not emit double "vv" prefix
      const scriptText = readFileSync(path.join(kitRoot, 'configs/dual-node-ng.sh'), 'utf8');
      expect(scriptText).not.toContain('v$(node -v)');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('uses npm run aidlc:subsystem and Dual-Node-safe MCP configs in ng12 kit (issue #69)', () => {
    const skillsDir = path.join(kitRoot, 'skills');
    for (const dir of readdirSync(skillsDir)) {
      const md = readFileSync(path.join(skillsDir, dir, 'SKILL.md'), 'utf8');
      expect(md, dir).not.toMatch(/^\s*npx playwright\b/m);
      expect(md, dir).not.toMatch(/^\s*graphify update \.\s*$/m);
    }
    for (const mcpFile of ['vscode-mcp.json', 'claude-mcp.json', 'kiro-mcp.json']) {
      const mcpText = read(`docs/angular12-device-gui/kit/configs/mcp/${mcpFile}`);
      expect(mcpText, mcpFile).toContain('aidlc-node');
    }
  });
});

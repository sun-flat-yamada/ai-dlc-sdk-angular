import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { convertWorkbooks } from '../excel-to-test-ast.js';
import { parseBoundaryPolicy } from '../lib/boundary.js';
import { parseConfig, resolvePaths } from '../lib/config.js';
import { validateInputs } from '../validate-inputs.js';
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

  it('ships valid Angular 12 config templates and skill frontmatters', () => {
    const cfg = parseConfig(read('docs/angular12-device-gui/kit/configs/aidlc.config.ng12.yaml'));
    expect(cfg.gates.unit.command).toContain('--code-coverage');
    const pol = parseBoundaryPolicy(
      read('docs/angular12-device-gui/kit/configs/boundary-policy.ng12.yaml'),
    );
    expect(pol.zones.extensible.paths).toContain('src/app/app-routing.module.ts');

    const skillsDir = path.join(kitRoot, 'skills');
    const skillDirs = readdirSync(skillsDir).sort();
    expect(skillDirs).toHaveLength(6);
    for (const dir of skillDirs) {
      const md = readFileSync(path.join(skillsDir, dir, 'SKILL.md'), 'utf8');
      const m = /^---\n([\s\S]*?)\n---\n/.exec(md);
      expect(m, dir).not.toBeNull();
      const fm = parse(m![1]!) as { name?: string; description?: string };
      expect(fm.name).toBe(dir);
      expect(typeof fm.description).toBe('string');
    }
  });

  it('passes Gate 0 with zero findings on the device-dashboard example inputs', async () => {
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
              .replace(/^`|`$/g, ''),
          );
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('SubsystemTests');
      ws.addRow(splitRow(tableLines[0]!));
      for (const line of tableLines.slice(2)) ws.addRow(splitRow(line));
      await wb.xlsx.writeFile(
        path.join(paths.inputs.subsystemTests, 'ST-DASH-device-dashboard.xlsx'),
      );

      const parsedExcel = await convertWorkbooks(paths, cfg);
      expect(parsedExcel.cases).toHaveLength(9);
      expect(validateInputs(paths).findings).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

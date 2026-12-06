import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { resolvePaths } from '../lib/config.js';
import { PostProcessGuard } from '../lib/post-process-guard.js';
import { pathFingerprint } from '../copilot-cli-adapter.js';

const tmpDirs: string[] = [];

function makeTempRepo(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aidlc-ppg-'));
  tmpDirs.push(dir);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  writeFileSync(path.join(dir, '.gitignore'), '.ai-dlc/outputs/\n');
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'src', 'victim.ts'), 'export const original = true;\n');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PostProcessGuard symlink safety', () => {
  it('unlinks a symlink replacement instead of overwriting its target on revert', async () => {
    const root = makeTempRepo();
    const paths = resolvePaths(root);
    mkdirSync(paths.outputs.reports, { recursive: true });
    const reportPath = path.join(paths.outputs.reports, 'final-quality-gate.md');
    writeFileSync(reportPath, '# original report\n');

    const guard = new PostProcessGuard(paths, { allowed: ['.ai-dlc/outputs/reverse-docs'] });
    await guard.capture();

    const victimPath = path.join(root, 'src', 'victim.ts');
    rmSync(reportPath);
    symlinkSync(victimPath, reportPath);

    const violations = await guard.verify(true);
    expect(violations.length).toBeGreaterThan(0);
    expect(lstatSync(reportPath).isSymbolicLink()).toBe(false);
    expect(readFileSync(reportPath, 'utf8')).toBe('# original report\n');
    expect(readFileSync(victimPath, 'utf8')).toBe('export const original = true;\n');
  });

  it('handles dangling symlinks in outputs without crashing', async () => {
    const root = makeTempRepo();
    const paths = resolvePaths(root);
    mkdirSync(paths.outputs.reports, { recursive: true });

    const guard = new PostProcessGuard(paths, { allowed: ['.ai-dlc/outputs/reverse-docs'] });
    await guard.capture();

    const dangling = path.join(paths.outputs.reports, 'dangling-link');
    symlinkSync('/nonexistent/target/path', dangling);

    const violations = await guard.verify(true);
    expect(violations.some((v) => v.where.endsWith('dangling-link'))).toBe(true);
    expect(() => lstatSync(dangling)).toThrow();
  });
});

describe('pathFingerprint', () => {
  it('handles files, directories, symlinks, and missing paths without throwing', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'aidlc-fp-'));
    tmpDirs.push(dir);
    const file = path.join(dir, 'a.txt');
    const sub = path.join(dir, 'sub');
    const link = path.join(dir, 'link');
    writeFileSync(file, 'hello');
    mkdirSync(sub);
    symlinkSync(sub, link);

    expect(pathFingerprint(file)).toMatch(/^[0-9a-f]{40}$/);
    expect(pathFingerprint(sub)).toBe('dir');
    expect(pathFingerprint(link)).toMatch(/^symlink:[0-9a-f]{40}$/);
    expect(pathFingerprint(path.join(dir, 'missing'))).toBe('deleted');
  });
});

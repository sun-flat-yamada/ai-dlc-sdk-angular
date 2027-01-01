import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ANGULAR_CLI_PIN_FILES, syncPins } from '../../../scripts/sync-pins.js';
import { REPO_ROOT } from './helpers.js';

describe('sync-pins script', () => {
  const temps: string[] = [];

  afterEach(() => {
    while (temps.length > 0) {
      rmSync(temps.pop()!, { recursive: true, force: true });
    }
  });

  function writeFixtureFile(root: string, relPath: string, content: string): void {
    const abs = path.join(root, relPath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }

  it('detects drift across all 8 pinned files, updates them in place, and passes re-check', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'aidlc-sync-pins-'));
    temps.push(dir);

    writeFixtureFile(
      dir,
      'package.json',
      JSON.stringify({ devDependencies: { '@angular/cli': '^22.4.0' } }),
    );
    writeFixtureFile(
      dir,
      'package-lock.json',
      JSON.stringify({ packages: { 'node_modules/@playwright/test': { version: '1.70.0' } } }),
    );
    writeFixtureFile(
      dir,
      '.devcontainer/Dockerfile',
      'FROM node:24\nARG PLAYWRIGHT_VERSION=1.65.2\nARG OTHER=1\n',
    );
    writeFixtureFile(
      dir,
      '.devcontainer/devcontainer.json',
      '{\n  "build": {\n    "args": {\n      "PLAYWRIGHT_VERSION": "1.65.2"\n    }\n  }\n}\n',
    );
    for (const rel of ANGULAR_CLI_PIN_FILES) {
      const content = rel.endsWith('01-architecture-and-toolchain.md')
        ? 'one @angular/cli@22.3.0 and two @angular/cli@22.3.0\n'
        : 'exec npx -y @angular/cli@22.3.0 mcp --read-only --local-only\n';
      writeFixtureFile(dir, rel, content);
    }

    const before = syncPins(dir, { check: true });
    expect(before.ok).toBe(false);
    expect(before.drifted).toHaveLength(8);
    expect(before.updated).toEqual([]);

    const synced = syncPins(dir, { check: false });
    expect(synced.ok).toBe(true);
    expect(synced.updated).toHaveLength(8);
    expect(readFileSync(path.join(dir, '.devcontainer/Dockerfile'), 'utf8')).toContain(
      'ARG PLAYWRIGHT_VERSION=1.70.0',
    );
    expect(readFileSync(path.join(dir, '.devcontainer/devcontainer.json'), 'utf8')).toContain(
      '"PLAYWRIGHT_VERSION": "1.70.0"',
    );
    for (const rel of ANGULAR_CLI_PIN_FILES) {
      const txt = readFileSync(path.join(dir, rel), 'utf8');
      expect(txt).toContain('@angular/cli@22.4.0');
      expect(txt).not.toContain('@angular/cli@22.3.0');
    }

    const after = syncPins(dir, { check: true });
    expect(after.ok).toBe(true);
    expect(after.drifted).toEqual([]);
  });

  it('passes check mode against the repository itself', () => {
    const res = syncPins(REPO_ROOT, { check: true });
    expect(res.ok).toBe(true);
    expect(res.drifted).toEqual([]);
  });
});

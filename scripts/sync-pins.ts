/**
 * Keeps version pins duplicated outside `package.json` / `package-lock.json` in sync:
 *   - `.devcontainer/Dockerfile` and `.devcontainer/devcontainer.json` (`PLAYWRIGHT_VERSION`)
 *     match the locked `node_modules/@playwright/test` version.
 *   - `docs/angular12-device-gui/` guides and MCP configs (`@angular/cli@<version>`)
 *     match `devDependencies['@angular/cli']` in `package.json`.
 *
 *   npm run sync:pins         update any drifted files in place
 *   npm run sync:pins:check   verify all pinned files match without modifying them
 *
 * Runs with Node's built-in TypeScript support and imports nothing outside node:*.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const PLAYWRIGHT_PIN_FILES = [
  '.devcontainer/Dockerfile',
  '.devcontainer/devcontainer.json',
] as const;

export const ANGULAR_CLI_PIN_FILES = [
  'docs/angular12-device-gui/01-architecture-and-toolchain.md',
  'docs/angular12-device-gui/04-step-by-step-ai-workflow.md',
  'docs/angular12-device-gui/06-skills-prompts-and-mcp-guide.md',
  'docs/angular12-device-gui/kit/configs/mcp/claude-mcp.json',
  'docs/angular12-device-gui/kit/configs/mcp/kiro-mcp.json',
  'docs/angular12-device-gui/kit/configs/mcp/vscode-mcp.json',
] as const;

export interface PinUpdateEntry {
  file: string;
  changed: boolean;
}

export interface SyncPinsResult {
  ok: boolean;
  playwrightVersion: string;
  angularCliVersion: string;
  drifted: string[];
  updated: string[];
}

export function readLockedPlaywrightVersion(root: string): string {
  const lockPath = path.join(root, 'package-lock.json');
  const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as {
    packages?: Record<string, { version?: string }>;
  };
  const version = lock.packages?.['node_modules/@playwright/test']?.version;
  if (!version) {
    throw new Error(
      'Could not find locked node_modules/@playwright/test version in package-lock.json',
    );
  }
  return version;
}

export function readAngularCliVersion(root: string): string {
  const pkgPath = path.join(root, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    devDependencies?: Record<string, string>;
  };
  const raw = pkg.devDependencies?.['@angular/cli'];
  if (!raw) {
    throw new Error('Could not find devDependencies["@angular/cli"] in package.json');
  }
  return raw.replace(/^[^0-9]*/, '');
}

interface PinTarget {
  relPath: string;
  pattern: RegExp;
  replacement: string;
}

function buildTargets(playwrightVersion: string, angularCliVersion: string): PinTarget[] {
  return [
    {
      relPath: '.devcontainer/Dockerfile',
      pattern: /^(ARG PLAYWRIGHT_VERSION=)[^\s]+/gm,
      replacement: `$1${playwrightVersion}`,
    },
    {
      relPath: '.devcontainer/devcontainer.json',
      pattern: /("PLAYWRIGHT_VERSION":\s*")[^"]+(")/g,
      replacement: `$1${playwrightVersion}$2`,
    },
    ...ANGULAR_CLI_PIN_FILES.map((relPath) => ({
      relPath,
      pattern: /(@angular\/cli@)\d+\.\d+\.\d+/g,
      replacement: `$1${angularCliVersion}`,
    })),
  ];
}

export function syncPins(root: string, options: { check: boolean }): SyncPinsResult {
  const playwrightVersion = readLockedPlaywrightVersion(root);
  const angularCliVersion = readAngularCliVersion(root);
  const targets = buildTargets(playwrightVersion, angularCliVersion);
  const drifted: string[] = [];
  const updated: string[] = [];

  for (const target of targets) {
    const absPath = path.join(root, target.relPath);
    const original = readFileSync(absPath, 'utf8');
    let matched = false;
    const next = original.replace(target.pattern, (...args: string[]) => {
      matched = true;
      return target.replacement.replace(/\$(\d)/g, (_, idx: string) => args[Number(idx)] ?? '');
    });
    if (!matched) {
      throw new Error(`Expected pin pattern not found in ${target.relPath}`);
    }
    if (next !== original) {
      drifted.push(target.relPath);
      if (!options.check) {
        writeFileSync(absPath, next, 'utf8');
        updated.push(target.relPath);
      }
    }
  }

  return {
    ok: options.check ? drifted.length === 0 : true,
    playwrightVersion,
    angularCliVersion,
    drifted,
    updated,
  };
}

function main(argv: string[]): number {
  const check = argv.includes('--check');
  const result = syncPins(repoRoot, { check });
  if (check) {
    if (!result.ok) {
      console.error('[sync:pins] Version pin drift detected:');
      for (const file of result.drifted) {
        console.error(`  - ${file}`);
      }
      console.error(
        `Expected PLAYWRIGHT_VERSION=${result.playwrightVersion}, @angular/cli@${result.angularCliVersion}.`,
      );
      console.error("Run 'npm run sync:pins' to update pinned versions.");
      return 1;
    }
    console.log(
      `[sync:pins] All pinned versions are in sync (PLAYWRIGHT_VERSION=${result.playwrightVersion}, @angular/cli@${result.angularCliVersion}).`,
    );
    return 0;
  }
  if (result.updated.length === 0) {
    console.log(
      `[sync:pins] Already in sync (PLAYWRIGHT_VERSION=${result.playwrightVersion}, @angular/cli@${result.angularCliVersion}).`,
    );
    return 0;
  }
  console.log(
    `[sync:pins] Updated ${result.updated.length} file(s) to PLAYWRIGHT_VERSION=${result.playwrightVersion}, @angular/cli@${result.angularCliVersion}:`,
  );
  for (const file of result.updated) {
    console.log(`  - ${file}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`[sync:pins] ${(err as Error).message}`);
    process.exitCode = 1;
  }
}

/**
 * Two Node.js runtimes in one sandbox. The project's own commands (npm ci, ng build / lint / test,
 * ng serve) run on the Node first on PATH, which is the project Node when the sandbox was built with
 * PROJECT_NODE_VERSION (an old Angular). The harness, Playwright and the Copilot CLI need the
 * harness Node (this process): they are started with `process.execPath`, never through a
 * `#!/usr/bin/env node` shim, which would pick the project Node.
 */
import { closeSync, existsSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/** Finds an executable on PATH (PATHEXT on Windows). */
export function which(command: string, envPath = process.env['PATH'] ?? ''): string | undefined {
  if (command.includes('/') || command.includes('\\'))
    return existsSync(command) ? command : undefined;
  const exts =
    process.platform === 'win32'
      ? ['', ...(process.env['PATHEXT'] ?? '.EXE;.CMD;.BAT').split(';').map((e) => e.toLowerCase())]
      : [''];
  for (const dir of envPath.split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const file = path.join(dir, command + ext);
      try {
        if (statSync(file).isFile()) return file;
      } catch {
        // not here
      }
    }
  }
  return undefined;
}

function realpath(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

/** True when the Node first on PATH is not the one running the harness (a project Node is active). */
export function projectNodeActive(envPath = process.env['PATH'] ?? ''): boolean {
  const onPath = which('node', envPath);
  return onPath !== undefined && realpath(onPath) !== realpath(process.execPath);
}

/** A JavaScript entry point that a `#!/usr/bin/env node` shim would start. */
export function isNodeScript(file: string): boolean {
  if (/\.[cm]?js$/.test(file)) return true;
  try {
    const fd = openSync(file, 'r');
    const head = Buffer.alloc(128);
    const n = readSync(fd, head, 0, head.length, 0);
    closeSync(fd);
    const first = head.subarray(0, n).toString('utf8').split('\n')[0] ?? '';
    return first.startsWith('#!') && /\bnode\b/.test(first);
  } catch {
    return false;
  }
}

/**
 * The command line that runs a harness-side tool on the harness Node. Unchanged unless a project
 * Node is first on PATH; then `node` becomes `process.execPath` and a Node shim (copilot, npx, a
 * package bin) is started as `process.execPath <script>`. A native or shell executable is unchanged.
 */
export function harnessCommand(
  command: readonly string[],
  envPath = process.env['PATH'] ?? '',
): string[] {
  const [file, ...args] = command;
  if (!file || !projectNodeActive(envPath)) return [...command];
  if (file === 'node') return [process.execPath, ...args];
  const found = which(file, envPath);
  if (!found) return [...command];
  const script = realpath(found);
  return isNodeScript(script) ? [process.execPath, script, ...args] : [...command];
}

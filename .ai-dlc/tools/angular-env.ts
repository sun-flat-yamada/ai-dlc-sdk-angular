/**
 * Shows what this workspace's Angular version needs: the Node.js range and the Node the project
 * commands run on, the test runner and linter, the gate commands that fit, and the Angular APIs the
 * version has (lib/angular-env.ts).
 *
 *   npm run aidlc:env [-- --json] [-- --target ../my-panel-app]
 *
 * Read-only: it runs no project code, so like aidlc:install it does not require the sandbox. Exit 1
 * when the project Node does not fit the Angular version.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { findRepoRoot, loadConfig, resolvePaths } from './lib/config.js';
import { inspectAngular, renderAngularEnv } from './lib/angular-env.js';
import { isMain, runCli } from './lib/cli.js';
import { existsSync } from 'node:fs';

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      json: { type: 'boolean', default: false },
      target: { type: 'string' },
    },
  });
  const root = values.target ? path.resolve(values.target) : findRepoRoot();
  const configFile = resolvePaths(root).config;
  const angularProject = existsSync(configFile)
    ? loadConfig(configFile).project.angularProject
    : undefined;
  const env = inspectAngular(root, angularProject ? { angularProject } : {});
  if (!env.angularWorkspace) throw new Error(`${root} has no angular.json.`);
  process.stdout.write(values.json ? `${JSON.stringify(env, null, 2)}\n` : renderAngularEnv(env));
  return env.node.projectFits === false ? 1 : 0;
}

if (isMain(import.meta.url)) {
  runCli(main);
}

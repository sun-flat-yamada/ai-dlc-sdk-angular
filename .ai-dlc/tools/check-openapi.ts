/**
 * Standalone OpenAPI contract & draft checker (`aidlc:check-openapi`).
 *
 *   npm run sandbox -- exec npm run aidlc:check-openapi -- [files...] [--review <out.md>]
 *
 * When no files are passed on the command line, checks every `*.yaml` / `*.yml` / `*.json` file
 * directly inside `.ai-dlc/inputs/api-specs/`. Writes `.ai-dlc/outputs/reports/openapi-review.md`
 * (or `--review <path>`) whenever open `x-review` marks exist.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { findRepoRoot, loadConfig, resolvePaths } from './lib/config.js';
import { isMain, log, rel, runCli } from './lib/cli.js';
import {
  type OpenApiDoc,
  checkOpenApiDraft,
  renderOpenApiReviewMarkdown,
} from './lib/openapi-draft.js';
import { enforceSandbox } from './lib/sandbox.js';

export function loadOpenApiDocs(root: string, files: string[]): OpenApiDoc[] {
  return files.map((f) => {
    const abs = path.resolve(root, f);
    const text = readFileSync(abs, 'utf8');
    const doc: unknown = abs.endsWith('.json') ? JSON.parse(text) : parse(text);
    return { file: rel(root, abs), doc };
  });
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    options: {
      review: { type: 'string' },
    },
    allowPositionals: true,
  });
  const root = findRepoRoot();
  const paths = resolvePaths(root);
  await enforceSandbox(loadConfig(paths.config), 'aidlc:check-openapi', 'tool');

  const targets =
    positionals.length > 0
      ? positionals
      : existsSync(paths.inputs.apiSpecs)
        ? readdirSync(paths.inputs.apiSpecs)
            .filter((f) => /\.(ya?ml|json)$/i.test(f))
            .map((f) => path.join(paths.inputs.apiSpecs, f))
        : [];

  if (targets.length === 0) {
    log.warn('No OpenAPI files found to check.');
    return 1;
  }

  const docs = loadOpenApiDocs(root, targets);
  const { findings, marks, operations } = checkOpenApiDraft(docs);
  for (const f of findings) {
    (f.level === 'error' ? log.warn : log.info)(
      `${f.level.toUpperCase()} ${f.where}: ${f.message}`,
    );
  }

  if (marks.length > 0 || values.review) {
    const outFile = values.review
      ? path.resolve(root, values.review)
      : path.join(paths.outputs.reports, 'openapi-review.md');
    mkdirSync(path.dirname(outFile), { recursive: true });
    writeFileSync(outFile, renderOpenApiReviewMarkdown(marks), 'utf8');
    log.info(`OpenAPI review sheet: ${rel(root, outFile)} (${marks.length} open item(s))`);
  }

  const errors = findings.filter((f) => f.level === 'error').length;
  log.info(
    `Checked ${docs.length} OpenAPI file(s), ${operations} operation(s): ${errors} error(s), ${findings.length - errors} warning(s)`,
  );
  return errors > 0 ? 1 : 0;
}

if (isMain(import.meta.url)) {
  runCli(main);
}

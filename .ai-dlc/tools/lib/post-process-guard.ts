/**
 * Post-process guard: the reverse-doc and QCD Copilot calls run after the final gate with the same
 * tool permissions as the loop, so everything they may write is checked mechanically here.
 *
 * Before each call the guard snapshots
 *   - the git-visible working tree as a tree object (temporary index, nothing is committed),
 *   - `.git/` metadata (config, hooks, info) and every ref including HEAD (repository guard),
 *   - the content of every file under `.ai-dlc/outputs/` (git-ignored, so invisible to git) except
 *     the paths the call may write,
 *   - git-ignored dependencies (`node_modules/`) through the dependency guard.
 * After the call every difference outside the allowed paths is a violation and is restored to its
 * state from just before the call (not to the run baseline: the gated implementation stays).
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { AidlcPaths } from './config.js';
import { DependencyGuard } from './dependency-guard.js';
import { Git } from './git.js';
import { RepositoryGuard } from './repository-guard.js';
import { GateFailure } from './telemetry.js';

export interface PostProcessScope {
  /** Repository-relative paths (files or directories) the call may create or change. */
  allowed: string[];
  /** Files that may only grow: the old content must stay a prefix (QCD numbers, appended sections). */
  appendOnly?: string[];
}

type EntrySnapshot = { kind: 'file'; data: Buffer } | { kind: 'symlink'; target: string };

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

function within(file: string, allowed: readonly string[]): boolean {
  return allowed.some((a) => file === a || file.startsWith(`${a.replace(/\/$/, '')}/`));
}

function isLink(abs: string): boolean {
  try {
    return lstatSync(abs).isSymbolicLink();
  } catch {
    return false;
  }
}

function snapshotEntry(abs: string): EntrySnapshot | undefined {
  let stat;
  try {
    stat = lstatSync(abs);
  } catch {
    return undefined;
  }
  if (stat.isSymbolicLink()) return { kind: 'symlink', target: readlinkSync(abs) };
  if (stat.isFile()) return { kind: 'file', data: readFileSync(abs) };
  return undefined;
}

function entryFingerprint(entry: EntrySnapshot): string {
  const hash = createHash('sha256').update(entry.kind).update('\0');
  if (entry.kind === 'symlink') hash.update(entry.target);
  else hash.update(entry.data);
  return hash.digest('hex');
}

function restoreEntry(abs: string, before: EntrySnapshot | undefined): void {
  if (isLink(abs)) rmSync(abs, { force: true });
  if (!before) {
    rmSync(abs, { force: true, recursive: true });
    return;
  }
  mkdirSync(path.dirname(abs), { recursive: true });
  if (before.kind === 'symlink') {
    rmSync(abs, { force: true, recursive: true });
    symlinkSync(before.target, abs);
  } else {
    writeFileSync(abs, before.data);
  }
}

function listFiles(root: string, dir: string): string[] {
  const abs = path.join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() || e.isSymbolicLink())
    .map((e) => toPosix(path.relative(root, path.join(e.parentPath, e.name))));
}

/** Snapshot of the whole git-visible working tree as a tree object id (uses a temporary index). */
export function snapshotWorktree(root: string): Promise<string> {
  return new Git(root).snapshotTree();
}

export class PostProcessGuard {
  private tree = '';
  private readonly repository: RepositoryGuard;
  private outputs = new Map<string, EntrySnapshot>();
  private appendOnly = new Map<string, EntrySnapshot | undefined>();

  constructor(
    private readonly paths: AidlcPaths,
    private readonly scope: PostProcessScope,
    private readonly dependencies?: DependencyGuard,
  ) {
    this.repository = new RepositoryGuard(paths.root);
  }

  private outputsDir(): string {
    return toPosix(path.relative(this.paths.root, this.paths.outputs.root));
  }

  async capture(): Promise<void> {
    await this.repository.capture();
    this.tree = await snapshotWorktree(this.paths.root);
    this.outputs = new Map();
    for (const f of listFiles(this.paths.root, this.outputsDir())) {
      if (within(f, this.scope.allowed)) continue;
      const snap = snapshotEntry(path.join(this.paths.root, f));
      if (snap) this.outputs.set(f, snap);
    }
    this.appendOnly = new Map(
      (this.scope.appendOnly ?? []).map((f) => [f, snapshotEntry(path.join(this.paths.root, f))]),
    );
    this.dependencies?.capture();
  }

  /** Reports (and with `revert`, undoes) every change outside the allowed paths. */
  async verify(revert: boolean): Promise<GateFailure[]> {
    const root = this.paths.root;
    const git = new Git(root);
    const failures: GateFailure[] = [];
    const note = revert ? ' (restored)' : '';

    for (const v of await this.repository.check(revert)) {
      failures.push({
        where: v.where,
        message: `Post-process: ${v.message}`,
      });
    }

    const after = await snapshotWorktree(root);
    if (after !== this.tree) {
      const diff = await git.run(['diff', '--name-only', '--no-renames', this.tree, after, '--']);
      for (const file of diff.split(/\r?\n/).filter(Boolean)) {
        if (within(file, this.scope.allowed)) continue;
        if (revert) {
          const existed = await git.run(['cat-file', '-t', `${this.tree}:${file}`], true);
          if (existed.trim() === 'blob') {
            await git.run(['restore', `--source=${this.tree}`, '--worktree', '--', file]);
          } else {
            rmSync(path.join(root, file), { force: true });
          }
        }
        failures.push({
          where: file,
          message: `Post-process may only write ${this.scope.allowed.join(', ')}.${note}`,
        });
      }
    }

    const now = new Set(
      listFiles(root, this.outputsDir()).filter((f) => !within(f, this.scope.allowed)),
    );
    for (const file of new Set([...this.outputs.keys(), ...now])) {
      const before = this.outputs.get(file);
      const abs = path.join(root, file);
      const current = now.has(file) ? snapshotEntry(abs) : undefined;
      if (before && current && entryFingerprint(before) === entryFingerprint(current)) continue;
      if (revert) restoreEntry(abs, before);
      failures.push({
        where: file,
        message: `Harness output changed by the post-process (reports, telemetry and generated tests are read-only here).${note}`,
      });
    }

    for (const [file, before] of this.appendOnly) {
      const abs = path.join(root, file);
      const current = snapshotEntry(abs);
      const old = before?.kind === 'file' ? before.data.toString('utf8').trimEnd() : '';
      if (
        before?.kind === 'file' &&
        current?.kind === 'file' &&
        current.data.toString('utf8').startsWith(old)
      ) {
        continue;
      }
      if (!before && current?.kind === 'file') continue;
      if (revert) restoreEntry(abs, before);
      failures.push({
        where: file,
        message: `Only appending is allowed here; existing content (calculated numbers) was changed or removed.${note}`,
      });
    }

    if (this.dependencies) {
      const deps = await this.dependencies.check(revert);
      for (const c of deps.changed) {
        failures.push({
          where: c.path,
          message: `${c.files} file(s) changed in a git-ignored dependency directory.${
            deps.restored
              ? ` (${deps.restored.ok ? deps.restored.detail : `NOT restored: ${deps.restored.detail}`})`
              : ''
          }`,
        });
      }
    }
    return failures;
  }
}

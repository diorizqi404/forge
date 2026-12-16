import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class PathIsolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathIsolationError';
  }
}

export function expandTilde(inputPath: string): string {
  if (inputPath === '~') {
    return os.homedir();
  }
  if (inputPath.startsWith('~/') || inputPath.startsWith(`~${path.sep}`)) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export function resolveForgeHome(): string {
  const configured = process.env.FORGE_HOME?.trim();
  if (configured) {
    return path.resolve(expandTilde(configured));
  }
  return path.join(os.homedir(), '.forge');
}

export function resolveWorkspaceRoot(): string {
  const configured = process.env.FORGE_WORKSPACE_ROOT?.trim();
  if (configured) {
    return path.resolve(expandTilde(configured));
  }
  return path.join(os.homedir(), 'forge-workspaces');
}

export function assertValidSlug(slug: string): string {
  const trimmed = slug.trim();
  if (!/^[a-z0-9][a-z0-9-_]{0,63}$/i.test(trimmed)) {
    throw new PathIsolationError(
      `Invalid project slug "${slug}". Use 1-64 alphanumeric characters, hyphens, or underscores.`,
    );
  }
  return trimmed;
}

function resolveNearestExistingRealpath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const segments: string[] = [];
  let cursor = resolved;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return resolved;
    }
    segments.unshift(path.basename(cursor));
    cursor = parent;
  }
  const realBase = fs.realpathSync(cursor);
  return path.join(realBase, ...segments);
}

export function resolveProjectPath(projectRoot: string, userRelativePath: string): string {
  if (!userRelativePath || userRelativePath.includes('\0')) {
    throw new PathIsolationError('Invalid empty or null-byte path.');
  }
  if (path.isAbsolute(userRelativePath)) {
    throw new PathIsolationError(
      `Absolute paths are not permitted inside project scope: "${userRelativePath}"`,
    );
  }
  const normalizedRoot = fs.existsSync(projectRoot)
    ? fs.realpathSync(projectRoot)
    : path.resolve(projectRoot);
  const candidate = path.resolve(normalizedRoot, userRelativePath);
  const realCandidate = resolveNearestExistingRealpath(candidate);

  if (
    realCandidate !== normalizedRoot &&
    !realCandidate.startsWith(normalizedRoot + path.sep)
  ) {
    throw new PathIsolationError(
      `Path traversal or symlink escape blocked: "${userRelativePath}" escapes "${normalizedRoot}"`,
    );
  }
  return realCandidate;
}

export function toProjectRelativePath(projectRoot: string, absolutePath: string): string {
  const normalizedRoot = fs.existsSync(projectRoot)
    ? fs.realpathSync(projectRoot)
    : path.resolve(projectRoot);
  const realTarget = resolveNearestExistingRealpath(absolutePath);
  if (
    realTarget !== normalizedRoot &&
    !realTarget.startsWith(normalizedRoot + path.sep)
  ) {
    throw new PathIsolationError(`Path "${absolutePath}" is outside project root.`);
  }
  return path.relative(normalizedRoot, realTarget).split(path.sep).join('/');
}

import { lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';

export const realPath = (path: string): string => {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    const parent = dirname(absolute);
    if (parent === absolute) return absolute;
    return join(realPath(parent), basename(absolute));
  }
};

const linkTarget = (path: string): string | null => {
  try {
    if (!lstatSync(path).isSymbolicLink()) return null;
    return resolve(realPath(dirname(path)), readlinkSync(path));
  } catch {
    return null;
  }
};

export const writeDestination = (path: string, hops = 0): string => {
  const target = linkTarget(path);
  if (target === null || hops > 32) return realPath(path);
  return writeDestination(target, hops + 1);
};

export const projectDir = (root: string): string => {
  const dir = process.env['CLAUDE_PROJECT_DIR'];
  if (dir !== undefined && dir.length > 0) return resolve(dir);
  return resolve(root);
};

const within = (base: string, absolute: string): string | null => {
  const path = relative(base, absolute);
  if (path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    return null;
  }
  return path;
};

export const escapesRoot = (root: string, path: string): boolean =>
  within(realPath(root), writeDestination(path)) === null;

const isCloneRoot = (directory: string): boolean => {
  try {
    return statSync(join(directory, '.git')).isDirectory();
  } catch {
    return false;
  }
};

const nestedClone = (base: string, inside: string): boolean => {
  const segments = inside.split(sep).filter((segment) => segment.length > 0);
  return segments.some((_, index) =>
    isCloneRoot(join(base, ...segments.slice(0, index + 1))),
  );
};

export const untrustedPlace = (
  root: string,
  absolute: string,
): string | null => {
  const base = realPath(projectDir(root));
  const inside = within(base, realPath(absolute));
  if (inside === null) return 'outside the project';
  const segments = inside.split(sep).map((segment) => segment.toLowerCase());
  if (segments.includes('node_modules')) return 'inside node_modules';
  if (nestedClone(base, inside)) return 'inside another git repository';
  return null;
};

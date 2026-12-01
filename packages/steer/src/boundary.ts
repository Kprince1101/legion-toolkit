import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const realOr = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

export const projectDir = (root: string): string => {
  const dir = process.env['CLAUDE_PROJECT_DIR'];
  if (dir !== undefined && dir.length > 0) return resolve(dir);
  return resolve(root);
};

const within = (base: string, absolute: string): string | null => {
  const path = relative(base, absolute);
  if (path.startsWith('..') || isAbsolute(path)) return null;
  return path;
};

export const untrustedPlace = (
  root: string,
  absolute: string,
): string | null => {
  const base = projectDir(root);
  const inside = within(base, absolute) ?? within(realOr(base), absolute);
  if (inside === null) return 'outside the project';
  if (inside.split(sep).includes('node_modules')) return 'inside node_modules';
  return null;
};

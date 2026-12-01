import { realpathSync } from 'node:fs';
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

export const untrustedPlace = (
  root: string,
  absolute: string,
): string | null => {
  const inside = within(realPath(projectDir(root)), realPath(absolute));
  if (inside === null) return 'outside the project';
  if (inside.split(sep).includes('node_modules')) return 'inside node_modules';
  return null;
};

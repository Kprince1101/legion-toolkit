import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { realPath } from './boundary.js';

export interface Created {
  paths: string[];
  keys: string[];
}

interface StateRecord {
  root: string;
  paths: string[];
  keys: string[];
}

export const NOTHING_CREATED: Created = { paths: [], keys: [] };

export const stateHome = (): string => {
  const xdg = process.env['XDG_STATE_HOME'];
  if (xdg !== undefined && xdg.length > 0) return join(xdg, 'legion-steer');
  const local = process.env['LOCALAPPDATA'];
  if (process.platform === 'win32' && local !== undefined) {
    return join(local, 'legion-steer');
  }
  return join(homedir(), '.local', 'state', 'legion-steer');
};

export const recordPath = (root: string): string => {
  const key = createHash('sha256').update(realPath(root)).digest('hex');
  return join(stateHome(), 'repos', `${key.slice(0, 32)}.json`);
};

const strings = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
};

export const readCreated = (root: string): Created | null => {
  const path = recordPath(root);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(
      readFileSync(path, 'utf8'),
    ) as Partial<StateRecord>;
    return { paths: strings(parsed.paths), keys: strings(parsed.keys) };
  } catch {
    return null;
  }
};

const union = (a: string[], b: string[]): string[] => [
  ...new Set([...a, ...b]),
];

export const forgetCreated = (root: string): void => {
  rmSync(recordPath(root), { force: true });
};

export const writeCreated = (root: string, created: Created): boolean => {
  if (created.paths.length === 0 && created.keys.length === 0) {
    forgetCreated(root);
    return true;
  }
  const next: StateRecord = {
    root: realPath(root),
    paths: created.paths,
    keys: created.keys,
  };
  try {
    const path = recordPath(root);
    mkdirSync(join(stateHome(), 'repos'), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
};

export const recordCreated = (root: string, created: Created): boolean => {
  if (created.paths.length === 0 && created.keys.length === 0) return true;
  const previous = readCreated(root) ?? NOTHING_CREATED;
  return writeCreated(root, {
    paths: union(previous.paths, created.paths),
    keys: union(previous.keys, created.keys),
  });
};

export const withoutHandled = (
  created: Created,
  paths: ReadonlySet<string>,
  keys: boolean,
): Created => {
  const remaining = created.paths.filter((path) => !paths.has(path));
  if (keys) return { paths: remaining, keys: [] };
  return { paths: remaining, keys: created.keys };
};

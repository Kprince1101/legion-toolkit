import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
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
  ids: Record<string, string>;
}

interface StateRecord extends Created {
  root: string;
}

export const NOTHING_CREATED: Created = { paths: [], keys: [], ids: {} };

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

export const identityOf = (root: string, relative: string): string | null => {
  try {
    const stat = lstatSync(join(root, relative), { bigint: true });
    return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
  } catch {
    return null;
  }
};

export const identitiesOf = (
  root: string,
  paths: string[],
): Record<string, string> => {
  const ids: Record<string, string> = {};
  for (const path of paths) {
    const id = identityOf(root, path);
    if (id !== null) ids[path] = id;
  }
  return ids;
};

export const stillOurs = (
  root: string,
  created: Created,
  relative: string,
): boolean => {
  const recorded = created.ids[relative];
  if (recorded === undefined || !created.paths.includes(relative)) return false;
  return identityOf(root, relative) === recorded;
};

const strings = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
};

const idsOf = (value: unknown): Record<string, string> => {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
};

export const readCreated = (root: string): Created | null => {
  const path = recordPath(root);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(
      readFileSync(path, 'utf8'),
    ) as Partial<StateRecord>;
    return {
      paths: strings(parsed.paths),
      keys: strings(parsed.keys),
      ids: idsOf(parsed.ids),
    };
  } catch {
    return null;
  }
};

export const union = (a: string[], b: string[]): string[] => [
  ...new Set([...a, ...b]),
];

export const forgetCreated = (root: string): void => {
  rmSync(recordPath(root), { force: true });
};

const onlyPaths = (
  ids: Record<string, string>,
  paths: string[],
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(ids).filter(([path]) => paths.includes(path)),
  );

export const writeCreated = (root: string, created: Created): boolean => {
  if (created.paths.length === 0 && created.keys.length === 0) {
    forgetCreated(root);
    return true;
  }
  const next: StateRecord = {
    root: realPath(root),
    paths: created.paths,
    keys: created.keys,
    ids: onlyPaths(created.ids, created.paths),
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

export const withoutHandled = (
  created: Created,
  paths: ReadonlySet<string>,
  keys: boolean,
): Created => {
  const remaining = created.paths.filter((path) => !paths.has(path));
  const ids = onlyPaths(created.ids, remaining);
  if (keys) return { paths: remaining, keys: [], ids };
  return { paths: remaining, keys: created.keys, ids };
};

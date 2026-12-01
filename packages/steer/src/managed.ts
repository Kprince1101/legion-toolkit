import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { END, START } from './block.js';

export type MergeOutcome = 'created' | 'replaced' | 'appended' | 'unchanged';

export interface MergeResult {
  outcome: MergeOutcome;
  contents: string;
}

interface Region {
  before: string;
  after: string;
}

const regionOf = (existing: string): Region | null => {
  const start = existing.indexOf(START);
  const end = existing.indexOf(END);
  if (start === -1 || end === -1 || end < start) return null;
  return {
    before: existing.slice(0, start),
    after: existing.slice(end + END.length),
  };
};

export const mergeBlock = (existing: string, block: string): MergeResult => {
  if (existing.length === 0) {
    return { outcome: 'created', contents: `${block}\n` };
  }
  const region = regionOf(existing);
  if (region === null) {
    return { outcome: 'appended', contents: `${existing}\n${block}\n` };
  }
  const next = `${region.before}${block}${region.after}`;
  if (next === existing) return { outcome: 'unchanged', contents: existing };
  return { outcome: 'replaced', contents: next };
};

const withoutOne = (text: string, edge: 'start' | 'end'): string => {
  if (edge === 'start' && text.startsWith('\n')) return text.slice(1);
  if (edge === 'end' && text.endsWith('\n')) return text.slice(0, -1);
  return text;
};

export const unmergeBlock = (existing: string): string | null => {
  const region = regionOf(existing);
  if (region === null) return null;
  const { before, after } = region;
  if (after === '\n' || after === '') return withoutOne(before, 'end');
  const rest = withoutOne(after, 'start');
  if (before.endsWith('\n\n') && rest.startsWith('\n')) {
    return `${before}${rest.slice(1)}`;
  }
  return `${before}${rest}`;
};

export const readFileOrEmpty = (path: string): string => {
  if (!existsSync(path)) return '';
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new Error(
      `${path} exists but could not be read, so it was left untouched: ${String(error)}`,
    );
  }
};

export interface WriteTarget {
  path: string;
  outcome: MergeOutcome;
  created: string[];
}

export const parentsOf = (relative: string): string[] => {
  const parents: string[] = [];
  let current = dirname(relative);
  while (current !== '.' && current !== dirname(current)) {
    parents.push(current);
    current = dirname(current);
  }
  return parents;
};

const isPresent = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

const isSymlink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

export const missingPaths = (root: string, relative: string): string[] =>
  [...parentsOf(relative).reverse(), relative].filter(
    (path) => !isPresent(join(root, path)),
  );

export const writeManagedBlock = (
  root: string,
  relative: string,
  block: string,
): WriteTarget => {
  const path = join(root, relative);
  const merged = mergeBlock(readFileOrEmpty(path), block);
  if (merged.outcome === 'unchanged') {
    return { path: relative, outcome: merged.outcome, created: [] };
  }
  const created = missingPaths(root, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, merged.contents);
  return { path: relative, outcome: merged.outcome, created };
};

export type RemoveOutcome = 'removed' | 'deleted' | 'absent';

export interface RemoveTarget {
  path: string;
  outcome: RemoveOutcome;
}

export type IsOurs = (relative: string) => boolean;

const NOT_OURS: IsOurs = () => false;

export const pruneCreatedParents = (
  root: string,
  relative: string,
  isOurs: IsOurs,
): void => {
  for (const parent of parentsOf(relative)) {
    const directory = join(root, parent);
    if (!isOurs(parent)) return;
    if (!existsSync(directory) || readdirSync(directory).length > 0) return;
    rmdirSync(directory);
  }
};

export const removeManagedBlock = (
  root: string,
  relative: string,
  isOurs: IsOurs = NOT_OURS,
): RemoveTarget => {
  const path = join(root, relative);
  const remaining = unmergeBlock(readFileOrEmpty(path));
  if (remaining === null) return { path: relative, outcome: 'absent' };
  const deletable =
    remaining.length === 0 && !isSymlink(path) && isOurs(relative);
  if (!deletable) {
    writeFileSync(path, remaining);
    return { path: relative, outcome: 'removed' };
  }
  rmSync(path);
  pruneCreatedParents(root, relative, isOurs);
  return { path: relative, outcome: 'deleted' };
};

export const checkManagedBlock = (
  root: string,
  relative: string,
  block: string,
): boolean => {
  const existing = readFileOrEmpty(join(root, relative));
  if (existing.length === 0) return false;
  return mergeBlock(existing, block).outcome === 'unchanged';
};

import { parentsOf, removeManagedBlock, writeManagedBlock } from './managed.js';
import type { IsOurs, RemoveTarget, WriteTarget } from './managed.js';
import {
  registerHooks,
  SETTINGS_FILE,
  settingsKeys,
  unregisterHooks,
} from './settings.js';
import type { HookChanges } from './settings.js';
import {
  identitiesOf,
  NOTHING_CREATED,
  readCreated,
  stillOurs,
  union,
  withoutHandled,
  writeCreated,
} from './state.js';
import type { Created } from './state.js';
import type { SteerTarget } from './targets.js';
import { join } from 'node:path';
import { escapesRoot } from './boundary.js';

export interface InitResult {
  files: WriteTarget[];
  hooks: HookChanges;
  recorded: boolean;
}

export interface RemoveResult {
  files: RemoveTarget[];
  unhooked: string[];
  settingsDeleted: boolean;
  hadRecord: boolean;
  skipped: string[];
}

const liveKeys = (root: string, created: Created): string[] => {
  if (created.paths.includes(SETTINGS_FILE)) {
    if (!stillOurs(root, created, SETTINGS_FILE)) return [];
  }
  const present = settingsKeys(root);
  return created.keys.filter((key) => present.has(key));
};

export const liveRecord = (root: string, created: Created): Created => {
  const paths = created.paths.filter((path) => stillOurs(root, created, path));
  return { paths, keys: liveKeys(root, created), ids: created.ids };
};

const escapes = (root: string, file: string): boolean =>
  escapesRoot(root, join(root, file));

export const refuseEscapes = (
  root: string,
  targets: SteerTarget[],
  hooks: boolean,
): void => {
  const files = targets.map((target) => target.file);
  if (hooks) files.push(SETTINGS_FILE);
  const escaping = files.filter((file) => escapes(root, file));
  if (escaping.length === 0) return;
  throw new Error(
    `${escaping.join(', ')} resolves outside the repo through a symlink, so init wrote nothing. Remove the link or leave that target out with --targets / --no-hooks.`,
  );
};

export const initRepo = (
  root: string,
  targets: SteerTarget[],
  block: string,
  hooks: boolean,
): InitResult => {
  refuseEscapes(root, targets, hooks);
  const previous = liveRecord(root, readCreated(root) ?? NOTHING_CREATED);
  const files = targets.map((target) =>
    writeManagedBlock(root, target.file, block),
  );
  const paths = files.flatMap((file) => file.created);
  let hookChanges: HookChanges = { added: [], removed: [] };
  let keys: string[] = [];
  if (hooks) {
    const registered = registerHooks(root);
    hookChanges = { added: registered.added, removed: registered.removed };
    paths.push(...registered.created.paths);
    keys = registered.created.keys;
  }
  const recorded = writeCreated(root, {
    paths: union(previous.paths, paths),
    keys: union(previous.keys, keys),
    ids: { ...previous.ids, ...identitiesOf(root, paths) },
  });
  return { files, hooks: hookChanges, recorded };
};

const handledPaths = (targets: SteerTarget[], hooks: boolean): Set<string> => {
  const handled = new Set<string>();
  for (const target of targets) {
    handled.add(target.file);
    for (const parent of parentsOf(target.file)) handled.add(parent);
  }
  if (hooks) {
    handled.add(SETTINGS_FILE);
    for (const parent of parentsOf(SETTINGS_FILE)) handled.add(parent);
  }
  return handled;
};

export const removeRepo = (
  root: string,
  allTargets: SteerTarget[],
  allHooks: boolean,
): RemoveResult => {
  const targets = allTargets.filter((target) => !escapes(root, target.file));
  const hooks = allHooks && !escapes(root, SETTINGS_FILE);
  const skipped = allTargets
    .filter((target) => escapes(root, target.file))
    .map((target) => target.file);
  if (allHooks && !hooks) skipped.push(SETTINGS_FILE);
  const record = readCreated(root);
  const created = record ?? NOTHING_CREATED;
  const isOurs: IsOurs = (relative) => stillOurs(root, created, relative);
  const files = targets.map((target) =>
    removeManagedBlock(root, target.file, isOurs),
  );
  let unhooked: string[] = [];
  let settingsDeleted = false;
  if (hooks) {
    const result = unregisterHooks(root, liveKeys(root, created), isOurs);
    unhooked = result.removed;
    settingsDeleted = result.deleted;
  }
  if (record !== null) {
    writeCreated(
      root,
      withoutHandled(record, handledPaths(targets, hooks), hooks),
    );
  }
  return {
    files,
    unhooked,
    settingsDeleted,
    hadRecord: record !== null,
    skipped,
  };
};

import { parentsOf, removeManagedBlock, writeManagedBlock } from './managed.js';
import type { RemoveTarget, WriteTarget } from './managed.js';
import { registerHooks, SETTINGS_FILE, unregisterHooks } from './settings.js';
import type { HookChanges } from './settings.js';
import {
  NOTHING_CREATED,
  readCreated,
  recordCreated,
  withoutHandled,
  writeCreated,
} from './state.js';
import type { SteerTarget } from './targets.js';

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
}

export const initRepo = (
  root: string,
  targets: SteerTarget[],
  block: string,
  hooks: boolean,
): InitResult => {
  const files = targets.map((target) =>
    writeManagedBlock(root, target.file, block),
  );
  const paths = files.flatMap((file) => file.created);
  if (!hooks) {
    return {
      files,
      hooks: { added: [], removed: [] },
      recorded: recordCreated(root, { paths, keys: [] }),
    };
  }
  const registered = registerHooks(root);
  const recorded = recordCreated(root, {
    paths: [...paths, ...registered.created.paths],
    keys: registered.created.keys,
  });
  return {
    files,
    hooks: { added: registered.added, removed: registered.removed },
    recorded,
  };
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
  targets: SteerTarget[],
  hooks: boolean,
): RemoveResult => {
  const record = readCreated(root);
  const created = record ?? NOTHING_CREATED;
  const paths = new Set(created.paths);
  const files = targets.map((target) =>
    removeManagedBlock(root, target.file, paths),
  );
  let unhooked: string[] = [];
  let settingsDeleted = false;
  if (hooks) {
    const result = unregisterHooks(root, created);
    unhooked = result.removed;
    settingsDeleted = result.deleted;
  }
  if (record !== null) {
    writeCreated(
      root,
      withoutHandled(record, handledPaths(targets, hooks), hooks),
    );
  }
  return { files, unhooked, settingsDeleted, hadRecord: record !== null };
};

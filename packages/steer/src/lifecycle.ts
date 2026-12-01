import { removeManagedBlock, writeManagedBlock } from './managed.js';
import type { RemoveTarget, WriteTarget } from './managed.js';
import { registerHooks, unregisterHooks } from './settings.js';
import type { HookChanges } from './settings.js';
import { forgetCreated, readCreated, recordCreated } from './state.js';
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

export const removeRepo = (
  root: string,
  targets: SteerTarget[],
  hooks: boolean,
  complete: boolean,
): RemoveResult => {
  const record = readCreated(root);
  const created = record ?? { paths: [], keys: [] };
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
  if (complete && hooks) forgetCreated(root);
  return { files, unhooked, settingsDeleted, hadRecord: record !== null };
};

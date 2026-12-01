import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  indentUnit,
  insertChild,
  memberOf,
  parseJsonText,
  removeChild,
  serialize,
} from './json-text.js';
import type { JsonNode } from './json-text.js';
import { missingPaths } from './managed.js';
import type { IsOurs } from './managed.js';

export const SETTINGS_FILE = join('.claude', 'settings.json');

export const HOOK_COMMAND =
  '"$CLAUDE_PROJECT_DIR"/node_modules/.bin/legion-steer hook';

export const LEGACY_COMMANDS = ['npx legion-steer hook'];

const OURS = new Set([HOOK_COMMAND, ...LEGACY_COMMANDS]);

const EMPTY_SETTINGS = '{}\n';

export const WANTED: Array<[string, string]> = [
  ['PreToolUse', 'Write|Edit|MultiEdit|NotebookEdit|Bash'],
  ['PostToolUse', 'Write|Edit|MultiEdit|Bash'],
];

export interface HookChanges {
  added: string[];
  removed: string[];
}

interface OurHook {
  event: string;
  matcher: string;
  command: string;
  matcherIndex: number;
  hookIndex: number;
}

interface HookPath {
  root: JsonNode;
  hooks: JsonNode;
  list: JsonNode;
  entry: JsonNode;
  inner: JsonNode;
}

const unparseable = (): Error =>
  new Error(
    `${SETTINGS_FILE} could not be parsed as JSON, so it was left untouched.`,
  );

const misshapen = (what: string): Error =>
  new Error(
    `${SETTINGS_FILE} has ${what} that is not the shape Claude Code uses, so it was left untouched.`,
  );

const parseSettings = (text: string): JsonNode => {
  try {
    return parseJsonText(text);
  } catch {
    throw unparseable();
  }
};

const valueOf = (text: string, node: JsonNode): unknown =>
  JSON.parse(text.slice(node.start, node.end));

const commandOf = (text: string, node: JsonNode): string => {
  const command = memberOf(node, 'command')?.value;
  if (command === undefined) return '';
  const value = valueOf(text, command);
  if (typeof value !== 'string') return '';
  return value;
};

const matcherOf = (text: string, node: JsonNode): string => {
  const matcher = memberOf(node, 'matcher')?.value;
  if (matcher === undefined) return '*';
  return String(valueOf(text, matcher));
};

const hooksIn = (text: string, event: string, list: JsonNode): OurHook[] => {
  if (list.kind !== 'array') return [];
  return list.items.flatMap((entry, matcherIndex) => {
    const inner = memberOf(entry, 'hooks')?.value;
    if (inner?.kind !== 'array') return [];
    return inner.items.flatMap((hook, hookIndex) => {
      const command = commandOf(text, hook);
      if (!OURS.has(command)) return [];
      const matcher = matcherOf(text, entry);
      return [{ event, matcher, command, matcherIndex, hookIndex }];
    });
  });
};

export const findOurHooks = (text: string): OurHook[] => {
  const hooks = memberOf(parseSettings(text), 'hooks')?.value;
  if (hooks?.kind !== 'object') return [];
  return hooks.members.flatMap((member) =>
    hooksIn(text, member.key, member.value),
  );
};

const pathTo = (text: string, hook: OurHook): HookPath => {
  const root = parseSettings(text);
  const hooks = memberOf(root, 'hooks')?.value;
  const list = memberOf(hooks ?? root, hook.event)?.value;
  const entry = list?.kind === 'array' && list.items[hook.matcherIndex];
  const inner = entry && memberOf(entry, 'hooks')?.value;
  if (!hooks || !list || !entry || !inner) throw misshapen('a hook entry');
  return { root, hooks, list, entry, inner };
};

const memberIndex = (node: JsonNode, key: string): number => {
  if (node.kind !== 'object') return -1;
  return node.members.findLastIndex((member) => member.key === key);
};

const childCount = (node: JsonNode): number => {
  if (node.kind === 'object') return node.members.length;
  if (node.kind === 'array') return node.items.length;
  return 0;
};

export const HOOKS_KEY = 'hooks';

export const eventKey = (event: string): string => `hooks.${event}`;

const dropHooksIfEmpty = (
  text: string,
  droppable: ReadonlySet<string>,
): string => {
  if (!droppable.has(HOOKS_KEY)) return text;
  const root = parseSettings(text);
  const hooks = memberOf(root, 'hooks')?.value;
  if (hooks === undefined || childCount(hooks) > 0) return text;
  return removeChild(text, root, memberIndex(root, 'hooks'));
};

const dropEventIfEmpty = (
  text: string,
  event: string,
  droppable: ReadonlySet<string>,
): string => {
  if (!droppable.has(eventKey(event))) return text;
  const hooks = memberOf(parseSettings(text), 'hooks')?.value;
  const list = hooks && memberOf(hooks, event)?.value;
  if (!hooks || !list || childCount(list) > 0) return text;
  return dropHooksIfEmpty(
    removeChild(text, hooks, memberIndex(hooks, event)),
    droppable,
  );
};

export const removeHook = (
  text: string,
  hook: OurHook,
  droppable: ReadonlySet<string> = new Set(),
): string => {
  const path = pathTo(text, hook);
  if (childCount(path.inner) > 1) {
    return removeChild(text, path.inner, hook.hookIndex);
  }
  return dropEventIfEmpty(
    removeChild(text, path.list, hook.matcherIndex),
    hook.event,
    droppable,
  );
};

const labelOf = (hook: OurHook): string => `${hook.event} ${hook.matcher}`;

export const stripHooks = (
  text: string,
  shouldRemove: (hook: OurHook) => boolean,
  droppable: ReadonlySet<string> = new Set(),
): { text: string; removed: string[] } => {
  const removed: string[] = [];
  let current = text;
  let target = findOurHooks(current).findLast(shouldRemove);
  while (target !== undefined) {
    current = removeHook(current, target, droppable);
    removed.unshift(labelOf(target));
    target = findOurHooks(current).findLast(shouldRemove);
  }
  return { text: current, removed };
};

const presentKeys = (text: string): Set<string> => {
  const hooks = memberOf(parseSettings(text), 'hooks')?.value;
  if (hooks === undefined) return new Set();
  const keys = new Set([HOOKS_KEY]);
  if (hooks.kind !== 'object') return keys;
  for (const member of hooks.members) keys.add(eventKey(member.key));
  return keys;
};

const isWanted = (hook: OurHook): boolean =>
  hook.command === HOOK_COMMAND &&
  WANTED.some(
    ([event, matcher]) => hook.event === event && hook.matcher === matcher,
  );

const entryFor = (matcher: string): Record<string, unknown> => ({
  matcher,
  hooks: [{ type: 'command', command: HOOK_COMMAND }],
});

export const addHook = (
  text: string,
  event: string,
  matcher: string,
): string => {
  const unit = indentUnit(text);
  const root = parseSettings(text);
  if (root.kind !== 'object') throw misshapen('a top level');
  const hooks = memberOf(root, 'hooks')?.value;
  if (hooks === undefined) {
    const value = serialize({ [event]: [entryFor(matcher)] }, unit);
    return insertChild(text, root, `"hooks": ${value}`);
  }
  if (hooks.kind !== 'object') throw misshapen('a "hooks" value');
  const list = memberOf(hooks, event)?.value;
  if (list === undefined) {
    const value = serialize([entryFor(matcher)], unit);
    return insertChild(text, hooks, `${JSON.stringify(event)}: ${value}`);
  }
  if (list.kind !== 'array') throw misshapen(`a "${event}" value`);
  return insertChild(text, list, serialize(entryFor(matcher), unit));
};

export const mergeSettingsText = (
  text: string,
): { text: string; keys: string[] } & HookChanges => {
  const pruned = stripHooks(text, (hook) => !isWanted(hook));
  const before = presentKeys(pruned.text);
  let current = pruned.text;
  const added: string[] = [];
  for (const [event, matcher] of WANTED) {
    const present = findOurHooks(current).some(
      (hook) =>
        isWanted(hook) && hook.event === event && hook.matcher === matcher,
    );
    if (present) continue;
    current = addHook(current, event, matcher);
    added.push(`${event} ${matcher}`);
  }
  const keys = [...presentKeys(current)].filter((key) => !before.has(key));
  return { text: current, keys, added, removed: pruned.removed };
};

export const unmergeSettingsText = (
  text: string,
  createdKeys: string[] = [],
): { text: string; removed: string[] } =>
  stripHooks(text, () => true, new Set(createdKeys));

interface HookEntry {
  type?: string;
  command?: string;
}

interface Matcher {
  matcher?: string;
  hooks?: HookEntry[];
}

export interface Settings {
  hooks?: Record<string, Matcher[]>;
  [key: string]: unknown;
}

export const mergeSettings = (
  settings: Settings,
): { settings: Settings } & HookChanges => {
  const merged = mergeSettingsText(`${serialize(settings, '  ')}\n`);
  return {
    settings: JSON.parse(merged.text) as Settings,
    added: merged.added,
    removed: merged.removed,
  };
};

const settingsPath = (root: string): string => join(root, SETTINGS_FILE);

export const readSettingsText = (root: string): string | null => {
  const path = settingsPath(root);
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8');
};

export const readSettings = (root: string): Settings => {
  const text = readSettingsText(root);
  if (text === null) return {};
  parseSettings(text);
  return JSON.parse(text) as Settings;
};

export interface Registered extends HookChanges {
  created: { paths: string[]; keys: string[] };
}

export const registerHooks = (root: string): Registered => {
  const existing = readSettingsText(root);
  const before = existing ?? EMPTY_SETTINGS;
  const { text, keys, added, removed } = mergeSettingsText(before);
  if (text === before) {
    return { added, removed, created: { paths: [], keys: [] } };
  }
  const path = settingsPath(root);
  const paths = missingPaths(root, SETTINGS_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return { added, removed, created: { paths, keys } };
};

const removeIfEmpty = (directory: string): void => {
  if (existsSync(directory) && readdirSync(directory).length === 0) {
    rmdirSync(directory);
  }
};

export const settingsKeys = (root: string): Set<string> => {
  const text = readSettingsText(root);
  if (text === null) return new Set();
  return presentKeys(text);
};

export const unregisterHooks = (
  root: string,
  createdKeys: string[] = [],
  isOurs: IsOurs = () => false,
): { removed: string[]; deleted: boolean } => {
  const before = readSettingsText(root);
  if (before === null) return { removed: [], deleted: false };
  const { text, removed } = unmergeSettingsText(before, createdKeys);
  if (text === before) return { removed, deleted: false };
  const path = settingsPath(root);
  if (text !== EMPTY_SETTINGS || !isOurs(SETTINGS_FILE)) {
    writeFileSync(path, text);
    return { removed, deleted: false };
  }
  rmSync(path);
  if (isOurs(dirname(SETTINGS_FILE))) removeIfEmpty(dirname(path));
  return { removed, deleted: true };
};

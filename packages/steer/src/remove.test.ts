import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { recommended } from 'legion-rules';
import { renderBlock, START, END } from './block.js';
import {
  mergeBlock,
  removeManagedBlock,
  unmergeBlock,
  writeManagedBlock,
} from './managed.js';
import {
  HOOK_COMMAND,
  LEGACY_COMMANDS,
  mergeSettingsText,
  registerHooks,
  SETTINGS_FILE,
  unmergeSettingsText,
  unregisterHooks,
} from './settings.js';
import { resolveTargets, TARGETS } from './targets.js';

const CLI = resolve(__dirname, '..', 'dist', 'cli.js');
const IN_CI = process.env['CI'] !== undefined;

const block = renderBlock({
  config: recommended,
  lintCommand: 'yarn lint',
  componentCap: 180,
});

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const repo = (files: Record<string, string>, dirs: string[] = []): string => {
  const root = mkdtempSync(join(tmpdir(), 'steer-remove-'));
  roots.push(root);
  for (const dir of dirs) mkdirSync(join(root, dir), { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
};

const snapshot = (root: string, at = ''): Record<string, string> => {
  const tree: Record<string, string> = {};
  for (const name of readdirSync(join(root, at)).sort()) {
    const path = join(at, name);
    if (statSync(join(root, path)).isDirectory()) {
      tree[`${path}/`] = '';
      Object.assign(tree, snapshot(root, path));
    } else {
      tree[path] = readFileSync(join(root, path), 'utf8');
    }
  }
  return tree;
};

const init = (root: string, targets: string[] = []): void => {
  for (const target of resolveTargets(root, targets)) {
    writeManagedBlock(root, target.file, block);
  }
  registerHooks(root);
};

const remove = (root: string): void => {
  for (const target of TARGETS) removeManagedBlock(root, target.file);
  unregisterHooks(root);
};

const CLAUDE_CODE_SETTINGS = `${JSON.stringify(
  {
    permissions: { allow: ['Bash(pnpm test)', 'Read'], deny: [] },
    hooks: {
      PreToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-guard' }] },
      ],
      Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
    },
    model: 'opus',
  },
  null,
  2,
)}\n`;

const HAND_FORMATTED_SETTINGS = [
  '{',
  '    "permissions": { "allow": ["Bash(pnpm test)", "Read"] },',
  '    "env": {',
  '        "FOO": "bar"',
  '    },',
  '    "hooks": {',
  '        "PostToolUse": [',
  '            { "matcher": "Write", "hooks": [{ "type": "command", "command": "prettier --write" }] }',
  '        ]',
  '    }',
  '}',
].join('\n');

describe('legion-steer remove after init', () => {
  it('leaves an empty repo empty', () => {
    const root = repo({});
    init(root);
    expect(existsSync(join(root, 'AGENTS.md'))).toBe(true);
    expect(existsSync(join(root, SETTINGS_FILE))).toBe(true);
    remove(root);
    expect(snapshot(root)).toEqual({});
  });

  it('is byte-identical when every file already existed with user content', () => {
    const root = repo(
      {
        'AGENTS.md': '# Agents\n\nRun `pnpm test` before you push.\n',
        '.junie/guidelines.md': 'Use pnpm.',
        '.cursor/rules/style.mdc': '---\nalwaysApply: true\n---\nBe brief.\n',
        '.cursor/rules/legion.mdc': '---\nalwaysApply: true\n---\n',
        '.github/copilot-instructions.md': '# Copilot\r\n\r\nNo enums.\r\n',
        '.github/workflows/ci.yml': 'on: push\n',
        '.claude/settings.json': CLAUDE_CODE_SETTINGS,
        '.claude/settings.local.json': '{ "model": "sonnet" }\n',
        'src/index.ts': 'export const answer = 42;\n',
      },
      ['.claude/commands'],
    );
    const before = snapshot(root);
    init(root);
    const during = snapshot(root);
    for (const target of TARGETS) {
      expect(during[target.file]).toContain(START);
      expect(during[target.file]).toContain(END);
    }
    expect(during[SETTINGS_FILE]).toContain(JSON.stringify(HOOK_COMMAND));
    expect(during[SETTINGS_FILE]).toContain('my-guard');
    remove(root);
    expect(snapshot(root)).toEqual(before);
  });

  it('is byte-identical for a hand-formatted settings file, untouched by init outside its entries', () => {
    const root = repo({ '.claude/settings.json': HAND_FORMATTED_SETTINGS });
    init(root, ['agents']);
    const during = readFileSync(join(root, SETTINGS_FILE), 'utf8');
    expect(during).toContain(
      '    "permissions": { "allow": ["Bash(pnpm test)", "Read"] },',
    );
    expect(JSON.parse(during).hooks.PostToolUse).toHaveLength(2);
    remove(root);
    expect(snapshot(root)).toEqual({
      '.claude/': '',
      '.claude/settings.json': HAND_FORMATTED_SETTINGS,
    });
  });

  it('creates and then removes only the directories it needed', () => {
    const root = repo({ '.cursor/mcp.json': '{}\n' });
    const before = snapshot(root);
    init(root, ['cursor', 'junie']);
    expect(existsSync(join(root, '.cursor', 'rules', 'legion.mdc'))).toBe(true);
    expect(existsSync(join(root, '.junie', 'guidelines.md'))).toBe(true);
    remove(root);
    expect(snapshot(root)).toEqual(before);
  });

  it('is byte-identical after init ran twice', () => {
    const root = repo({
      'AGENTS.md': '# Agents',
      '.claude/settings.json': CLAUDE_CODE_SETTINGS,
    });
    const before = snapshot(root);
    init(root);
    const once = snapshot(root);
    init(root);
    expect(snapshot(root)).toEqual(once);
    remove(root);
    expect(snapshot(root)).toEqual(before);
  });

  it('keeps a user hook that was put inside the entry init added', () => {
    const settings = JSON.parse(mergeSettingsText('{}\n').text);
    settings.hooks.PreToolUse[0].hooks.push({
      type: 'command',
      command: 'mine',
    });
    const merged = `${JSON.stringify(settings, null, 2)}\n`;
    const { text, removed } = unmergeSettingsText(merged);
    expect(removed).toHaveLength(2);
    expect(text).toContain('"mine"');
    expect(text).not.toContain('legion-steer hook');
    expect(JSON.parse(text).hooks.PreToolUse[0].hooks).toEqual([
      { type: 'command', command: 'mine' },
    ]);
  });

  it('also takes out the hook command an older init registered', () => {
    const legacy = `${JSON.stringify(
      {
        hooks: {
          PreToolUse: [
            {
              matcher: 'Write',
              hooks: [{ type: 'command', command: LEGACY_COMMANDS[0] }],
            },
          ],
        },
      },
      null,
      2,
    )}\n`;
    const { text, removed } = unmergeSettingsText(legacy);
    expect(removed).toEqual(['PreToolUse Write']);
    expect(text).toBe('{}\n');
  });

  it('replaces the older npx hook command on init, so the hook can never fetch from the registry', () => {
    const legacy = `{\n  "hooks": {\n    "PostToolUse": [\n      {\n        "matcher": "Write|Edit|MultiEdit|Bash",\n        "hooks": [\n          {\n            "type": "command",\n            "command": "npx legion-steer hook"\n          }\n        ]\n      }\n    ]\n  }\n}\n`;
    const { text } = mergeSettingsText(legacy);
    expect(text).not.toContain('"npx legion-steer hook"');
    expect(text.split(JSON.stringify(HOOK_COMMAND))).toHaveLength(3);
  });

  it('refuses a settings file it cannot parse, leaving it as it was', () => {
    const root = repo({ '.claude/settings.json': '{ "hooks": ' });
    expect(() => unregisterHooks(root)).toThrow('left untouched');
    expect(readFileSync(join(root, SETTINGS_FILE), 'utf8')).toBe('{ "hooks": ');
  });
});

describe('unmergeBlock', () => {
  it('inverts mergeBlock whether or not the file ended with a newline', () => {
    for (const existing of ['', 'notes', 'notes\n', 'notes\n\n', '\r\n']) {
      const merged = mergeBlock(existing, block).contents;
      expect(unmergeBlock(merged)).toBe(existing);
    }
  });

  it('takes a block out of the middle without leaving a gap', () => {
    const existing = `# Mine\n\n${START}\nold\n${END}\n\n## Also mine\n`;
    expect(unmergeBlock(existing)).toBe('# Mine\n\n## Also mine\n');
  });

  it('returns null when there is no block', () => {
    expect(unmergeBlock('# Mine\n')).toBeNull();
  });
});

const cli = (root: string, ...args: string[]): string => {
  const result = spawnSync(process.execPath, [CLI, ...args, '--root', root], {
    encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  return result.stdout;
};

const describeCli = (name: string, body: () => void): void => {
  if (existsSync(CLI)) {
    describe(name, body);
    return;
  }
  if (IN_CI) {
    describe(name, () => {
      it('needs the built CLI, which CI must provide', () => {
        expect(existsSync(CLI)).toBe(true);
      });
    });
    return;
  }
  describe.skip(name, body);
};

describeCli('the remove command', () => {
  it('undoes init byte for byte, including user content outside the markers', () => {
    const root = repo({
      'AGENTS.md': '# Agents\n\nKeep this.\n',
      '.github/copilot-instructions.md': 'No enums.',
      '.claude/settings.json': CLAUDE_CODE_SETTINGS,
    });
    const before = snapshot(root);
    cli(root, 'init');
    expect(snapshot(root)).not.toEqual(before);
    const output = cli(root, 'remove');
    expect(output).toContain('removed   AGENTS.md');
    expect(output).toContain('unhook    PreToolUse');
    expect(snapshot(root)).toEqual(before);
  });

  it('says so when there is nothing to remove', () => {
    const root = repo({ 'README.md': '# hi\n' });
    expect(cli(root, 'remove')).toContain('nothing to remove');
    expect(snapshot(root)).toEqual({ 'README.md': '# hi\n' });
  });
});

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { recommended } from 'legion-rules';
import { renderBlock, START, END } from './block.js';
import { initRepo, removeRepo } from './lifecycle.js';
import { mergeBlock, unmergeBlock } from './managed.js';
import {
  HOOK_COMMAND,
  LEGACY_COMMANDS,
  mergeSettingsText,
  SETTINGS_FILE,
  unmergeSettingsText,
  unregisterHooks,
} from './settings.js';
import { readCreated } from './state.js';
import { resolveTargets, TARGETS } from './targets.js';

const CLI = resolve(__dirname, '..', 'dist', 'cli.js');
const IN_CI = process.env['CI'] !== undefined;

const block = renderBlock({
  config: recommended,
  lintCommand: 'yarn lint',
  componentCap: 180,
});

const roots: string[] = [];
const STATE_HOME = mkdtempSync(join(tmpdir(), 'steer-state-'));
const previousStateHome = process.env['XDG_STATE_HOME'];

beforeAll(() => {
  process.env['XDG_STATE_HOME'] = STATE_HOME;
});

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  rmSync(STATE_HOME, { recursive: true, force: true });
  if (previousStateHome === undefined) delete process.env['XDG_STATE_HOME'];
  else process.env['XDG_STATE_HOME'] = previousStateHome;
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
    const stat = lstatSync(join(root, path));
    if (stat.isSymbolicLink()) {
      tree[path] = `-> ${readlinkSync(join(root, path))}`;
    } else if (stat.isDirectory()) {
      tree[`${path}/`] = '';
      Object.assign(tree, snapshot(root, path));
    } else {
      tree[path] = readFileSync(join(root, path), 'utf8');
    }
  }
  return tree;
};

const init = (root: string, targets: string[] = []): void => {
  initRepo(root, resolveTargets(root, targets), block, true);
};

const remove = (root: string): void => {
  removeRepo(root, TARGETS, true);
};

const byId = (ids: string[]): typeof TARGETS =>
  TARGETS.filter((target) => ids.includes(target.id));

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
    const kept = unmergeSettingsText(legacy);
    expect(kept.removed).toEqual(['PreToolUse Write']);
    expect(JSON.parse(kept.text)).toEqual({ hooks: { PreToolUse: [] } });
    const created = unmergeSettingsText(legacy, ['hooks', 'hooks.PreToolUse']);
    expect(created.text).toBe('{}\n');
  });

  it('keeps an AGENTS.md symlink and writes the rest through it', () => {
    for (const original of ['', '# Claude\n\nKeep this.\n']) {
      const root = repo({ 'CLAUDE.md': original });
      symlinkSync('CLAUDE.md', join(root, 'AGENTS.md'));
      const before = snapshot(root);
      init(root, ['agents']);
      expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8')).toContain(START);
      remove(root);
      expect(lstatSync(join(root, 'AGENTS.md')).isSymbolicLink()).toBe(true);
      expect(snapshot(root)).toEqual(before);
    }
  });

  it('refuses to write through a symlink that leaves the repo, and writes nothing', () => {
    const outside = mkdtempSync(join(tmpdir(), 'steer-outside-'));
    roots.push(outside);
    writeFileSync(join(outside, 'rc'), 'echo hi\n');
    for (const [link, target] of [
      ['AGENTS.md', join(outside, 'rc')],
      ['AGENTS.md', join(outside, 'missing')],
      ['.claude', outside],
    ] as const) {
      const root = repo({});
      symlinkSync(target, join(root, link));
      const before = snapshot(root);
      expect(() => init(root, ['agents'])).toThrow('outside the repo');
      expect(snapshot(root)).toEqual(before);
    }
    expect(readdirSync(outside)).toEqual(['rc']);
    expect(readFileSync(join(outside, 'rc'), 'utf8')).toBe('echo hi\n');
  });

  it('resolves a relative link against its real parent, so a looped parent cannot climb out', () => {
    const cases: Array<{
      target: string;
      hooks: boolean;
      links: Array<[string, string]>;
    }> = [
      {
        target: 'copilot',
        hooks: false,
        links: [
          ['.github', '.'],
          ['copilot-instructions.md', '../escaped.md'],
        ],
      },
      {
        target: 'agents',
        hooks: true,
        links: [
          ['.claude', '.'],
          ['settings.json', '../x'],
        ],
      },
      {
        target: 'cursor',
        hooks: false,
        links: [
          ['.cursor', '.'],
          ['rules', '.'],
          ['legion.mdc', '../escaped.md'],
        ],
      },
      {
        target: 'junie',
        hooks: false,
        links: [
          ['.junie', '.'],
          ['guidelines.md', '../escaped.md'],
        ],
      },
    ];
    for (const { target, hooks, links } of cases) {
      const parent = mkdtempSync(join(tmpdir(), 'steer-parent-'));
      roots.push(parent);
      const root = join(parent, 'repo');
      mkdirSync(root);
      for (const [link, to] of links) symlinkSync(to, join(root, link));
      const before = snapshot(root);
      expect(() => initRepo(root, byId([target]), block, hooks)).toThrow(
        'outside the repo',
      );
      expect(readdirSync(parent)).toEqual(['repo']);
      expect(snapshot(root)).toEqual(before);
    }
  });

  it('never edits a file outside the repo on remove, even one holding its block', () => {
    const parent = mkdtempSync(join(tmpdir(), 'steer-parent-'));
    roots.push(parent);
    const root = join(parent, 'repo');
    mkdirSync(root);
    const outside = `# Elsewhere\n\n${block}\n`;
    writeFileSync(join(parent, 'elsewhere.md'), outside);
    symlinkSync('../elsewhere.md', join(root, 'AGENTS.md'));
    const result = removeRepo(root, TARGETS, true);
    expect(result.skipped).toEqual(['AGENTS.md']);
    expect(readFileSync(join(parent, 'elsewhere.md'), 'utf8')).toBe(outside);
  });

  it('keeps a dangling AGENTS.md symlink that init wrote through', () => {
    const root = repo({});
    symlinkSync('CLAUDE.md', join(root, 'AGENTS.md'));
    init(root, ['agents']);
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8')).toContain(START);
    remove(root);
    expect(lstatSync(join(root, 'AGENTS.md')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8')).toBe('');
  });

  it('keeps settings files the user already had, even with nothing in them', () => {
    for (const original of [
      '{}\n',
      '{"hooks":{}}',
      '{\n  "hooks": {\n    "PreToolUse": []\n  }\n}\n',
    ]) {
      const root = repo({ '.claude/settings.json': original });
      const before = snapshot(root);
      init(root, ['agents']);
      remove(root);
      expect(snapshot(root)).toEqual(before);
    }
  });

  it('keeps empty directories and files the user already had', () => {
    const root = repo({ 'AGENTS.md': '' }, ['.cursor', '.junie', '.claude']);
    const before = snapshot(root);
    init(root);
    expect(existsSync(join(root, '.cursor', 'rules', 'legion.mdc'))).toBe(true);
    expect(existsSync(join(root, '.junie', 'guidelines.md'))).toBe(true);
    remove(root);
    expect(snapshot(root)).toEqual(before);
  });

  it('records what init created outside the repo, and forgets it on remove', () => {
    const root = repo({ '.cursor/mcp.json': '{}\n' });
    init(root, ['cursor']);
    expect(readCreated(root)?.paths.sort()).toEqual([
      '.claude',
      '.claude/settings.json',
      '.cursor/rules',
      '.cursor/rules/legion.mdc',
    ]);
    expect(readdirSync(root).sort()).toEqual(['.claude', '.cursor']);
    remove(root);
    expect(readCreated(root)).toBeNull();
  });

  it('spares files the user recreated after undoing init by hand', () => {
    const root = repo({});
    init(root);
    expect(readCreated(root)?.paths.sort()).toEqual([
      '.claude',
      '.claude/settings.json',
      'AGENTS.md',
    ]);
    rmSync(join(root, 'AGENTS.md'));
    rmSync(join(root, '.claude'), { recursive: true });
    writeFileSync(join(root, 'AGENTS.md'), '');
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(root, SETTINGS_FILE), '{}\n');
    const before = snapshot(root);
    init(root);
    expect(readCreated(root)?.paths).toEqual([]);
    remove(root);
    expect(snapshot(root)).toEqual(before);
  });

  it('spares a recreated file even when remove runs without a fresh init', () => {
    const root = repo({});
    init(root);
    rmSync(join(root, 'AGENTS.md'));
    writeFileSync(join(root, 'AGENTS.md'), `${block}\n`);
    remove(root);
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe('');
  });

  it('drops what a partial remove handled from the record, so a later remove spares the user', () => {
    const root = repo({});
    initRepo(root, resolveTargets(root, []), block, false);
    removeRepo(root, TARGETS, false);
    expect(readCreated(root)).toBeNull();
    writeFileSync(join(root, 'AGENTS.md'), '');
    const before = snapshot(root);
    initRepo(root, resolveTargets(root, []), block, false);
    removeRepo(root, TARGETS, false);
    expect(snapshot(root)).toEqual(before);
  });

  it('forgets the settings it removed after remove --targets, so a later {} file survives', () => {
    const root = repo({});
    init(root);
    removeRepo(root, byId(['agents']), true);
    expect(readCreated(root)).toBeNull();
    expect(snapshot(root)).toEqual({});
    writeFileSync(join(root, 'AGENTS.md'), '# mine\n');
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(root, SETTINGS_FILE), '{}\n');
    const before = snapshot(root);
    init(root);
    remove(root);
    expect(snapshot(root)).toEqual(before);
  });

  it('keeps in the record what a partial remove did not handle', () => {
    const root = repo({ '.cursor/mcp.json': '{}\n' });
    init(root, ['agents', 'cursor']);
    removeRepo(root, byId(['agents']), false);
    const record = readCreated(root);
    expect(record?.paths).toEqual([
      '.cursor/rules',
      '.cursor/rules/legion.mdc',
      '.claude',
      '.claude/settings.json',
    ]);
    expect(record?.keys).toEqual([
      'hooks',
      'hooks.PreToolUse',
      'hooks.PostToolUse',
    ]);
    expect(Object.keys(record?.ids ?? {}).sort()).toEqual(
      [...(record?.paths ?? [])].sort(),
    );
    remove(root);
    expect(readCreated(root)).toBeNull();
    expect(snapshot(root)).toEqual({
      '.cursor/': '',
      '.cursor/mcp.json': '{}\n',
    });
  });

  it('deletes nothing when it has no record of what init created', () => {
    const root = repo({});
    init(root);
    rmSync(STATE_HOME, { recursive: true, force: true });
    remove(root);
    expect(snapshot(root)).toEqual({
      '.claude/': '',
      '.claude/settings.json': `${JSON.stringify(
        { hooks: { PreToolUse: [], PostToolUse: [] } },
        null,
        2,
      )}\n`,
      'AGENTS.md': '',
    });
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

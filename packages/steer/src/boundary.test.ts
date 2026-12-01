import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { projectDir, untrustedPlace } from './boundary.js';
import { evaluate } from './hook.js';

const ROOT = resolve('/work/app');

afterEach(() => {
  delete process.env['CLAUDE_PROJECT_DIR'];
});

describe('untrustedPlace', () => {
  it('trusts a file inside the project', () => {
    expect(untrustedPlace(ROOT, join(ROOT, 'src', 'a.ts'))).toBeNull();
  });

  it('flags a file outside the project', () => {
    expect(untrustedPlace(ROOT, resolve('/work/other/a.ts'))).toBe(
      'outside the project',
    );
    expect(untrustedPlace(ROOT, resolve('/work/app-evil/a.ts'))).toBe(
      'outside the project',
    );
  });

  it('flags a file inside node_modules, in any case', () => {
    expect(
      untrustedPlace(ROOT, join(ROOT, 'node_modules', 'pkg', 'index.ts')),
    ).toBe('inside node_modules');
    expect(
      untrustedPlace(ROOT, join(ROOT, 'NODE_MODULES', 'pkg', 'index.ts')),
    ).toBe('inside node_modules');
  });

  it('follows symlinks, so a link inside the project to code outside it is outside', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'steer-boundary-')));
    const project = join(base, 'project');
    const other = join(base, 'other');
    mkdirSync(join(project, 'vendor'), { recursive: true });
    mkdirSync(other);
    symlinkSync(other, join(project, 'vendor', 'lib'));
    try {
      expect(
        untrustedPlace(project, join(project, 'vendor', 'lib', 'x.ts')),
      ).toBe('outside the project');
      expect(
        untrustedPlace(project, join(project, 'src', 'new', 'x.ts')),
      ).toBeNull();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('treats a repository cloned inside the project as foreign, but not a worktree', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'steer-clone-')));
    mkdirSync(join(base, '.git'));
    mkdirSync(join(base, 'vendor', 'lib', '.git'), { recursive: true });
    mkdirSync(join(base, 'trees', 'feature'), { recursive: true });
    writeFileSync(
      join(base, 'trees', 'feature', '.git'),
      `gitdir: ${join(base, '.git', 'worktrees', 'feature')}\n`,
    );
    try {
      expect(untrustedPlace(base, join(base, 'vendor', 'lib', 'x.ts'))).toBe(
        'inside another git repository',
      );
      expect(untrustedPlace(base, join(base, 'vendor', 'lib'))).toBe(
        'inside another git repository',
      );
      expect(
        untrustedPlace(base, join(base, 'trees', 'feature', 'x.ts')),
      ).toBeNull();
      expect(untrustedPlace(base, join(base, 'src', 'x.ts'))).toBeNull();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('takes the project from CLAUDE_PROJECT_DIR when Claude Code sets it', () => {
    process.env['CLAUDE_PROJECT_DIR'] = resolve('/work');
    expect(projectDir(ROOT)).toBe(resolve('/work'));
    expect(untrustedPlace(ROOT, resolve('/work/other/a.ts'))).toBeNull();
  });
});

describe('the hook outside the project', () => {
  it('runs nothing for a write outside the project, and says so', () => {
    const verdict = evaluate(ROOT, {
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      tool_input: {
        file_path: resolve('/elsewhere/repo/src/a.ts'),
        content: 'export enum A {\n  B,\n}\n',
      },
    });
    expect(verdict.action).toBe('allow');
    expect(verdict.linted).toBe(false);
    expect(verdict.notices.join('\n')).toContain('outside the project');
  });

  it('runs nothing for a write into node_modules', () => {
    const verdict = evaluate(ROOT, {
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: {
        file_path: join(ROOT, 'node_modules', 'pkg', 'index.js'),
        old_string: 'a',
        new_string: 'b',
      },
    });
    expect(verdict.linted).toBe(false);
    expect(verdict.notices.join('\n')).toContain('inside node_modules');
  });

  it('never copies a proposed oxlint config before the write is approved', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'steer-config-')));
    try {
      for (const name of [
        'oxlint.config.ts',
        'oxlint.config.mjs',
        'Oxlint.Config.ts',
      ]) {
        const verdict = evaluate(dir, {
          hook_event_name: 'PreToolUse',
          tool_name: 'Write',
          tool_input: {
            file_path: join(dir, 'src', name),
            content: 'export default {};\n',
          },
        });
        expect(verdict).toMatchObject({ action: 'allow', linted: false });
        expect(verdict.notices.join('\n')).toContain('is an oxlint config');
      }
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs no git for a command whose working directory is outside the project', () => {
    process.env['CLAUDE_PROJECT_DIR'] = ROOT;
    const verdict = evaluate(ROOT, {
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      cwd: resolve('/'),
      tool_input: { command: 'ls' },
    });
    expect(verdict.notices.join('\n')).toContain(
      'the command runs outside the project',
    );
  });
});

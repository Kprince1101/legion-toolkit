# Security

These packages run at development time (lint, audit, config, agent
steering). This page lists everything they write, everything they execute,
and everything that can leave the machine, so you can check it against the
code before you install.

## What installing does

Nothing runs. No published package has a `preinstall`, `install`,
`postinstall` or `prepare` script, or a `binding.gyp`, and no published
package has a third-party runtime dependency: every `dependencies` entry is
another package from this repo. `scripts/check-supply-chain.ts` fails CI if
either stops being true.

Peer dependencies name the tools you already run: `eslint`, `oxlint` and
`prettier`. They are optional everywhere except `legion-prettier-config`,
which needs `prettier`, so npm 7+ installs `prettier` alongside it if you do
not have it.

## Network

No package opens a network connection. None imports `http`, `https`, `net`
or `dns`, or calls `fetch`. Two things they spawn can reach the network, both
in `legion-audit` and both off by flag:

- the **dependency audit** gate runs your package manager's own audit
  (`npm audit`, `pnpm audit` or `yarn npm audit`), which sends your
  dependency list to your registry. `--no-deps-audit` skips it.
- on an Expo project it runs your installed `expo-doctor`, which queries
  Expo's servers. `--no-expo-doctor` skips it.

`legion-steer` reaches nothing: `init` and `remove` only read and write
files, and the hook spawns only `oxlint` and `git` (below).

## legion-audit

Read-only against your source. It spawns your repo's own tools, with your
repo as the working directory and `shell: false`: `tsc --noEmit`,
`oxlint`/`eslint --format json .`, `eslint --print-config`, your `test:ci`
(or `test`) script through your package manager, `prettier --check .`,
`git log` and `git remote get-url origin`, the dependency audit above, and
`expo-doctor` on Expo projects. `tsc`, the linters, `prettier` and
`expo-doctor` are the copies in your `node_modules/.bin`; `git` and the
package manager come from your `PATH`. To count rules it also imports
`eslint-plugin-legion` (or `legion-toolkit/eslint-plugin`) as your repo
resolves it, looking in the repo and up to eight parent directories.
Running your test script, your lint config and that plugin means running
the repo's own code, so audit only repos you would run the tests of. It writes only the report files you name with
`--md` and `--json`, and `legion-audit suppress` writes
`.legion-suppressions.json`.

## legion-init

Prints a plan and writes nothing unless you pass `--yes`. With it, it
creates `.oxlintrc.json` (or `eslint.config.mjs`) and `tsconfig.json` when
they are missing, adds an `extends` entry to an existing `.oxlintrc.json`,
and adds the `prettier` key and missing `lint` and `audit` scripts to
`package.json`. Both of those are read as strict JSON (a file with comments
is refused and left alone) and rewritten as 2-space JSON, so their
formatting is not kept. It never runs anything
and installs nothing: it prints the install command for you to run. It
writes through symlinks: if one of those files is a link, the fixed
config content lands where the link points, inside the repo or not.

## eslint-plugin-legion and legion-rules

Pure functions that run inside your linter, in its process. They read the
AST they are given and nothing else.

## legion-steer

`legion-steer` writes into your repo and registers a Claude Code hook, so
here is all of it.

### What `init` writes

`legion-steer init` executes nothing. It renders a block of text from a
preset bundled in the package and writes these files, creating a missing
file and its parent directories:

| file                              | written when                                      |
| --------------------------------- | ------------------------------------------------- |
| `AGENTS.md`                       | it exists, or none of the other three are present |
| `.junie/guidelines.md`            | `.junie/` exists                                  |
| `.cursor/rules/legion.mdc`        | `.cursor/` exists                                 |
| `.github/copilot-instructions.md` | it exists                                         |
| `.claude/settings.json`           | always, unless `--no-hooks`                       |

`--targets agents,junie,cursor,copilot` picks the instruction files
explicitly instead. If one of them is a symlink inside the repo
(`AGENTS.md` linked to `CLAUDE.md`, say), the block is written into the
file it points to. If any file `init` would write, `.claude/settings.json`
included, resolves outside the repo through a symlink (an `AGENTS.md`
linked to `~/.zshrc`, a `.claude` linked to `~/.claude`), `init` refuses
and writes nothing at all.

Outside the repo, `init` writes one more file when it created anything:
a list of the files, directories and `.claude/settings.json` keys it
created, so `remove` deletes those and nothing that was already yours. It
is `$XDG_STATE_HOME/legion-steer/repos/<hash>.json`, by default
`~/.local/state/legion-steer/repos/<hash>.json` (`%LOCALAPPDATA%` on
Windows), where `<hash>` is a SHA-256 of the repo's real path. The
directory is created `0700` and the file `0600`; it holds the repo's path,
that list, and each listed path's identity (device, inode and creation
time from `lstat`), nothing else. `remove` deletes a listed path only if
its identity still matches, so a file or directory you deleted and made
again yourself (by hand, or after `git clean`) is never deleted, and the
next `init` drops listed paths that are gone or no longer match before
adding what it creates. Each `remove` drops from the list what it
handled (the files of the targets it ran on and their directories, and the
settings file, `.claude/` and keys when it ran on the hooks), and the
record is deleted once nothing it lists is left. So it stays only after a
partial `remove` (`--targets`, `--no-hooks`), listing what is still there.

In the instruction files it writes only its block, between its markers:

```md
<!-- legion-steer:start -->

...
<!-- legion-steer:end -->
```

A file without the markers gets a newline and the block appended to the
end. A file with them gets only that region replaced. Nothing outside the
markers is changed.

In `.claude/settings.json` it adds two entries and changes nothing else:
the rest of the file, including your own hooks and its formatting, stays
byte for byte as it was. It does not touch `.claude/settings.local.json`,
`~/.claude/settings.json` or any other file; if the repo's `.claude/` or
`.claude/settings.json` is a symlink that leaves the repo, `init` refuses
(above).

```json
"hooks": {
  "PreToolUse": [
    {
      "matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash",
      "hooks": [
        {
          "type": "command",
          "command": "\"$CLAUDE_PROJECT_DIR\"/node_modules/.bin/legion-steer hook"
        }
      ]
    }
  ],
  "PostToolUse": [
    {
      "matcher": "Write|Edit|MultiEdit|Bash",
      "hooks": [
        {
          "type": "command",
          "command": "\"$CLAUDE_PROJECT_DIR\"/node_modules/.bin/legion-steer hook"
        }
      ]
    }
  ]
}
```

The command is the copy of `legion-steer` installed in your project, by
path. It is deliberately not `npx`: with the package missing, `npx` would
look it up on the registry (and without `--no`, download and run it). If
the file is missing, the hook fails and Claude Code shows the error.

Versions before 0.6 registered `npx legion-steer hook`. In a checkout
without `node_modules`, that `npx` could download the newest `legion-steer`
from npm and run it on every tool call. If you are on 0.5 or earlier,
upgrade and run `legion-steer init` again (or `remove`): both take that
entry out.

### What the hook runs

Claude Code runs that command before and after every `Write`, `Edit`,
`MultiEdit` and `Bash` call, and before every `NotebookEdit`, with the tool
call as JSON on stdin. The before-call run is a `PreToolUse` hook, so it
happens before Claude Code asks you to approve the call, and runs even if
you then deny it.

Because `init` writes the hook into `.claude/settings.json`, which is
usually committed, it runs for everyone who opens the repo in Claude Code,
not only you.

Only files inside the project are checked: `$CLAUDE_PROJECT_DIR`, which
Claude Code sets, not under any `node_modules` (matched in any letter
case, for case-insensitive filesystems), and not inside another
repository cloned into the project (a directory below the project root
with its own `.git` directory; git worktrees and submodules, whose `.git`
is a file, count as the project). Paths are compared after resolving
symlinks, so a link inside the project to a directory outside it counts as
outside. For a `.ts` or `.js` file outside that, or a `Bash`
command whose working directory is outside it, the hook reads no config,
runs nothing, writes nothing, and says it did not check. So a proposed
write into a third-party repo cloned anywhere, vendored code reached
through a symlink, or a dependency cannot make it run that directory's
`oxlint` or lint plugins. Code copied or extracted into the project
without its own `.git` (an unpacked tarball, a pasted vendor directory) is
treated as the project, so a lint config it brings along applies to files
in it; keep such code under `node_modules` or outside the project. For a
file inside the project, though, the config and
`oxlint` lookups below walk up past the project root, so a config or
`oxlint` in a parent directory, your home directory included, is used when
the repo has none of its own. On a shared machine, a project inside a
directory other users can write to (anywhere under `/tmp`, say) lets them
plant that config or `oxlint` and have the hook run it as you; give the
repo its own `.oxlintrc.json` and local `oxlint`, or keep it somewhere only
you can write. If `$CLAUDE_PROJECT_DIR` is not set, the hook takes the
session's working directory as the project. Inside the project, each run:

- **Reads** the payload, the file being written, and the nearest oxlint
  config (`.oxlintrc.json`, `.oxlintrc.jsonc`, `oxlint.config.ts` or
  `oxlint.config.mts`) walking up from that file's directory, which can be
  above the repo root if the repo has none.
- **Runs `oxlint --format json <file>`**, where `oxlint` is the first
  `node_modules/.bin/oxlint` found walking up at most eight directories
  from that config's directory (then from the project root), with
  `shell: false` and the config's directory as the working directory. Both
  walks can leave the repo, so a config or `oxlint` in a parent directory
  such as your home directory is used if the repo has none. Before a write,
  `<file>` is a scratch copy of what is about to be written, in a temporary
  directory (`.legion-steer-XXXXXX/`) created beside the target and deleted
  as soon as oxlint returns; for a file in a directory that does not exist
  yet, that directory is created first and removed again if it is still
  empty. This happens before you approve the write, so a file watcher can
  see the scratch copy for that moment: a dev server could load it, and a
  test runner in watch mode could run a proposed `*.test.ts` before you
  have approved or denied it. Stop watchers, or use `init --no-hooks`, if
  that matters to you. A proposed oxlint config (`oxlint.config.*` in any
  JavaScript or TypeScript extension) is never copied this way, because
  oxlint would run it; it is linted only after it lands. After a write, `<file>` is the file itself. oxlint loads
  your config, including its `jsPlugins`, which is your code running.
- **Runs `git`, read-only, for `Bash` calls**, to list what the command
  changed. Every call is `git -c core.fsmonitor=false ...`, so a
  repository's own config cannot make these commands run an fsmonitor
  program. Anything else your git config runs for `git status` or
  `git diff`, such as a clean filter or Git LFS, still runs, as it does
  when you run those commands yourself. Before the command:
  - `git rev-parse --verify -q HEAD`

  After it:
  - `git rev-parse --show-toplevel`
  - `git status --porcelain=v1 -z --untracked-files=all`
  - `git rev-parse --verify -q HEAD`
  - `git cat-file -e <sha>^{commit}`
  - `git diff --name-only -z <sha>`, or `git ls-files -z` in a repo that had
    no commit yet
  - `git show <sha>:<path>`, for the prior content of each changed file

  Then oxlint on each changed `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`,
  `.mjs` or `.cjs` file inside the project. `git status` lists untracked
  files too, which is slow in a very large repo; `init --no-hooks` avoids
  the hook altogether.

- **Writes** one small JSON file per tool call to
  `<tmpdir>/legion-steer-<uid>/<tool_use_id>.json` (`<tmpdir>` is
  `$TMPDIR`, or `/tmp`), so the after-call run knows what the before-call
  run saw: a status, a timestamp, the `HEAD` sha for `Bash`, and, for an
  edit it could not check in advance, the file's content before the edit.
  The directory is created mode `0700` and each file `0600`; a directory
  there that is a symlink or belongs to another user is refused, and the
  write goes unchecked (announced) instead. The after-call run deletes the
  file; if it never fires (Claude Code stopped mid-call), the file stays
  until your temp folder is cleared or you delete it (below).
- **Answers** with an exit code, stderr text and JSON on stdout. Exit 2
  blocks the write. It never changes the file being written and writes
  nothing else in your repo.

Nothing else is executed, and nothing is sent anywhere. With
`init --no-hooks` none of this is registered.

What that means in practice: **with the hook on, permission to edit files
is permission to run code.** oxlint executes whatever lint config and
`jsPlugins` the project has at the moment it runs. If the agent writes or
edits `.oxlintrc.json`, `oxlint.config.*` or a plugin file, the change
takes effect the next time the hook lints: right after that write lands
(the after-call check lints with the new config), and before you approve
any later write. With edits auto-accepted, or an agent following injected
instructions, that is code execution without a `Bash` approval. The hook
announces every lint config change, but it does not stop one. The same
goes for git: the after-`Bash` `git status` and `git diff` run any filter
the repo's `.git/config` and `.gitattributes` set up, so an agent edit to
those is a second route to running code. If that matters, review lint
config, plugin and git config edits yourself, or use `init --no-hooks`.

The hook is a lint guard, not a security control: whenever it cannot
check (oxlint missing, a broken config, its own crash), it lets the write
through and says so. On Windows, current Node versions refuse to spawn
`.cmd` shims with `shell: false`, so there the hook and `legion-audit`
cannot run anything that is one (everything in `node_modules/.bin`, and
npm, pnpm and yarn): the hook lets every write through with a notice that
oxlint produced no report, and those audit gates fail.

### How to remove it

```sh
npx legion-steer remove
```

That takes out the marker block from all four instruction files and every
hook entry whose command is `legion-steer`'s, and nothing else. A file that
resolves outside the repo through a symlink is skipped and named, never
edited. It deletes
a file, directory or `hooks` key only if the record above says `init`
created it and it is now empty, so after `init` then `remove` the repo is
byte-identical to before. `src/remove.test.ts` proves it for files that
already had your content, an empty `AGENTS.md`, a `{}` settings file, an
empty `hooks` object or event list, and empty `.claude/`, `.cursor/` and
`.junie/` directories you made yourself.

The edge cases:

- **A symlinked instruction file** (`AGENTS.md` linked to `CLAUDE.md`)
  keeps its link; the remaining text is written through it. If the link
  was dangling, `init` created the file it points to, and `remove` leaves
  that file in place, empty.
- **No record** (`init` ran on another machine or as another user, ran
  before 0.6, or the record was deleted): `remove` still takes out every
  block and hook entry, but deletes no file, directory or key, so you may
  be left with an empty `AGENTS.md` or `"PreToolUse": []`. It says so.
- **Something added after `init`** to a file or directory it created keeps
  that file or directory, minus the block.

Then, if you want nothing left:

```sh
rm -rf "${TMPDIR:-/tmp}/legion-steer-$(id -u)"   # hook state, normally empty
rm -rf "${XDG_STATE_HOME:-$HOME/.local/state}/legion-steer"   # init records, gone once a remove covered everything
npm uninstall legion-steer              # or legion-toolkit; yarn remove / pnpm remove
```

By hand, the same thing is: delete everything from
`<!-- legion-steer:start -->` to `<!-- legion-steer:end -->` in the four
files above, delete the two `hooks` entries whose command ends in
`legion-steer hook` from `.claude/settings.json`, delete any of those
files or directories that are now empty and were not there before, and
delete the record at `$XDG_STATE_HOME/legion-steer/repos/<hash>.json`
(by default under `~/.local/state`).

## Reporting

Email kristopher.prince@gmail.com with the package name, version, and steps to
reproduce. You will get a reply within 5 business days. Please do not open a
public issue for a vulnerability until a fix is published.

## Supported versions

The latest minor of each package. Security fixes are released as patches on
that line.

## Provenance

Every published version is built and published by this repo's release
workflow on GitHub Actions with npm provenance. `scripts/publish.ts`
refuses to run unless `GITHUB_ACTIONS` is `true`, which only guards
against an accidental local publish, since anyone can set that variable;
the provenance attestation is the real check. `npm view <package>` shows
it, and a package without one did not come from here.

What that workflow trusts, so you can weigh it: its actions
(`actions/checkout`, `actions/setup-node`, `pnpm/action-setup`,
`changesets/action`) are pinned to major-version tags, not commit SHAs; it
installs `npm@latest`, unpinned, before publishing; and the job that publishes also installs the dev dependencies from the
lockfile and runs the tests. The packages depend on each other with `^`
ranges, so your lockfile is what pins the sibling versions you get.

## Not published

`experiments/` is a research kit and is never published. Its runner starts
Claude Code with `permissionMode: 'bypassPermissions'` by default, so run it
only in a sandbox. The monorepo root's `preinstall` script
(`scripts/require-pnpm.ts`) only applies to contributors cloning this repo;
the root is private and never published.

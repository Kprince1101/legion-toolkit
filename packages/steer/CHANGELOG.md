# legion-steer

## 0.6.0

### Minor Changes

- f3059c9: `legion-steer remove` takes out everything `init` added: the marker block in
  each instruction file and the hook entries in `.claude/settings.json`.
  `init` records the files, directories and settings keys it created in
  `$XDG_STATE_HOME/legion-steer/` (outside the repo), and `remove` deletes
  only those, once empty. `init` then `remove` leaves the repo byte-identical,
  including files that already had content of your own, a `{}` settings file,
  empty directories you made, and a symlinked `AGENTS.md`.
  
  `init` now edits `.claude/settings.json` as text, adding its two entries and
  leaving the rest of the file, formatting included, exactly as it was. It
  creates the parent directory of an instruction file when it is missing
  (`.cursor/rules/`), and appends the block after a single newline.
  
  The hook command is now
  `"$CLAUDE_PROJECT_DIR"/node_modules/.bin/legion-steer hook` instead of
  `npx legion-steer hook`, so a repo without the package installed can never
  have it fetched from the registry on a tool call. Re-run `legion-steer init`
  to switch; it replaces the old entry.
  
  The hook runs before you approve a call, so it now checks only files inside
  the project (`$CLAUDE_PROJECT_DIR`, symlinks resolved) and outside
  `node_modules`. A proposed
  write anywhere else, or a Bash command run from outside the project, is
  announced and nothing from that directory (its lint config, plugins or
  `oxlint`) is run. Its `git` calls pass `-c core.fsmonitor=false`. A proposed
  `oxlint.config.ts` or `.mts` is no longer copied and linted before approval,
  since oxlint would run it; it is linted after it lands.
  
  Hook state moves to a per-user `legion-steer-<uid>` directory in the temp
  folder, created `0700` with `0600` files, and a directory there that is a
  symlink or someone else's is refused. A directory the hook creates for a
  scratch copy is now removed only if it is still empty, so a file another
  write put there at the same moment is never deleted with it.
- 3606c47: `legion-steer hook` now covers every write path Claude Code has, and says so
  whenever it lets one through unchecked.
  
  `Edit` and `MultiEdit` are checked before they land: the edit is replayed on
  the file on disk and the result is linted in a scratch copy, the same as
  `Write`. Only violations the write introduces block, so an edit to a file
  that already has some is not refused for them.
  
  Bash writes are checked after the command runs: every TypeScript or
  JavaScript file git sees changed since it started is linted against what is
  committed. That covers redirection, `sed -i`, and scripts.
  
  `.js`, `.jsx`, `.mjs` and `.cjs` are linted. The nearest oxlint config is
  used, so monorepo subpackages and sessions started inside one work. A
  file-wide `eslint-disable` is blocked by the hook itself.
  
  A broken config, a plugin that will not load, or a path the config ignores
  used to pass as clean. Those, oxlint missing, notebooks, lint config changes,
  and bypasses the config allows are now announced. Re-run `legion-steer init`
  to pick up the wider matchers; it replaces the ones it wrote before.
  
  `legion-audit` exports `OXLINT_CONFIGS` and `ESLINT_CONFIGS`.

### Patch Changes

- Updated dependencies [3606c47]
  - legion-audit@0.6.0
  - legion-rules@0.6.0

## 0.5.0

### Minor Changes

- 45ef19c: Five changes aimed at the same thing: making the toolkit enforceable in a
  repo that already has debt, rather than only in a new one.
  
  **Autofixers.** None of the rules had one. `button-has-type` and
  `no-target-blank-without-rel` now insert the missing attribute, and
  `no-react-fc` performs the whole transform, moving the type argument onto the
  parameter so props do not silently become untyped. Three rules are
  deliberately left unfixable: `alt=""` is a semantic claim that an image is
  decorative, converting a `function` declaration to a `const` arrow changes
  hoisting, and a hex literal cannot be replaced without knowing the token
  name.
  
  **A suppression ratchet.** `legion-audit suppress` records today's findings
  as accepted, so a repo can move to error level immediately and fail only on
  new violations. This is what `--baseline` never did: that compares two
  reports, this is a budget per rule and file, and a fourth violation in a file
  that recorded three still fails.
  
  **`legion-steer`.** A new package that writes a managed block into
  `AGENTS.md`, `.junie/guidelines.md`, `.cursor/rules/legion.mdc` and
  `.github/copilot-instructions.md`, generated from the resolved lint config.
  A rule the config does not enforce cannot appear in the block, so steering
  cannot drift from enforcement. `legion-steer check` fails CI when it has.
  Only the region between its markers is ever touched.
  
  `legion-steer hook` closes the loop. Lint reports a violation after the file
  exists; the hook runs the same rules on the content Claude Code is about to
  write and exits 2, which blocks the write. `PreToolUse` lints
  `tool_input.content` in a scratch copy beside the intended path, so
  path-based rules see the real directory, and the finding is reported against
  the file the agent tried to write rather than the copy. `PostToolUse` lints
  what just landed and reports without blocking. `init` registers both in
  `.claude/settings.json`, merging with hooks that are already there.
  
  **A dependency check.** Section 10 lists adding a state library under
  automatic rejection and nothing was checking it. The audit now reads
  `package.json` for Redux, MobX, runtime CSS-in-JS and Moment, and nudges with
  what to use instead.
  
  **GitHub annotations.** `legion-audit --annotations` emits workflow commands,
  so findings land on the pull request diff rather than in a log.

### Patch Changes

- Updated dependencies [45ef19c]
- Updated dependencies [7fbbb67]
  - legion-rules@0.5.0
  - legion-audit@0.5.0

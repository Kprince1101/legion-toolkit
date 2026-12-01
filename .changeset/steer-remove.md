---
'legion-steer': minor
---

`legion-steer remove` takes out everything `init` added: the marker block in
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

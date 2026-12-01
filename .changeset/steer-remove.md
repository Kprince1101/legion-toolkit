---
'legion-steer': minor
---

`legion-steer remove` takes out everything `init` added: the marker block in
each instruction file and the hook entries in `.claude/settings.json`, and
deletes a file or directory `init` created once it is empty. `init` then
`remove` leaves the repo byte-identical, including files that already had
content of your own.

`init` now edits `.claude/settings.json` as text, adding its two entries and
leaving the rest of the file, formatting included, exactly as it was. It
creates the parent directory of an instruction file when it is missing
(`.cursor/rules/`), and appends the block after a single newline.

The hook command is now
`"$CLAUDE_PROJECT_DIR"/node_modules/.bin/legion-steer hook` instead of
`npx legion-steer hook`, so a repo without the package installed can never
have it fetched from the registry on a tool call. Re-run `legion-steer init`
to switch; it replaces the old entry.

#!/usr/bin/env node
import { resolve } from 'node:path';
import {
  COMPONENT_LINE_CAP,
  reactNative,
  recommended,
  strict,
} from 'legion-rules';
import type { LegionConfig } from 'legion-rules';
import { renderBlock } from './block.js';
import { parseSteerArgs } from './cli-args.js';
import type { SteerArgs } from './cli-args.js';
import { getErrorMessage } from './errors.js';
import { hookResponse } from './respond.js';
import { initRepo, removeRepo } from './lifecycle.js';
import type { InitResult } from './lifecycle.js';
import { SETTINGS_FILE } from './settings.js';
import { checkManagedBlock } from './managed.js';
import { recordPath } from './state.js';
import { resolveTargets, TARGETS } from './targets.js';
import type { SteerTarget } from './targets.js';

const PRESETS: Record<string, LegionConfig> = {
  recommended,
  strict,
  reactNative,
};

export { PRESETS };

export const HELP = `legion-steer <init|check|remove> [options]

Writes a managed block into your agent instruction files, generated from the
rules this repo actually enforces. A rule the config does not enforce cannot
appear in the block, so the steering cannot drift from the enforcement.

Commands
  init      write or refresh the block, and register the Claude Code hooks
  check     exit 1 if the block is missing or out of date (for CI)
  remove    take out every block and hook entry init added, nothing else
  hook      the hook handler itself; reads the hook payload on stdin

Options
  --root <dir>        repo root (default: cwd)
  --preset <name>     recommended | strict | reactNative (default: recommended)
  --targets <ids>     comma separated: agents,junie,cursor,copilot
                      (default: whichever are already present; every one
                      for remove)
  --lint <command>    the lint command to name in the block
  --no-hooks          skip registering hooks in .claude/settings.json
  --help, -h          this text
`;

const componentCapOf = (config: LegionConfig): number | false => {
  if (config.levels['max-lines'] === undefined) return false;
  return COMPONENT_LINE_CAP;
};

const blockFor = (args: SteerArgs): string => {
  const config = PRESETS[args.preset] as LegionConfig;
  return renderBlock({
    config,
    lintCommand: args.lint,
    componentCap: componentCapOf(config),
  });
};

const runInit = (args: SteerArgs): number => {
  const root = resolve(args.root);
  const targets = resolveTargets(root, args.targets);
  let result: InitResult;
  try {
    result = initRepo(root, targets, blockFor(args), args.hooks);
  } catch (error) {
    console.error(`legion-steer: ${getErrorMessage(error)}`);
    return 1;
  }
  for (const file of result.files) {
    console.log(`  ${file.outcome.padEnd(9)} ${file.path}`);
  }
  for (const entry of result.hooks.removed) console.log(`  unhook    ${entry}`);
  for (const entry of result.hooks.added) console.log(`  hook      ${entry}`);
  if (!result.recorded) {
    console.error(
      `legion-steer: could not record what init created in ${recordPath(root)}, so remove will empty those files instead of deleting them`,
    );
  }
  console.log(
    `\nSteered ${targets.length} file(s) from the ${args.preset} preset.`,
  );
  return 0;
};

const removalTargets = (args: SteerArgs): SteerTarget[] => {
  if (args.targets.length === 0) return TARGETS;
  return resolveTargets(resolve(args.root), args.targets);
};

const runRemove = (args: SteerArgs): number => {
  const root = resolve(args.root);
  const result = removeRepo(root, removalTargets(args), args.hooks);
  const touched = result.files.filter((file) => file.outcome !== 'absent');
  for (const file of touched) {
    console.log(`  ${file.outcome.padEnd(9)} ${file.path}`);
  }
  for (const entry of result.unhooked) console.log(`  unhook    ${entry}`);
  for (const file of result.skipped) {
    console.error(
      `  skipped   ${file} (resolves outside the repo through a symlink; left untouched)`,
    );
  }
  if (result.settingsDeleted) console.log(`  deleted   ${SETTINGS_FILE}`);
  if (touched.length + result.unhooked.length === 0) {
    console.log('legion-steer: nothing to remove');
    return 0;
  }
  if (!result.hadRecord) {
    console.log(
      '\nNo record of what init created here, so no file or directory was deleted; any left empty are yours to delete.',
    );
  }
  console.log('\nRemoved everything legion-steer init added.');
  return 0;
};

const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
};

const runHook = async (args: SteerArgs): Promise<number> => {
  const response = hookResponse(resolve(args.root), await readStdin());
  if (response.stdout.length > 0) process.stdout.write(response.stdout);
  if (response.stderr.length > 0) process.stderr.write(response.stderr);
  return response.exitCode;
};

const runCheck = (args: SteerArgs): number => {
  const root = resolve(args.root);
  const block = blockFor(args);
  const targets = resolveTargets(root, args.targets);
  const drifted = targets.filter(
    (target) => !checkManagedBlock(root, target.file, block),
  );
  if (drifted.length === 0) {
    console.log(`legion-steer: ${targets.length} file(s) up to date`);
    return 0;
  }
  console.error('legion-steer: the steering block is missing or out of date');
  for (const target of drifted) console.error(`  ${target.file}`);
  console.error('Run `legion-steer init` to regenerate.');
  return 1;
};

const main = async (): Promise<number> => {
  let args: SteerArgs;
  try {
    args = parseSteerArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`legion-steer: ${getErrorMessage(error)}`);
    console.error(HELP);
    return 2;
  }
  if (args.command === 'help') {
    console.log(HELP);
    return 0;
  }
  if (args.command === 'check') return runCheck(args);
  if (args.command === 'hook') return runHook(args);
  if (args.command === 'remove') return runRemove(args);
  return runInit(args);
};

process.exitCode = await main();

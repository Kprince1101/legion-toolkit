# legion-toolkit

## 0.6.0

### Patch Changes

- Updated dependencies [f3059c9]
- Updated dependencies [3606c47]
  - legion-steer@0.6.0
  - legion-audit@0.6.0
  - legion-init@0.6.0
  - eslint-plugin-legion@0.6.0
  - legion-prettier-config@0.6.0
  - legion-rules@0.6.0
  - legion-tsconfig@0.6.0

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
- 7fbbb67: New `no-web-dialogs` rule, closing the last LEGION-STANDARDS §3 mandate with
  no mechanical check behind it.
  
  §3 asks for `Alert.alert` on user-facing errors and confirmations. Only half
  of that is checkable. A linter cannot tell whether an error reached the user:
  a catch that logs and rethrows, or sets state for an error banner, is
  correct, and flagging it would be the kind of noisy rule that teaches people
  to ignore the linter.
  
  What is checkable is the other direction, and it is worth more than it looks.
  `confirm()` and `prompt()` do not exist in React Native at all, so either one
  is a runtime crash the moment the line runs rather than a style problem, and
  `alert()` is a per-platform shim that is absent on web. The rule flags all
  three, plus their `window.` and `globalThis.` forms, and leaves a locally
  declared binding of the same name alone.
  
  React Native only, off everywhere else, and introduced at warn like every
  other new rule.

### Patch Changes

- Updated dependencies [45ef19c]
- Updated dependencies [7fbbb67]
  - legion-steer@0.5.0
  - eslint-plugin-legion@0.5.0
  - legion-rules@0.5.0
  - legion-audit@0.5.0
  - legion-init@0.5.0
  - legion-prettier-config@0.5.0
  - legion-tsconfig@0.5.0

## 0.4.0

### Minor Changes

- f5c02a7: `legion-toolkit init`, the front door.
  
  One command wires a repo's lint config, Prettier, tsconfig and audit script.
  It detects the package manager from the lockfile (at the workspace root when
  this is a monorepo package), the linter from an existing config, the
  framework, and which agents are present, then prints the plan and stops.
  Nothing is written without `--yes`, so an agent that runs it cannot change
  anything by accident and cannot hang on a prompt.
  
  `init` is all-or-nothing: it parses every file it intends to edit before it
  writes any of them, so a malformed `package.json` or lint config fails with
  nothing written rather than leaving a half-configured repo behind.
  
  Nothing is ever overwritten. An existing lint config that already references
  the plugin is skipped and one that does not is reported as a merge rather
  than replaced; an existing `tsconfig.json` or Prettier config is left alone;
  and `lint` and `audit` scripts are added only when missing, so a `lint`
  script you wrote yourself survives untouched. An existing JSON lint config is
  genuinely merged, gaining only an `extends` entry and keeping every other
  key. A JavaScript ESLint config is reported as `manual` with the exact import
  and spread to add, because `init` does not rewrite a JS config it did not
  write.
  
  The generated lint config extends a preset rather than enumerating rules:
  
  ```jsonc
  { "extends": ["./node_modules/legion-toolkit/presets/recommended.json"] }
  ```
  
  `legion-toolkit` now ships those presets as oxlint configs, generated from
  `legion-rules` at build time. This is the difference between a repo that
  receives new rules on upgrade and one that freezes at whatever existed the
  day it was set up, which is the drift `legion-audit`'s rule-coverage nudge
  exists to report.

### Patch Changes

- Updated dependencies [f5c02a7]
  - legion-init@0.3.0
  - legion-audit@0.4.0
  - eslint-plugin-legion@0.4.0
  - legion-prettier-config@0.4.0
  - legion-rules@0.4.0
  - legion-tsconfig@0.4.0

## 0.3.0

### Minor Changes

- 649a264: Ten new rules, a platform split, and the React Compiler flag actually working.
  
  Two of the rules were already law in LEGION-STANDARDS with no mechanical
  check, which is the drift §8.1 warns about: `no-hardcoded-hex` (§7, §10 lists
  it under automatic rejection) and `no-rn-button` (§3 mandates
  `TouchableOpacity`, not `Button`). The rest are silent-default bugs rather
  than style: `button-has-type` (HTML defaults a bare button to `submit`, so
  one inside a form reloads the page), `no-target-blank-without-rel`,
  `anchor-is-not-a-button`, `img-has-alt`, `no-dangerous-html`,
  `no-array-index-key`, `touchable-has-accessibility-label` and
  `controlled-text-input`.
  
  Rules now know their platform. `WEB_ONLY_RULES` gained the five DOM rules and
  a mirrored `NATIVE_ONLY_RULES` holds the three React Native ones, so a config
  only runs what can fire on its platform: the DOM rules are off under
  `reactNative`, the native rules off everywhere else, and `no-hardcoded-hex`
  and `no-array-index-key` run in both.
  
  New rules land at level 1 in `recommended` and 3 in `strict`. The cohort is
  exported as `INTRODUCED_AT_WARN`, so promoting them later is one edit and the
  preset tests fail if the policy changes silently. Adding a rule should never
  turn an existing repo's build red for code written before it existed.
  
  `reactCompiler: true` now works when composed with a preset. It only enabled
  `no-manual-memo` when the rule was `undefined`, but both presets set it to
  `0` explicitly, so the flag was inert for every documented way of using it.
  `legion-audit` also detects the compiler now — from
  `babel-plugin-react-compiler`, `eslint-plugin-react-compiler`, or
  `reactCompiler` in a Next config, never from the React version, since React
  19 does not imply the compiler — and nudges when it is on while the rule is
  off.
  
  `no-hardcoded-hex` is off in test files, since a rule's own fixtures have to
  contain the thing it forbids.
- 6c16c00: **Breaking:** `runAudit` is now `async` and returns `Promise<AuditResult>`.
  Reading the consumer's installed plugin needs a dynamic import, which cannot
  be done synchronously. Callers must `await` it. The `legion-audit` CLI does
  this internally, so only code importing `runAudit` directly is affected. The
  version bump stays minor because pre-1.0 that is where a breaking change
  lands; a `major` here would force 1.0.0, which is a decision this change
  should not make on its own.
  
  PR hygiene understands more than GitHub, and the audit reports rules your
  config never picked up.
  
  `prHygiene` matched `/\(#\d+\)/`, which is GitHub's squash-merge subject and
  nothing else. A GitLab, Bitbucket or Azure DevOps repo scored 0% and got a
  nudge telling a team that reviews everything that it reviews nothing. The
  forge is now read from the origin remote, each one gets the pattern it
  actually writes, and the fix command matches the host (`gh pr create`,
  `glab mr create`, `az repos pr create`). GitLab's merge-request reference
  lives in the commit body rather than the subject, so the log format is now
  `%s%n%b`. An unrecognized host skips the check rather than guessing, because
  guessing is what caused this.
  
  New `ruleCoverage` check. A config that enumerates rules by hand stops
  receiving them: the rules added since it was written sit at 0 and nothing
  says so. The audit now reads the rule list from the plugin _the consumer has
  installed_, compares it against what their oxlint config names or what
  `eslint --print-config` resolves, and nudges with the missing rules by name.
  Reading from the installed plugin rather than a list baked into the audit
  keeps `legion-audit` dependency-free and means it reports against the version
  in front of it.

### Patch Changes

- Updated dependencies [649a264]
- Updated dependencies [6c16c00]
  - eslint-plugin-legion@0.3.0
  - legion-rules@0.3.0
  - legion-audit@0.3.0
  - legion-prettier-config@0.3.0
  - legion-tsconfig@0.3.0

## 0.2.0

### Minor Changes

- 4d0ccf6: React Native support and an advice layer.
  
  `legion-rules` gains a `reactNative` preset and a `reactNative: true` flag on
  `defineLegionConfig`. It turns off the two rules that can only describe a
  server-rendered page, widens `no-admin-client-in-browser` to every file
  because a device bundle has no unreachable half, and adds the `src/`-prefixed
  `any` boundaries. `eslint-plugin-legion` exposes it as
  `configs.reactNative`.
  
  `legion-audit` gains three things. An `expo-doctor` gate on Expo projects
  that keeps a real version incompatibility blocking while demoting
  patch-level drift to a nudge. Workspace awareness, so a package inside a
  monorepo finds the lockfile and the hoisted bins at the workspace root
  instead of reporting them missing. And a nudge layer: every run now ends with
  what the repo could do better, why, and the command, including migrating off
  npm or Yarn Classic to Yarn Berry in whichever package manager is currently
  in use. Nudges never affect the score or the exit code. `legion-audit advice`
  prints only those.
  
  Two scoring changes, both so the number measures what the current code
  controls. PR hygiene no longer scores at all: it reads history on `main`,
  cannot be fixed retroactively, and section 12 only requires a PR on a client
  repo, so it is now a nudge. And the test penalty is the _share_ of components
  and hooks left uncovered rather than the count, so decomposing one oversized
  component into ten presentational children cannot make the score worse than
  the component it replaced. `findRegressions` compares the same share for the
  same reason.
  
  Test coverage is now measured rather than guessed. The audit reads
  `coverage/coverage-summary.json` when it exists, then Istanbul's
  `coverage-final.json` (which is what Jest's default reporters write, so it is
  the more common of the two), then falls back to what the test files actually
  import and `describe`, and only then to matching base names. A single test
  file covering many components now counts for all of them.

### Patch Changes

- Updated dependencies [4d0ccf6]
  - eslint-plugin-legion@0.2.0
  - legion-rules@0.2.0
  - legion-audit@0.2.0
  - legion-prettier-config@0.2.0
  - legion-tsconfig@0.2.0

## 0.1.0

### Minor Changes

- ecc18df: Initial release: nine grade A rules with tolerance levels, the oxlint/ESLint plugin, the audit CLI with the `directives` subcommand, the Prettier and TypeScript configs, and the umbrella package.

### Patch Changes

- Updated dependencies [ecc18df]
  - legion-rules@0.1.0
  - eslint-plugin-legion@0.1.0
  - legion-audit@0.1.0
  - legion-prettier-config@0.1.0
  - legion-tsconfig@0.1.0

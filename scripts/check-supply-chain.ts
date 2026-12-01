import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const packagesDir = resolve(root, 'packages');

const INSTALL_SCRIPTS = [
  'preinstall',
  'install',
  'postinstall',
  'prepublish',
  'preprepare',
  'prepare',
  'postprepare',
];

const ALLOWED_PEERS = new Set(['eslint', 'oxlint', 'prettier']);

const FORBIDDEN_FIELDS = [
  'optionalDependencies',
  'bundleDependencies',
  'bundledDependencies',
];

interface Manifest {
  [field: string]: unknown;
  name?: string;
  private?: boolean;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const readManifest = (file: string): Manifest =>
  JSON.parse(readFileSync(file, 'utf8')) as Manifest;

const packages = readdirSync(packagesDir)
  .map((entry) => ({
    entry,
    file: resolve(packagesDir, entry, 'package.json'),
  }))
  .filter(({ file }) => existsSync(file))
  .map(({ entry, file }) => ({
    where: `packages/${entry}`,
    dir: resolve(packagesDir, entry),
    pkg: readManifest(file),
  }));

const workspaceNames = new Set(packages.map(({ pkg }) => pkg.name));
const failures: string[] = [];

for (const { where, dir, pkg } of packages) {
  for (const script of INSTALL_SCRIPTS) {
    if (pkg.scripts?.[script] !== undefined) {
      failures.push(
        `${where}: "${script}" script is not allowed (it would run on the user's machine at install)`,
      );
    }
  }
  if (existsSync(resolve(dir, 'binding.gyp'))) {
    failures.push(
      `${where}: binding.gyp is not allowed (npm runs node-gyp for it at install)`,
    );
  }
  for (const field of FORBIDDEN_FIELDS) {
    if (pkg[field] !== undefined) {
      failures.push(`${where}: "${field}" is not allowed`);
    }
  }
  for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
    if (!workspaceNames.has(name) || !range.startsWith('workspace:')) {
      failures.push(
        `${where}: runtime dependency "${name}@${range}" is not a package from this repo (zero third-party runtime dependencies)`,
      );
    }
  }
  for (const name of Object.keys(pkg.peerDependencies ?? {})) {
    if (!ALLOWED_PEERS.has(name)) {
      failures.push(
        `${where}: peer dependency "${name}" is not one of ${[...ALLOWED_PEERS].join(', ')}`,
      );
    }
  }
}

const rootManifest = readManifest(resolve(root, 'package.json'));
if (rootManifest.private !== true) {
  failures.push(
    'package.json: the monorepo root must stay private, so its scripts are never published',
  );
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(
  `supply chain: ${packages.length} packages, no install scripts, no third-party runtime dependencies`,
);

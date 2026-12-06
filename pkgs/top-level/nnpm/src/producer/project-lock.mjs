import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const [npm, manifestFile, lockFile, expectedManifestFile, expectedLockFile, ...excluded] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
assert.equal(lock.lockfileVersion, 3, 'build projection requires lockfile version 3');
assert.ok(excluded.length > 0, 'build projection requires an exclusion');
assert.deepEqual(lock.packages[''].devDependencies ?? {}, manifest.devDependencies ?? {});
assert.equal(new Set(excluded).size, excluded.length, 'duplicate build exclusion');
for (const name of excluded) {
  assert.ok(Object.hasOwn(manifest.devDependencies ?? {}, name), `${name} is not a dev dependency`);
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.ok(!Object.hasOwn(manifest[field] ?? {}, name), `${name} is also required by ${field}`);
  }
}

const work = fs.mkdtempSync(path.join(process.env.TMPDIR, 'nnpm-build-lock-'));
fs.copyFileSync(manifestFile, path.join(work, 'package.json'));
fs.copyFileSync(lockFile, path.join(work, 'package-lock.json'));
fs.chmodSync(path.join(work, 'package.json'), 0o644);
fs.chmodSync(path.join(work, 'package-lock.json'), 0o644);
const result = spawnSync(process.execPath, [
  npm, 'uninstall', '--save-dev', '--package-lock-only', '--offline',
  '--ignore-scripts', '--no-audit', '--no-fund', '--', ...excluded,
], {
  cwd: work,
  env: {
    ...process.env,
    HOME: work,
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_TERMINAL_PROMPT: '0',
    npm_config_cache: path.join(work, 'cache'),
  },
  stdio: 'inherit',
});
if (result.error != null) throw result.error;
assert.equal(result.status, 0, 'npm failed to derive the build lock');

const reducedManifest = JSON.parse(fs.readFileSync(path.join(work, 'package.json'), 'utf8'));
const reducedLock = JSON.parse(fs.readFileSync(path.join(work, 'package-lock.json'), 'utf8'));
const originalLockMetadata = { ...lock };
const reducedLockMetadata = { ...reducedLock };
delete originalLockMetadata.packages;
delete reducedLockMetadata.packages;
assert.deepEqual(reducedLockMetadata, originalLockMetadata, 'npm changed lock metadata');
const expectedManifest = structuredClone(manifest);
const expectedRoot = structuredClone(lock.packages['']);
for (const name of excluded) {
  delete expectedManifest.devDependencies[name];
  delete expectedRoot.devDependencies[name];
}
if (Object.keys(expectedManifest.devDependencies).length === 0) delete expectedManifest.devDependencies;
if (Object.keys(expectedRoot.devDependencies).length === 0) delete expectedRoot.devDependencies;
const rootGraph = (root) => Object.fromEntries([
  'name', 'version', 'dependencies', 'devDependencies', 'optionalDependencies',
  'peerDependencies', 'peerDependenciesMeta', 'engines', 'os', 'cpu', 'libc', 'bin',
].filter((field) => root[field] != null &&
  !(field === 'devDependencies' && Object.keys(root[field]).length === 0))
  .map((field) => [field, root[field]]));
assert.deepEqual(reducedManifest, expectedManifest, 'npm changed more than the excluded manifest entries');
assert.deepEqual(rootGraph(reducedLock.packages['']), rootGraph(expectedRoot),
  'npm changed the root dependency graph');
const flags = ['dev', 'optional', 'devOptional', 'peer', 'inBundle'];
for (const [location, entry] of Object.entries(reducedLock.packages)) {
  if (location === '') continue;
  assert.ok(Object.hasOwn(lock.packages, location), `npm added ${location} to the build lock`);
  const original = { ...lock.packages[location] };
  const reduced = { ...entry };
  for (const flag of flags) {
    delete original[flag];
    delete reduced[flag];
  }
  assert.ok(isDeepStrictEqual(original, reduced), `npm changed the locked package ${location}`);
}
const projectedManifest = JSON.parse(fs.readFileSync(expectedManifestFile, 'utf8'));
if (Object.keys(projectedManifest.devDependencies ?? {}).length === 0) delete projectedManifest.devDependencies;
const projectedLock = JSON.parse(fs.readFileSync(expectedLockFile, 'utf8'));
assert.deepEqual(reducedManifest, projectedManifest,
  'npm and the build projection disagree on the manifest');
assert.deepEqual(rootGraph(reducedLock.packages['']), rootGraph(projectedLock.packages['']),
  'npm and the build projection disagree on the root dependency graph');
const reducedPackages = { ...reducedLock.packages };
const projectedPackages = { ...projectedLock.packages };
delete reducedPackages[''];
delete projectedPackages[''];
assert.deepEqual(reducedPackages, projectedPackages, 'npm and the build projection disagree on locked packages');

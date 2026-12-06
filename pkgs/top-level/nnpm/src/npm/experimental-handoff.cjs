'use strict';

// This is an opt-in experiment against npm internals, not a stable npm plugin.
// Its map is a caller-supplied assertion, not proof of source provenance.
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { isDeepStrictEqual } = require('node:util');
const { createProvider } = require('./experimental-provider.cjs');

const npmRoot = process.env.NNPM_EXPERIMENTAL_NPM_ROOT;
const mapPath = process.env.NNPM_EXPERIMENTAL_ARTIFACT_MAP;
const discoverGitSsh = process.env.NNPM_EXPERIMENTAL_DISCOVER_GIT_SSH === '1';
if (process.env.NNPM_EXPERIMENTAL_UNVERIFIED !== '1') {
  throw new Error('Experimental handoff requires explicit acceptance of unverified provenance');
}
if (
  !npmRoot || !path.isAbsolute(npmRoot) ||
  (mapPath && !path.isAbsolute(mapPath)) || (!mapPath && !discoverGitSsh)
) {
  throw new Error('Experimental handoff requires an absolute npm root and an artifact map or Git SSH discovery');
}

const npmPackage = require(path.join(npmRoot, 'package.json'));
const pacotePath = path.join(npmRoot, 'node_modules', 'pacote');
const pacotePackage = require(path.join(pacotePath, 'package.json'));
if (npmPackage.version !== '11.19.0' || pacotePackage.version !== '21.5.1') {
  throw new Error('Experimental handoff supports only the tested npm and pacote versions');
}

let config = { version: 1, managedSources: [], artifacts: [] };
if (mapPath) {
  const mapStat = fs.statSync(mapPath);
  if (!mapStat.isFile() || mapStat.size > 4 * 1024 * 1024) {
    throw new Error('Experimental artifact map must be a regular file no larger than 4 MiB');
  }
  config = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
}
if (
  config == null || typeof config !== 'object' || Array.isArray(config) ||
  config.version !== 1 || !Array.isArray(config.managedSources) ||
  !Array.isArray(config.artifacts) || config.artifacts.length > 4096 ||
  config.managedSources.length > 4096 || !Array.isArray(config.sources ?? []) ||
  (config.sources ?? []).length + config.artifacts.length > 4096
) {
  throw new Error('Invalid experimental artifact map');
}

function sourceUrl(value) {
  if (typeof value !== 'string' || !/^git\+(ssh|https):\/\/[^?#]+$/.test(value)) {
    throw new Error('Expected a plain git+ssh or git+https source URL');
  }
  const url = new URL(value);
  if (!url.hostname || url.password || (url.protocol === 'git+https:' && url.username)) {
    throw new Error('Unsupported source authority or credentials');
  }
  return value;
}

const managed = new Set(config.managedSources.map(sourceUrl));
const artifacts = new Map();
const sourceInputs = new Map();
const ordinary = new Set();
const discoveredProducers = new Set();
const providerPath = process.env.NNPM_EXPERIMENTAL_PROVIDER;
if (providerPath && !path.isAbsolute(providerPath)) {
  throw new Error('Experimental artifact provider path must be absolute');
}
if (discoverGitSsh && !providerPath) {
  throw new Error('Experimental Git SSH discovery requires an artifact provider');
}
const provider = providerPath ? createProvider(providerPath) : null;

function artifactKey(item, discovered = false) {
  if (item == null || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error('Invalid experimental artifact entry');
  }
  const source = sourceUrl(item.source);
  if (
    (!managed.has(source) && !(discovered && source.startsWith('git+ssh://'))) ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(item.revision)
  ) {
    throw new Error('Artifact must identify a managed source and exact Git revision');
  }
  if (
    typeof item.name !== 'string' || item.name === '' ||
    typeof item.version !== 'string' || item.version === '' ||
    typeof item.archive !== 'string' || !path.isAbsolute(item.archive) ||
    typeof item.integrity !== 'string' ||
    !/^sha512-[A-Za-z0-9+/]{86}==$/.test(item.integrity) ||
    Buffer.from(item.integrity.slice(7), 'base64').toString('base64') !== item.integrity.slice(7)
  ) {
    throw new Error('Artifact entry requires a name, version, absolute archive and canonical SHA-512');
  }
  return `${source}#${item.revision}`;
}

for (const item of config.artifacts) {
  const key = artifactKey(item);
  if (artifacts.has(key)) throw new Error(`Duplicate experimental artifact source: ${key}`);
  artifacts.set(key, item);
}
for (const item of config.sources ?? []) {
  const source = sourceUrl(item?.source);
  if (
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(item.revision) ||
    typeof item.directory !== 'string' || !path.isAbsolute(item.directory) ||
    typeof item.name !== 'string' || item.name === '' ||
    typeof item.version !== 'string' || item.version === ''
  ) {
    throw new Error('Git source input requires an exact identity and absolute directory');
  }
  const key = `${source}#${item.revision}`;
  if (sourceInputs.has(key) || artifacts.has(key)) throw new Error('Duplicate Git producer input');
  sourceInputs.set(key, item);
}

// Load pacote first so its cyclic fetcher imports finish before patching.
require(pacotePath);
const GitFetcher = require(path.join(pacotePath, 'lib', 'git.js'));
const FileFetcher = require(path.join(pacotePath, 'lib', 'file.js'));
const DirFetcher = require(path.join(pacotePath, 'lib', 'dir.js'));
const symbols = require(path.join(pacotePath, 'lib', 'util', 'protected.js'));
const PackageJson = require(path.join(npmRoot, 'node_modules', '@npmcli', 'package-json'));
const npa = require(path.join(npmRoot, 'node_modules', 'npm-package-arg'));
const { ReadStream } = require(path.join(npmRoot, 'node_modules', 'fs-minipass'));
const ssri = require(path.join(npmRoot, 'node_modules', 'ssri'));
const cacache = require(path.join(npmRoot, 'node_modules', 'cacache'));
const { Minipass } = require(path.join(npmRoot, 'node_modules', 'minipass'));
const spawn = require(path.join(npmRoot, 'node_modules', '@npmcli', 'promise-spawn'));
const Edge = require(path.join(npmRoot, 'node_modules', '@npmcli', 'arborist', 'lib', 'edge.js'));
const originalResolve = GitFetcher.prototype.resolve;
const originalManifest = GitFetcher.prototype.manifest;
const originalTarball = GitFetcher.prototype[symbols.tarballFromResolved];
const originalSatisfiedBy = Edge.prototype.satisfiedBy;
const manifests = new WeakMap();
const validatedManifests = new Map();
const locks = new Map();
if (
  typeof originalResolve !== 'function' || typeof originalManifest !== 'function' ||
  typeof originalTarball !== 'function' || typeof originalSatisfiedBy !== 'function' ||
  typeof GitFetcher.repoUrl !== 'function'
) {
  throw new Error('Unsupported npm dependency or Git fetcher internals');
}

// npm's script-policy walk classifies Git identities as source packages even
// when this handoff supplies a distribution archive. Correct only the policy
// enumeration, leaving npm's Git identity and allow/deny decisions unchanged.
const scriptPolicy = require(path.join(
  npmRoot, 'node_modules', '@npmcli', 'arborist', 'lib', 'unreviewed-scripts.js',
));
const originalCollectUnreviewedScripts = scriptPolicy.collectUnreviewedScripts;
if (typeof originalCollectUnreviewedScripts !== 'function') {
  throw new Error('Unsupported npm script-policy internals');
}
scriptPolicy.collectUnreviewedScripts = async function (...args) {
  const entries = await originalCollectUnreviewedScripts.apply(this, args);
  return entries.flatMap((entry) => {
    const manifest = validatedManifests.get(entry.node.resolved);
    if (
      !manifest || manifest.name !== entry.node.package?.name ||
      manifest.version !== entry.node.package?.version ||
      !entry.scripts.prepare || entry.scripts.prepare !== manifest.scripts?.prepare
    ) return [entry];
    const scripts = { ...entry.scripts };
    delete scripts.prepare;
    for (const event of ['preinstall', 'install', 'postinstall']) {
      if (manifest.scripts?.[event]) scripts[event] ??= manifest.scripts[event];
    }
    return Object.keys(scripts).length === 0 ? [] : [{ ...entry, scripts }];
  });
};

function npmGitIdentity(value) {
  if (typeof value !== 'string' || !value.startsWith('git+ssh://')) return value;
  try {
    const spec = npa(value);
    const normalized = spec.hosted && GitFetcher.repoUrl(spec.hosted, { noCommittish: false });
    return typeof normalized === 'string' && normalized.startsWith('git+ssh://') ? normalized : value;
  } catch {
    return value;
  }
}

function requestedGitSource(fetcher) {
  return npmGitIdentity(fetcher.spec.rawSpec).split('#', 1)[0];
}

function selectedSource(fetcher) {
  const identity = fetcher.resolved || fetcher.spec.rawSpec;
  const selected = sourceInputs.get(identity) ?? sourceInputs.get(npmGitIdentity(identity));
  if (selected != null && /^git\+(?:ssh|https):\/\//.test(fetcher.spec.rawSpec)) {
    const requested = requestedGitSource(fetcher);
    const expected = npmGitIdentity(`${selected.source}#${selected.revision}`).split('#', 1)[0];
    if (requested !== expected) throw new Error('Resolved Git source differs from the requested source');
  }
  return selected;
}

// For non-hosted Git sources, this npm version can consider different exact
// commits interchangeable. Narrow npm's existing edge check for managed exact
// requests, while leaving semver and tag resolution with npm.
Edge.prototype.satisfiedBy = function (node) {
  const requested = this.spec;
  const raw = this.rawSpec;
  const isManaged = (value) => {
    if (typeof value !== 'string') return false;
    const normalized = npmGitIdentity(value);
    const source = normalized.split('#', 1)[0];
    if (managed.has(value.split('#', 1)[0]) || managed.has(source)) return true;
    return discoverGitSsh && value.startsWith('git+ssh://') &&
      (!ordinary.has(normalized) || discoveredProducers.has(source));
  };
  if (
    (isManaged(requested) || isManaged(raw)) && (this.overrides?.keySpec || this.accept) &&
    [requested, raw, this.overrides?.keySpec, this.accept].some(
      (value) => typeof value === 'string' && /#(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value),
    )
  ) {
    throw new Error('Exact managed Git overrides and accept alternatives are not supported by the experiment');
  }
  if (
    isManaged(requested) &&
    /#(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(requested) &&
    npmGitIdentity(node.resolved) !== npmGitIdentity(requested)
  ) {
    return false;
  }
  return originalSatisfiedBy.call(this, node);
};

async function ensureArtifact(fetcher) {
  const resolved = fetcher.resolved || fetcher.spec.rawSpec;
  const requested = fetcher.spec.rawSpec;
  const rawSource = requested.split('#', 1)[0];
  const requestedSource = requestedGitSource(fetcher);
  const explicitlyManaged = managed.has(resolved.split('#', 1)[0]) || managed.has(rawSource) || managed.has(requestedSource);
  const discover = discoverGitSsh && rawSource.startsWith('git+ssh://');
  if (!explicitlyManaged && !discover) {
    return;
  }
  if (artifacts.has(resolved)) {
    if (resolved.split('#', 1)[0] !== requestedSource) {
      throw new Error('Resolved Git source differs from the requested source');
    }
    return;
  }
  const match = /^(git\+(?:ssh|https):\/\/[^?#]+)#([0-9a-f]{40}|[0-9a-f]{64})$/.exec(resolved);
  if (
    match == null || provider == null ||
    (explicitlyManaged && !managed.has(match[1])) ||
    (discover && match[1] !== requestedSource)
  ) {
    throw new Error(`No artifact selected for managed Git source: ${resolved}`);
  }
  if (ordinary.has(resolved)) {
    if (explicitlyManaged || discoveredProducers.has(match[1])) {
      throw new Error('A known flake producer cannot fall back to ordinary Git');
    }
    return;
  }
  const item = await provider.lookup(match[1], match[2], fetcher.opts.offline === true);
  if (!artifacts.has(resolved) && !ordinary.has(resolved) && artifacts.size + ordinary.size >= 4096) {
    throw new Error('Experimental artifact discovery exceeds 4096 Git revisions');
  }
  if (item?.kind === 'npm') {
    if (
      item.source !== match[1] || item.revision !== match[2] || explicitlyManaged ||
      discoveredProducers.has(match[1])
    ) {
      throw new Error('Experimental artifact provider rejected a managed Git identity');
    }
    ordinary.add(resolved);
    return;
  }
  if (artifactKey(item, discover) !== resolved) {
    throw new Error('Experimental artifact provider returned a different Git identity');
  }
  artifacts.set(resolved, item);
  if (discover) discoveredProducers.add(match[1]);
}

function select(fetcher) {
  const candidates = [fetcher.resolved, fetcher.spec.rawSpec, fetcher.spec.saveSpec].filter(
    (value) => typeof value === 'string',
  );
  // Once npm has resolved a ref, that exact identity takes precedence over the
  // original request. Never fall back to a different pinned request.
  const selected = artifacts.get(fetcher.resolved || fetcher.spec.rawSpec);
  if (selected != null) return selected;
  for (const candidate of candidates) {
    if (managed.has(candidate.split('#', 1)[0])) {
      throw new Error(`No artifact selected for managed Git source: ${candidate}`);
    }
  }
  const rawSource = fetcher.spec.rawSpec.split('#', 1)[0];
  const requestedSource = requestedGitSource(fetcher);
  if (discoverGitSsh && rawSource.startsWith('git+ssh://')) {
    const identity = fetcher.resolved || fetcher.spec.rawSpec;
    if (!ordinary.has(identity) || discoveredProducers.has(requestedSource)) {
      throw new Error(`Git source has not been confirmed as an ordinary npm source: ${identity}`);
    }
  }
  return null;
}

const metadataFields = [
  'dependencies', 'optionalDependencies', 'peerDependencies', 'peerDependenciesMeta', 'engines', 'bin',
];

async function comparableMetadata(value, selected) {
  const data = { name: selected.name, version: selected.version };
  for (const field of metadataFields) {
    const entry = value[field] ?? {};
    const isBinForm = field === 'bin' && (
      typeof entry === 'string' ||
      (Array.isArray(entry) && entry.every((item) => typeof item === 'string'))
    );
    if (!isBinForm && (typeof entry !== 'object' || Array.isArray(entry))) {
      throw new Error(`Invalid package metadata: ${field}`);
    }
    data[field] = structuredClone(entry);
  }
  const packageJson = new PackageJson().fromContent(data);
  await packageJson.normalize({ steps: ['optionalDedupe', 'bin'] });
  return packageJson.content;
}

async function compareMetadata(expected, actual, selected, label) {
  const left = await comparableMetadata(expected, selected);
  const right = await comparableMetadata(actual, selected);
  for (const field of metadataFields) {
    if (!isDeepStrictEqual(left[field] ?? {}, right[field] ?? {})) {
      throw new Error(`${label} ${field} does not match archive manifest`);
    }
  }
}

function readProjectLock(root) {
  if (locks.has(root)) return locks.get(root);
  const limit = sourceInputs.size === 0 ? 4 : 4096;
  if (locks.size >= limit) throw new Error('Experimental handoff exceeds the project lockfile limit');
  const promise = (async () => {
    const { readLockfile } = await import('../lockfile/index.mjs');
    let lock;
    try {
      lock = await readLockfile(path.join(root, 'npm-shrinkwrap.json'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      try {
        lock = await readLockfile(path.join(root, 'package-lock.json'));
      } catch (fallbackError) {
        if (fallbackError.code !== 'ENOENT') throw fallbackError;
        return new Map();
      }
    }
    const entries = new Map();
    for (const entry of Object.values(lock.packages)) {
      if (entry == null || typeof entry !== 'object' || typeof entry.resolved !== 'string') continue;
      if (!entry.resolved.startsWith('git+')) continue;
      const matches = entries.get(entry.resolved) ?? [];
      matches.push(entry);
      entries.set(entry.resolved, matches);
    }
    return entries;
  })();
  locks.set(root, promise);
  return promise;
}

async function validateMetadata(fetcher, selected, manifest) {
  const descriptor = selected.descriptor;
  if (descriptor != null) {
    if (
      typeof descriptor !== 'object' || Array.isArray(descriptor) ||
      descriptor.name !== selected.name || descriptor.version !== selected.version
    ) {
      throw new Error('Artifact descriptor identity mismatch');
    }
    await compareMetadata(descriptor, manifest, selected, 'Artifact descriptor');
  }
  if (
    typeof fetcher.opts.path !== 'string' || fetcher.opts.global ||
    fetcher.opts.usePackageLock === false
  ) return;
  const lock = await readProjectLock(path.resolve(fetcher.opts.path));
  for (const entry of lock.get(`${selected.source}#${selected.revision}`) ?? []) {
    if (typeof entry.name === 'string' && entry.name !== selected.name) {
      throw new Error('Locked package name differs from artifact');
    }
    if (entry.version !== selected.version) throw new Error('Locked package version differs from artifact');
    await compareMetadata(entry, manifest, selected, 'Lockfile');
  }
}

function selectedManifest(fetcher, selected) {
  if (manifests.has(fetcher)) return manifests.get(fetcher);
  const result = (async () => {
    const file = new FileFetcher(`file:${selected.archive}`, {
      ...fetcher.opts,
      resolved: null,
      integrity: selected.integrity,
    });
    const manifest = await file.manifest();
    if (manifest.name !== selected.name || manifest.version !== selected.version) {
      throw new Error(`Artifact identity mismatch for ${selected.source}#${selected.revision}`);
    }
    await validateMetadata(fetcher, selected, manifest);
    validatedManifests.set(`${selected.source}#${selected.revision}`, structuredClone(manifest));
    // Git identity remains npm's identity. The artifact digest is checked during
    // file extraction; it is not asserted as npm's Git-source integrity.
    delete manifest._integrity;
    fetcher.package = { ...manifest, _resolved: fetcher.resolved, _from: fetcher.from };
    return fetcher.package;
  })();
  manifests.set(fetcher, result);
  return result;
}

async function sourceManifest(fetcher, selected) {
  if (fetcher.package != null) return fetcher.package;
  const manifest = await fetcher[symbols.readPackageJson](selected.directory);
  if (manifest.name !== selected.name || manifest.version !== selected.version) {
    throw new Error('Git source identity differs from its preparation input');
  }
  await validateMetadata(fetcher, selected, manifest);
  fetcher.package = { ...manifest, _resolved: fetcher.resolved, _from: fetcher.from };
  return fetcher.package;
}

async function makeWritable(directory) {
  for (const entry of await fs.promises.readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    const info = await fs.promises.stat(target);
    await fs.promises.chmod(target, info.mode | 0o200);
    if (entry.isDirectory()) await makeWritable(target);
  }
}

function sourceTarball(fetcher, selected) {
  const stream = new Minipass();
  stream.resolved = fetcher.resolved;
  stream.from = fetcher.from;
  void cacache.tmp.withTmp(fetcher.cache, { tmpPrefix: 'git-source' }, async (directory) => {
    await fs.promises.cp(selected.directory, directory, { recursive: true, verbatimSymlinks: true });
    await makeWritable(directory);
    const noPrepare = process.env._PACOTE_NO_PREPARE_?.split('\n') ?? [];
    if (!noPrepare.includes(fetcher.resolved)) {
      noPrepare.push(fetcher.resolved);
      // A producer can only use the source's pre-fetched, committed lockfile.
      // Unlike a normal Git install, fail if the manifest and lock disagree.
      await spawn('npm', ['ci', '--force', ...fetcher.npmCliConfig, '--offline'], {
        cwd: directory,
        env: { ...process.env, _PACOTE_NO_PREPARE_: noPrepare.join('\n') },
      }, { message: 'git dep preparation failed' });
    }
    if (!fetcher.Arborist) throw new Error('Git source packaging requires Arborist');
    const dir = new DirFetcher(`file:${directory}`, {
      ...fetcher.opts, Arborist: fetcher.Arborist, resolved: null, integrity: null,
    });
    await new Promise((resolve, reject) => {
      const content = dir[symbols.tarballFromResolved]();
      content.on('error', reject);
      content.on('end', resolve);
      content.pipe(stream);
    });
  }).catch((error) => stream.emit('error', error));
  return stream;
}

GitFetcher.prototype.resolve = async function () {
  const resolved = await originalResolve.call(this);
  const source = selectedSource(this);
  if (source != null) {
    await sourceManifest(this, source);
    return resolved;
  }
  await ensureArtifact(this);
  const selected = select(this);
  if (selected != null) await selectedManifest(this, selected);
  return resolved;
};

GitFetcher.prototype.manifest = async function () {
  if (selectedSource(this) != null) return sourceManifest(this, selectedSource(this));
  const requestedSource = this.spec.rawSpec.split('#', 1)[0];
  if (managed.has(requestedSource) || (discoverGitSsh && requestedSource.startsWith('git+ssh://'))) {
    // npm resolves tags and semver requests to a commit before lookup. This may
    // contact the Git remote, just as an ordinary npm update would.
    if (!this.resolved) await this.resolve();
    else await ensureArtifact(this);
  }
  const source = selectedSource(this);
  if (source != null) return sourceManifest(this, source);
  const selected = select(this);
  if (selected == null) return originalManifest.call(this);
  return selectedManifest(this, selected);
};

GitFetcher.prototype[symbols.tarballFromResolved] = function () {
  const source = selectedSource(this);
  if (source != null) return sourceTarball(this, source);
  const selected = select(this);
  if (selected == null) return originalTarball.call(this);
  // Supply an already-prepared distribution, bypassing Git source preparation.
  // npm still owns the normal dependency installation lifecycle.
  this.opts.integrity = ssri.parse(selected.integrity);
  return new ReadStream(selected.archive);
};

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { hashArtifact } from '../artifact/index.mjs';

const selector = fileURLToPath(new URL('./select.nix', import.meta.url));
const discovery = fileURLToPath(new URL('./discover.nix', import.meta.url));

async function main([source, revision]) {
  const system = process.env.NNPM_NIX_SYSTEM;
  if (
    !/^git\+(?:ssh|https):\/\/[A-Za-z0-9._@:-]+\/[A-Za-z0-9._~%+,:;=@!&'()/-]+$/.test(source ?? '') ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision ?? '') ||
    !/^[A-Za-z0-9_+-]+$/.test(system ?? '')
  ) {
    throw new Error('Invalid source, revision, or Nix system');
  }

  const discover = process.env.NNPM_EXPERIMENTAL_DISCOVER_GIT_SSH === '1'
    && source.startsWith('git+ssh://');
  // The restricted values above are safely represented as Nix string literals.
  const apply = `selector: let result = selector {
    source = ${JSON.stringify(source)};
    revision = ${JSON.stringify(revision)};
    system = ${JSON.stringify(system)};
  }; in ${discover
    ? 'if result.kind == "npm" || result.kind == "unsupported" then { inherit (result) kind; } else { archive = toString result.selection.artifact; drvPath = result.selection.artifact.drvPath; inherit (result.selection) descriptor source; }'
    : '{ archive = toString result.artifact; drvPath = result.artifact.drvPath; inherit (result) descriptor source; }'}`;
  const offline = process.env.NNPM_EXPERIMENTAL_NIX_ONLINE !== '1';
  // Nix's offline option does not guarantee that fetchTree avoids the network.
  // Already-selected artifacts are handled by the caller without this provider.
  if (offline) {
    throw Object.assign(new Error('Offline flake discovery is unavailable without an already-selected artifact'), {
      code: 'NNPM_NIX_OFFLINE_SELECTION_FAILED',
    });
  }
  const result = spawnSync('nix', [
    'eval', '--no-write-lock-file', '--option', 'max-jobs', '0',
    '--option', 'builders', '', '--option', 'allow-import-from-derivation', 'false',
    '--json', '--file', discover ? discovery : selector, '--apply', apply,
  ], { encoding: 'utf8', maxBuffer: 1024 * 1024 });
  if (result.error != null) throw result.error;
  if (result.status !== 0) {
    if (/unsupported npm artifact descriptor|selected flake output has no npmPackage descriptor/.test(result.stderr)) {
      throw Object.assign(new Error('A locked flake producer has an incompatible npm artifact; migrate its revision'), {
        code: 'NNPM_NIX_INCOMPATIBLE_ARTIFACT',
      });
    }
    throw Object.assign(new Error('Online Nix source or artifact selection failed'), {
      code: 'NNPM_NIX_SELECTION_FAILED',
    });
  }

  const selected = JSON.parse(result.stdout);
  if (discover && selected.kind === 'npm') {
    process.stdout.write(`${JSON.stringify({ kind: 'npm', source, revision })}\n`);
    return;
  }
  if (discover && selected.kind === 'unsupported') {
    throw Object.assign(new Error('Flake npm producer has no output for the current system'), {
      code: 'NNPM_NIX_UNSUPPORTED_SYSTEM',
    });
  }
  const archive = selected.archive;
  if (
    selected.source?.url !== source || selected.source?.rev !== revision ||
    typeof archive !== 'string' || path.dirname(archive) !== '/nix/store' ||
    typeof selected.descriptor?.name !== 'string' ||
    typeof selected.descriptor?.version !== 'string'
  ) {
    throw new Error('Invalid Nix artifact selection');
  }
  // Realization occurs only when the caller allows it for an explicit request.
  let integrity;
  try {
    ({ integrity } = await hashArtifact(archive));
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    if (
      process.env.NNPM_EXPERIMENTAL_ALLOW_BUILDS !== '1' ||
      process.env.NNPM_EXPERIMENTAL_NO_BUILD === '1'
    ) {
      throw Object.assign(new Error('Selected artifact is not present in the Nix store'), {
        code: 'NNPM_ARTIFACT_MISSING',
      });
    }
    if (
      typeof selected.drvPath !== 'string' ||
      !/^\/nix\/store\/[a-z0-9]{32}-[A-Za-z0-9+._?=-]+\.drv$/.test(selected.drvPath)
    ) {
      throw new Error('Invalid Nix artifact derivation path');
    }
    const build = spawnSync('nix', [
      'build', '--no-link', '--print-out-paths',
      '--option', 'max-jobs', '1', '--option', 'cores', '1', '--option', 'builders', '',
      '--option', 'allow-import-from-derivation', 'false', `${selected.drvPath}^out`,
    ], { encoding: 'utf8', maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
    if (build.error != null) throw build.error;
    if (build.status !== 0 || build.stdout.trim() !== archive) {
      throw new Error('Nix artifact realization failed or returned an unexpected output');
    }
    ({ integrity } = await hashArtifact(archive));
  }
  process.stdout.write(`${JSON.stringify({
    source,
    revision,
    name: selected.descriptor.name,
    version: selected.descriptor.version,
    archive,
    integrity,
    descriptor: selected.descriptor,
  })}\n`);
}

try {
  if (process.argv.length !== 4) throw new Error('Expected a source URL and exact revision');
  await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`Experimental Nix provider: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = error?.code === 'NNPM_ARTIFACT_MISSING'
    ? 21
    : error?.code === 'NNPM_NIX_SELECTION_FAILED'
      ? 22
      : error?.code === 'NNPM_NIX_OFFLINE_SELECTION_FAILED'
        ? 23
        : error?.code === 'NNPM_NIX_UNSUPPORTED_SYSTEM'
          ? 24
          : error?.code === 'NNPM_NIX_INCOMPATIBLE_ARTIFACT' ? 25 : 1;
}

import fs from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import { hashArtifact } from '../artifact/index.mjs';

const require = createRequire(import.meta.url);

async function prepare(planPath, cachePath, mapPath, npmRoot) {
  if (![planPath, cachePath, mapPath, npmRoot].every((value) => typeof value === 'string' && path.isAbsolute(value))) {
    throw new Error('Expected absolute producer plan, cache, map, and npm paths');
  }
  const plans = [];
  const pending = [planPath];
  const seenPlans = new Set();
  let planBytes = 0;
  while (pending.length !== 0) {
    const current = pending.pop();
    if (seenPlans.has(current)) continue;
    if (seenPlans.size >= 4096 || !path.isAbsolute(current)) {
      throw new Error('Invalid or excessive producer preparation plans');
    }
    seenPlans.add(current);
    const info = await stat(current);
    planBytes += info.size;
    if (!info.isFile() || planBytes > 16 * 1024 * 1024) {
      throw new Error('Producer plans must be regular files totaling no more than 16 MiB');
    }
    const plan = JSON.parse(await readFile(current, 'utf8'));
    if (
      plan?.version !== 1 || !Array.isArray(plan.registry) ||
      !Array.isArray(plan.artifacts) || !Array.isArray(plan.sources ?? [])
    ) {
      throw new Error('Invalid producer input plan');
    }
    for (const source of plan.sources ?? []) {
      if (typeof source?.plan !== 'string' || !path.isAbsolute(source.plan)) {
        throw new Error('Invalid Git preparation plan');
      }
      pending.push(source.plan);
    }
    plans.push(plan);
  }
  const cacache = require(path.join(npmRoot, 'node_modules', 'cacache'));
  const ssri = require(path.join(npmRoot, 'node_modules', 'ssri'));
  const cache = path.join(cachePath, '_cacache');
  const cachedIntegrity = new Set();
  for (const item of plans.flatMap((plan) => plan.registry)) {
    if (typeof item?.archive !== 'string' || !path.isAbsolute(item.archive) || typeof item.integrity !== 'string') {
      throw new Error('Invalid registry archive input');
    }
    const integrity = ssri.parse(item.integrity, { strict: true });
    const algorithm = integrity?.pickAlgorithm();
    if (!['sha1', 'sha256', 'sha512'].includes(algorithm)) {
      throw new Error('Unsupported registry archive integrity');
    }
    if (cachedIntegrity.has(item.integrity)) continue;
    const writer = cacache.put.stream(cache, `nnpm:registry:${item.integrity}`, {
      algorithms: [algorithm],
      integrity,
    });
    await pipeline(fs.createReadStream(item.archive), writer);
    cachedIntegrity.add(item.integrity);
  }

  const artifacts = [];
  const managedSources = new Set();
  const identities = new Map();
  for (const item of plans.flatMap((plan) => plan.artifacts)) {
    if (
      typeof item?.source !== 'string' || typeof item.revision !== 'string' ||
      typeof item.archive !== 'string' || !path.isAbsolute(item.archive) ||
      typeof item.descriptor?.name !== 'string' || typeof item.descriptor?.version !== 'string'
    ) {
      throw new Error('Invalid producer artifact input');
    }
    const key = `${item.source}#${item.revision}`;
    const previous = identities.get(key);
    if (previous != null) {
      if (previous.archive !== item.archive || !isDeepStrictEqual(previous.descriptor, item.descriptor)) {
        throw new Error('Conflicting producer artifacts for the same Git identity');
      }
      continue;
    }
    identities.set(key, item);
    const { integrity } = await hashArtifact(item.archive);
    managedSources.add(item.source);
    artifacts.push({
      source: item.source,
      revision: item.revision,
      name: item.descriptor.name,
      version: item.descriptor.version,
      archive: item.archive,
      integrity,
      descriptor: item.descriptor,
    });
  }
  const sources = [];
  for (const item of plans.flatMap((plan) => plan.sources ?? [])) {
    if (
      typeof item?.source !== 'string' || typeof item.revision !== 'string' ||
      typeof item.directory !== 'string' || !path.isAbsolute(item.directory) ||
      typeof item.descriptor?.name !== 'string' || typeof item.descriptor?.version !== 'string'
    ) {
      throw new Error('Invalid Git source input');
    }
    const key = `${item.source}#${item.revision}`;
    const previous = identities.get(key);
    if (previous != null) {
      if (!isDeepStrictEqual(previous, item)) {
        throw new Error('Conflicting producer inputs for the same Git identity');
      }
      continue;
    }
    identities.set(key, item);
    sources.push({
      source: item.source,
      revision: item.revision,
      directory: item.directory,
      name: item.descriptor.name,
      version: item.descriptor.version,
      descriptor: item.descriptor,
    });
  }
  const map = `${JSON.stringify({ version: 1, managedSources: [...managedSources], artifacts, sources })}\n`;
  if (artifacts.length + sources.length > 4096 || managedSources.size > 4096 || Buffer.byteLength(map) > 4 * 1024 * 1024) {
    throw new Error('Producer artifact map exceeds handoff limits');
  }
  await writeFile(mapPath, map, {
    flag: 'wx',
    mode: 0o600,
  });
}

try {
  if (process.argv.length !== 6) throw new Error('Expected producer plan, cache, map, and npm paths');
  await prepare(...process.argv.slice(2));
} catch (error) {
  process.stderr.write(`nnpm producer preparation: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

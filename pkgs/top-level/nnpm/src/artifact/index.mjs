import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { unchanged } from '../files/index.mjs';

const maxArtifactBytes = 512 * 1024 * 1024;
const chunkBytes = 64 * 1024;

/**
 * Read an artifact in bounded chunks.
 * Metadata comparisons detect ordinary concurrent changes, not a hostile writer.
 */
async function readArtifact(filePath) {
  const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);
  const input = await open(filePath, flags);
  try {
    const before = await input.stat();
    if (
      !before.isFile() ||
      !Number.isSafeInteger(before.size) ||
      before.size < 0 ||
      before.size > maxArtifactBytes
    ) {
      throw new Error('Artifact must be a regular file no larger than 512 MiB');
    }
    const digest = createHash('sha512');
    const buffer = Buffer.alloc(chunkBytes);
    let total = 0;
    while (total < before.size) {
      const length = Math.min(buffer.length, before.size - total);
      const { bytesRead } = await input.read(buffer, 0, length, null);
      if (bytesRead === 0) throw new Error('Artifact changed while being read');
      digest.update(buffer.subarray(0, bytesRead));
      total += bytesRead;
    }
    const extra = await input.read(buffer, 0, 1, null);
    const after = await input.stat();
    if (extra.bytesRead !== 0 || !unchanged(before, after)) {
      throw new Error('Artifact changed while being read');
    }
    return { bytes: total, digest: digest.digest() };
  } finally {
    await input.close();
  }
}

function integrityOf(digest) {
  return `sha512-${digest.toString('base64')}`;
}

/** Return a content digest without asserting artifact type or provenance. */
async function hashArtifact(filePath) {
  const result = await readArtifact(filePath);
  return { bytes: result.bytes, integrity: integrityOf(result.digest) };
}

export { hashArtifact };

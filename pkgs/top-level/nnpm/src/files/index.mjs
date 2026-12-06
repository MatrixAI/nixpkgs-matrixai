import { Buffer } from 'node:buffer';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

/** Detect ordinary changes while reading an opened file, not hostile writes. */
function unchanged(before, after) {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mtimeMs === after.mtimeMs &&
    before.ctimeMs === after.ctimeMs
  );
}

/** Read a regular file with a bounded allocation and best-effort change check. */
async function readBoundedFile(filePath, limit, label) {
  const file = await open(filePath, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const before = await file.stat();
    if (
      !before.isFile() ||
      !Number.isSafeInteger(before.size) ||
      before.size < 0 ||
      before.size > limit
    ) {
      throw new Error(`${label} must be a regular file no larger than ${limit} bytes`);
    }
    const buffer = Buffer.alloc(before.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(
        buffer,
        offset,
        buffer.length - offset,
        null,
      );
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const after = await file.stat();
    if (offset !== before.size || !unchanged(before, after)) {
      throw new Error(`${label} changed while it was being read`);
    }
    return buffer.subarray(0, offset);
  } finally {
    await file.close();
  }
}

export { readBoundedFile, unchanged };

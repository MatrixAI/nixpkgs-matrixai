import { TextDecoder } from 'node:util';
import { readBoundedFile } from '../files/index.mjs';

const maxLockBytes = 16 * 1024 * 1024;

function isRecord(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

async function readLockfile(filePath) {
  const bytes = await readBoundedFile(filePath, maxLockBytes, 'Lock');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  let lock;
  try {
    lock = JSON.parse(text);
  } catch {
    throw new Error('Lock is not valid JSON');
  }
  if (
    !isRecord(lock) ||
    lock.lockfileVersion !== 3 ||
    !isRecord(lock.packages) ||
    !isRecord(lock.packages[''])
  ) {
    throw new Error('Expected an npm lockfile version 3 with a root package');
  }
  return lock;
}

export { readLockfile };

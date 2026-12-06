'use strict';

const { spawn } = require('node:child_process');

// One provider request runs at a time per npm process. This does not impose a
// memory limit on a provider's descendants or on an external build daemon.
function createProvider(executable) {
  let tail = Promise.resolve();
  const pending = new Map();

  function lookup(source, revision, offline = false) {
    const key = `${source}#${revision}:${offline ? 'offline' : 'default'}`;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 4096) {
      return Promise.reject(new Error('Experimental artifact provider queue exceeds 4096 requests'));
    }
    const task = tail.then(() => request(source, revision, offline));
    tail = task.catch(() => {});
    pending.set(key, task);
    task.then(() => pending.delete(key), () => pending.delete(key));
    return task;
  }

  function request(source, revision, offline) {
    return new Promise((resolve, reject) => {
      // A provider is not npm and must not recursively preload this hook.
      const env = { ...process.env };
      delete env.NODE_OPTIONS;
      if (offline) env.NNPM_EXPERIMENTAL_NIX_ONLINE = '0';
      const child = spawn(executable, [source, revision], {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const chunks = [];
      let size = 0;
      let failure = null;
      child.stdout.on('data', (chunk) => {
        size += chunk.length;
        if (size > 64 * 1024) {
          failure = new Error('Experimental artifact provider output exceeds 64 KiB');
          child.kill('SIGKILL');
        } else {
          chunks.push(chunk);
        }
      });
      // Drain stderr without forwarding possibly sensitive provider output.
      child.stderr.resume();
      child.on('error', (error) => {
        failure = error;
      });
      child.on('close', (code, signal) => {
        if (failure != null) return reject(failure);
        if (code === 21) return reject(new Error('Selected artifact is not available locally'));
        if (code === 22) return reject(new Error('Nix source or artifact selection failed'));
        if (code === 23) {
          return reject(new Error('Offline flake discovery is unavailable without an already-selected artifact'));
        }
        if (code === 24) {
          return reject(new Error('Flake npm producer has no output for the current system'));
        }
        if (code === 25) {
          return reject(new Error('A locked flake producer has an incompatible npm artifact; migrate its revision'));
        }
        if (code !== 0) {
          return reject(new Error(`Experimental artifact provider failed (${signal || `status ${code}`})`));
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new Error('Experimental artifact provider returned invalid JSON'));
        }
      });
    });
  }

  return { lookup };
}

module.exports = { createProvider };

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const npmRoot = process.env.NNPM_EXPERIMENTAL_NPM_ROOT;
const shell = process.env.NNPM_PRODUCER_SHEBANG_SHELL;
if (!npmRoot || !path.isAbsolute(npmRoot) || !shell || !path.isAbsolute(shell)) {
  throw new Error('Producer shebang patching requires an absolute npm root and shell');
}
if (require(path.join(npmRoot, 'package.json')).version !== '11.19.0') {
  throw new Error('Producer shebang patching supports only the tested npm version');
}

const Arborist = require(path.join(npmRoot, 'node_modules', '@npmcli', 'arborist'));
const build = Symbol.for('build');
const originalBuild = Arborist.prototype[build];
if (typeof originalBuild !== 'function') {
  throw new Error('Unsupported npm dependency lifecycle boundary');
}

function patchShebangs(directory) {
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ['-c', 'patchShebangs --build "$1"', 'nnpm-shebangs', directory], {
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Producer shebang patching failed (${signal || `status ${code}`})`));
    });
  });
}

Arborist.prototype[build] = async function (...args) {
  if (typeof this.path !== 'string' || !path.isAbsolute(this.path)) {
    throw new Error('Producer install requires an absolute npm project path');
  }
  const modules = path.join(this.path, 'node_modules');
  if (fs.existsSync(modules)) await patchShebangs(modules);
  return originalBuild.apply(this, args);
};

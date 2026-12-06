'use strict';

// Let npm parse its own command and aliases before loading the install hook.
const path = require('node:path');

const npmRoot = process.env.NNPM_EXPERIMENTAL_NPM_ROOT;
if (!npmRoot || !path.isAbsolute(npmRoot)) {
  throw new Error('Experimental npm dispatcher requires an absolute npm root');
}

const Npm = require(path.join(npmRoot, 'lib', 'npm.js'));
const { deref } = require(path.join(npmRoot, 'lib', 'utils', 'cmd-list.js'));
const originalExec = Npm.prototype.exec;
if (typeof originalExec !== 'function' || typeof deref !== 'function') {
  throw new Error('Unsupported npm command dispatcher internals');
}

const installCommands = new Set([
  'install', 'ci', 'update', 'uninstall', 'dedupe', 'prune', 'link',
  'install-test', 'install-ci-test',
]);
let loaded = false;

Npm.prototype.exec = function (command, args) {
  const name = deref(command);
  const modifiesTree = installCommands.has(name) ||
    (name === 'audit' && (args ?? this.argv)?.[0] === 'fix');
  if (modifiesTree && !loaded && !this.config.get('usage')) {
    if (this.config.get('offline')) {
      process.env.NNPM_EXPERIMENTAL_NIX_ONLINE = '0';
    } else if (process.env.NNPM_EXPERIMENTAL_NIX_ONLINE == null) {
      process.env.NNPM_EXPERIMENTAL_NIX_ONLINE = '1';
    }
    if (this.config.get('dry-run')) {
      process.env.NNPM_EXPERIMENTAL_NO_BUILD = '1';
    } else if (process.env.NNPM_EXPERIMENTAL_ALLOW_BUILDS == null) {
      process.env.NNPM_EXPERIMENTAL_ALLOW_BUILDS = '1';
    }
    require('./experimental-handoff.cjs');
    if (process.env.NNPM_PRODUCER_SHEBANG_SHELL) {
      require('../producer/shebangs.cjs');
    }
    loaded = true;
  }
  return originalExec.call(this, command, args);
};

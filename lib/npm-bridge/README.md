# npm bridge

The bridge connects ordinary npm workflows to npm archives produced by Nix
flakes. The npm manifest specifies dependency ranges and the npm lockfile
selects exact versions and Git revisions. The bridge does not rewrite either
file to install a flake-produced archive.

## Library producer

A library with a build script and `dist` output can use the shared constructor:

```nix
npmLibrary = nixpkgs-matrixai.lib.npmBridge.producer.libraryFromRoot {
  inherit pkgs nodejs;
  gitignore = nixpkgs-matrixai.lib.gitignore;
  root = ./.;
  self = inputs.self;
};
```

Export `npmLibrary.npmPackage.out` as `packages.<system>.npm-package`. The
archive includes the unchanged package manifest and a schema-2 descriptor with
the source revision and hash. `npmLibrary.npmBuild` is the separate build
output; `installedDependencies` and `setupDependencies` provide the full tree
for checks.

Set `buildExcludeDevDependencies` only for development dependencies not needed
to build the package. The build then uses a reduced lock projection, validated
against npm during the build. Development installs and checks retain the full
lock, and the published manifest remains unchanged. This projection traverses
the lock in Nix; it does not use import-from-derivation.

By default, producer dependency installation uses a temporary manifest without
root scripts, so changes to application source do not force dependency
reinstallation. Dependency installation scripts still run. A custom
`dependencySrc` retains the root lifecycle scripts and their required files.

For other project shapes, `projectFromRoot` provides the installed dependency
tree, setup code, npm launcher, and a `buildNpmPackage` adapter. The adapter
reuses the installed tree and standard build and install hooks rather than
running a second dependency install.

## Development installation

Put `npmLibrary.npm` ahead of ordinary npm in the development shell. Run normal
npm commands to install or update dependencies; entering the shell does not
itself install them. npm resolves Git tags and semver ranges. For a selected
plain Git SSH revision, the launcher discovers a compatible flake artifact and
realizes it on demand. An ordinary Git source falls back to npm after successful
discovery. The archive receives normal npm distribution install lifecycle
behavior, not Git source preparation.

The launcher uses npm 11.19.0 and pacote 21.5.1 internals. A producer must expose
its schema-2 archive for the current system, and a newly committed revision must
be reachable through its Git remote before other machines can select it.
Existing schema-1 producer revisions are not compatible.

## Current limits

- Hermetic producer inputs support integrity-locked registry archives, exact Git
  SSH flake artifacts, and ordinary Git SSH sources. Git sources that need
  preparation require a committed, matching version-3 npm lockfile and a
  supported locked preparation closure. Git workspaces, preparation cycles,
  local dependencies, and bundled Git sources are not supported there.
- Exact managed Git overrides and accept alternatives are not supported by the
  launcher. Git range overrides are not subject to that specific restriction.
- Offline discovery fails without a previously selected artifact. This does not
  constrain npm or package lifecycle scripts from accessing the network.
- Lockfile-only installation may realize an archive to inspect its manifest.
  A dry run does not realize an absent archive.
- The launcher serializes provider lookups within one npm process. Nix daemon
  builds are on demand, and job and core settings do not impose a memory limit.
- A caller-supplied artifact map is not proof that an archive was produced from
  a particular source revision.

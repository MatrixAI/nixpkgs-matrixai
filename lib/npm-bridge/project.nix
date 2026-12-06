{
  pkgs,
  nodejs,
  root,
  src,
  dependencySrc ? null,
  dependencyManifest ? null,
  dependencyLock ? null,
  dependencyInstallOverrides ? (_previous: { }),
  system ? pkgs.stdenv.hostPlatform.system,
}:
let
  packageFile = root + /package.json;
  packageLockFile = root + /package-lock.json;
  package = builtins.fromJSON (builtins.readFile packageFile);
  packageLock = builtins.fromJSON (builtins.readFile packageLockFile);
  selectedManifest = if dependencyManifest == null then package else dependencyManifest;
  selectedLock = if dependencyLock == null then packageLock else dependencyLock;
  dependencyPackageFile =
    if dependencySrc == null then
      builtins.toFile "nnpm-dependency-package.json" (
        builtins.toJSON (builtins.removeAttrs selectedManifest [ "scripts" ])
      )
    else
      packageFile;
  dependencyLockFile =
    if dependencySrc == null then
      builtins.toFile "nnpm-dependency-package-lock.json" (builtins.toJSON selectedLock)
    else
      packageLockFile;
  dependencySource =
    if dependencySrc != null then
      dependencySrc
    else
      pkgs.runCommand "nnpm-dependency-source" { } ''
        mkdir -p "$out"
        cp ${dependencyPackageFile} "$out/package.json"
        cp ${dependencyLockFile} "$out/package-lock.json"
      '';
  inputs = import ./producer/inputs.nix {
    inherit pkgs nodejs system;
    packageLock = selectedLock;
  };
  installedDependencies =
    (import ./producer/install-locked.nix {
      inherit pkgs nodejs inputs;
      packageFile = dependencyPackageFile;
      packageLockFile = dependencyLockFile;
      src = dependencySource;
    }).overrideAttrs
      dependencyInstallOverrides;
  setupDependencies = ''
    mkdir node_modules
    find ${installedDependencies}/node_modules -mindepth 1 -maxdepth 1 \
      -exec ln -s -t node_modules {} +
    export PATH="$PWD/node_modules/.bin:$PATH"
  '';
  buildNpmPackage = import ./producer/build-npm-package.nix {
    inherit
      pkgs
      nodejs
      packageFile
      packageLockFile
      inputs
      installedDependencies
      ;
  };
in
assert
  dependencySrc == null
  || (dependencyManifest == null && dependencyLock == null)
  || throw "nnpm: custom dependency sources cannot use projected manifests";
{
  inherit
    src
    installedDependencies
    setupDependencies
    buildNpmPackage
    ;
  npm = pkgs.nnpm;
}

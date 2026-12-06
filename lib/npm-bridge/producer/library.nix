{
  pkgs,
  nodejs,
  gitignore,
  root,
  self,
  src ? gitignore.gitignoreSource root,
  dependencySrc ? null,
  buildSrc ? src,
  dependencyInstallOverrides ? (_previous: { }),
  buildExcludeDevDependencies ? [ ],
  system ? pkgs.stdenv.hostPlatform.system,
}:
let
  packageFile = root + /package.json;
  packageLockFile = root + /package-lock.json;
  package = builtins.fromJSON (builtins.readFile packageFile);
  project = import ../project.nix {
    inherit
      pkgs
      nodejs
      root
      src
      dependencySrc
      dependencyInstallOverrides
      system
      ;
  };
  buildProjection = import ./build-projection.nix {
    lib = pkgs.lib;
    inherit package;
    packageLock = builtins.fromJSON (builtins.readFile packageLockFile);
    excludeDevDependencies = buildExcludeDevDependencies;
  };
  buildProjectionValidation = pkgs.runCommand "nnpm-build-projection-validation" { } ''
    ${nodejs}/bin/node ${../../../pkgs/top-level/nnpm/src/producer/project-lock.mjs} \
      ${nodejs}/lib/node_modules/npm/bin/npm-cli.js \
      ${
        builtins.toFile "nnpm-original-package.json" (
          builtins.toJSON (builtins.removeAttrs package [ "scripts" ])
        )
      } \
      ${builtins.toFile "nnpm-original-package-lock.json" (builtins.readFile packageLockFile)} \
      ${
        builtins.toFile "nnpm-projected-package.json" (
          builtins.toJSON (builtins.removeAttrs buildProjection.package [ "scripts" ])
        )
      } \
      ${builtins.toFile "nnpm-projected-package-lock.json" (builtins.toJSON buildProjection.packageLock)} \
      ${pkgs.lib.escapeShellArgs buildExcludeDevDependencies}
    touch "$out"
  '';
  buildProject =
    if buildExcludeDevDependencies == [ ] then
      project
    else
      import ../project.nix {
        inherit
          pkgs
          nodejs
          root
          src
          system
          dependencyInstallOverrides
          ;
        dependencyManifest = buildProjection.package;
        dependencyLock = buildProjection.packageLock;
      };
  npmBuild = import ./compile.nix {
    inherit pkgs nodejs;
    src = buildSrc;
    setupDependencies =
      pkgs.lib.optionalString (buildExcludeDevDependencies != [ ]) ''
        test -f ${buildProjectionValidation}
      ''
      + buildProject.setupDependencies;
  };
  source = {
    rev = if self ? dirtyRev then null else self.rev or null;
    dirtyRev = self.dirtyRev or null;
    narHash = self.narHash or null;
    dirty =
      if self ? dirtyRev then
        true
      else if self ? rev then
        false
      else
        null;
  };
  npmPackage = import ./archive.nix {
    inherit
      pkgs
      nodejs
      src
      package
      packageFile
      packageLockFile
      npmBuild
      source
      ;
    installedDependencies = buildProject.installedDependencies;
  };
in
project // { inherit npmBuild npmPackage; }

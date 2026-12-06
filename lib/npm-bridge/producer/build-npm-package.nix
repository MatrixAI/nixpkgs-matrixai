{
  pkgs,
  nodejs,
  packageFile,
  packageLockFile,
  inputs,
  installedDependencies,
}:
let
  runtime = import ./runtime.nix { inherit pkgs nodejs inputs; };
  npmConfigHook = pkgs.makeSetupHook { name = "nnpm-config-hook"; } (
    pkgs.writeText "nnpm-config-hook.sh" ''
      nnpmConfigHook() {
        runHook preNnpmConfig
        cmp package.json ${packageFile}
        cmp package-lock.json ${packageLockFile}
        if [ -e node_modules ] || [ -L node_modules ]; then
          echo "nnpm: node_modules already exists before dependency setup" >&2
          return 1
        fi
        cp -R ${installedDependencies}/node_modules node_modules
        chmod -R u+w node_modules
        ${runtime.configure}
        ${runtime.prepare}
        runHook postNnpmConfig
      }
      postPatchHooks+=(nnpmConfigHook)
    ''
  );
in
args:
assert
  !(args ? npmDeps || args ? npmDepsHash || args ? npmConfigHook)
  || throw "nnpm buildNpmPackage owns npmDeps and npmConfigHook";
assert
  (args.npmRoot or null) == null && (args.npmWorkspace or null) == null
  || throw "nnpm buildNpmPackage does not yet support workspace roots";
assert
  !(args ? nodejs)
  || args.nodejs.outPath == nodejs.outPath
  || throw "nnpm buildNpmPackage requires the producer's Node.js package";
pkgs.buildNpmPackage (
  args
  // {
    inherit nodejs npmConfigHook;
    npmDeps = installedDependencies;
  }
)

{
  pkgs,
  nodejs,
  src,
  package,
  packageFile,
  packageLockFile,
  npmBuild,
  installedDependencies,
  source,
}:
let
  pname = builtins.replaceStrings [ "@" "/" ] [ "" "-" ] package.name;
  needsBundledDependencies = builtins.any (bundled: bundled != false && bundled != [ ]) [
    (package.bundleDependencies or [ ])
    (package.bundledDependencies or [ ])
  ];
in
pkgs.stdenvNoCC.mkDerivation {
  inherit pname src;
  version = package.version;
  name = "${pname}-${package.version}.tgz";
  outputs = [
    "out"
    "unpacked"
  ];
  nativeBuildInputs = [ nodejs ];
  dontBuild = true;
  dontFixup = true;
  installPhase = ''
    runHook preInstall
    cmp package.json ${packageFile}
    cmp package-lock.json ${packageLockFile}
    cp -R ${npmBuild}/dist dist
    ${pkgs.lib.optionalString needsBundledDependencies ''
      cp -LR ${installedDependencies}/node_modules node_modules
    ''}
    mkdir -p "$TMPDIR/npm-pack" "$unpacked"
    npm_config_cache="$TMPDIR/npm-pack-cache" \
      npm pack --offline --ignore-scripts --pack-destination "$TMPDIR/npm-pack"
    archives=("$TMPDIR/npm-pack"/*.tgz)
    test "''${#archives[@]}" -eq 1
    mv "''${archives[0]}" "$out"
    tar -xzf "$out" -C "$unpacked" --strip-components=1
    cmp "$unpacked/package.json" ${packageFile}
    runHook postInstall
  '';
  passthru = {
    npmPackage = {
      schemaVersion = 2;
      format = "npm-tgz";
      inherit (package) name version;
      dependencies = package.dependencies or { };
      peerDependencies = package.peerDependencies or { };
      peerDependenciesMeta = package.peerDependenciesMeta or { };
      optionalDependencies = package.optionalDependencies or { };
      engines = package.engines or { };
      bin = package.bin or { };
      inherit source;
    };
    npmDistribution = {
      schemaVersion = 2;
      archiveOutput = "npm-package";
    };
  };
  meta = {
    description = package.description;
    license =
      if package.license == "UNLICENSED" then
        pkgs.lib.licenses.unfree
      else
        pkgs.lib.meta.getLicenseFromSpdxId package.license;
    outputsToInstall = [ "out" ];
  };
}

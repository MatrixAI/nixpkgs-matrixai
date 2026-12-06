{
  pkgs,
  nodejs,
  src,
  packageFile,
  packageLockFile,
  inputs,
}:
let
  runtime = import ./runtime.nix { inherit pkgs nodejs inputs; };
in
assert
  nodejs.outPath == pkgs.nodejs_24.outPath
  || throw "nnpm producer requires the same Node.js package as the npm handoff";
pkgs.stdenv.mkDerivation {
  pname = "nnpm-producer-dependencies";
  version = "0";
  inherit src;
  nativeBuildInputs = [
    nodejs
    pkgs.python3
  ];
  dontBuild = true;
  dontFixup = true;
  installPhase = ''
    runHook preInstall
    ${runtime.configure}
    patchShebangs --build .
    ${runtime.prepare}
    npm ci --offline --no-audit --no-fund
    cmp package.json ${packageFile}
    cmp package-lock.json ${packageLockFile}
    mkdir -p node_modules
    mkdir -p "$out"
    mv node_modules "$out/node_modules"
    runHook postInstall
  '';
}

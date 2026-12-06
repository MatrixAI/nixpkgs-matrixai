{
  lib,
  makeWrapper,
  nix,
  nodejs_24,
  stdenvNoCC,
}:

stdenvNoCC.mkDerivation {
  pname = "nnpm";
  version = "0.0.0";
  src = ./.;

  nativeBuildInputs = [ makeWrapper ];
  dontBuild = true;

  installPhase = ''
    runHook preInstall
    mkdir -p "$out/bin" "$out/lib/nnpm" "$out/libexec"
    cp -R src "$out/lib/nnpm/src"
    makeWrapper "${nodejs_24}/bin/node" "$out/libexec/nnpm-nix-provider" \
      --add-flags "--max-old-space-size=128" \
      --add-flags "$out/lib/nnpm/src/nix/provider.mjs" \
      --set NNPM_NIX_SYSTEM "${stdenvNoCC.hostPlatform.system}" \
      --prefix PATH : "${lib.makeBinPath [ nix ]}"
    makeWrapper "${nodejs_24}/bin/node" "$out/bin/npm" \
      --add-flags "--require=$out/lib/nnpm/src/npm/experimental-dispatch.cjs" \
      --add-flags "${nodejs_24}/lib/node_modules/npm/bin/npm-cli.js" \
      --set NNPM_EXPERIMENTAL_NPM_ROOT "${nodejs_24}/lib/node_modules/npm" \
      --set NNPM_EXPERIMENTAL_PROVIDER "$out/libexec/nnpm-nix-provider" \
      --set NNPM_EXPERIMENTAL_UNVERIFIED 1 \
      --set NNPM_EXPERIMENTAL_DISCOVER_GIT_SSH 1
    runHook postInstall
  '';

  meta = {
    description = "npm launcher for Nix flake package artifacts";
    license = lib.licenses.asl20;
    mainProgram = "npm";
    platforms = nodejs_24.meta.platforms or lib.platforms.all;
  };
}

{
  pkgs,
  nodejs,
  inputs,
}:
let
  src = ../../../pkgs/top-level/nnpm/src;
  bridgeRoot = pkgs.lib.fileset.toSource {
    root = src;
    fileset = pkgs.lib.fileset.unions [
      (src + /artifact/index.mjs)
      (src + /files/index.mjs)
      (src + /lockfile/index.mjs)
      (src + /npm/experimental-dispatch.cjs)
      (src + /npm/experimental-handoff.cjs)
      (src + /npm/experimental-provider.cjs)
      (src + /producer/prepare.mjs)
      (src + /producer/shebangs.cjs)
    ];
  };
  npmRoot = "${nodejs}/lib/node_modules/npm";
  sandboxNpm = pkgs.writeShellScriptBin "npm" ''
    exec ${nodejs}/bin/node --require=${bridgeRoot}/npm/experimental-dispatch.cjs \
      ${npmRoot}/bin/npm-cli.js "$@"
  '';
in
{
  configure = ''
    export HOME="$TMPDIR/home"
    export npm_config_cache="$TMPDIR/npm-cache"
    export npm_config_nodedir="${nodejs}"
    export npm_config_offline=true
    export NNPM_EXPERIMENTAL_NPM_ROOT="${npmRoot}"
    export NNPM_EXPERIMENTAL_ARTIFACT_MAP="$TMPDIR/nnpm-artifacts.json"
    export NNPM_EXPERIMENTAL_UNVERIFIED=1
    export NNPM_EXPERIMENTAL_DISCOVER_GIT_SSH=0
    export NNPM_EXPERIMENTAL_NO_BUILD=1
    export NNPM_PRODUCER_SHEBANG_SHELL="${pkgs.runtimeShell}"
    unset NNPM_EXPERIMENTAL_PROVIDER
    export PATH="${sandboxNpm}/bin:$PATH"
    export -f patchShebangs isScript
    mkdir -p "$HOME"
  '';
  prepare = ''
    ${nodejs}/bin/node ${bridgeRoot}/producer/prepare.mjs \
      ${inputs} "$npm_config_cache" "$NNPM_EXPERIMENTAL_ARTIFACT_MAP" "${npmRoot}"
  '';
}

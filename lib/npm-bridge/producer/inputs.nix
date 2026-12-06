{
  pkgs,
  nodejs ? pkgs.nodejs_24,
  system,
  packageLock,
  fetchTree ? builtins.fetchTree,
  readDir ? builtins.readDir,
  getFlake ? builtins.getFlake,
}:
let
  discover = import ../../../pkgs/top-level/nnpm/src/nix/discover.nix;
  locations = builtins.filter (location: location != "") (builtins.attrNames packageLock.packages);
  parseGit =
    resolved:
    if builtins.isString resolved then
      builtins.match "(git[+]ssh://[^?#]+)#([0-9a-f]{40}|[0-9a-f]{64})" resolved
    else
      null;
  gitLocations = builtins.filter (
    location: parseGit (packageLock.packages.${location}.resolved or null) != null
  ) locations;
  staticGitSelection =
    source: revision:
    let
      tree = fetchTree {
        type = "git";
        url = builtins.substring 4 (builtins.stringLength source - 4) source;
        rev = revision;
        allRefs = true;
      };
      package = builtins.fromJSON (builtins.readFile "${tree.outPath}/package.json");
      scripts = package.scripts or { };
      preparationScripts = [
        "postinstall"
        "build"
        "preinstall"
        "install"
        "prepack"
        "prepare"
      ];
      requiresPreparation =
        builtins.hasAttr "workspaces" package
        || builtins.any (
          script: builtins.hasAttr script scripts && scripts.${script} != ""
        ) preparationScripts;
      hasBundledDependencies = builtins.any (value: value != false && value != [ ]) [
        (package.bundleDependencies or [ ])
        (package.bundledDependencies or [ ])
      ];
      archive = pkgs.runCommand "nnpm-static-git-package.tgz" { nativeBuildInputs = [ nodejs ]; } ''
        mkdir source pack
        cp -R ${tree.outPath}/. source/
        chmod -R u+w source
        cd source
        export HOME="$TMPDIR/home"
        export npm_config_cache="$TMPDIR/npm-cache"
        mkdir -p "$HOME"
        npm pack --offline --ignore-scripts --pack-destination ../pack
        archives=(../pack/*.tgz)
        test "''${#archives[@]}" -eq 1
        mv "''${archives[0]}" "$out"
      '';
    in
    assert (tree.rev or null) == revision || throw "${source}: fetched Git revision differs from lock";
    assert
      !requiresPreparation
      || throw "${source}#${revision}: Git source requires a reproducible preparation dependency closure";
    assert
      !hasBundledDependencies || throw "${source}#${revision}: bundled Git sources are unsupported";
    {
      artifact = archive;
      descriptor = {
        inherit (package) name version;
        dependencies = package.dependencies or { };
        optionalDependencies = package.optionalDependencies or { };
        peerDependencies = package.peerDependencies or { };
        peerDependenciesMeta = package.peerDependenciesMeta or { };
        engines = package.engines or { };
        bin = package.bin or { };
      };
    };
  gitSelections = builtins.listToAttrs (
    map (
      location:
      let
        resolved = packageLock.packages.${location}.resolved;
        git = parseGit resolved;
        source = builtins.elemAt git 0;
        revision = builtins.elemAt git 1;
        result = discover {
          inherit
            source
            revision
            system
            fetchTree
            readDir
            getFlake
            ;
        };
        selection =
          if result.kind == "flake" then
            result.selection
          else if result.kind == "npm" then
            staticGitSelection source revision
          else
            throw "${resolved}: producer artifact is unavailable for ${system}";
      in
      {
        name = resolved;
        value = {
          kind = "artifact";
          inherit source revision;
          archive = toString selection.artifact;
          inherit (selection) descriptor;
        };
      }
    ) gitLocations
  );
  classify =
    location:
    let
      entry = packageLock.packages.${location};
      resolved = entry.resolved or null;
      integrity = entry.integrity or null;
      git = parseGit resolved;
      registry = builtins.isString resolved && builtins.match "https?://[^[:space:]]+" resolved != null;
      validIntegrity =
        builtins.isString integrity
        && builtins.match "(sha1|sha256|sha512)-[A-Za-z0-9+/]+={0,2}" integrity != null;
    in
    if git != null then
      let
        selection = gitSelections.${resolved};
      in
      assert
        (entry.version or null) == selection.descriptor.version
        || throw "${location}: locked version differs from producer artifact";
      selection
    else if registry && validIntegrity then
      {
        kind = "registry";
        inherit integrity;
        archive = toString (
          pkgs.fetchurl {
            url = resolved;
            hash = integrity;
          }
        );
      }
    else
      throw "${location}: unsupported locked producer input; require a registry archive with integrity or an exact Git SSH flake";
  entries = map classify locations;
  registryEntries = builtins.listToAttrs (
    map (entry: {
      name = entry.integrity;
      value = builtins.removeAttrs entry [ "kind" ];
    }) (builtins.filter (entry: entry.kind == "registry") entries)
  );
  artifactEntries = builtins.listToAttrs (
    map (entry: {
      name = "${entry.source}#${entry.revision}";
      value = builtins.removeAttrs entry [ "kind" ];
    }) (builtins.filter (entry: entry.kind == "artifact") entries)
  );
in
assert packageLock.lockfileVersion == 3 || throw "nnpm producer requires an npm version 3 lockfile";
pkgs.writeText "nnpm-producer-inputs.json" (
  builtins.toJSON {
    version = 1;
    registry = builtins.attrValues registryEntries;
    artifacts = builtins.attrValues artifactEntries;
  }
)

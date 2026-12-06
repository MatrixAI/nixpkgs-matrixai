{
  source,
  revision,
  system,
  output ? "npm-package",
  fetchTree ? builtins.fetchTree,
  readDir ? builtins.readDir,
  getFlake ? builtins.getFlake,
}:
let
  remote = builtins.match "git[+]ssh://([^/?#[:space:]]+)(/[^?#[:space:]]+)" source;
  validRevision = builtins.match "([0-9a-f]{40}|[0-9a-f]{64})" revision != null;
  validAttribute = value: builtins.match "[A-Za-z0-9_+-][A-Za-z0-9._+-]*" value != null;
  tree = fetchTree {
    type = "git";
    url = builtins.substring 4 (builtins.stringLength source - 4) source;
    rev = revision;
    allRefs = true;
  };
in
assert remote != null || throw "expected a plain Git SSH source URL";
assert validRevision || throw "expected an exact Git revision";
assert validAttribute system && validAttribute output || throw "invalid system or package output";
assert (tree.rev or null) == revision || throw "fetched source revision differs from selected Git revision";
# Inspect the directory entry, so a broken flake symlink cannot look absent.
if !(builtins.hasAttr "flake.nix" (readDir tree.outPath)) then
  { kind = "npm"; }
else
  let
    flakeRef = "${source}?rev=${revision}&allRefs=1";
    flake = getFlake flakeRef;
    packages = flake.packages or { };
    hasOutput = packageSystem:
      let
        systemPackages = packages.${packageSystem};
      in
      assert builtins.isAttrs systemPackages || throw "invalid flake packages for system";
      builtins.hasAttr output systemPackages;
    supported = builtins.hasAttr system packages && hasOutput system;
    otherSystems = builtins.filter (packageSystem: packageSystem != system) (builtins.attrNames packages);
    selection = import ./select.nix {
      inherit source revision system output;
      getFlake = _: flake;
    };
  in
  assert (flake.rev or null) == revision || throw "flake revision differs from selected Git revision";
  assert
    (tree.narHash or null) != null && tree.narHash == (flake.narHash or null)
    || throw "discovered source hash differs from flake source hash";
  assert builtins.isAttrs packages || throw "invalid flake packages output";
  if supported then
    {
      kind = "flake";
      inherit selection;
    }
  else if builtins.any hasOutput otherSystems then
    { kind = "unsupported"; }
  else
    { kind = "npm"; }

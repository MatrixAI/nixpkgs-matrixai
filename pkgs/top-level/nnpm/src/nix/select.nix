{
  source,
  revision,
  system,
  output ? "npm-package",
  getFlake ? builtins.getFlake,
}:
let
  remote = builtins.match "git[+](ssh|https)://([^/?#[:space:]]+)(/[^?#[:space:]]+)" source;
  authority = if remote == null then "" else builtins.elemAt remote 1;
  transport = if remote == null then "" else builtins.elemAt remote 0;
  validAuthority = builtins.match "([A-Za-z0-9._-]+@)?[A-Za-z0-9.-]+(:[0-9]+)?" authority != null;
  validSource =
    remote != null
    && validAuthority
    && (transport != "https" || builtins.match ".*@.*" authority == null);
  validRevision = builtins.match "([0-9a-f]{40}|[0-9a-f]{64})" revision != null;
  validAttribute = value: builtins.match "[A-Za-z0-9_+-][A-Za-z0-9._+-]*" value != null;
  flakeRef = "${source}?rev=${revision}&allRefs=1";
  flake = getFlake flakeRef;
  artifact = flake.packages.${system}.${output};
  descriptor = artifact.npmPackage or (throw "selected flake output has no npmPackage descriptor");
  declaredSource = descriptor.source or { };
in
assert validSource || throw "expected a plain Git SSH or HTTPS source URL";
assert validRevision || throw "expected an exact Git revision";
assert validAttribute system && validAttribute output || throw "invalid system or package output";
assert (flake.rev or null) == revision || throw "flake revision differs from selected Git revision";
assert (declaredSource.rev or null) == revision || throw "artifact descriptor revision differs from selected Git revision";
assert (declaredSource.dirty or null) == false || throw "artifact descriptor must identify a clean source";
assert
  (declaredSource.narHash or null) != null
  && (declaredSource.narHash or null) == (flake.narHash or null)
  || throw "artifact descriptor source hash differs from flake source hash";
assert (descriptor.schemaVersion or null) == 2 && (descriptor.format or null) == "npm-tgz"
  || throw "unsupported npm artifact descriptor";
assert builtins.isString (descriptor.name or null) && descriptor.name != ""
  || throw "artifact descriptor must have a package name";
assert builtins.isString (descriptor.version or null) && descriptor.version != ""
  || throw "artifact descriptor must have a package version";
{
  inherit artifact descriptor flakeRef;
  source = {
    url = source;
    rev = revision;
    inherit (flake) narHash;
  };
}

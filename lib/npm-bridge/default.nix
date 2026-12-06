{ }:
{
  projectFromRoot = import ./project.nix;
  producer = {
    libraryFromRoot = import ./producer/library.nix;
    buildNpmPackage = import ./producer/build-npm-package.nix;
    inputs = import ./producer/inputs.nix;
    installLocked = import ./producer/install-locked.nix;
    compile = import ./producer/compile.nix;
    archive = import ./producer/archive.nix;
  };
}

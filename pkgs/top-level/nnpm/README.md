# npm flake handoff

This package provides an npm launcher, not a replacement package manager. Put its
`bin` directory ahead of the Node.js npm executable to use it. npm continues to
resolve dependencies, select Git revisions, maintain the lockfile, and run
normal installation scripts.

For a Git SSH dependency, the launcher checks the selected revision for a flake
exporting `packages.<system>.npm-package` with a schema-2 `npmPackage`
descriptor. It supplies the resulting npm archive while retaining the Git
identity in the lockfile. Git sources without a flake archive use npm's ordinary
Git handling after discovery. Registry dependencies continue through npm.

This integration uses private npm internals and currently requires npm 11.19.0
and pacote 21.5.1. It does not support every npm operation or lockfile shape.
Existing producers with schema-1 descriptors must migrate before they can be
selected. Offline discovery fails unless an artifact was already selected; it
does not guarantee offline behavior of npm or package scripts.

Archive realization uses the Nix daemon on demand and serializes discovery
within one npm process. Job and core settings are not a daemon memory limit.
A lockfile-only install may realize an archive to inspect its manifest; a dry run
does not realize an absent archive. Caller-supplied artifact maps are not proof
of source provenance.

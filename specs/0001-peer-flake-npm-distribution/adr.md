---
title: 'Peer-to-peer flake distribution for npm packages'
description: 'Propose a Nix-aware npm workflow with one authoritative dependency graph and lightweight development shells.'
type: adr
category: architecture
tags:
  - nix
  - npm
  - dependency-management
  - peer-to-peer
status: proposed
created: 2026-12-04
updated: 2026-12-04
author: 'Matrix AI'
project: 'nixpkgs-matrixai'
technologies:
  - Nix
  - npm
  - Git
audience:
  - developers
related: []
---

# ADR-0001: Peer-to-peer flake distribution for npm packages

## Status

Proposed. This record describes a candidate architecture and its unresolved
feasibility gates. It does not establish that the proposed npm projection is
supported, that the current implementation conforms, or that a memory exhaustion
incident has been diagnosed or fixed.

The working name `nnpm` denotes an internal npm and Nix integration, not a new
package manager or an interface that developers are expected to learn. An
experimental offline diagnostic slice exists, but it is not evidence that the
integration feasibility gates are resolved. The requirement IDs retain their
original `NIXNPM` namespace.

## Context

### Background and Problem Statement

Matrix AI packages are developed as Git repositories and can expose built npm
tarballs as flake outputs. Consumers also use ordinary upstream npm packages and
may use unrelated Git dependencies. Matrix AI package distribution must not
depend on a hosted registry or a persistent local registry service. A Git peer
or an available mirror supplies pinned source; a flake supplies the package
build. npm must receive an actual built npm package artifact.

The wider strategy is to bridge into existing centralized ecosystems while
retaining a path to invert that dependency: peer-owned distribution should
eventually be sufficient without requiring a centralized npm registry or a
specific Git host. npm commands and package semantics remain the familiar
development interface; the goal is not to replace the npm CLI, resolver,
installer, or archive format. Upstream registry access remains an option while
peer-available inputs are adopted.

The existing bridge uses the npm lock to select Git revisions, evaluates the
selected producer flakes, validates their descriptors, and substitutes prepared
archives. Its development wrapper temporarily changes project manifests and
locks before invoking npm, then restores their canonical Git identities. The
installed npm metadata can retain archive identities while the restored project
expects Git identities. This produces a mismatch in ordinary npm diagnostics;
changing or deleting metadata merely to hide that mismatch is not an acceptable
repair.

The source selector is defined in [the bridge entrypoint](../../lib/npm-bridge/default.nix),
and the current wrapper plan references selected archive derivations in
[the install constructor](../../lib/npm-bridge/consumer/install.nix). Producer
composition derives separate development and build inputs in
[the library constructor](../../lib/npm-bridge/producer/library.nix). These
links describe the local source snapshot, not necessarily the bridge revision
pinned by a particular downstream consumer.

### Current Limitations

- A shell that contains the planned wrapper can depend on selected archive
  derivations. Producer evaluation or realization may therefore be pulled into
  shell setup even when the developer has not requested an installation.
- Changes to watched manifests can refresh a shell. The wrapper's temporary
  writes can be observed by unrelated editors or watchers, even when its own
  cleanup restores file timestamps.
- Producer build requirements, runtime dependencies, and development
  dependencies are different graphs. Full development graphs can contain
  cross-package cycles or older nested versions. Excluding a development-only
  package is safe only when the producer's actual build does not need it.
- The current producer archive preserves its source manifest, including private
  Git dependency declarations, as shown by
  [the package constructor](../../lib/npm-bridge/producer/package.nix). A root
  tarball reference alone therefore does not solve transitive npm resolution.
- A reported memory exhaustion incident is not attributed to a measured
  process or phase. Evaluation, store realization, build processes, npm,
  editor processes, and concurrent reloads remain possible contributors.
  Disk consumption is a separate concern. No incident reproduction or memory
  measurement was performed for this record.

## Decision Drivers

### Primary Decision Drivers

1. **One resolved graph:** Dependency selection must have one authority per
   consuming project, rather than independently resolved npm and Nix graphs.
2. **Honest artifacts:** npm must observe built npm artifacts and their true
   integrity, while source provenance remains recoverable.
3. **Decentralized private distribution:** Git peers and flakes must suffice
   for private sources without a hosted registry or persistent registry daemon.
4. **Usable downstream workflow:** Ordinary upstream npm packages and downstream
   dependency operations must continue to work within a defined integration
   boundary.
5. **Lightweight activation:** Entering or refreshing a shell must not prepare
   the private package graph or mutate dependency files.
6. **Bridge and invert:** Centralized compatibility must not become a mandatory
   long-term authority for package identity or peer-owned distribution.
7. **Familiar interface:** Developers should use ordinary npm workflows without
   learning a separate package manager.

### Secondary Decision Drivers

1. **Recoverability:** Interruptions and concurrent edits must not silently
   destroy manifests, locks, provenance, or retained recovery copies.
2. **Bounded work:** Graph discovery, evaluation, archive building, and
   installation must have explicit ownership and resource controls.
3. **Reproducibility:** Exact sources, build inputs, output identity, system
   variants, and artifact bytes must be distinguishable and reviewable.
4. **Ecosystem compatibility:** Deduplication, nested versions, peer and
   optional dependencies, and native packages must not be silently flattened
   or misrepresented.

## Considered Options

### Option 1: Continue transparent install-time substitution

**Description**: Preserve Git-oriented canonical npm metadata and temporarily
substitute archive references around npm operations.

**Technical Characteristics**:

- The bridge translates Git identities and archive identities during an
  operation, then restores the canonical files.
- npm is invoked through a wrapper and diagnostics need special handling when
  the installed metadata and restored declarations disagree.

**Advantages**:

- Existing manifest and source-lock conventions require less migration.

**Disadvantages**:

- Temporary mutations, recovery handling, watcher interaction, and diagnostic
  normalization expand the integration surface.
- Shell setup can be coupled to the prepared producer closure.

**Risk Assessment**:

- **Technical Risk**: High. Multiple identities and observable temporary files
  complicate correctness and interruption recovery.
- **Ecosystem Risk**: High. Ordinary npm commands can observe a different graph
  from the bridge-managed view.

### Option 2: Nix-aware authoritative graph with npm projection

**Description**: A Nix-aware frontend owns one complete selected consumer graph,
including private source-to-artifact provenance. It prepares local npm tarballs
and produces an npm-compatible projection of that graph. npm performs the
supported installation and upstream package operations through a defined
integration boundary.

**Technical Characteristics**:

- The manifest is the source of dependency intent; one Nix-aware lock is the
  candidate authority for the selected consumer graph.
- npm-facing manifests and lock data are projections, not a second independent
  resolver. Exact representation and publication of these projections remain a
  feasibility gate.
- A lightweight npm launcher may be needed for direct npm commands to trigger
  preparation. This is interception, not a claim that unmodified npm
  understands flakes.

**Advantages**:

- Source and artifact identity can be represented together without pretending
  that a Git repository is an npm tarball.
- The architecture can decouple shell activation from package preparation.

**Disadvantages**:

- The frontend must preserve npm graph semantics and safely reconcile changes
  made through npm. A second lock-like projection still needs synchronization,
  even if it is not an independent authority.
- Arbitrary unwrapped npm operations cannot be assumed to maintain the
  authoritative graph or prepare newly discovered private dependencies.

**Risk Assessment**:

- **Technical Risk**: High until transitive npm artifact resolution and lock
  behavior are established.
- **Ecosystem Risk**: High if the projection diverges from npm behavior or
  project lifecycle working-directory semantics.

### Option 3: npm-authoritative graph with provenance-only index

**Description**: Keep the npm lock as the sole resolved consumer graph and
maintain a separate source provenance index keyed by actual artifact identity.
The index maps artifacts to Git and flake inputs but does not independently
select package versions or edges.

**Technical Characteristics**:

- npm retains primary ownership of its graph and ordinary lock changes.
- A private artifact can be reconstructed only when the provenance index has
  an unambiguous, trusted source mapping.

**Advantages**:

- It may preserve more native npm behavior and avoid implementing a full
  replacement resolver.

**Disadvantages**:

- The npm graph must still honestly express every direct and transitive
  private tarball. The provenance index must be available and consistent with
  locked artifact bytes.
- This does not by itself solve automatic preparation for an unmodified npm
  invocation.

**Risk Assessment**:

- **Technical Risk**: High until the same npm compatibility questions are
  resolved.
- **Ecosystem Risk**: Lower than a custom graph authority only if npm can
  express the complete required graph without hidden substitution.

## Decision

Investigate option 3 as the preferred candidate because it retains npm's graph
and tooling; retain option 2 only if an npm-authoritative graph cannot express
the required source and artifact identities honestly.
Do not implement or accept either lock model merely because it has one file:
authority, generated representations, updates, recovery, and npm behavior must
be specified together. The following target requirements apply to either
candidate unless explicitly identified as a feasibility gate.

The initial verification class for these target requirements is design review;
implementation evidence and executable verification remain unspecified.

<a id="REQ-NIXNPM-GRAPH-AUTHORITY-001"></a>
### REQ-NIXNPM-GRAPH-AUTHORITY-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Each consuming project MUST have one authoritative resolved dependency graph;
any npm projection or provenance index MUST NOT independently select a
competing version, source, or dependency edge.

<a id="REQ-NIXNPM-INTENT-001"></a>
### REQ-NIXNPM-INTENT-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

The project manifest MUST remain the authoring authority for dependency intent
and explicitly identify flake-provided requirements without treating all Git
dependencies or an entire package scope as flake-owned.

<a id="REQ-NIXNPM-ARTIFACT-IDENTITY-001"></a>
### REQ-NIXNPM-ARTIFACT-IDENTITY-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

npm-facing dependency metadata MUST describe the actual prepared tarball and
its verified bytes, and MUST NOT claim that a different Git source was
installed or suppress diagnostic failures by falsifying metadata.

<a id="REQ-NIXNPM-PROVENANCE-001"></a>
### REQ-NIXNPM-PROVENANCE-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Each selected private artifact MUST be bound to its package name, version,
exact source revision and source identity, flake output, target compatibility,
and artifact integrity, with an explicit trust policy for that binding.

<a id="REQ-NIXNPM-P2P-001"></a>
### REQ-NIXNPM-P2P-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Private source and artifact acquisition MUST support reachable Git peers or
verified mirrors without requiring a centralized private npm registry or a
persistent registry service.

<a id="REQ-NIXNPM-BRIDGE-INVERT-001"></a>
### REQ-NIXNPM-BRIDGE-INVERT-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

The distribution model MUST permit centrally sourced dependencies to be
replaced by verified peer-available equivalents through an explicit, reviewable
graph update without making a centralized platform the permanent identity or
trust authority.

<a id="REQ-NIXNPM-NPM-INDEPENDENCE-001"></a>
### REQ-NIXNPM-NPM-INDEPENDENCE-001

- **Status:** waived
- **Evidence status:** unevidenced
- **Normative level:** MUST

The former proposal required a workflow without invoking the npm CLI or
accessing an npm registry. It is withdrawn: npm tooling remains an intended
integration surface. Registry independence is addressed by
[REQ-NIXNPM-REGISTRY-INDEPENDENCE-001](#REQ-NIXNPM-REGISTRY-INDEPENDENCE-001).

<a id="REQ-NIXNPM-END-TO-END-001"></a>
### REQ-NIXNPM-END-TO-END-001

- **Status:** waived
- **Evidence status:** unevidenced
- **Normative level:** MUST

The former proposal required removing npm CLI use from all workflows. It is
withdrawn in favor of familiar npm tooling and the registry-independence goal
in [REQ-NIXNPM-REGISTRY-INDEPENDENCE-001](#REQ-NIXNPM-REGISTRY-INDEPENDENCE-001).

<a id="REQ-NIXNPM-REGISTRY-INDEPENDENCE-001"></a>
### REQ-NIXNPM-REGISTRY-INDEPENDENCE-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

The distribution model MUST permit an end-to-end dependency closure to be
obtained from verified peers or local inputs without requiring a centralized
npm registry, while allowing npm tooling to perform package operations.

This goal depends on required inputs being legally redistributable, available,
and verifiable. It does not claim that all current third-party inputs are
already available from peers.

<a id="REQ-NIXNPM-NPM-OWNERSHIP-001"></a>
### REQ-NIXNPM-NPM-OWNERSHIP-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

The integration MUST use npm or established npm-compatible tooling for npm
dependency resolution, installation, and package-format semantics rather than
reimplementing a separate npm package manager.

<a id="REQ-NIXNPM-TRANSPARENT-001"></a>
### REQ-NIXNPM-TRANSPARENT-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Within the configured development environment, supported installation and
dependency-management workflows MUST retain familiar npm commands and MUST
NOT require developers to learn or invoke a separate bridge command.

<a id="REQ-NIXNPM-SOURCE-SUBSTITUTION-001"></a>
### REQ-NIXNPM-SOURCE-SUBSTITUTION-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

A transport mirror MUST supply content matching the locked identity; replacing
an artifact with different bytes or a different producer MUST be an explicit
reviewed selection with its own provenance and integrity.

<a id="REQ-NIXNPM-NAMESPACE-001"></a>
### REQ-NIXNPM-NAMESPACE-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

The frontend MUST resolve private package names using explicit trusted provider
bindings and MUST reject an ambiguous or unauthorized binding rather than
assuming a globally unique name, a trusted peer, or an equivalent version.

<a id="REQ-NIXNPM-NPM-INTEROP-001"></a>
### REQ-NIXNPM-NPM-INTEROP-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

The supported integration boundary MUST allow upstream npm dependencies and
unrelated Git dependencies alongside prepared private packages without
silently redirecting them to flake providers.

<a id="REQ-NIXNPM-DOWNSTREAM-001"></a>
### REQ-NIXNPM-DOWNSTREAM-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

The supported downstream npm install and dependency-update workflow MUST
automatically prepare newly required private artifacts before npm needs them,
or fail explicitly before an unsafe partial installation.

<a id="REQ-NIXNPM-TRANSITIVE-001"></a>
### REQ-NIXNPM-TRANSITIVE-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Every private direct and transitive edge MUST resolve to its selected compatible
artifact without unintended public registry fallback, including supported
deduplication, nested versions, peers, overrides, and optional dependencies.

This is a feasibility gate. Unsupported graph shapes must fail explicitly;
their absence must not be reported as general support.

<a id="REQ-NIXNPM-SHELL-001"></a>
### REQ-NIXNPM-SHELL-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Shell activation and automatic shell refresh MUST NOT prepare private package
artifacts, install dependencies, or require the producer archive closure.

<a id="REQ-NIXNPM-BUILD-GRAPH-001"></a>
### REQ-NIXNPM-BUILD-GRAPH-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Producer preparation MUST use an explicit build dependency graph that
preserves all required build inputs and does not automatically include an
entire development graph merely because it appears in a producer lock.

<a id="REQ-NIXNPM-CYCLES-001"></a>
### REQ-NIXNPM-CYCLES-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

The frontend MUST detect unsupported build cycles and report them without
silently dropping dependencies or selecting unreviewed bootstrap artifacts.

<a id="REQ-NIXNPM-RESOURCE-001"></a>
### REQ-NIXNPM-RESOURCE-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Preparation MUST expose bounded concurrency and separately account for
evaluation, build, installation, and retained artifact costs without claiming
that a job limit alone bounds evaluator memory.

<a id="REQ-NIXNPM-TRANSACTION-001"></a>
### REQ-NIXNPM-TRANSACTION-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Dependency updates MUST preserve prior user data and detect incomplete or
conflicting multi-file updates; ordinary installation MUST NOT temporarily
rewrite and restore canonical project manifests or locks.

<a id="REQ-NIXNPM-PLATFORM-001"></a>
### REQ-NIXNPM-PLATFORM-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Artifact selection MUST account for operating system, architecture, runtime,
and native or optional package requirements where those affect compatibility.

<a id="REQ-NIXNPM-MIGRATION-001"></a>
### REQ-NIXNPM-MIGRATION-001

- **Status:** target
- **Evidence status:** unevidenced
- **Normative level:** MUST

Migration MUST preserve and make reviewable existing exact Git selections and
MUST NOT overwrite unrelated edits or interruption-recovery backups.

## Consequences

### Positive

- Flake source identity and npm artifact identity become explicit rather than
  being temporarily substituted for one another.
- Lightweight shell activation and demand-driven artifact preparation have
  separate ownership.
- A peer can obtain private sources without publishing to a central npm
  registry.
- The bridge has an explicit path toward peer-based distribution without
  requiring a centralized npm registry.
- Developers retain familiar npm workflows instead of learning another package
  manager.

### Negative

- A Nix-aware lock and npm projection can introduce substantial compatibility
  and synchronization complexity, even with only one authoritative graph.
- npm compatibility constrains the representation of source and artifact
  identities; a custom resolver or archive parser would add avoidable risk.
- Existing Git-oriented npm metadata and producer archives require a deliberate
  migration; current source commit pins cannot simply be relabeled as tarball
  identities.
- Direct npm interception is a wrapper in the technical sense. Avoiding it
  means that raw npm cannot be promised to prepare newly required flakes.

### Neutral

- Per-project npm dependency selection and a producer's pinned build inputs
  remain distinct concerns. A producer's lock is not a second authority for its
  consumer's resolved graph.
- A peer-to-peer workflow still needs reachable peers, configured mirrors, or
  cached content. Git transport does not itself provide peer discovery or
  availability.
- npm tooling and its package formats remain part of the workflow even when
  private artifacts are distributed without a centralized npm registry.

## Decision Outcome

Pursue a single-authority, artifact-oriented npm and Nix bridge as a proposal,
using familiar npm commands and peer-based distribution. Resolve the
compatibility gates and authority choice before adopting a lock format,
changing package manifests, or replacing the current bridge.

## Related Decisions

- None.

## Links

- [Existing bridge documentation](../../lib/npm-bridge/README.md).
- [Existing source selection](../../lib/npm-bridge/consumer/sources.nix).
- [Existing npm dependency importer](../../lib/npm-bridge/consumer/dependencies.nix).
- [Existing build-only projection](../../lib/npm-bridge/consumer/build-projection.nix).

## More Information

This record includes proposed workflows and feasibility gates below. It does
not authorize publishing, dependency installation, Nix evaluation, or changes
to downstream repositories.

## Audit

### 2026-12-04

**Status:** Pending

**Findings:**

| Finding | Files | Lines | Assessment |
| --- | --- | --- | --- |
| Shell wrapper plan contains archive references | [Install constructor](../../lib/npm-bridge/consumer/install.nix) | - | Static concern |
| Producer archives preserve source manifests | [Package constructor](../../lib/npm-bridge/producer/package.nix) | - | Compatibility gate |
| Full development and build projections differ | [Library constructor](../../lib/npm-bridge/producer/library.nix) | - | Build graph concern |
| Runtime memory cause not measured | - | - | Unevidenced |

**Summary:** The candidate is based on static source inspection. Subsequent
bounded Node runs exercised temporary diagnostic fixtures; they did not run
Nix or npm. A custom archive-parser experiment was removed because npm package
handling belongs to existing tooling. The exact pinned downstream bridge,
runtime memory consumption, npm projection behavior, and complete artifact
provenance have not been verified by this record.

**Action Required:** Review the candidate, complete the static npm compatibility
analysis, and resolve the authority and integration gates before replacing the
existing bridge. No validator, Nix evaluation, npm operation, or memory-incident
reproduction was run while authoring this record.

## Candidate Architecture

The following diagram describes a candidate bridge, not an implemented data
flow. npm graph authority with provenance-only metadata is the preferred
candidate; the precise artifact representation and interception mechanism are
unresolved.

```mermaid
flowchart LR
  User[Developer runs npm] --> Entry[Lightweight npm integration]
  Entry --> Npm[npm resolver and installer]
  Manifest[Project dependency intent] --> Npm
  Lock[Authoritative npm graph] <--> Npm
  Npm -. Artifact handshake to be established .-> Bridge[Internal Nix bridge]
  Peers[Git peers and mirrors] --> Bridge
  Bridge --> Builder[Prepare selected flake artifacts]
  Builder --> Store[Nix artifact store]
  Store --> Npm
  Registry[Optional upstream npm registry] --> Npm
  Npm --> Modules[Consumer dependency tree]
  Shell[Lightweight development shell] --> Entry
```

The shell may expose a lightweight frontend or launcher, but it must not
materialize the selected archive closure merely to enter the environment.
Selected private sources are fetched from explicitly declared or trusted
providers, not inferred solely from Git transport or a package scope.

The consumer graph may have multiple instances of a package, including distinct
versions and sources. Artifact reuse is permitted only when identity, inputs,
platform compatibility, and dependency semantics match. npm's resulting layout
must remain authoritative for installed resolution; a name-only mapping is not
sufficient to model nested instances.

### Registry-independent npm workflow

The following diagram describes the intended distribution end state, not an
existing implementation. npm remains the package interface; selected sources
and artifacts can be supplied by peers without a centralized npm registry.

```mermaid
flowchart LR
  User[Developer runs npm] --> Npm[npm tooling]
  Intent[Project dependency intent] --> Npm
  Graph[Authoritative consumer graph] <--> Npm
  Peers[Peer sources and artifacts] --> Bridge[Internal Nix bridge]
  Bridge --> Store[Nix artifact store]
  Store --> Npm
  Npm --> Modules[Consumer dependency tree]
  Npm --> Tasks[Existing project tasks]
```

This end state needs a supported npm artifact handoff, producer build path,
peer-available closure, and trust policy. A diagram is not evidence that these
components already interoperate or that all current inputs are peer-available.

## Bridge and Invert Strategy

The strategy separates ecosystem compatibility from long-term distribution
authority. It is a direction for subsequent decisions, not a claim that a
decentralized discovery or content-exchange protocol already exists.

```mermaid
flowchart LR
  Existing[Existing npm ecosystem] --> Bridge[Bridge through npm projection]
  Bridge --> Graph[One selected dependency graph]
  Graph --> Private[Flake artifacts from Git peers]
  Graph --> Upstream[Upstream registry artifacts]
  Upstream --> Mirror[Verified peer available equivalents]
  Private --> PeerWorld[Peer owned distribution]
  Mirror --> PeerWorld
  PeerWorld --> Independent[No centralized npm registry required]
```

- **Bridge:** Continue consuming ordinary upstream npm packages where the
  selected graph calls for them, while private packages come from pinned flakes.
  npm compatibility is an integration surface, not evidence of decentralized
  acquisition.
- **Invert:** Allow an explicitly selected and verified peer-available source
  or artifact to replace a centralized dependency through a reviewable graph
  update. Preserve package compatibility, provenance, and artifact identity;
  do not silently relabel or substitute sources.
- **Decentralize:** A deployment can avoid centralized acquisition only when
  every required source, artifact, build input, and trust dependency is actually
  available and verifiable through its chosen peers or local cache. npm may
  remain the resolver and installer. This record does not define peer discovery, naming,
  availability guarantees, or a general-purpose decentralized package protocol.

The strategy does not prohibit upstream npm or require every project to stop
using it. It prevents the transition architecture from assuming that the
central registry, a specific Git host, or a registry-specific identifier must
remain the source of truth forever. npm remains the familiar package interface.

### npm semantics remain authoritative

The bridge should reuse npm or established npm-compatible libraries for
version selection, peers, optional dependencies, executable links, lifecycle
scripts, workspaces, native packages, and archive handling. It should not
reimplement these as a separate package manager. Unsupported integration cases
must fail clearly rather than silently changing npm's semantics. Existing
project scripts can continue to use npm; whether their complete dependency
closure is peer-available is a separate distribution question.

## Strategic Implications

### Identity is not location or authority

A package name and version are compatibility labels, not a globally unique
identity or proof of authorship. A Git URL or registry URL is a transport
location, not necessarily the long-term identity of a producer. The design
must specify how a consuming project binds a name and version policy to an
authorized producer, how that binding is reviewed and changed, and how
collisions or equivocal version tags are rejected. Mutable tags may assist
discovery; the selected graph records immutable source and artifact identities.

The dependency graph, source provenance, and artifact bytes are different
facts. One graph authority does not remove the need to verify the bindings
between them. Duplicated projections must be generated or checked, never treated
as independent resolution authorities. A content digest alone does not grant
authority to the party that supplied the content.

### Mirroring is different from replacement

A peer can mirror exactly locked artifact bytes without changing which
artifact was selected. A peer-built archive with different bytes, even for the
same name and version, is a new artifact selection and needs an explicit graph
update, provenance review, and compatibility assessment. Normalizing a producer
manifest or repacking an archive also creates a distinct artifact; it must not
be represented as the original archive. A migration must retain a traceable
relationship to the original Git source and any input artifact.

### Availability and trust do not follow from a lock

An immutable lock identifies what to obtain; it does not ensure that a peer is
online, discoverable, authorized, or willing to retain content. The deployment
must define peer configuration, retention, access control, trust roots, and
recovery when an input is unavailable. Discovery, revocation, and long-term
content retention are separate future decisions, not hidden requirements on a
particular hosted platform. Redistribution rights and licenses also constrain
which upstream artifacts peers may mirror.

### The full dependency closure matters

Private package transport alone does not decentralize a build. Source flakes,
their pinned inputs, Nix tooling, upstream npm artifacts, native toolchains,
binary substitutes, trust metadata, and installation-time scripts can all
introduce availability or trust dependencies. A deployment claiming
centralization-free operation must account for the complete selected closure
and must not rely on a centrally hosted cache merely because a private source
was fetched from a peer. This record does not claim that all such inputs are
already peer-available.

### Privacy and execution boundaries matter

Resolving a private package must not unnecessarily disclose private names,
repository locations, or credentials to an upstream registry or unrelated
peer. Credentials and secrets must not be embedded in shared locks or diagnostic
output. Peer source selection and producer builds introduce executable-code
and build-input trust boundaries; a hash match alone does not make an
unreviewed flake or installation script safe. The frontend must define its
trust and sandbox policy rather than treating arbitrary peer metadata as
permission to execute code.

### Interoperability must not create a new monopoly

The bridge delegates npm package semantics to npm or established compatible
tooling and uses Nix for reproducible builds. Its graph and provenance model
must not require a single hosted service or assume that every consumer can use
one particular cache. A custom lock that duplicates all npm resolution
behavior is a substantial compatibility obligation. Prefer an
npm-authoritative graph with a provenance-only index if it can represent the
required artifacts honestly; neither option is automatically decentralized.

### Resource control must span activation and preparation

Removing producer builds from shell entry reduces the activation boundary but
does not by itself make later builds safe. Concurrent terminals or editors can
request the same work, and Nix evaluation and daemon builders can consume
resources outside an individual frontend process. The design must define
coordination, cancellation ownership, cache retention, and limits at the
appropriate process boundaries. It must not promise that one frontend lock or
one build-job limit bounds the memory of the whole system.

## Candidate Developer Workflows

### Enter a shell

1. Load the development tools without resolving private source selections or
   building producer archives.
2. Do not make dependency-manifest changes trigger archive preparation through
   shell refresh. Review the wider flake source-acquisition boundary separately;
   removing a watch alone does not prove activation is lightweight.

### Install or add a dependency

1. Invoke the familiar npm command in the configured environment. An internal
   integration layer determines whether the selected graph is current.
2. Discover newly required private providers and prepare only the necessary
   pinned artifacts. Reuse verified cached artifacts where possible.
3. Supply npm with an honest graph that includes prepared private tarballs and
   ordinary upstream packages. Run the supported npm operation.
4. Reconcile intentional graph changes into the single authority and update
   projections transactionally. Report unsupported or conflicting cases rather
   than silently changing their meaning.

The exact ordering of npm resolution, private metadata discovery, and projection
generation is unresolved. In particular, an upstream package can introduce a
previously unknown private transitive requirement. A design that prepares only
the old lock before running npm does not satisfy automatic preparation for
that case.

### Update a private package

1. Use the manifest's declared provider and version policy to select an
   eligible source revision through a reachable peer or configured mirror.
2. Validate the source, flake output, package metadata, compatibility, and
   artifact integrity. Do not silently replace a pin with a different source.
3. Produce a reviewable authoritative graph update and regenerate npm-facing
   data. Preserve previous data until the update is committed safely.

An npm command invoked outside the configured integration boundary cannot be
assumed to prepare flakes, respect the authoritative lock, or prevent private
registry fallback. A root lifecycle hook is not a universal interception
mechanism: operations and script settings differ. The supported command
boundary and behavior of bypasses must be documented explicitly. An internal
launcher is still technically a wrapper; the goal is a transparent familiar
interface without the current eager closure or temporary canonical rewrites.

## Identity, Trust, and Availability

The manifest declares requirements; the selected graph records exact package
instances and their origins. For a private instance, provenance must identify
the source locator and exact Git revision, any required source content hash,
flake output, target system and runtime constraints, and the artifact's npm
integrity. Ordinary registry artifacts retain their own locked origins and
integrity. A content digest proves byte identity, not by itself the authority
of the claimed producer or the correctness of a build; use independently
reproducible builds or trusted attestations where origin assurance is required.

Peer addresses and mirrors are transport configuration, not permission to
change the selected revision. A mirror may supply only content matching the
locked identity and trust policy. Private Git access, cache misses, and upstream
registry access are separate failure modes. Offline operation can use already
available verified inputs and artifacts, but cannot promise to discover or
build missing content. The design must state how retained artifacts are kept
available and must not implicitly delete recovery data or garbage-collect user
content.

Portable artifact paths must not depend on one developer's absolute store path.
When archive bytes differ by system or runtime, the lock and projection must
represent those variants without reusing an integrity value for different
bytes. No assumption is made that every Nix-built archive is byte-identical
across hosts.

## Update and Recovery Boundary

Updates can intentionally change the manifest, authoritative graph, npm
projection, and provenance. They are not install-time temporary rewrites.
Stage candidate data separately, compare the expected originals before
committing, retain recovery information, and detect an incomplete transaction
on the next frontend operation. A filesystem does not atomically replace an
arbitrary set of files as one transaction; the design must account for a crash
between individual replacements. If another editor changes a relevant file,
stop and preserve both versions for review rather than overwriting it.

Existing source pins, user edits, and retained bridge recovery directories are
inputs to migration. Do not automatically remove or restore them. A future
migration must show how each existing locked Git selection maps to an artifact
and how npm's actual graph remains compatible before changing the canonical
lock representation.

## Feasibility Gates and Implementation Order

- **npm graph representation:** Determine from the supported npm versions
  whether local tarball references, overrides, peer dependencies, nested versions,
  hidden locks, and ordinary update operations can represent the selected
  graph. Document exactly which cases work. No fabricated lock entry or deleted
  hidden metadata may stand in for compatibility.
- **Producer distribution metadata:** Decide whether producers should emit
  genuine distribution manifests with npm-compatible constraints and separate
  flake-provider metadata, or whether a supported npm mechanism can use the
  existing Git declarations. Any transformation produces a distinct artifact
  and must preserve compatible requirements and traceable provenance.
- **Private fallback prevention:** Establish a supported way to prevent
  unprepared private requirements from resolving through an unintended
  registry, including newly introduced transitive dependencies. Explicitly
  distinguish guarantees within the frontend boundary from behavior when it is
  bypassed.
- **Authority and transaction model:** Compare the Nix-aware authoritative
  graph and npm-authoritative graph with provenance index. Choose one after
  demonstrating how direct npm operations, intentional lock changes, and
  interrupted updates are reconciled without two independent resolvers.
- **Build scalability:** Separate metadata discovery from archive realization,
  share work only for genuinely identical inputs, support explicit build-only
  projections, and report build cycles. Evaluate resource controls separately
  for Nix evaluation, builders, npm, and editor-driven concurrency.
- **Transparent npm workflow:** Establish an npm-supported artifact handoff
  and interception boundary that covers ordinary install, update, clean
  install, and diagnostics without requiring another developer command.
  Preserve npm's own resolver, installer, archive, and lifecycle semantics.
- **Incremental migration:** Preserve current Git revisions and recovery data;
  introduce the lightweight shell boundary and artifact-oriented workflow
  without silently changing existing public contracts or unrelated source pins.

Memory-incident reproduction, validator invocation, Nix evaluation, and npm
operations require separate authorization. Tests performed so far used only
bounded temporary Node fixtures, which were removed. No new checks or test
files are part of this record.

# Legacy custom-RAG restoration rehearsal

**Date:** 2 December 2026

**Result:** Passed within the provider-free read-path boundary

**Purpose:** Prove that the preserved custom pipeline has a practical, repeatable return path
without changing the current Dolved–Dify pilot or claiming production cutover readiness.

## Preserved identity

- Frozen implementation commit: `9e43561cedcf53174d2367fb9c71bfd55a4bab8a`.
- Preservation tag: `legacy-custom-rag-pre-dify-20261120`.
- Pre-relocation reference tag: `pilot-unified-design-20261125` at
  `b201f34b844a3359b97c422bfc498e0d8cb12437`.
- Compose project: `dolved-r28-s03`.
- Corpus archive SHA-256:
  `6fa6602935efe8379cc2a7de4ba85af17aa8d8827082ae6de8df959f6e19a06e`.
- Machine-readable lock: `legacy-custom-rag-recovery.lock.json`.

The rehearsal used a clean detached worktree at the exact frozen commit and a checksum-bound,
access-restricted corpus extraction. It verified the recorded application image digests and
all seven named volumes before starting anything.

## Safety boundary

The final rehearsal overlay was applied after every historical Compose and private override
input. It:

- selected deterministic retrieval, contextualisation, generation, embedding, sparse embedding
  and reranking adapters;
- blanked the recognised provider credentials and disabled OpenTelemetry export;
- used an internal-only Compose network;
- bound the web source from the verified frozen worktree rather than a historical one-off
  deployment-preflight folder; and
- left publisher, ingestion worker, conversation worker and migrator stopped.

The web source correction exists only in the rehearsal overlay. It does not rewrite the frozen
commit, private historical override or evidence.

## Exercised services

The bounded read-path services reached healthy state:

- PostgreSQL;
- Qdrant;
- deterministic AI service;
- Dolved API; and
- Dolved web application.

Compose also started the internal support dependencies required by that preserved model:
LocalStack, Mailpit and the one-shot PostgreSQL role bootstrap. The bootstrap exited with code
zero. No publisher, ingestion worker, conversation worker or migrator ran.

After the health gate passed, the recovery command stopped every project service. Containers
and named volumes were retained; no volume or container was deleted.

## Corrections discovered by rehearsal

The exercise converted several assumptions into explicit recovery controls:

1. The private environment file is now access-restricted to its owner; its contents were not
   printed or changed.
2. PostgreSQL and Qdrant are recreated against the isolated network before the role bootstrap,
   avoiding a stale container/DNS race while preserving their named data volumes.
3. The deterministic adapters require the preserved services to run in the approved isolated
   `e2e` environment; the final overlay now asserts that setting.
4. A historical smoke override pointed web at a temporary deployment source that Docker could
   no longer read. The final overlay explicitly uses the verified frozen worktree and the
   preserved dependency/cache volumes.
5. A shell return trap could report failure after a successful clean stop. Cleanup is now
   explicit, and the final complete rehearsal exits zero.

## Validation performed

- Manifest schema, commit and tag resolution.
- Frozen Compose inputs at the recorded commit.
- Private-input presence without exposing values.
- Corpus archive checksum and extracted-layout marker.
- Recorded image-digest and named-volume presence.
- Resolved Compose validation, including deterministic providers, blank provider keys,
  internal networking and the verified web source path.
- Healthy state for the five read-path services.
- Successful one-shot role bootstrap.
- Absence of the four excluded mutation services.
- Clean stop with no remaining running project container.
- Recovery script syntax, focused restoration-kit checks and repository diff hygiene.

## What this does and does not prove

This proves that the preserved runtime assets can be assembled from a current-repository command,
that the bounded provider-free read path starts and becomes healthy, and that it can be stopped
without altering preserved volumes.

It does not prove provider-backed retrieval or answer quality, ingestion/publication, queue
processing, an off-host backup restore, production networking, or a production cutover. The
historical LocalStack `tmpfs` state remains unrecoverable. One inventoried evaluation original
remains unavailable as original bytes, as already recorded in `LEGACY-RAG-RECOVERY.md`.

## Return path

Run the commands in `LEGACY-RAG-RECOVERY.md` from a clean branch based on current `main`. Do not
reset the product to the frozen commit. Use `CUSTOM-RAG-REINTEGRATION.md` to retain current
authentication, tenancy, member-location access, document/version authority, conversation,
feedback, audit and interface behaviour while replacing only the pipeline-specific adapters and
lifecycle operations.

Any provider-backed test, mutation-path exercise, data migration, deployment or production
switch remains a separate decision with its own validation and rollback record.

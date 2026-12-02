# Custom-RAG reintegration map

**Status:** Current guidance for a future, separately authorised return to the preserved custom
pipeline. This is not an active migration and does not make the frozen implementation a second
current baseline.

## Principle

Return from current `main`, not by reverting `main` to the frozen commit. Recover the preserved
runtime in isolation, then selectively connect its engine through current contracts and
capability boundaries. Current authentication, tenancy, document authority, audit and product
experience remain authoritative unless a later accepted decision changes them.

## Reuse classification

| Current capability | Classification | Custom-pipeline return treatment |
|---|---|---|
| Authentication, invitations, recovery and sessions | Reuse unchanged | Keep current application and security tests. |
| Workspace roles and member location assignments | Reuse unchanged | Keep server-side access and applicability enforcement; prove cross-workspace and cross-location denial. |
| Document families, metadata, versions, approval and withdrawal | Reuse unchanged | Retain current authority model and bulk operations. Connect indexing/publication through the custom lifecycle. |
| Branding, navigation, responsive layout and language | Reuse unchanged | Keep the current web experience and tenant/platform branding boundary. |
| Conversation ownership, recent conversations and saved answers | Reuse unchanged | Preserve current APIs and storage; replace only the engine orchestration behind a run. |
| Copy, timestamp and answer feedback controls | Reuse unchanged | Keep UI and durable feedback records. Retain pipeline/run identity in audit context. |
| Question review and potential content gaps | Reuse unchanged | Continue from stored outcomes and feedback; do not infer a gap solely from retrieval failure. |
| Document originals, source authorisation and retained evidence | Reuse unchanged | Continue current policy checks and historical evidence retention. |
| Usage, audit and operational presentation | Reuse with an adapter | Supply custom ingestion, retrieval and generation facts through the existing safe metrics boundary. |
| Progress and cancellation | Pipeline-adapted | Restore the custom engine's observed stages and true cancellation only where the server capability confirms them. |
| Extracted text and version comparison | Pipeline-adapted | Re-enable only for compatible published projections; retain current policy and capability gates. |
| Indexing and current-version withdrawal synchronisation | Pipeline-adapted | Replace Dify binding operations with the preserved publication/vector lifecycle while retaining current authority and audit records. |
| Retrieval eligibility and location/global scope | Pipeline-adapted | Use the preserved eligibility resolver and current member-location boundary; verify both before generation. |
| Conversation context assembly and memory | Pipeline-adapted | Reconnect the custom context contract and enforce current ownership, limits and deletion behaviour. |
| Dify app/workflow/dataset bindings | Dify-only | Do not carry into the custom runtime. Preserve only migration/audit history needed to explain former state. |
| Dify segment observations and sync statuses | Dify-only | Replace with truthful custom publication/vector observations; never show unavailable values as zero. |
| Dify `Stop waiting` semantics | Dify-only | Use the custom pipeline's actual cancellation contract when supported and tested. |

## Stable integration boundaries

The following boundaries are the preferred connection points. Do not bypass them by exposing a
pipeline toggle in the browser:

1. The server-resolved active-pipeline capability profile controls presentation and supported
   actions but never grants authorisation.
2. Existing document authority and applicability queries decide eligible versions before any
   retrieval engine is invoked.
3. Existing conversation-run APIs, delivery events, audit records and feedback records remain
   product contracts; custom workers implement behind them.
4. Projection compatibility governs extracted-text and comparison availability.
5. Safe operational observations identify their source, timestamp and unavailable/partial state.

## Bounded return sequence

1. Run the restoration kit and retain its provider-free report.
2. Create a focused branch from current `main`; do not develop from the frozen detached worktree.
3. Inventory the exact custom components needed from the frozen commit and compare their current
   equivalents before copying or enabling anything.
4. Reconnect the custom driver, lifecycle workers and vector publication behind current contracts.
5. Apply the reuse table feature by feature. Keep Dify-only records readable for history but
   inactive for new work.
6. Run current security, tenancy, document-version, location-scope, conversation, feedback,
   observability and responsive-interface tests.
7. Run a fresh, separately authorised quality evaluation. Historical sealed answers are evidence,
   not implementation fixtures or tuning targets.
8. Decide adoption and deployment separately. Keep Dify available for rollback until the custom
   release has its own verified backup and rollback evidence.

## Completion evidence

A future custom-pipeline adoption is not complete until evidence identifies the integrated
`main` revision, immutable images, schema/data migration, active engine/configuration identity,
provider and retrieval settings, corpus state, access-control results, quality result, backup and
rollback path. Restoration success alone does not authorise production cutover.

#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
script="$repository_root/scripts/recovery/legacy_custom_rag.sh"
manifest="$repository_root/docs/operations/dolved-dify/legacy-custom-rag-recovery.lock.json"
overlay="$repository_root/tests/evaluation/runtime/compose.legacy-recovery-provider-free.yaml"

bash -n "$script"
jq -e '.schema_version == 1' "$manifest" >/dev/null
"$script" validate >/dev/null

grep -q '^    internal: true$' "$overlay"
grep -q '^    volumes: !override$' "$overlay"
for service in migrator publisher conversation-worker worker; do
  jq -e --arg service "$service" '.runtime.mutation_services_excluded | index($service) != null' "$manifest" >/dev/null
done
for service in localstack mailpit postgres-role-bootstrap; do
  jq -e --arg service "$service" '.runtime.compose_support_services | index($service) != null' "$manifest" >/dev/null
done

printf 'Legacy custom-RAG restoration kit checks passed.\n'

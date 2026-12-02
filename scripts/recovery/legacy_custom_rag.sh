#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
manifest="${LEGACY_RAG_MANIFEST:-$repository_root/docs/operations/dolved-dify/legacy-custom-rag-recovery.lock.json}"
command="${1:-help}"

fail() {
  printf 'Legacy custom-RAG recovery: %s\n' "$1" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "required command is unavailable: $1"
}

require_file() {
  [[ -f "$1" ]] || fail "required file is missing: $1"
}

json_string() {
  jq -er "$1" "$manifest"
}

json_lines() {
  jq -er "$1 | .[]" "$manifest"
}

validate_manifest() {
  require_command git
  require_command jq
  require_file "$manifest"

  jq -e '
    .schema_version == 1
    and (.identity.frozen_commit | test("^[0-9a-f]{40}$"))
    and (.identity.compose_project | length > 0)
    and (.source.compose_files | length == 3)
    and (.runtime.rehearsal_services | length > 0)
    and (.runtime.compose_support_services | length == 3)
    and (.runtime.images | length == 3)
    and (.runtime.volumes | length > 0)
  ' "$manifest" >/dev/null || fail "manifest schema or required identities are invalid"

  local frozen_commit
  frozen_commit="$(json_string '.identity.frozen_commit')"
  git -C "$repository_root" cat-file -e "$frozen_commit^{commit}" || fail "frozen commit is unavailable"

  while IFS='|' read -r name expected; do
    local actual
    actual="$(git -C "$repository_root" rev-parse "refs/tags/$name^{commit}" 2>/dev/null || true)"
    [[ "$actual" == "$expected" ]] || fail "tag $name does not resolve to its recorded commit"
  done < <(jq -r '[.identity.preservation_tag, .identity.pre_relocation_tag][] | [.name, .commit] | join("|")' "$manifest")

  while IFS= read -r path; do
    git -C "$repository_root" cat-file -e "$frozen_commit:$path" || fail "frozen Compose input is unavailable: $path"
  done < <(json_lines '.source.compose_files')

  local overlay
  overlay="$(json_string '.source.provider_free_overlay')"
  require_file "$repository_root/$overlay"

  jq -e '
    ((.runtime.rehearsal_services - .runtime.mutation_services_excluded) | length)
      == (.runtime.rehearsal_services | length)
  ' "$manifest" >/dev/null || fail "rehearsal and excluded service lists overlap"

  printf 'Manifest and frozen Git identities verified.\n'
}

verify_assets() {
  validate_manifest
  require_command shasum

  local checkout environment_file corpus_path expected_checksum actual_checksum
  checkout="$(json_string '.source.recorded_checkout')"
  environment_file="$(json_string '.private_inputs.environment_file')"
  corpus_path="$checkout/$(json_string '.corpus.relative_path')"
  expected_checksum="$(json_string '.corpus.sha256')"

  [[ -d "$checkout/.git" || -f "$checkout/.git" ]] || fail "recorded frozen checkout is unavailable: $checkout"
  require_file "$environment_file"
  while IFS= read -r path; do require_file "$path"; done < <(json_lines '.private_inputs.override_files')
  require_file "$corpus_path"

  actual_checksum="$(shasum -a 256 "$corpus_path" | awk '{print $1}')"
  [[ "$actual_checksum" == "$expected_checksum" ]] || fail "frozen corpus checksum does not match"

  local mode
  mode="$(stat -f '%Lp' "$environment_file" 2>/dev/null || stat -c '%a' "$environment_file")"
  (( (8#$mode & 077) == 0 )) || fail "private environment file must not be group/world accessible: $environment_file"

  printf 'Frozen checkout, private inputs and corpus checksum verified.\n'
}

prepare_worktree() {
  validate_manifest
  local frozen_commit worktree
  frozen_commit="$(json_string '.identity.frozen_commit')"
  worktree="${LEGACY_RAG_WORKTREE:-$(json_string '.source.default_rehearsal_worktree')}"

  if [[ ! -e "$worktree" ]]; then
    git -C "$repository_root" worktree add --detach "$worktree" "$frozen_commit" >/dev/null
  fi
  [[ -e "$worktree/.git" ]] || fail "rehearsal path is not a Git worktree: $worktree"
  [[ "$(git -C "$worktree" rev-parse HEAD)" == "$frozen_commit" ]] || fail "rehearsal worktree is not at the frozen commit"
  [[ -z "$(git -C "$worktree" status --porcelain --untracked-files=normal)" ]] || fail "rehearsal worktree is not clean"
  while IFS= read -r path; do require_file "$worktree/$path"; done < <(json_lines '.source.compose_files')

  printf 'Frozen detached worktree ready at %s.\n' "$worktree"
}

prepare_corpus() {
  local checkout archive corpus_root expected_top_level marker temporary
  checkout="$(json_string '.source.recorded_checkout')"
  archive="$checkout/$(json_string '.corpus.relative_path')"
  corpus_root="${LEGACY_RAG_CORPUS_ROOT:-$(json_string '.corpus.default_extracted_root')}"
  expected_top_level="$(json_string '.corpus.expected_top_level')"
  marker="$corpus_root/.dolved-legacy-corpus-sha256"

  if [[ -d "$corpus_root" ]]; then
    [[ -f "$marker" ]] || fail "existing corpus root has no recovery marker: $corpus_root"
    [[ "$(<"$marker")" == "$(json_string '.corpus.sha256')" ]] || fail "existing corpus root marker does not match the frozen archive"
    [[ -d "$corpus_root/$expected_top_level" ]] || fail "existing corpus root has an unexpected layout"
    printf 'Frozen corpus already prepared at %s.\n' "$corpus_root"
    return
  fi

  temporary="$(mktemp -d "${TMPDIR:-/tmp}/dolved-legacy-corpus.XXXXXX")"
  chmod 0700 "$temporary"
  tar -xzf "$archive" -C "$temporary"
  [[ -d "$temporary/$expected_top_level" ]] || {
    rm -rf "$temporary"
    fail "frozen corpus archive has an unexpected layout"
  }
  printf '%s\n' "$(json_string '.corpus.sha256')" > "$temporary/.dolved-legacy-corpus-sha256"
  chmod 0600 "$temporary/.dolved-legacy-corpus-sha256"
  mv "$temporary" "$corpus_root"
  printf 'Frozen corpus prepared at %s.\n' "$corpus_root"
}

compose_command() {
  local worktree project environment_file overlay corpus_root
  worktree="${LEGACY_RAG_WORKTREE:-$(json_string '.source.default_rehearsal_worktree')}"
  project="$(json_string '.identity.compose_project')"
  environment_file="$(json_string '.private_inputs.environment_file')"
  overlay="$repository_root/$(json_string '.source.provider_free_overlay')"
  corpus_root="${LEGACY_RAG_CORPUS_ROOT:-$(json_string '.corpus.default_extracted_root')}"
  [[ -d "$corpus_root/$(json_string '.corpus.expected_top_level')" ]] || fail "prepared corpus root is unavailable: $corpus_root"
  export R28_CORPUS_ROOT="$corpus_root"

  COMPOSE=(docker compose --project-directory "$worktree" --project-name "$project" --env-file "$environment_file")
  while IFS= read -r path; do COMPOSE+=(-f "$worktree/$path"); done < <(json_lines '.source.compose_files')
  while IFS= read -r path; do COMPOSE+=(-f "$path"); done < <(json_lines '.private_inputs.override_files')
  COMPOSE+=(-f "$overlay")
}

verify_docker_assets() {
  require_command docker
  docker info >/dev/null 2>&1 || fail "Docker is not running"
  while IFS= read -r digest; do
    docker image inspect "$digest" >/dev/null 2>&1 || fail "required image is unavailable: $digest"
  done < <(jq -r '.runtime.images[].digest' "$manifest")
  while IFS= read -r volume; do
    docker volume inspect "$volume" >/dev/null 2>&1 || fail "required volume is unavailable: $volume"
  done < <(json_lines '.runtime.volumes')
  printf 'Recorded images and volumes verified.\n'
}

render_configuration() {
  verify_assets
  prepare_worktree
  prepare_corpus
  verify_docker_assets
  compose_command

  local rendered
  rendered="$(mktemp)"
  chmod 0600 "$rendered"
  "${COMPOSE[@]}" config --quiet
  "${COMPOSE[@]}" config --format json > "$rendered"

  jq -e '
    .networks.default.internal == true
    and ([.services.api, .services.ai] | all(.[];
      (.environment.OPENAI_API_KEY // "") == ""
      and (.environment.VOYAGE_API_KEY // "") == ""
      and (.environment.RETRIEVAL_PLANNER_API_KEY // "") == ""
      and (.environment.CONTEXTUALISER_API_KEY // "") == ""
      and (.environment.GENERATION_OPENAI_API_KEY // "") == ""))
    and .services.api.environment.RETRIEVAL_PLANNER_PROVIDER == "deterministic"
    and .services.api.environment.APP_ENV == "e2e"
    and .services.api.environment.CONTEXTUALISER_PROVIDER == "deterministic"
    and .services.api.environment.GENERATION_PROVIDER == "deterministic"
    and .services.ai.environment.ENVIRONMENT == "e2e"
    and .services.ai.environment.EMBEDDING_PROVIDER == "deterministic"
    and .services.ai.environment.SPARSE_EMBEDDING_PROVIDER == "deterministic"
    and .services.ai.environment.RERANKER_PROVIDER == "deterministic"
  ' "$rendered" >/dev/null || fail "rendered rehearsal is not provider-free and internally networked"

  local worktree expected_web_source actual_web_source
  worktree="${LEGACY_RAG_WORKTREE:-$(json_string '.source.default_rehearsal_worktree')}"
  expected_web_source="$worktree/apps/web"
  actual_web_source="$(jq -r '.services.web.volumes[] | select(.target == "/app") | .source' "$rendered")"
  [[ "$actual_web_source" == "$expected_web_source" ]] || fail "web source is not bound from the verified frozen worktree"

  while IFS= read -r excluded; do
    [[ " $(json_lines '.runtime.rehearsal_services' | tr '\n' ' ') " != *" $excluded "* ]] || fail "excluded service entered rehearsal set: $excluded"
  done < <(json_lines '.runtime.mutation_services_excluded')

  printf 'Provider-free isolated Compose configuration verified.\n'
  rm -f "$rendered"
}

rehearse() {
  [[ "${LEGACY_RAG_ALLOW_START:-}" == "1" ]] || fail "set LEGACY_RAG_ALLOW_START=1 to authorise the bounded start/health/stop rehearsal"
  render_configuration
  compose_command

  local running_before
  running_before="$("${COMPOSE[@]}" ps --status running --quiet)"
  [[ -z "$running_before" ]] || fail "the legacy project already has running containers; no service was changed"

  local services=()
  while IFS= read -r service; do services+=("$service"); done < <(json_lines '.runtime.rehearsal_services')

  cleanup_rehearsal() {
    "${COMPOSE[@]}" stop --timeout 30 >/dev/null 2>&1 || true
  }
  trap cleanup_rehearsal EXIT HUP INT TERM

  # Establish the stateful network endpoints before the one-shot role bootstrap is
  # allowed to run. A newly recreated internal network can otherwise report the
  # preserved PostgreSQL container healthy before Compose DNS has settled.
  "${COMPOSE[@]}" up --detach --no-build --force-recreate --wait --wait-timeout 180 postgres qdrant
  "${COMPOSE[@]}" up --detach --no-build --wait --wait-timeout 180 "${services[@]}"

  local started
  started="$("${COMPOSE[@]}" ps --status running --services)"
  for service in "${services[@]}"; do
    grep -qx "$service" <<< "$started" || fail "rehearsal service did not remain running: $service"
  done

  for excluded in $(json_lines '.runtime.mutation_services_excluded'); do
    if "${COMPOSE[@]}" ps --status running --services | grep -qx "$excluded"; then
      fail "excluded mutation service unexpectedly started: $excluded"
    fi
  done

  local bootstrap_id bootstrap_exit
  bootstrap_id="$("${COMPOSE[@]}" ps --all --quiet postgres-role-bootstrap)"
  [[ -n "$bootstrap_id" ]] || fail "database role bootstrap container was not created"
  bootstrap_exit="$(docker inspect --format '{{.State.ExitCode}}' "$bootstrap_id")"
  [[ "$bootstrap_exit" == "0" ]] || fail "database role bootstrap did not complete successfully"

  printf 'Provider-free restoration rehearsal reached healthy read-path services.\n'
  cleanup_rehearsal
  trap - EXIT HUP INT TERM
  [[ -z "$("${COMPOSE[@]}" ps --status running --quiet)" ]] || fail "legacy rehearsal services did not stop cleanly"
  printf 'Rehearsal services stopped; containers and preserved volumes remain available.\n'
}

case "$command" in
  validate) validate_manifest ;;
  verify-assets) verify_assets ;;
  prepare) verify_assets; prepare_worktree; prepare_corpus ;;
  render) render_configuration ;;
  rehearse) rehearse ;;
  help|-h|--help)
    cat <<'EOF'
Usage: scripts/recovery/legacy_custom_rag.sh COMMAND

Commands:
  validate       Verify the lock manifest, Git identities and committed inputs.
  verify-assets  Verify the frozen checkout, private inputs and corpus checksum.
  prepare        Create or verify the clean detached frozen worktree.
  render         Verify images, volumes and provider-free resolved Compose configuration.
  rehearse       Start, health-check and stop only the bounded read-path service set.

The rehearse command requires LEGACY_RAG_ALLOW_START=1. It never starts the publisher,
conversation worker, ingestion worker or migrator, and it applies an internal-network,
deterministic-provider overlay last.
EOF
    ;;
  *) fail "unknown command: $command" ;;
esac

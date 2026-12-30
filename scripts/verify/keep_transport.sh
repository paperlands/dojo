#!/usr/bin/env bash
# Reproduce the pinned repair and prove Keep's real-cluster transport contract.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD"
if [ -n "${PARTISAN_PATH:-}${MIX_BUILD_PATH:-}${MIX_DEPS_PATH:-}" ]; then
  echo "keep transport: unset custom dependency/build paths for this reproducible matrix" >&2
  exit 1
fi
run="${DOJO_LAN_RUN:-kt$$}"
partition="${MIX_TEST_PARTITION:-_$run}"
out="${KEEP_TRANSPORT_EVIDENCE:-$root/tmp/keep-transport/$run}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
step() {
  local name="$1"
  shift
  printf '%s:' "$name" >> "$out/commands.txt"
  printf ' %q' "$@" >> "$out/commands.txt"
  printf '\n' >> "$out/commands.txt"
  echo "[$name]"
  if "$@" > "$out/$name.log" 2>&1; then
    echo "  PASS"
  else
    echo "  FAIL: $out/$name.log" >&2
    return 1
  fi
}
{
  date -u +%Y-%m-%dT%H:%M:%SZ
  printf 'partisan_base='; git -C deps/partisan rev-parse HEAD
    deps/partisan/src/partisan_hyparview_peer_service_manager.erl \
    deps/partisan/src/partisan_peer_service_manager.erl \
    deps/partisan/src/partisan_plumtree_broadcast.erl \
    lib/dojo/keep/sync/partisan.ex \
    scripts/verify/keep_transport.sh scripts/verify/lan_node.exs \
    test/dojo/cluster/keep_lan_test.exs \
    test/support/transport_recovery_probe.ex test/dojo/cluster/transport_recovery_probe_test.exs \
    test/dojo/cluster/transport_invariants_test.exs scripts/verify/lan_test.sh \
    mix.exs Dockerfile .dockerignore .github/workflows/ci.yml .github/workflows/release.yml
} > "$out/provenance.txt"
step compile-test env MIX_ENV=test mix deps.compile partisan --include-children --force --no-deps-check
step compile-lan env MIX_ENV=lan mix deps.compile partisan --include-children --force --no-deps-check
step compile-app env MIX_ENV=test mix compile --no-deps-check
step artifact-test bash scripts/verify/partisan_artifact.sh test
step artifact-lan bash scripts/verify/partisan_artifact.sh lan
step unit bash scripts/verify/reconnect_unit.sh
step publication env RECONNECT_LAB_OUT="$out" bash scripts/verify/reconnect_publication.sh
step deterministic env MIX_TEST_PARTITION="$partition" mix test --no-compile
step lan env KEEP_TRANSPORT_EVIDENCE="$out" RECONNECT_LAB_OUT="$out" \
  DOJO_LAN_RUN="$run" MIX_TEST_PARTITION="$partition" \
  bash scripts/verify/lan_test.sh \
    test/dojo/cluster/keep_lan_test.exs \
    test/dojo/cluster/deferred_repair_lan_test.exs \
    test/dojo/cluster/transport_invariants_test.exs

echo "Keep transport matrix passed; evidence: $out"

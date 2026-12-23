#!/usr/bin/env bash
# Run the same spec-set publication assertions against the pin and the local build.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD"
pin=ab95e00e5dbda91dc669d1589480220506746c44
out="${RECONNECT_LAB_OUT:-$root/tmp/reconnect-evidence}"
mkdir -p "$out"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
mkdir -p "$scratch/pin" "$scratch/pinned" "$scratch/harness"
modules=(partisan_hyparview_peer_service_manager partisan_peer_service_manager partisan_peer_connections partisan_membership)
inputs=(include)
for module in "${modules[@]}"; do inputs+=("src/$module.erl"); done
git -C deps/partisan archive "$pin" "${inputs[@]}" | tar xf - -C "$scratch/pin"
for module in "${modules[@]}"; do
  erlc -W0 -I "$scratch/pin/include" -o "$scratch/pinned" "$scratch/pin/src/$module.erl"
done
erlc -W0 -o "$scratch/harness" deps/partisan/test/partisan_publication_probe.erl

run_arm() {
  local arm="$1" beams="$2" expected="$3" status
  set +e
  erl +S 2 -noshell -pa "$scratch/harness" "$beams" -pz "$root"/_build/test/lib/*/ebin \
    -eval "application:load(partisan), application:set_env(partisan, peer_ip, {127,0,0,1}),
      case partisan_publication_probe:run($arm) of ok -> halt(0); _ -> halt(3) end." \
    > "$out/publication-$arm.log" 2>&1
  status=$?
  set -e
  grep -qxF "$expected" "$out/publication-$arm.log"
  if [ "$arm" = pinned ]; then
    test "$status" -eq 3
    grep -qxF 'RESULT arm=pinned INVARIANT=VIOLATED' "$out/publication-$arm.log"
  else
    test "$status" -eq 0
    grep -qxF 'RESULT arm=guard INVARIANT=HOLDS' "$out/publication-$arm.log"
  fi
  echo "$arm: $expected (exit $status)"
}

run_arm pinned "$scratch/pinned" 'CHECKS total=36 ok=19 fail=17'
run_arm guard "$root/_build/test/lib/partisan/ebin" 'CHECKS total=36 ok=36 fail=0'
{
  printf '# Publication A/B: active-spec-set telemetry\n\n'
  printf '| arm | step | active | published | version delta | notify | peer_added |\n'
  printf '|---|---|---|---|---:|---:|---:|\n'
  for arm in pinned guard; do
    awk -v arm="$arm" '/^STEP / {
      for (i=3; i<=9; i++) sub(/^[^=]*=/, "", $i)
      printf "| %s | %s | %s | %s | %s | %s | %s |\n", arm, $2, $3, $5, $7, $8, $9
    }' "$out/publication-$arm.log"
  done
} > "$out/publication-table.md"
echo "table: $out/publication-table.md"

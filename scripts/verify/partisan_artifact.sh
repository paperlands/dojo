#!/usr/bin/env bash
# D070 witness: the dependency artifact root and the shipped app agree.
#
#   bash scripts/verify/partisan_artifact.sh [env]     (default: dev)
#
# Asserts, for the environment's build tree and (when present) the assembled
# release:
#   * all seven generated OTP modules exist as beams,
#   * partisan.app's :modules lists them,
#   * they load with the OTP source tree removed from the code path.
#
# This is the gate that makes "it compiled" and "it ships" two different claims.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1

ENV="${1:-dev}"
DEPS="${MIX_DEPS_PATH:-_build/$ENV/lib}"
PARTISAN="$DEPS/partisan/ebin"
GENERATED=(
  partisan_gen partisan_gen_event partisan_gen_server partisan_gen_statem
  partisan_gen_supervisor partisan_proc_lib partisan_sys
)

fail=0
note() { printf '  %-58s %s\n' "$1" "$2"; }

echo "partisan artifact check (env=$ENV, root=$PARTISAN)"

if [ ! -d "$PARTISAN" ]; then
  echo "  FAIL  no dependency ebin at $PARTISAN"
  exit 1
fi

missing=0
for m in "${GENERATED[@]}"; do
  [ -f "$PARTISAN/$m.beam" ] || { missing=$((missing + 1)); note "$m.beam" "MISSING"; }
done
[ "$missing" -eq 0 ] && note "generated beams (7)" "ok" || fail=1

MODULES_OK=$(erl -noshell -eval '
{ok, [{application, partisan, P}]} =
    file:consult("'"$PARTISAN"'/partisan.app"),
Ms = proplists:get_value(modules, P, []),
Need = [partisan_gen, partisan_gen_event, partisan_gen_server,
        partisan_gen_statem, partisan_gen_supervisor, partisan_proc_lib,
        partisan_sys],
Missing = [M || M <- Need, not lists:member(M, Ms)],
io:format("~p", [Missing]),
halt().' 2>/dev/null)

if [ "$MODULES_OK" = "[]" ]; then
  note "partisan.app :modules" "ok"
else
  note "partisan.app :modules" "MISSING $MODULES_OK"
  fail=1
fi

# Load with stdlib's source directory deliberately unreachable: a release has no
# OTP source, so a build that depends on runtime generation must fail here.
LOADED=$(erl -noshell -eval '
Stdlib = code:lib_dir(stdlib),
code:add_patha("'"$PARTISAN"'"),
case code:del_path(filename:join(Stdlib, "src")) of _ -> ok end,
Need = [partisan_gen, partisan_gen_server, partisan_gen_statem,
        partisan_gen_supervisor, partisan_gen_event, partisan_proc_lib,
        partisan_sys],
Bad = [M || M <- Need, code:ensure_loaded(M) =/= {module, M}],
io:format("~p", [Bad]),
halt().' 2>/dev/null)

if [ "$LOADED" = "[]" ]; then
  note "load without OTP source" "ok"
else
  note "load without OTP source" "FAILED $LOADED"
  fail=1
fi

if [ -d "_build/$ENV/rel/dojo/lib/partisan-$ENV" ]; then
  rel="$PWD/_build/$ENV/rel/dojo/lib/partisan-$ENV/ebin"
elif [ -d "_build/$ENV/rel/dojo/lib/partisan" ]; then
  rel="$PWD/_build/$ENV/rel/dojo/lib/partisan/ebin"
else
  rel=""
fi

if [ -n "$rel" ]; then
  rmissing=0
  for m in "${GENERATED[@]}"; do [ -f "$rel/$m.beam" ] || rmissing=$((rmissing + 1)); done
  [ "$rmissing" -eq 0 ] && note "release payload" "ok" || { note "release payload" "MISSING $rmissing"; fail=1; }
else
  note "release payload" "no release assembled (skipped)"
fi

[ "$fail" -eq 0 ] && echo "ok" || echo "FAILED"
exit "$fail"

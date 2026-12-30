#!/usr/bin/env bash
set -euo pipefail
case ${1:-all} in
    lean|tlc|all) ;;
    *) echo 'expected all, lean or tlc' >&2; exit 2 ;;
esac
here=$(cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

if [[ ${1:-all} != tlc ]]; then
    : "${MATHLIB_DIR:?point MATHLIB_DIR at a prepared mathlib4 checkout}"
    if [[ -t 0 && ${2:-} == --replay ]]; then echo 'expected histories on stdin' >&2; exit 2; fi
    node "$here/experiment.mjs" --lean "${@:2}" > "$work/Cuts.lean"
    count=$(grep -c '^example : Sound ' "$work/Cuts.lean")
    if [[ $# -lt 2 && "$count" != 162 ]]; then echo "expected 162 cuts; got $count" >&2; exit 1; fi
    (
        cd "$MATHLIB_DIR"
        lake env lean -DwarningAsError=true -R "$here" -o "$work/Acceptance.olean" "$here/Acceptance.lean"
        lake env bash -c 'LEAN_PATH="$1:$LEAN_PATH" lean -DwarningAsError=true "$1/Cuts.lean"' _ "$work"
    )
    echo "Lean: general theorem and $count observed decisions checked"
fi
if [[ ${1:-all} == lean ]]; then exit 0; fi

: "${TLA2TOOLS_JAR:?point TLA2TOOLS_JAR at tla2tools.jar}"
jar=$(realpath "$TLA2TOOLS_JAR")
cp "$here/OneHole.tla" "$work/"
cd "$work"
for policy in forget blind checked; do
    printf 'SPECIFICATION Spec\nCONSTANTS Keys = {a,b,c,d} Policy = "%s"\nINVARIANT Equivalent\n' "$policy" >model.cfg
    rc=0
    java -XX:+UseParallelGC -cp "$jar" tlc2.TLC -workers 1 -config model.cfg -metadir "$policy" OneHole >log 2>&1 || rc=$?
    echo "$policy"
    if [[ "$policy" == checked && "$rc" == 0 ]]; then
        grep 'distinct states found' log
    elif [[ "$policy" != checked && "$rc" != 0 ]] && grep -q 'Invariant Equivalent is violated' log; then
        grep -E '^State |^/\\ (bad|open)' log
    else
        cat log >&2
        exit 1
    fi
done

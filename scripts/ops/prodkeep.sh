#!/usr/bin/env bash
# prodkeep — pull a versioned backup of the prod Keep journal (SQLite) from Fly.
#
# The whole room lives in one file: /data/keep.db on app `thedojo`, on the
# `keep_data` volume (fly.toml). One machine, one writer, one file
# (id:kb-10) — so a plain copy of that file IS the whole store: every clan,
# every root, every keep, images and all.
#
# This script SFTP-pulls that file into a timestamped, never-overwritten
# backup under backups/keep/, checkpointing the WAL first so the copy is
# whole. Then it prints a census so you can see what you got.
#
# Usage:
#   scripts/ops/prodkeep.sh            # pull a fresh timestamped backup + census
#   scripts/ops/prodkeep.sh --census   # census the LATEST local backup, no pull
#   scripts/ops/prodkeep.sh --clan TJC # census one clan of the latest backup
#   scripts/ops/prodkeep.sh --list     # list the backups you already have
#   scripts/ops/prodkeep.sh --book     # render the report book from the latest backup
#   scripts/ops/prodkeep.sh --pdf      # typeset it: a PDF, newest hand first
#
# Env:
#   APP    Fly app name          (default: thedojo)
#   REMOTE Remote DB path        (default: /data/keep.db)
#   DEST   Local backup dir      (default: <repo>/backups/keep)
#
# Needs: flyctl (authed — `fly auth whoami`), sqlite3.

set -euo pipefail

APP=${APP:-thedojo}
REMOTE=${REMOTE:-/data/keep.db}
cd "$(dirname "$0")/../.." || exit 1
DEST=${DEST:-"$PWD/backups/keep"}

# Read a backup WITHOUT writing to it. A pulled -wal sidecar is replayed and
# checkpointed into the main file by any read-write open — which would rewrite
# the one thing this script promises never to overwrite.
q() { sqlite3 -readonly -column -header "$1" "$2"; }

# The newest backup, or a clear word about why there isn't one. `ls | head`
# under `set -e -o pipefail` exits before census() can say anything, so the
# emptiness is decided here, where the message can still be printed. It
# `return`s rather than exits — callers read it through `$(...)`, and an exit
# there would only kill the subshell and let the caller run on with "".
latest_backup() {
  local f
  f=$(ls -1t "$DEST"/keep-*.db 2>/dev/null | head -1 || true)
  [ -n "$f" ] || { echo "no backups under $DEST — run without a flag to pull one" >&2; return 1; }
  printf '%s' "$f"
}

# ── census: what a backup file holds ─────────────────────────────────────
# clan → title rows in the order they happened. A keep is a `snap`; keeps
# sharing a `target` are revisions of one work, distinct targets under one
# root are separate works by the same hand (id:kb-12, id:ka-works-bind).
census() {
  local db=$1 clan=${2:-}
  [ -f "$db" ] || { echo "no backup at $db" >&2; exit 1; }
  echo "== $db =="
  echo "-- clans --"
  q "$db" \
    "SELECT clan, COUNT(*) AS keeps, COUNT(DISTINCT root) AS roots,
            COUNT(DISTINCT target) AS works FROM keeps GROUP BY clan;"
  echo
  # SQLite has no bind syntax on the CLI's one-shot form, so double the quotes:
  # a clan is an operator's argument, but an unescaped one silently defeats the
  # filter (`--clan "X' OR 1=1 --"` returns every row) and breaks any real name
  # carrying an apostrophe.
  local where="" esc=${clan//\'/\'\'}
  [ -n "$clan" ] && where="WHERE clan='$esc'"
  echo "-- keeps ${clan:+($clan) }--"
  q "$db" "
    SELECT substr(id,1,10)    AS id,
           clan,
           substr(root,1,8)   AS root,
           substr(target,1,8) AS work,
           json_extract(message,'\$.title') AS title,
           datetime(ts_t/1000,'unixepoch')  AS ts_utc,
           (image IS NOT NULL) AS img
    FROM keeps $where ORDER BY ts_t;"

  # `works` is the second continuant (id:ka-works-bind) and every ?fork=<work_id>
  # link resolves through it. A backup where the backfill did not run looks fine
  # in the keeps census and 404s in the wild, so count it where it can be seen.
  if [ "$(sqlite3 -readonly "$db" \
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='works';")" = 1 ]; then
    echo
    echo "-- works --"
    q "$db" "SELECT (SELECT COUNT(*) FROM works) AS bound,
                    (SELECT COUNT(DISTINCT target) FROM keeps WHERE target IS NOT NULL) AS seen;"
  fi
}

case "${1:-}" in
  --list)
    ls -lh "$DEST"/keep-*.db 2>/dev/null || echo "no backups yet under $DEST"
    exit 0 ;;
  --census)
    db=$(latest_backup) || exit 1
    census "$db" ""
    exit 0 ;;
  --clan)
    db=$(latest_backup) || exit 1
    census "$db" "${2:?--clan needs a clan name}"
    exit 0 ;;
  --book)
    db=$(latest_backup) || exit 1
    exec node "$PWD/scripts/ops/keepbook.mjs" "$db" "${@:2}" ;;
  --pdf)
    # One walk, two faces: keepbook.mjs reads the journal once and hands the
    # model to the typesetter over a pipe, so the PDF cannot disagree with the
    # HTML book about what a hand is or what changed between two presses.
    db=$(latest_backup) || exit 1
    shift
    out="$DEST/keepbook.pdf"
    clan=()
    while [ $# -gt 0 ]; do
      case $1 in
        --clan) clan=(--clan "$2"); shift 2 ;;
        --out)  out=$2; shift 2 ;;
        *) shift ;;
      esac
    done
    node "$PWD/scripts/ops/keepbook.mjs" "$db" --json "${clan[@]}" \
      | node "$PWD/scripts/ops/keepbook-pdf.mjs" - --out "$out"
    exit 0 ;;
esac

# ── pull ─────────────────────────────────────────────────────────────────
mkdir -p "$DEST"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
out="$DEST/keep-$stamp.db"

# A half-written pull must not survive to become the newest file on disk —
# `--census` picks `latest` by mtime and would hand you the stub.
trap 'st=$?; [ $st -eq 0 ] || { rm -f "$out" "$out-wal"; \
  echo "pull failed (exit $st) — removed partial $out" >&2; }' EXIT

# Checkpoint the WAL into the main file so one plain copy is the whole store.
# Best-effort: on a quiet machine the WAL is usually already empty, and the
# release image carries no sqlite3 CLI, so this usually no-ops and the guard
# below is what actually does the work. (The whole-store upgrade the day it
# matters is `VACUUM INTO` through the release's rpc, which is consistent
# under a live writer where a plain file copy is not.)
echo "checkpointing WAL on $APP ..." >&2
fly ssh console -a "$APP" -C \
  "sqlite3 $REMOTE 'PRAGMA wal_checkpoint(TRUNCATE);'" 2>/dev/null \
  || echo "  (checkpoint skipped — will verify WAL size after pull)" >&2

echo "pulling $APP:$REMOTE -> $out ..." >&2
fly ssh sftp get "$REMOTE" "$out" -a "$APP"

# Guard: if a non-empty WAL survived the checkpoint, recent writes may be
# missing from the copy. Pull it too — sqlite3 will replay it.
#
# Keep only digits. `[ "$x" -gt 0 ]` on non-numeric output (a flyctl banner on
# stdout, an error string) is a shell error inside `if`, which is FALSE — so an
# unparsed size skips the guard precisely when the copy may be short. Fail loud
# instead: unreadable is not the same as empty.
walraw=$(fly ssh console -a "$APP" -C "stat -c%s ${REMOTE}-wal" 2>/dev/null || true)
walsize=$(printf '%s' "$walraw" | tr -cd '0-9')
if [ -n "$walraw" ] && [ -z "$walsize" ]; then
  echo "WARNING: could not read ${REMOTE}-wal size (got: $walraw) — pulling it blind" >&2
  fly ssh sftp get "${REMOTE}-wal" "${out}-wal" -a "$APP" || true
elif [ "${walsize:-0}" -gt 0 ]; then
  echo "WARNING: ${REMOTE}-wal is $walsize B — pulling alongside for a whole read" >&2
  fly ssh sftp get "${REMOTE}-wal" "${out}-wal" -a "$APP" || true
fi

# A short SFTP transfer yields a file that still looks like a backup. Ask the
# disk, before the symlink promises anyone this copy is whole.
echo "verifying ..." >&2
ok=$(sqlite3 -readonly "$out" "PRAGMA integrity_check;" 2>&1 | head -1)
[ "$ok" = "ok" ] || { echo "REFUSED: $out failed integrity_check: $ok" >&2; exit 1; }

ln -sf "$(basename "$out")" "$DEST/keep-latest.db"
echo "backup written: $out" >&2
echo >&2
census "$out" ""

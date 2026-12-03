#!/usr/bin/env bash
#
# verify_lab_notes.sh
# ---------------------------------------------------------------------------
# Checks which of this chat's changes actually reached the server.
# Run from ~/services/lab-notes.
#
#   - Host files are checked for every marker.
#   - features/*/router.py (and any .py) are ALSO checked inside the running
#     container, because routers are baked into the image: a file can be correct
#     on the host yet stale in the running container if it wasn't rebuilt/recreated.
#   - Static files (static/features/*.js, core.js, index.dev.html) are bind-mounted,
#     so the host check is authoritative for them.
#   - JS markers are ALSO checked in the built bundle static/index.html, to catch a
#     missing `python3 build.py` run (front-end edits don't take effect until built).
#
# Each marker was confirmed to exist in the final version of its file before this
# script was generated. A MISSING result therefore means "did not reach this layer",
# not "marker never existed".
# ---------------------------------------------------------------------------

set -u
cd "$(dirname "$0")" 2>/dev/null || true
# Expect to be run from ~/services/lab-notes
if [ ! -f build.py ] || [ ! -d features ]; then
  echo "ERROR: run this from ~/services/lab-notes (build.py and features/ not found here)."
  exit 2
fi

OK=0
MISS=0
declare -a MISSING_LINES

pass() { OK=$((OK+1)); printf 'OK       %-34s %-46s %s\n' "$1" "$2" "$3"; }
fail() { MISS=$((MISS+1)); printf 'MISSING  %-34s %-46s %s\n' "$1" "$2" "$3"; MISSING_LINES+=("$1 | $2 | marker: $3"); }

# host_check <path> <feature-desc> <marker>
host_check() {
  local path="$1" desc="$2" marker="$3"
  if [ -f "$path" ] && grep -q -- "$marker" "$path" 2>/dev/null; then
    pass "$path" "$desc" "$marker"
  else
    fail "$path" "$desc" "$marker"
  fi
}

# container_check <app-path> <feature-desc> <marker>
# Checks inside the running container (routers are baked into the image).
container_check() {
  local path="$1" desc="$2" marker="$3"
  local n
  n=$(docker compose exec -T lab-notes grep -c -- "$marker" "/app/$path" 2>/dev/null | tr -d '\r')
  if [ -n "$n" ] && [ "$n" -gt 0 ] 2>/dev/null; then
    pass "container:/app/$path" "$desc" "$marker"
  else
    fail "container:/app/$path" "$desc" "$marker"
  fi
}

# bundle_check <feature-desc> <marker>  — checks the built bundle static/index.html
bundle_check() {
  local desc="$1" marker="$2"
  if [ -f static/index.html ] && grep -q -- "$marker" static/index.html 2>/dev/null; then
    pass "static/index.html" "$desc (bundled)" "$marker"
  else
    fail "static/index.html" "$desc (bundled — run python3 build.py?)" "$marker"
  fi
}

echo "=============================================================================="
echo " BACKEND: features/cloning/router.py   (host + container)"
echo "=============================================================================="
# marker | description
CLONING_ROUTER=(
  "_random_pad|Random GC-balanced flanking pad (replaces poly-T)"
  "_best_flanks_for|Per-insert pad/spacer complexity search"
  "_complexity_report|IDT-like synthesis-complexity pre-check"
  "_validate_insert_frame|Insert reading-frame / frameshift validation"
  "gc_is_blocker|Flag when insert GC (not pads) blocks synthesis"
  "BulkAssembleGblocksRequest|Bulk assemble gBlocks -> plasmids (model)"
  "bulk-assemble-gblocks|Bulk assemble endpoint path"
  "source of truth|Parse endpoint trusts DB seq over stale .gb file"
  "subcategory|Sub-project (subcategory) on gBlock save"
)
for e in "${CLONING_ROUTER[@]}"; do
  m="${e%%|*}"; d="${e#*|}"
  host_check "features/cloning/router.py" "$d" "$m"
  container_check "features/cloning/router.py" "$d" "$m"
done

echo "=============================================================================="
echo " BACKEND: features/import_data/router.py   (host + container)"
echo "=============================================================================="
IMPORT_ROUTER=(
  "next_gblock_name|gMR auto-numbering endpoint (function)"
  "gblocks/next-name|gMR auto-numbering endpoint (route path)"
  "optimised_cds|Part CDS annotation (optimised_cds part_type)"
)
for e in "${IMPORT_ROUTER[@]}"; do
  m="${e%%|*}"; d="${e#*|}"
  host_check "features/import_data/router.py" "$d" "$m"
  container_check "features/import_data/router.py" "$d" "$m"
done

echo "=============================================================================="
echo " FRONTEND: static/features/cloning.js   (host, bind-mounted)"
echo "=============================================================================="
CLONING_JS=(
  "_adGbbOpenSaveModal|Detailed gBlock save modal (project/subproject/name)"
  "gbb-sv-subcat|Save modal sub-project field"
  "_adGbbAssembleAll|Assemble all -> plasmids button/handler"
  "_adGbbSavePlasmids|Save assembled plasmids handler"
  "_adGbbReoptimise|Re-optimise-at-lower-GC handoff to Codon tool"
  "_adGbbTrimAlign|Frame trim-and-realign action"
  "Frame problem|Reading-frame red-flag UI label"
  "var g = _cl.ad.gblockbatch|Fix: define g in _clRenderGbbResult (ReferenceError)"
)
for e in "${CLONING_JS[@]}"; do
  m="${e%%|*}"; d="${e#*|}"
  host_check "static/features/cloning.js" "$d" "$m"
done

echo "=============================================================================="
echo " FRONTEND: static/features/codon.js   (host, bind-mounted)"
echo "=============================================================================="
CODON_JS=(
  "cod-addstop|Append-stop checkbox id (DOM-read fix)"
  "source of truth|_codBatchOptions reads checkbox DOM at click time"
  "load from Excel/CSV|Upload loads into box (no auto-optimise at t=0)"
  "window._cod = _cod|Persist _cod state across script re-eval"
  "_codReoptimiseSeed|Consume re-optimise handoff from gBlock Bin"
)
for e in "${CODON_JS[@]}"; do
  m="${e%%|*}"; d="${e#*|}"
  host_check "static/features/codon.js" "$d" "$m"
done

echo "=============================================================================="
echo " BUILT BUNDLE: static/index.html   (catches missing python3 build.py)"
echo "=============================================================================="
BUNDLE=(
  "_adGbbAssembleAll|cloning.js: assemble-all reached bundle"
  "_adGbbTrimAlign|cloning.js: frame trim-align reached bundle"
  "Frame problem|cloning.js: frame-flag UI reached bundle"
  "_adGbbOpenSaveModal|cloning.js: save modal reached bundle"
  "cod-addstop|codon.js: addStop fix reached bundle"
  "load from Excel/CSV|codon.js: upload-loads-only reached bundle"
)
for e in "${BUNDLE[@]}"; do
  m="${e%%|*}"; d="${e#*|}"
  bundle_check "$d" "$m"
done

echo "=============================================================================="
echo " REGISTRATION: FEATURE_ORDER (build.py) + sidebar nav (index.dev.html)"
echo "=============================================================================="
# Every static/features/*.js this chat relies on must be listed in FEATURE_ORDER.
for feat in cloning codon; do
  if grep -q "\"$feat\"" build.py 2>/dev/null || grep -q "'$feat'" build.py 2>/dev/null; then
    pass "build.py" "FEATURE_ORDER includes '$feat'" "$feat"
  else
    fail "build.py" "FEATURE_ORDER includes '$feat'" "$feat"
  fi
done
# Codon Tools sidebar entry: it lives under the static DNA section in index.dev.html
if grep -q "Codon Tools" static/index.dev.html 2>/dev/null; then
  pass "static/index.dev.html" "Codon Tools nav item present" "Codon Tools"
elif grep -q "registerNav" static/core.js 2>/dev/null && grep -q "Codon Tools" static/core.js 2>/dev/null; then
  pass "static/core.js" "Codon Tools nav via registerNav" "Codon Tools"
else
  fail "static/index.dev.html" "Codon Tools nav item (sidebar)" "Codon Tools"
fi
# DNA sidebar section grouping (added this chat)
if grep -q ">DNA<" static/index.dev.html 2>/dev/null; then
  pass "static/index.dev.html" "DNA sidebar section grouping" ">DNA<"
else
  fail "static/index.dev.html" "DNA sidebar section grouping" ">DNA<"
fi

echo
echo "=============================================================================="
echo " SUMMARY"
echo "=============================================================================="
echo "  OK:      $OK"
echo "  MISSING: $MISS"
if [ "$MISS" -gt 0 ]; then
  echo
  echo "  Missing items (grouped by path):"
  printf '%s\n' "${MISSING_LINES[@]}" | sort | awk -F' \\| ' '
    { if ($1 != last) { print "    " $1; last=$1 } print "        - " $2 "   (" $3 ")" }'
  echo
  echo "  Hints:"
  echo "    * MISSING on container:/app/... but OK on host  -> rebuild+recreate:"
  echo "        docker compose build --no-cache lab-notes && docker compose up -d --force-recreate lab-notes"
  echo "    * MISSING in static/index.html but OK in the .js -> run: python3 build.py"
  echo "    * MISSING on host for a static .js               -> the file never reached the server (re-copy)."
fi
echo "=============================================================================="
exit 0

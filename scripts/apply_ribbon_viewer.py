#!/usr/bin/env python3
"""
Swap the protein detail viewer's 3Dmol plumbing for RibbonUI.

Run once from the repo root, on a branch, then build:

    python3 scripts/apply_ribbon_viewer.py
    python3 build.py

It edits static/features/protein.js only. Every edit is anchored to text
that must occur exactly once; if an anchor has drifted the script stops
without writing anything, so a half-applied patch is impossible. Running
it twice is a no-op.

What changes
------------
* The CDN loader (_pvEnsureLib and friends) goes. Ribbon / RibbonUI are
  bundled by build.py via FEATURE_ORDER, ahead of protein.js.
* _prMountViewer mounts one RibbonUI panel (or calls ui.load() on the
  existing one when the structure changes) and passes the file's own
  residue numbers straight through; the old assumption that a model
  starts at residue 1 is gone with the sequence box.
* _prCaptureThumb snapshots via ui.png() and posts to the unchanged
  thumbnail endpoint. Auto-capture on first render is preserved.
* The viewer bar shrinks to the structure picker + "Set card image":
  the panel owns colour, show, reset, spin, save-picture, fullscreen,
  ligands, the value chart and the sequence list.
* _prDisposeViewer() runs at the top of renderProtein() and before any
  remount, so WebGL contexts and listeners do not leak across re-renders.

The viewer files themselves (static/features/ribbon.js,
static/features/ribbon-ui.js) and the build.py / index.dev.html wiring
are committed alongside this script; this patch only touches protein.js.
"""
from pathlib import Path
import sys

PATH = Path(__file__).resolve().parent.parent / "static" / "features" / "protein.js"

failures = []


def expect_once(old, new, label):
    global text
    n = text.count(old)
    if n != 1:
        failures.append("%s: anchor occurs %d times (expected 1)" % (label, n))
        return
    text = text.replace(old, new, 1)
    print("  ok  %s" % label)


def replace_between(start, end, new, label):
    """Replace everything from start (inclusive) to end (exclusive)."""
    global text
    if text.count(start) != 1:
        failures.append("%s: start marker occurs %d times (expected 1)" % (label, text.count(start)))
        return
    if text.count(end) != 1:
        failures.append("%s: end marker occurs %d times (expected 1)" % (label, text.count(end)))
        return
    i = text.index(start)
    j = text.index(end)
    if j <= i:
        failures.append("%s: end marker is not after start marker" % label)
        return
    text = text[:i] + new + text[j:]
    print("  ok  %s" % label)


def main():
    global text
    text = PATH.read_text()
    if "RibbonUI.mount" in text and "_prDisposeViewer" in text:
        print("protein.js already uses RibbonUI; nothing to do.")
        return 0

    print("Patching %s" % PATH)

    # ── header comments ────────────────────────────────────────────────
    expect_once(
        "  detail   \u2014 one protein, full screen: big 3D viewer, a wide table of",
        "  detail   \u2014 one protein, full screen: big Ribbon viewer, a wide table of",
        "header: viewer name",
    )
    expect_once(
        "// Thumbnails: the browser renders the structure with 3Dmol anyway, so when",
        "// Thumbnails: the browser renders the structure with RibbonUI anyway, so when",
        "header: thumbnail note",
    )

    # ── state ──────────────────────────────────────────────────────────
    expect_once(
        r"""var _pv = {
  lib: null, loading: null, viewers: {}, mode: {}, style: {},
  structureFor: {}, meta: {}, text: {}, shot: {}
};""",
        r"""var _pv = {
  lib: null, loading: null, viewers: {}, mode: {}, style: {},
  structureFor: {}, meta: {}, text: {}, shot: {},
  ui: null, uiId: null
};""",
        "state: add mounted RibbonUI handle",
    )

    # ── CDN loader -> Ribbon helpers ───────────────────────────────────
    replace_between(
        "/* \u2500\u2500 3Dmol, loaded on demand",
        "/* \u2500\u2500 data",
        r"""/* ── Ribbon viewer (bundled: static/features/ribbon.js, ribbon-ui.js) ── */
// What the file's B column means, when the page knows. RCSB entries carry
// crystallographic B-factors; Boltz output carries pLDDT. Anything else
// is left for RibbonUI to inspect (its guessKind reads the headers and
// checks whether the B-factors are flat).
function _pvKind(struct) {
  var src = struct.source || '';
  if (/rcsb/i.test(src)) return 'bfactor';
  if (/boltz/i.test(src)) return 'plddt';
  return null;
}

// One viewer at a time. Re-rendering the page destroys the panel's DOM,
// but not its WebGL context or listeners, so dispose before replacing it.
function _prDisposeViewer() {
  if (_pv.ui) { try { _pv.ui.dispose(); } catch (e) {} }
  _pv.ui = null;
  _pv.uiId = null;
}

""",
        "loader -> Ribbon helpers",
    )

    # ── dispose on every top-level re-render ───────────────────────────
    expect_once(
        "async function renderProtein(el) {\n  if (!_pr.loaded) await _prLoadAll();",
        "async function renderProtein(el) {\n  _prDisposeViewer();\n  if (!_pr.loaded) await _prLoadAll();",
        "renderProtein: dispose previous viewer",
    )

    # ── viewer bar: picker + Set card image only; legend goes ─────────
    replace_between(
        "  // \u2500\u2500 viewer\n",
        "  if (!structs.length) h += _prNoStructurePrompt(p);",
        r"""  // ── viewer: the RibbonUI panel owns colour, show, reset, spin,
  // save-picture, fullscreen, ligands, the value chart and the
  // sequence list. All this page keeps is the structure picker and
  // the server-side card image.
  h += '<div class="pr-viewer-bar">';
  if (structs.length) {
    var chosen = _pv.structureFor[p.id] || structs[0].id;
    h += '<select class="pr-select pr-vsel" data-act="pick-structure" data-id="' + p.id + '">';
    structs.forEach(function(s) {
      h += '<option value="' + s.id + '"' + (Number(chosen) === Number(s.id) ? ' selected' : '') + '>' +
           esc(s.name || s.filename) + '</option>';
    });
    h += '</select>';
    h += '<button class="pr-btn" data-act="vshot" data-id="' + p.id + '" title="Use the current view as this protein\u2019s card picture">Set card image</button>';
  } else {
    h += '<span class="muted pr-hint">No structure yet \u2014 upload one or pull a PDB entry from the Structures tab, or run Boltz.</span>';
  }
  h += '</div>';
  h += '<div class="pr-viewer pr-viewer-big" id="pr-viewer-' + p.id + '"><div class="pr-viewer-msg">' +
       (structs.length ? 'Loading viewer\u2026' : 'Nothing to show yet.') + '</div></div>';

""",
        "detail: slim viewer bar, no legend",
    )

    # ── sequence box goes (the panel has its own sequence list) ───────
    replace_between(
        "  // \u2500\u2500 sequence, selectable and mirrored into the viewer",
        "  // \u2500\u2500 analysis, inline",
        "",
        "detail: drop sequence section",
    )
    expect_once(
        "  _prBindRoot();\n  _prBindSeqBox();",
        "  _prBindRoot();",
        "detail: drop _prBindSeqBox call",
    )
    replace_between(
        "// One span per residue so a drag can be mapped to residue numbers and",
        "function _prStructuresInline(p) {",
        "",
        "drop _prSeqBoxHTML",
    )
    replace_between(
        "// Selection in the sequence box -> 3Dmol. Residue indices are 1-based and",
        "/* \u2500\u2500 tool windows: float or dock",
        "",
        "drop _prBindSeqBox and _pvHighlight",
    )

    # ── mount: RibbonUI, ui.load() on structure switch ────────────────
    replace_between(
        "/* \u2500\u2500 viewer",
        "function _pvInspect(viewer, struct) {",
        r"""/* ── viewer ───────────────────────────────────────────────────────────── */
async function _prMountViewer(id) {
  var p = _prById(id);
  if (!p) return;
  var host = document.getElementById('pr-viewer-' + id);
  if (!host) return;
  var structs = _prStructuresFor(id);
  if (!structs.length) {
    _prDisposeViewer();
    host.innerHTML = '<div class="pr-viewer-msg">Nothing to show.</div>';
    return;
  }

  var sid = _pv.structureFor[id] || structs[0].id;
  _pv.structureFor[id] = sid;
  var struct = structs.filter(function(s) { return Number(s.id) === Number(sid); })[0] || structs[0];
  if (struct.file_kind === 'fasta') {
    _prDisposeViewer();
    host.innerHTML = '<div class="pr-viewer-msg">That file is a sequence, not a structure.</div>';
    return;
  }
  if (typeof RibbonUI === 'undefined') {
    host.innerHTML = '<div class="pr-viewer-msg">The 3D viewer did not load.</div>';
    return;
  }
  var opts = {
    url: '/api/protein/structures/' + struct.id + '/download',
    format: struct.file_kind === 'cif' ? 'cif' : 'pdb',
    name: struct.name || struct.filename,
    background: '#f7f4ee'
  };
  var kind = _pvKind(struct);
  if (kind) opts.kind = kind;

  if (!(_pv.ui && Number(_pv.uiId) === Number(id))) {
    _prDisposeViewer();
    host.innerHTML = '';
    _pv.ui = RibbonUI.mount(host, { background: '#f7f4ee' });
    _pv.uiId = id;
  }
  var ok = await _pv.ui.load(opts);
  // First render of a structure with no card picture yet: capture one.
  if (ok && !p.has_thumbnail && !_pv.shot[id]) {
    _pv.shot[id] = true;
    setTimeout(function() { _prCaptureThumb(id, true); }, 700);
  }
}

""",
        "mount: RibbonUI",
    )

    # ── inspect / style / apply / legend / bar refresh go ─────────────
    replace_between(
        "function _pvInspect(viewer, struct) {",
        "// Snapshot the live canvas",
        "",
        "drop inspect/style/apply/legend/refresh",
    )

    # ── thumbnail capture via ui.png() ────────────────────────────────
    replace_between(
        "// Snapshot the live canvas",
        "/* \u2500\u2500 CDS scan",
        r"""// Snapshot the live panel and store it server-side as this protein's card
// picture. RibbonUI's png() draws the current view straight to a data URL.
async function _prCaptureThumb(id, quiet) {
  var host = document.getElementById('pr-viewer-' + id);
  if (!_pv.ui || Number(_pv.uiId) !== Number(id) || !host || !host.querySelector('.rb')) {
    if (!quiet) toast('Open the viewer first', true);
    return;
  }
  var uri;
  try { uri = _pv.ui.png(); } catch (e) { uri = null; }
  if (!uri) { if (!quiet) toast('Could not capture the view', true); return; }
  try {
    await api('POST', '/api/protein/proteins/' + id + '/thumbnail', { png: uri });
    var p = _prById(id);
    if (p) p.has_thumbnail = true;
    if (!quiet) toast('Card image set');
  } catch (e) { if (!quiet) toast('Could not save the image: ' + (e.message || e), true); }
}

""",
        "capture: ui.png()",
    )

    # ── handlers that only existed for 3Dmol go ───────────────────────
    expect_once(
        "      _pv.structureFor[pid] = t.value;\n      delete _pv.mode[pid];\n      _prMountViewer(pid);",
        "      _pv.structureFor[pid] = t.value;\n      _prMountViewer(pid);",
        "pick-structure: drop mode reset",
    )
    replace_between(
        "  else if (act === 'sel-clear') {",
        "  else if (act === 'open-boltz')",
        "",
        "drop sel-clear handler",
    )
    expect_once(
        r"""  else if (act === 'vstyle') { _pv.style[id] = btn.getAttribute('data-val'); _pvApply(id); _prRefreshViewerBar(id); }
  else if (act === 'vmode') { _pv.mode[id] = btn.getAttribute('data-val'); _pvApply(id); _prRefreshViewerBar(id); }
  else if (act === 'vreset') { var v = _pv.viewers[id]; if (v) { v.zoomTo(); v.render(); } }
""",
        "",
        "drop vstyle/vmode/vreset handlers",
    )
    expect_once(
        "    _pv.structureFor[id] = btn.getAttribute('data-sid');\n    delete _pv.mode[id];\n    _prMountViewer(id);",
        "    _pv.structureFor[id] = btn.getAttribute('data-sid');\n    _prMountViewer(id);",
        "view-structure: drop mode reset",
    )
    expect_once(
        "    var sid = btn.getAttribute('data-sid');\n    delete _pv.text[sid];\n",
        "    var sid = btn.getAttribute('data-sid');\n",
        "del-structure: drop text cache clear",
    )
    expect_once(
        "    _pv.structureFor[id] = st.id; delete _pv.mode[id];",
        "    _pv.structureFor[id] = st.id;",
        "open variant model: drop mode reset",
    )

    # ── newly uploaded / fetched structures should be the one shown ──
    expect_once(
        r"""    var resp = await fetch('/api/protein/proteins/' + id + '/structures', { method: 'POST', body: fd });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    toast('Structure uploaded');""",
        r"""    var resp = await fetch('/api/protein/proteins/' + id + '/structures', { method: 'POST', body: fd });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    var saved = await resp.json();
    if (saved && saved.id) _pv.structureFor[id] = saved.id;
    toast('Structure uploaded');""",
        "upload: show the new file",
    )
    expect_once(
        "    await api('POST', '/api/protein/proteins/' + id + '/pdb-fetch', { pdb_id: pdbId });",
        "    var saved = await api('POST', '/api/protein/proteins/' + id + '/pdb-fetch', { pdb_id: pdbId });\n    if (saved && saved.id) _pv.structureFor[id] = saved.id;",
        "pdb-fetch: show the new file",
    )

    # ── CSS: panel needs at least 620px of height; dead rules go ──────
    expect_once(
        "'.pr-viewer-big{height:calc(100vh - var(--pr-dock-h,46px) - 330px);min-height:320px}' +",
        "'.pr-viewer-big{height:calc(100vh - var(--pr-dock-h,46px) - 330px);min-height:620px}' +",
        "css: viewer height floor",
    )
    replace_between(
        "  '.pr-legend{display:flex",
        "  '.pr-vtable{display:grid",
        "",
        "css: drop legend rules",
    )
    replace_between(
        "  '.pr-selinfo{font-family",
        "  '.pr-prompt{display:flex",
        "",
        "css: drop sequence box rules",
    )

    # ── final checks ──────────────────────────────────────────────────
    for needle in ("RibbonUI.mount", "_prDisposeViewer", "_pvKind(struct)", "ui.png()"):
        if needle not in text:
            failures.append("missing expected: %s" % needle)
    for gone in ("$3Dmol", "3Dmol", "unpkg", "jsdelivr", "_pvEnsureLib", "_pvApply",
                 "_pvStyleSpec", "_pvLegend", "_prRefreshViewerBar", "_pvHighlight",
                 "_prBindSeqBox", "_prSeqBoxHTML", "pngURI", "createViewer",
                 "pr-legend", "pr-seqbox", "pr-aa", "sel-clear", "vstyle", "vmode", "vreset"):
        if gone in text:
            failures.append("still present: %s" % gone)

    if failures:
        print("\nRefusing to write; anchors do not match main:")
        for f in failures:
            print("  - " + f)
        return 1
    PATH.write_text(text)
    print("Done: %s now mounts RibbonUI." % PATH)
    return 0


if __name__ == "__main__":
    sys.exit(main())

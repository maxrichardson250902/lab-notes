#!/usr/bin/env python3
"""
Build script: combines static/index.dev.html + static/core.js + static/features/*.js
into static/index.html with all JS inlined.

Run: python build.py
"""
import re
from pathlib import Path

STATIC = Path(__file__).parent / "static"
DEV_HTML = STATIC / "index.dev.html"
OUT_HTML = STATIC / "index.html"

# Order matters — core first, then features in the order the dev HTML lists them.
# Any feature file NOT in this list is silently skipped, even if it exists on
# disk — the docstring above is misleading (there's no glob). If you add a new
# feature file under static/features/, ADD ITS NAME TO THIS LIST or clicking
# the buttons it wires up will silently no-op.
FEATURE_ORDER = [
    "notebook", "wf_editor", "workflow", "wf_plan", "protocols", "summaries","pipeline" ,"addform",
     "scratch", "reminders", "hours", "gel_annotation", "gel_plan", "timeline",
    "plan_converter","circuits","cloning","codon","ribbon","ribbon-ui","protein","fold_launcher","boltz","sanger", "papers", "dilution","import_data", "datalab_core", "datalab", "datalab_plate_core", "datalab_plate", "datalab_stats", "datalab_fit", "datalab_report_core", "datalab_report", "datalab_figure_core", "datalab_figure", "datalab_template_core", "datalab_template", "datalab_export_core", "datalab_export", "sanger_link","backup","tm_calc",  "import", "enrichment",
    "llm_status",
    "ask_llm",
    "llm_chat",
    "settings",
    "projects",
]


def build():
    html = DEV_HTML.read_text()

    # Inline CSS — replace the stylesheet link with a <style> block
    css_path = STATIC / "style.css"
    if css_path.exists():
        css = css_path.read_text()
        html = html.replace(
            '<link rel="stylesheet" href="/static/style.css">',
            f'<style>\n{css}\n</style>'
        )

    # Collect all JS
    js_parts = []
    js_parts.append(f"// ── core.js ──\n{(STATIC / 'core.js').read_text()}")
    for name in FEATURE_ORDER:
        path = STATIC / "features" / f"{name}.js"
        if path.exists():
            js_parts.append(f"// ── {name}.js ──\n{path.read_text()}")
        else:
            print(f"  WARN: {path} not found, skipping")

    # Global singletons that live outside features/. Loaded AFTER all features
    # so any wired-up buttons calling window.protoTimer* find the API present.
    top_level_singletons = ["proto-timer.js"]
    for fname in top_level_singletons:
        path = STATIC / fname
        if path.exists():
            js_parts.append(f"// ── {fname} ──\n{path.read_text()}")
        else:
            print(f"  WARN: {path} not found, skipping")

    all_js = "\n\n".join(js_parts)

    # Replace the script tags block with a single inline <script>
    start_marker = "<!-- SCRIPTS_START -->"
    end_marker = "<!-- SCRIPTS_END -->"
    start_idx = html.index(start_marker)
    end_idx = html.index(end_marker) + len(end_marker)
    html = html[:start_idx] + f'<script>\n{all_js}\n\nboot();\n</script>' + html[end_idx:]

    OUT_HTML.write_text(html)
    lines = html.count("\n") + 1
    print(f"Built {OUT_HTML} ({lines} lines)")


if __name__ == "__main__":
    build()

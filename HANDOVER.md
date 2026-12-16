# Lab Notes: handover (16 Dec 2026)

Read this first in a new chat, then upload `lab-notes-updates.py` only if you need to build on the newest bundle. After the update is installed, the app's own `CLAUDE_CONTEXT.md` holds the detailed notes for every feature (function names, endpoints, pitfalls); this file is the map.

## 1. What this is

- **Owner / server:** Max; server `maxrrr`; the app lives in `~/services/lab-notes` (FastAPI + one bundled front end, Docker, port 3003). Files reach the server through copyparty into **`~/myfiles/public/`** (confirmed by Max, 16 Dec; the app updates go there, not `~/myfiles/`). On 16 Dec a stale 7 Dec script in `~/myfiles/` was run by mistake; `~/myfiles/` should hold no `lab-notes-updates.py`.
- **Shape:** backend modules in `features/<name>/router.py` (auto-discovered), front end in `static/features/*.js` (plain global scripts, bundled into `static/index.html`). New work is mostly appended as marked blocks (`/* BEGIN (name) */ ... /* END (name) */`) at the end of the relevant JS file, plus small exact-text edits.
- **No DB migrations by hand:** new columns are added by `register_seed(... ensure_column ...)` and are also ensured inside the routes.

## 2. How updates are delivered (important)

- One **idempotent** script: `lab-notes-updates.py` (about 289 KB, 79 patches). Running it twice says "Nothing to do".
- Install (single line): `ls -l ~/myfiles/public/lab-notes-updates.py && cd ~/services/lab-notes && python3 ~/myfiles/public/lab-notes-updates.py && rm ~/myfiles/public/lab-notes-updates.py && docker compose build && docker compose up -d`, then hard refresh the browser.
- The script refuses to patch if a file it edits has changed in an unexpected way (exact-text anchors with asserts). If a later chat edits the same code, rebuild the script against the current repo.
- It rebuilds `static/index.html` from the feature files.

## 2b. Install status (Max reported on 16 Dec that everything is up to date)

- On 16 Dec, Max's `~/myfiles/lab-notes-updates.py` turned out to be an **old script dated 7 Dec (289,610 bytes)** that had failed then and was never removed. It was run by mistake: it reported the older sections "already installed", **wrote one block (`protocol-dna-field`, run panel) into `static/features/scratch.js`**, then stopped at "Markdown METADATA import keeps DNA manager fields" (its anchor in `features/protocols/router.py` was already changed). Nothing else was touched.
- Cause: the new upload had gone to `~/myfiles/public/`, so the install command (which looked in `~/myfiles/`) found the old file there. Resolved: the new bundle (289,278 bytes) was installed from `public/` and Max confirmed everything is up to date.
- The correct file is the one in this chat: **289,278 bytes, md5 `aa0e1384307efb73a7d98f5db8e55c0e`**. Note that copyparty may not overwrite an existing file of the same name, so check the size and md5 after uploading.
- The server repo may be **behind the reference copy** this bundle was built on (the old script found `protocol-dna-field` missing on the server, while the reference copy already has it). If the new bundle stops at a patch with "expected one copy ... found 0", the repo is missing something earlier; the fix is a small bridging script, not a retry. The engine stops at the first failing patch and does **not** roll back the patches before it, so take a backup (tar or a local git commit) before every run.
- State check (one line): `cd ~/services/lab-notes && for m in protocol-dna protocol-dna-field cloning-windows quick-popups reminder-series pipeline-plus protocol-bulk circuits-plus dna-dock day-plan sanger-plus dna-hover; do printf '%s=' $m; grep -rl "BEGIN ($m)" static features 2>/dev/null | wc -l; done` (1 = installed; 0 = missing).

## 3. Max's working preferences

- Shell commands as **single lines**. No reflex praise; call a genuinely novel idea novel, and point out flaws. End deliveries with a "Not tested / limits" section. Ask first when a change alters behaviour. Always give the final file with the file tool. Give handover notes at the end of a session. When learning a concept he prefers guiding questions; for long pasted code he prefers to be asked for a file upload.
- Pushing to git: the assistant cannot reach the server or remote; it prepares the files and Max runs the commands.

## 4. Done in this stretch (all in the current bundle)

**Cloning**
- Scrollbars hidden on the Cloning page; a Layout menu for the tab bar (bottom / float / right) and for tool windows (float or dock at the bottom); phone keeps one bottom sheet.
- Project-based plasmid / gBlock naming in the Save DNA popup (highest number in the project, plus one); amino-acid autoscan with a menu; Alt+W / Alt+C / Alt+R open Workflow / Circuits / Protocols in movable popups.
- The DNA panel (Alt+P, "DNA" edge tab) is Cloning's sequence list: the `»` button opens it, a click opens the entry in place, and it can be docked to the left (drag the edge for width) or float. A docked panel pushes the page, the tab bar and the top bar over.

**Reminders / Pipeline / Protocols / Workflow**
- A repeating reminder is one item (day k of n), the page redraws after changes, existing stacks can be merged.
- Pipeline: node tick, Needs / Output / DNA / Project, ready / waiting, Fit to page and Make linear, import from Claude (template + parser), Run this, Link a run, links with Open in Workflow; saving a run matches it to a stage (protocol + project + every DNA name, "84" matches MR84); usable on a phone (stacked).
- Protocols: select mode with bulk edit, groups window (add / rename / merge / delete without deleting protocols), a "Then offer" next-protocol list per protocol, next-protocol prompt on saving a run; Clone keeps the metadata form and checks.
- A run started from a plan item or a pipeline stage fills its empty DNA fields from the DNA the plan names; a planned-stage banner shows in the run.
- **Planning ahead:** Next works past today (120 days); a plan panel at the top of the Workflow / Planning tabs; "+ Protocol", tasks, "Plan another day", "Coming up". On the day a protocol has a Run button and tasks have tick boxes; saving the run ticks the item; unticking removes its done line; "Link a run" links a finished run to a stage (old runs get an anchored line); unlinking removes the link-back; Planning-tab "Plan a protocol" cards join the plan.

**Circuits stage 2**
- Checks (CDS start / stop / frame including fusions and reverse direction, restriction sites both strands including across joins and the origin, duplicate parts, synthesis complexity), badges on glyphs, a summary panel; a part remembers its source entry; "Open in Cloning" saves the composite as a part; "Send to Assembly" (Gibson pieces or Golden Gate bins); per-region reverse complement.

**Sanger**
- Forward + reverse pairs (chosen before the run, found by name; or "Pair reads…" afterwards). The rule: a difference one read shows that the other read does not, and that lies nearer the other read's start, is not counted (stated with the reason).
- Score = best read of a clone, best clone of a batch (never a mean); a Worked button on the list and the result; "Add to Workflow" writes one block with a link `#sanger/<batch>` that opens the result.
- **Update the reference:** a result's differences (counted ones ticked) are made to the backbone and saved as a NEW DNA listing (plasmid / gBlock / part / kit part) with project, numbering and marker features. It edits the original `.gb` when it still matches (features and notes survive, shifted past indels), otherwise the reference as aligned. The original is never changed.

**One DNA picker everywhere**
- The Assembly designer's "Choose the vector" dialog (`window._dlPick`) is now used for Sanger (New / Screen / Compare), Tm Calculator primers, iPCR primers, protocol-run DNA manager fields, Circuits Assign Sequence, the pair editor's plasmid, and (multi-pick of names) the Pipeline stage "DNA it uses" and the plan's "+ Protocol".

**DNA names**
- Hover a blue-underlined DNA name: a card above it with kind, use, project, length and buttons for the DNA manager, Cloning and Sanger. The click popover now works in every view (it only worked after the DNA manager had been opened) and links to Sanger too.

**Bugs fixed on the way**
- Saving any name containing a space failed (the default "New Circuit"): the GenBank writer refused spaces; now fixed and the typed name is shown.
- A run saved within 800 ms of an edit came back as an active run.
- Push to Reminders crashed on a SQLite row.
- Several stale-state and race bugs in my own new panels (plan panel, banner), found by tests.

## 5. Testing state

- Browser suites (Playwright, Chromium and Firefox, 1400 and 360 px) and backend scripts passed for every feature above on the build they were written against, each with a "control" run on the previous build showing the old behaviour.
- **Last full-bundle runs (the final file or one step before):** hover card (Chromium, Firefox, 360), picker conversion (Chromium, Firefox, 360), Sanger pairs / update / UI (Chromium, Firefox, 360), dock, Workflow, planning, left-off fixes, Circuits checks and links.
- **Not re-run on the final file:** the older Cloning window / dock / tab suites, amino-acid, naming, Pipeline, Reminders, popups and Circuits stage 1 (all passed on earlier builds the same day, but this last stretch touched shared files: `import_data.js`, `cloning.js`, `scratch.js`, `workflow.js`). Treat those as unverified on the final file.
- **Never verified:** the real server, real data, a real phone (a DuoQin was used to read Workflow only), real AB1 files (tests use synthetic ones), and the pair editor's new picker on a real pair (tested on a stand-in field).
- Sandbox browsers cannot show classic Windows scrollbars.

## 6. Test setup and pitfalls (the sandbox may not persist)

- Runner: `tests/ui_run.py <root> <chromium|firefox> <width> [negative]` with `UI_CASES=<suite>`; the seed script recreates test data before every run. Keep each tool call under 300 s and run one or two suites per call; Firefox is slow.
- Tests write to a shared `/data` (gb files, DB): every suite cleans up after itself.
- Pitfalls met: tool output is JSON-escaped, so quotes display as backslash-quote (anchors in edits use plain quotes). Playwright waits for *visible*, so hidden inputs need `state='attached'`. Page text is often upper-cased by CSS, so compare with `.lower()`. `random.Random(n).choice` inside a generator makes a constant sequence. Names created after page load only link after `_dnaLoadAll()`. A search in the DNA picker shows only the current tab (click "All" for mixed kinds). `cdOpenSeqPanel()` takes no argument (it opens for the selected part). GenBank LOCUS names cannot contain spaces.
- `tests/abif.py` writes valid synthetic AB1 files; `sp_backend.py` and `su_backend.py` plant known differences in forward / reverse reads and run them through the real aligner.

## 7. Where things are

- New backend modules: `features/day_plan`, `sanger_pairs`, `pipeline_plus`, `protocol_bulk`, `reminder_series`, `dna_next_names`, `protocol_presets`, `protocol_org`, plus small edits in `cloning`, `circuits`, `sanger`, `reminders`, `protocols`.
- New front-end blocks (names in the BEGIN markers): `dna-dock`, `dna-hover`, `pairs-dna-pick`, `float-lists` / `primer-float` (import_data.js); `sanger-plus` (sanger.js); `day-plan`, `next-protocol`, `pipeline-run-hooks` (workflow.js); `circuits-plus`, `circuits-checks`, `circuits-dna-pick` (circuits.js); `protocol-bulk`, `protocol-next` (protocols.js); `pipeline-plus` (pipeline.js); `tm-dna-pick` (tm_calc.js); `cloning-windows` and others (cloning.js).

## 8. Open items and next steps

**Offered and not done**
- A Sanger "Worked" press could also tick a pipeline stage (currently it only marks the result and offers to add it to Workflow).
- Making a run's other fields (not just DNA fields) prefill from a plan.
- Docked tool windows span the full width (treated as by design).

**Known limits of what was built**
- A plan item's Run button works on the day itself only; future days show a greyed box.
- Sanger: an older alignment is matched to its reference by name (only if one listing has that name); with the fallback path the features are the simplified ones; a read wrapping the origin counts as one read.
- DNA names containing spaces are not linked (the existing link engine); the hover card is mouse-only (the click popover is the keyboard / touch route).
- The Alt+P panel's Sanger "pick mode" code remains but is no longer used by Sanger.
- Not converted to the shared picker on purpose: the Pairs tab's "pairs of one plasmid" filter, Cloning's "Pairs for this plasmid", the importer's column drop-downs, the storage-box picker.

**Older known issues (never taken on)**
- Update routes allow duplicate names; backup restore fails on a live DB; "+ Add" drawer does not fill a hundred's project; inline edit lacks Sequence / Box / Glycerol / Stock / Resistance.
- Primer designers' Tm scale is lower than the Tm Calculator's Q5; other polymerases' Tm in the designers; the dimer rule outside the Ends / KLD tabs.
- Sidebar PROJECTS list unverified; primer-arrow checks never run in Firefox (SeqViz does not load in Playwright Firefox); gel page canvas is about 52 px wide at 320 px; Workflow edit stamps show only the latest edit.
- "Enter on an empty coloured line drops the colour" was offered and never answered; typing in a Cloning search box can drop fast characters; the first `navigateWith('cloning')` after a reload shows "Loading Cloning Workbench…".

**Suggested first steps in the new chat**
1. Install the bundle (section 2) and look over the Workflow plan panel, a Sanger result (pairs, Update the reference), and a DNA name hover on the real data.
2. Re-run the older suites listed in section 5 as unverified, then fix whatever the real data shows.
3. Decide which open items to take next (the Sanger-to-pipeline tick is the likeliest).

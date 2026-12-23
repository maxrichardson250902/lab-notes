"""Test script for the protein + boltz features.

Run inside the container against a TEMPORARY database (never /data/lab.db):

    docker compose exec -T lab-notes python3 scripts/protein_test.py

It monkeypatches core.database.DB_PATH before importing main, so
init_all_tables() creates the protein/boltz tables in a temp file.
The runner tests patch features.boltz.router's WoL/SSH/scp helpers,
so no network or 3090 is involved. Exits 0 when every check passes,
1 otherwise.
"""
import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

# Python puts the script's directory (scripts/) on sys.path, not the
# repo root, so `import core` fails under
# `docker compose exec lab-notes python3 scripts/protein_test.py`.
# Add the repo root first (same fix as scripts/lab_agent_test.py and
# scripts/tool_probe.py).
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
tmp.close()

import core.database
core.database.DB_PATH = tmp.name

from fastapi.testclient import TestClient
from main import app

PASS = 0
FAIL = 0


def check(label, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print("PASS", label)
    else:
        FAIL += 1
        print("FAIL", label, extra)


def main():
    # ── POI segments: a carrier before a TEV site, POI after it ──────────
    # M + Strep-II + 50 aa + TEV + 30 aa. The core (longest gap) is the
    # 50-aa stretch, but the 30-aa stretch after TEV must still be a
    # segment, flagged as downstream of the protease.
    from features.protein import modules as _mods
    from features.protein import cds_scan as _cds
    fake_mods = [
        {"name": "Strep-II", "category": "tag", "sequence": "WSHPQFEK",
         "match_mode": "exact", "id": 1},
        {"name": "TEV site", "category": "protease", "sequence": "ENLYFQ",
         "match_mode": "exact", "id": 2},
    ]
    d = _mods.decompose("M" + "WSHPQFEK" + "A" * 50 + "ENLYFQ" + "C" * 30, fake_mods)
    check("decompose core is longest gap", d["core"] == "A" * 50
          and d["core_start"] == 10 and d["core_end"] == 59, str(d))
    check("decompose returns both segments", len(d["segments"]) == 2, str(d["segments"]))
    check("segment after TEV flagged", len(d["segments"]) == 2
          and d["segments"][1]["downstream_of_protease"] is True
          and d["segments"][1]["preceded_by"] == "TEV site"
          and d["segments"][1]["is_core"] is False, str(d["segments"]))
    check("genomic span + strand", _cds.genomic_span_for_aa(101, 385, 1, 10, 59) == (128, 277),
          str(_cds.genomic_span_for_aa(101, 385, 1, 10, 59)))
    check("genomic span - strand", _cds.genomic_span_for_aa(101, 385, -1, 10, 59) == (209, 358),
          str(_cds.genomic_span_for_aa(101, 385, -1, 10, 59)))
    check("genomic span wraps is None", _cds.genomic_span_for_aa(101, 385, 1, 10, 59, wraps=True) == (None, None))
    check("nt_for_aa slices in frame", len(_cds.nt_for_aa("A" * 285, 10, 59)) == 150
          and _cds.nt_for_aa("A" * 285, 10, 59) == "A" * 150)

    # ── Wrap ORF: protein must cover BOTH chunks, tag past the origin ──
    # M + 34 Ala (first chunk, at the end of the plasmid) then WSHPQFEK
    # + stop (second chunk, at the start). The map draws from nt, so it
    # shows the Strep-II; decompose/find_tags work on the protein, so a
    # protein covering only the first chunk loses the C-terminal tag.
    tag_nt = "TGGTCTCATCCTCAACTTTGAAAAA"  # WSHPQFEK
    first_chunk = "ATG" + "AAA" * 34
    wrap_seq = tag_nt + "TAA" + "GCGCGCGC" + first_chunk
    wrap_rec = {"kind": "plasmid", "id": 999, "name": "wrap-test",
                "sequence": wrap_seq, "circular": True, "gb_path": ""}
    found = [e for e in _cds.collect_cds(wrap_rec, min_aa=20,
                                         include_unannotated=True)
             if e.get("wraps")]
    check("wrap ORF found across origin", len(found) == 1, str(found))
    if found:
        w = found[0]
        check("wrap protein covers both chunks", w["protein"] == "M" + "A" * 34 + "WSHPQFEK"
              and w["aa_len"] == 43, w["protein"])
        check("wrap C-term Strep-II detected", any(
            t["name"] == "Strep-II" and t["terminus"] == "C"
            for t in _cds.find_tags(w["protein"])), str(_cds.find_tags(w["protein"])))
        wd = _mods.decompose(w["protein"], fake_mods)
        check("wrap decompose claims Strep-II", any(
            m["name"] == "Strep-II" for m in wd["modules"])
              and wd["core"] == "M" + "A" * 34, str(wd))

    # ── Cloning scar: trailing RS before a tag is trimmed ───────────────
    # M + 50 Ala + RS + Strep-II. The RS is an assembly scar, not protein:
    # the core must be the clean 51 aa, with the scar recorded on the
    # segment so the scarred and tagged forms can still be shown.
    d2 = _mods.decompose("M" + "A" * 50 + "RS" + "WSHPQFEK", fake_mods)
    check("scar trimmed from core", d2["core"] == "M" + "A" * 50
          and d2["core_start"] == 1 and d2["core_end"] == 51, str(d2))
    check("scar recorded on segment", len(d2["segments"]) == 1
          and d2["segments"][0]["scar"] == "RS"
          and d2["segments"][0]["scar_len"] == 2
          and d2["segments"][0]["raw_end"] == 53
          and d2["segments"][0]["next_module"] == "Strep-II"
          and d2["segments"][0]["next_module_len"] == 8, str(d2["segments"]))
    check("architecture names the scar", "RS scar" in d2["architecture"], d2["architecture"])
    # The same RS before a protease site is sequence, not a scar. (The
    # GS-trim may still eat its trailing S from the core — that is the
    # pre-existing linker trim, not the scar rule.)
    d3 = _mods.decompose("M" + "A" * 50 + "RS" + "ENLYFQ" + "C" * 30, fake_mods)
    check("RS before protease not trimmed", len(d3["segments"]) == 2
          and d3["segments"][0]["scar"] == ""
          and "RS scar" not in d3["architecture"], str(d3))

    with TestClient(app) as client:
        # Seed a DNA component: a part whose sequence has ATG at position 3.
        with core.database.get_db() as conn:
            cur = conn.execute(
                "INSERT INTO parts (name, sequence, created) VALUES (?,?,?)",
                ("test-part", "TTATGGCTTAA", "2026-01-01T00:00:00"))
            part_id = cur.lastrowid
            conn.commit()
        r = client.get("/api/protein/dna-options?kind=part")
        check("dna-options lists part", r.status_code == 200 and any(
            i["id"] == part_id for i in r.json().get("items", [])), str(r.text[:200]))
        r = client.get("/api/protein/dna/part/%d/translate" % part_id)
        check("translate preview finds ATG and stops", r.status_code == 200 and
              r.json()["translation"].get("protein") == "MA" and
              r.json()["translation"].get("start_pos") == 3, str(r.text[:300]))
        r = client.post("/api/protein/proteins", json={
            "name": "test-protein", "dna_kind": "part", "dna_id": part_id})
        check("create protein", r.status_code == 200, str(r.text[:200]))
        pid = r.json()["id"]
        r = client.get("/api/protein/proteins/%d" % pid)
        d = r.json()
        check("protein detail translates + stats", d.get("translation", {}).get("protein") == "MA"
              and d.get("stats", {}).get("length") == 2 and d["stats"].get("kda") is not None
              and d["stats"].get("pi") is not None, str(r.text[:300]))

        # ── Add as fusion module: copy a saved protein's sequence ───────
        # ATG AAA ATA TAA -> MKI, a 3-residue protein (module minimum).
        with core.database.get_db() as conn:
            cur = conn.execute(
                "INSERT INTO parts (name, sequence, created) VALUES (?,?,?)",
                ("mod-part", "ATGAAAATATAA", "2026-01-01T00:00:00"))
            mod_part_id = cur.lastrowid
            conn.commit()
        r = client.post("/api/protein/proteins", json={
            "name": "mod-source", "dna_kind": "part", "dna_id": mod_part_id})
        check("create protein for as-module", r.status_code == 200, str(r.text[:200]))
        mid = r.json()["id"]
        r = client.post("/api/protein/proteins/%d/as-module" % mid,
                        json={"name": "TestMod", "category": "tag"})
        check("protein as-module copies sequence", r.status_code == 200
              and r.json().get("sequence") == "MKI"
              and r.json().get("category") == "tag", str(r.text[:300]))
        r = client.post("/api/protein/proteins/%d/as-module" % mid,
                        json={"name": "TestMod", "category": "tag"})
        check("as-module duplicate name rejected", r.status_code == 409, str(r.text[:200]))

        r = client.post("/api/protein/calculate", json={"sequence": "MKTA"})
        check("calculate protein MW/pi", r.status_code == 200 and r.json()["stats"]["mw_da"] > 400
              and r.json()["stats"]["pi"] > 0, str(r.text[:300]))
        r = client.post("/api/protein/calculate", json={"sequence": "TTATGGCTTAA"})
        check("calculate DNA auto-detects", r.json().get("input_kind") == "dna"
              and r.json().get("protein") == "MA", str(r.text[:300]))
        r = client.post("/api/protein/calculate", json={"sequence": "GGGG"})
        check("calculate DNA without start codon errors", r.status_code == 400, str(r.text[:200]))
        r = client.post("/api/boltz/submit", json={
            "dna_sequence": "TTATGGCTTAA", "source": "cloning", "source_ref": "test 1-11"})
        check("boltz submit from DNA", r.status_code == 200 and r.json()["protein_sequence"] == "MA"
              and r.json()["status"] == "pending" and r.json()["dispatched"] is False, str(r.text[:300]))
        jid = r.json()["id"]
        check("boltz yaml mentions sequence", "sequence: MA" in client.get(
            "/api/boltz/jobs/%d/yaml" % jid).text)
        r = client.post("/api/boltz/submit", json={"protein_id": pid})
        check("boltz submit from saved protein", r.status_code == 200 and
              r.json()["protein_sequence"] == "MA", str(r.text[:300]))
        r = client.post("/api/boltz/submit", json={"protein_sequence": "MKTAZ"})
        check("boltz rejects bad residue", r.status_code == 400, str(r.text[:200]))
        r = client.post("/api/protein/structures", files={
            "file": ("test.pdb", b"ATOM      1  N   MET A   1", "text/plain")})
        check("structure upload", r.status_code == 200 and r.json().get("file_kind") == "pdb", str(r.text[:300]))
        sid = r.json()["id"]
        check("structure download", client.get("/api/protein/structures/%d/download" % sid).status_code == 200)
        r = client.post("/api/protein/structures", files={
            "file": ("bad.exe", b"x", "application/octet-stream")})
        check("structure rejects bad extension", r.status_code == 400, str(r.text[:200]))
        r = client.delete("/api/protein/structures/%d" % sid)
        check("structure delete", r.status_code == 200)

        # ── Runner: no config → unconfigured ────────────────────────────────
        r = client.get("/api/boltz/runner")
        check("runner reports unconfigured without env", r.status_code == 200
              and r.json().get("configured") is False, str(r.text[:200]))

        # ── Runner: configured, with WoL/SSH/scp patched out ────────────────
        import features.boltz.router as _br

        results_dir = tempfile.mkdtemp(prefix="boltz-results-")
        env_keys = ["BOLTZ_PC_MAC", "BOLTZ_PC_IP", "BOLTZ_PC_USER",
                    "BOLTZ_PC_SSH_PORT", "BOLTZ_WORKDIR",
                    "BOLTZ_BOOT_TIMEOUT", "BOLTZ_JOB_TIMEOUT", "BOLTZ_RESULTS_DIR"]
        saved_env = {k: os.environ.get(k) for k in env_keys}
        os.environ.update({
            "BOLTZ_PC_MAC": "AA:BB:CC:DD:EE:FF",
            "BOLTZ_PC_IP": "192.0.2.10",
            "BOLTZ_PC_USER": "your_username",
            "BOLTZ_PC_SSH_PORT": "22",
            "BOLTZ_WORKDIR": "/home/your_username/boltz-jobs",
            "BOLTZ_BOOT_TIMEOUT": "30",
            "BOLTZ_JOB_TIMEOUT": "60",
            "BOLTZ_RESULTS_DIR": results_dir,
        })

        def fake_ssh_run(cfg, cmd, timeout=60):
            return SimpleNamespace(returncode=0, stdout="", stderr="")

        def fake_ssh_run_fail(cfg, cmd, timeout=60):
            if "boltz predict" in cmd:
                return SimpleNamespace(returncode=1, stdout="", stderr="boom")
            return SimpleNamespace(returncode=0, stdout="", stderr="")

        def fake_scp_from(cfg, remote_dir, local_dir):
            Path(local_dir).mkdir(parents=True, exist_ok=True)
            Path(local_dir, "model_0.cif").write_text("FAKE CIF")

        saved_fns = {n: getattr(_br, n) for n in (
            "_wake_pc", "_wait_for_ssh", "_ssh_run", "_scp_to",
            "_scp_from", "_start_runner_thread")}
        started = []
        _br._wake_pc = lambda mac: True
        _br._wait_for_ssh = lambda ip, port, timeout: True
        _br._ssh_run = fake_ssh_run
        _br._scp_to = lambda cfg, local, remote: None
        _br._scp_from = fake_scp_from
        _br._start_runner_thread = lambda job_id: started.append(job_id)
        try:
            r = client.get("/api/boltz/runner")
            check("runner reports configured with env", r.status_code == 200
                  and r.json().get("configured") is True, str(r.text[:200]))

            r = client.post("/api/boltz/submit", json={
                "name": "runner-test", "protein_sequence": "MKTA", "source": "boltz"})
            check("configured submit dispatches", r.status_code == 200
                  and r.json().get("dispatched") is True
                  and r.json().get("status") == "waking", str(r.text[:300]))
            rid = r.json()["id"]
            check("runner thread started once", started == [rid], str(started))
            check("second claim rejected", _br._begin_run(rid) is False)

            _br._run_job(rid)  # synchronous: thread was patched out above
            r = client.get("/api/boltz/jobs/%d" % rid)
            check("run_job completes to done", r.status_code == 200
                  and r.json().get("status") == "done", str(r.text[:300]))
            r = client.get("/api/boltz/jobs/%d/log" % rid)
            check("job log has events", r.status_code == 200
                  and len(r.json().get("items", [])) >= 3, str(r.text[:300]))
            r = client.post("/api/boltz/jobs/%d/results" % rid)
            paths = [i["path"] for i in r.json().get("items", [])]
            check("results lists output + DONE", r.status_code == 200
                  and "model_0.cif" in paths and "DONE.txt" in paths, str(r.text[:300]))
            r = client.get("/api/boltz/jobs/%d/results/model_0.cif" % rid)
            check("result download serves file", r.status_code == 200
                  and r.text == "FAKE CIF", str(r.text[:200]))
            check("missing result is 404", client.get(
                "/api/boltz/jobs/%d/results/nope.cif" % rid).status_code == 404)

            # Failure path → error, then rerun recovers.
            _br._ssh_run = fake_ssh_run_fail
            r = client.post("/api/boltz/submit", json={
                "name": "fail-test", "protein_sequence": "MKTA", "source": "boltz"})
            fid = r.json()["id"]
            r = client.get("/api/boltz/jobs/%d" % fid)
            check("failed run lands in error", r.status_code == 200
                  and r.json().get("status") == "error"
                  and "boom" in (r.json().get("error") or ""), str(r.text[:300]))
            _br._ssh_run = fake_ssh_run
            r = client.post("/api/boltz/jobs/%d/rerun" % fid)
            check("rerun re-dispatches errored job", r.status_code == 200
                  and r.json().get("dispatched") is True, str(r.text[:300]))
            check("rerun of waking job is 409", client.post(
                "/api/boltz/jobs/%d/rerun" % fid).status_code == 409)
        finally:
            for k, v in saved_env.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
            for n, fn in saved_fns.items():
                setattr(_br, n, fn)

    print("\n%d passed, %d failed" % (PASS, FAIL))
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())

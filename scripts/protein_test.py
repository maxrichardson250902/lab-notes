"""Test script for the protein + boltz features.

Run inside the container against a TEMPORARY database (never /data/lab.db):

    docker compose exec -T lab-notes python3 scripts/protein_test.py

It monkeypatches core.database.DB_PATH before importing main, so
init_all_tables() creates the protein/boltz tables in a temp file.
Exits 0 when every check passes, 1 otherwise.
"""
import os
import sys
import tempfile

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
        check("structure upload", r.status_code == 200 and r.json()["file_kind"] == "pdb", str(r.text[:300]))
        sid = r.json()["id"]
        check("structure download", client.get("/api/protein/structures/%d/download" % sid).status_code == 200)
        r = client.post("/api/protein/structures", files={
            "file": ("bad.exe", b"x", "application/octet-stream")})
        check("structure rejects bad extension", r.status_code == 400, str(r.text[:200]))
        r = client.delete("/api/protein/structures/%d" % sid)
        check("structure delete", r.status_code == 200)
    print("\n%d passed, %d failed" % (PASS, FAIL))
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())

"""Duplicate-protein guards: scan flags, adopt / from-cds / manual refusals, report.

Run inside the container against a TEMPORARY database (never /data/lab.db):

    docker compose exec -T lab-notes python3 scripts/protein_dupes_test.py

It builds a few plasmids whose coding sequences are one protein (P), P with 5
extra residues, P with 2 fewer, P with His6, an unrelated protein, and a point
mutant of P, then checks what the scan flags and what each way of adding a
protein does with them. Exits 0 when every check passes, 1 otherwise.
"""
import json
import os
import random
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.chdir(sys.path[0])

tmp = tempfile.mkdtemp()
import core.database as cdb
cdb.DB_PATH = os.path.join(tmp, "t.db")
import features.protein.router as R
R.GB_DIR = os.path.join(tmp, "gb")
R.PROTEIN_FILES_DIR = os.path.join(tmp, "pf")
R.THUMB_DIR = os.path.join(tmp, "pf", "thumbs")
os.makedirs(R.GB_DIR)
os.makedirs(R.THUMB_DIR)

from fastapi.testclient import TestClient
from main import app
from Bio.Seq import Seq
from Bio.SeqRecord import SeqRecord
from Bio.Data import CodonTable

random.seed(4)
AA = "ADEFGHIKLNPQRSTVWY"
CODON = {}
for _c, _a in CodonTable.unambiguous_dna_by_id[1].forward_table.items():
    CODON.setdefault(_a, _c)

FAILS = []


def check(label, ok, extra=""):
    print(("PASS " if ok else "FAIL ") + label + ("" if ok or extra == "" else "  -> " + str(extra)))
    if not ok:
        FAILS.append(label)


def back_translate(p):
    return "".join(CODON[a] for a in p) + "TAA"


def protein(n):
    return "M" + "".join(random.choice(AA) for _ in range(n))


def make_plasmid(i, name, cds_nt):
    # CTAG repeats hold a stop in every frame and no start codon, so the only
    # ORF in the record is the one put there.
    flank = "CTAG" * 60
    rec = SeqRecord(Seq(flank + cds_nt + flank), id="p%d" % i, name="p%d" % i,
                    annotations={"molecule_type": "DNA", "topology": "circular"})
    with open(os.path.join(R.GB_DIR, "plasmid_%d.gb" % i), "w") as fh:
        fh.write(rec.format("genbank"))
    with R.get_db() as conn:
        conn.execute("INSERT INTO plasmids (id,name,use,project,created) VALUES (?,?,?,?,?)",
                     (i, name, "", "proj", "2026-01-01"))
        conn.commit()


def main():
    P, Q = protein(120), protein(90)
    with TestClient(app) as c:
        make_plasmid(1, "pA", back_translate(P))
        make_plasmid(2, "pB", back_translate(P + "GGSGG"))
        make_plasmid(3, "pC", back_translate(P + "HHHHHH"))
        make_plasmid(4, "pD", back_translate(P[:-2]))
        make_plasmid(5, "pE", back_translate(Q))
        make_plasmid(6, "pF", back_translate(P[:60] + "W" + P[61:]))   # a point mutant

        r = c.post("/api/protein/cds-scan", json={"sources": ["plasmid"], "targets": ["plasmid"],
                                                  "common_threshold": 0, "min_aa": 50,
                                                  "hide_short_unsupported": False}).json()
        by = {}
        for it in r["items"]:
            occ = sorted(o["name"] for o in it["occurrences"])
            by["+".join(occ)] = it
        check("scan finds the five proteins", len(by) == 5, sorted(by))
        rep_key = by["pA+pC"]["key"]
        check("scan: P with 5 extra residues points at the P row",
              (by["pB"].get("batch_dup_of") or {}).get("key") == rep_key)
        check("scan: P minus 2 points at the P row",
              (by["pD"].get("batch_dup_of") or {}).get("key") == rep_key)
        check("scan: the P row (most records) is the one kept", "batch_dup_of" not in by["pA+pC"])
        check("scan: an unrelated protein is not flagged", "batch_dup_of" not in by["pE"])
        check("scan: a point mutant is not flagged", "batch_dup_of" not in by["pF"])

        def adopt(it, name, **kw):
            seg = [s for s in it["segments"] if s["role"] == "poi" and s["is_core"]][0]
            occs = [{"kind": o["kind"], "id": o["id"], "start": o["start"], "end": o["end"],
                     "strand": o["strand"]} for o in it["occurrences"]]
            return c.post("/api/protein/adopt", json=dict(
                {"poi_sequence": seg["protein"], "name": name, "occurrences": occs, "annotate": False}, **kw))

        a = adopt(by["pA+pC"], "P")
        check("adopt: first protein is created", a.status_code == 200 and a.json()["created"], a.text[:200])
        pid = a.json()["protein_id"]

        b = adopt(by["pB"], "P ext")
        check("adopt: a near-duplicate is refused (409)", b.status_code == 409, b.text[:200])
        d = b.json().get("detail", {}) if b.status_code == 409 else {}
        check("adopt: the 409 names the existing protein", d.get("code") == "duplicate" and d.get("existing_id") == pid, d)
        check("adopt: nothing was created by the refused call", len(c.get("/api/protein/proteins").json()["items"]) == 1)

        b2 = adopt(by["pB"], "P ext", parent_id=pid)
        check("adopt: choosing a parent adds it as a derived protein", b2.status_code == 200 and b2.json()["created"], b2.text[:200])
        d2 = adopt(by["pD"], "P short", allow_near_duplicate=True)
        check("adopt: allow_near_duplicate overrides", d2.status_code == 200 and d2.json()["created"], d2.text[:200])
        e = adopt(by["pE"], "Q")
        check("adopt: an unrelated protein still adds", e.status_code == 200 and e.json()["created"], e.text[:200])
        f = adopt(by["pF"], "P W61")
        check("adopt: a point mutant still adds", f.status_code == 200 and f.json()["created"], f.text[:200])
        again = adopt(by["pA+pC"], "other name")
        check("adopt: the same protein again reuses the row", again.status_code == 200
              and not again.json()["created"] and again.json()["protein_id"] == pid)

        n = len(c.get("/api/protein/proteins").json()["items"])
        occ = by["pA+pC"]["occurrences"][0]
        body = {"kind": "plasmid", "dna_id": occ["id"], "start": occ["start"], "end": occ["end"],
                "strand": occ["strand"], "name": "whole"}
        w = c.post("/api/protein/from-cds", json=body)
        check("from-cds: a copy of a saved protein is refused", w.status_code == 409, w.text[:200])
        check("from-cds: the refused row is not left behind", len(c.get("/api/protein/proteins").json()["items"]) == n)
        w2 = c.post("/api/protein/from-cds", json=dict(body, force=True))
        check("from-cds: force saves it anyway", w2.status_code == 200, w2.text[:200])

        m = c.post("/api/protein/proteins", json={"name": "manual", "dna_kind": "plasmid", "dna_id": occ["id"],
                                                  "coding_start": occ["start"], "coding_end": occ["end"]})
        check("new protein by hand: a copy is refused", m.status_code == 409, m.text[:200])
        m0 = c.post("/api/protein/proteins", json={"name": "blank"})
        check("new protein by hand: one with no DNA yet still saves", m0.status_code == 200, m0.text[:200])

        dup = c.get("/api/protein/duplicates").json()
        names = {mm["name"] for g in dup["groups"] for mm in g["members"]}
        check("report: lists the forced copy with the original", {"P", "whole"} <= names, sorted(names))
        check("report: the point mutant and the unrelated protein are not in it",
              "P W61" not in names and "Q" not in names, sorted(names))
        keep = [g for g in dup["groups"] if "P" in {mm["name"] for mm in g["members"]}][0]
        check("report: the one with most records attached comes first", keep["members"][0]["name"] == "P")

    print("FAILED: %s" % (FAILS if FAILS else "none"))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())

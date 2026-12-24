"""Deleting a protein removes what hangs off it.

Run inside the container against a TEMPORARY database:

    docker compose exec -T lab-notes python3 scripts/protein_delete_test.py

Builds one protein with a linked record, a structure file and a Boltz job,
deletes it, and checks nothing is left behind (except the Boltz job, which is
kept as a result and only loses its pointer). Exits 0 when every check passes.
"""
import os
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

CODON = {}
for _c, _a in CodonTable.unambiguous_dna_by_id[1].forward_table.items():
    CODON.setdefault(_a, _c)
FAILS = []


def check(label, ok, extra=""):
    print(("PASS " if ok else "FAIL ") + label + ("" if ok or extra == "" else "  -> " + str(extra)))
    if not ok:
        FAILS.append(label)


def count(conn, sql, *args):
    return conn.execute(sql, args).fetchone()[0]


def main():
    prot = "M" + "ADEFGHIKLNPQRSTVWY" * 6
    nt = "".join(CODON[a] for a in prot) + "TAA"
    rec = SeqRecord(Seq("CTAG" * 60 + nt + "CTAG" * 60), id="p1", name="p1",
                    annotations={"molecule_type": "DNA", "topology": "circular"})
    with open(os.path.join(R.GB_DIR, "plasmid_1.gb"), "w") as fh:
        fh.write(rec.format("genbank"))
    with TestClient(app) as c:
        with R.get_db() as conn:
            conn.execute("INSERT INTO plasmids (id,name,use,project,created) VALUES (1,'pA','','p','now')")
            conn.commit()
        a = c.post("/api/protein/adopt", json={
            "poi_sequence": prot, "name": "Parent", "annotate": False,
            "occurrences": [{"kind": "plasmid", "id": 1, "start": 241, "end": 240 + len(nt), "strand": 1}]}).json()
        pid = a["protein_id"]
        child = c.post("/api/protein/proteins", json={"name": "Child"}).json()["id"]
        c.put("/api/protein/proteins/%d/parent" % child, json={"parent_id": pid})
        files = {"file": ("m.pdb", b"ATOM      1  N   MET A   1      11.104  13.207   2.100  1.00 10.00           N\nEND\n", "chemical/x-pdb")}
        s = c.post("/api/protein/proteins/%d/structures" % pid, data={"name": "model"}, files=files)
        check("setup: structure uploaded", s.status_code == 200, s.text[:150])
        with R.get_db() as conn:
            stored = conn.execute("SELECT stored_name FROM protein_structures WHERE protein_id=?", (pid,)).fetchone()[0]
            conn.execute("INSERT INTO boltz_jobs (id,name,protein_id,protein_sequence,status,created,updated) VALUES (5,'j',?,'MKT','done','n','n')", (pid,))
            conn.commit()
            check("setup: one link, one structure", count(conn, "SELECT COUNT(*) FROM protein_links WHERE protein_id=?", pid) == 1
                  and count(conn, "SELECT COUNT(*) FROM protein_structures WHERE protein_id=?", pid) == 1)
        thumb = R._thumb_path(pid)
        open(thumb, "wb").write(b"png")
        check("setup: structure file and thumbnail exist", os.path.isfile(os.path.join(R.PROTEIN_FILES_DIR, stored)) and os.path.isfile(thumb))

        r = c.delete("/api/protein/proteins/%d" % pid)
        check("delete: succeeds", r.status_code == 200, r.text[:150])
        with R.get_db() as conn:
            check("delete: no links left", count(conn, "SELECT COUNT(*) FROM protein_links WHERE protein_id=?", pid) == 0)
            check("delete: no structure rows left", count(conn, "SELECT COUNT(*) FROM protein_structures WHERE protein_id=?", pid) == 0)
            check("delete: the Boltz job is kept, without the pointer",
                  count(conn, "SELECT COUNT(*) FROM boltz_jobs WHERE id=5") == 1
                  and conn.execute("SELECT protein_id FROM boltz_jobs WHERE id=5").fetchone()[0] is None)
            check("delete: the child became a root", conn.execute("SELECT parent_id FROM proteins WHERE id=?", (child,)).fetchone()[0] is None)
        check("delete: the structure file is gone", not os.path.isfile(os.path.join(R.PROTEIN_FILES_DIR, stored)))
        check("delete: the thumbnail is gone", not os.path.isfile(thumb))
        check("delete: an unknown protein is 404", c.delete("/api/protein/proteins/99999").status_code == 404)
    print("FAILED: %s" % (FAILS if FAILS else "none"))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())

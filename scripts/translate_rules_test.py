"""Where a translation starts: plasmid, gBlock, saved protein, Boltz.

Run inside the container against a TEMPORARY database:

    docker compose exec -T lab-notes python3 scripts/translate_rules_test.py

The rules (from how the lab assembles things):
  * A PLASMID is expected to carry its start codon, so a region given on a plasmid is
    searched for the first ATG/GTG/TTG, and the result says when that was not the
    region's first base.
  * A GBLOCK has no start codon of its own (the BsaI overhang it is assembled into
    supplies it), so a region given on a gBlock is translated from its first base.
  * A saved protein is translated from its saved span, exactly as the library did, and
    Boltz folds that same sequence (it used to re-translate and pick the wrong frame).
The DNA is the real one that produced the wrong sequence LMPPCLRMSM...: the +1 frame
of an Ala-rich gene reads as an Arg/Pro-rich peptide starting at a TTG.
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
import features.boltz.router as B
R.GB_DIR = os.path.join(tmp, "gb")
R.PROTEIN_FILES_DIR = os.path.join(tmp, "pf")
R.THUMB_DIR = os.path.join(tmp, "pf", "thumbs")
os.makedirs(R.GB_DIR)
os.makedirs(R.THUMB_DIR)

from fastapi.testclient import TestClient
from main import app
from Bio.Seq import Seq
from Bio.SeqRecord import SeqRecord

CDS = ("ATGGCGGCTCTTGATGCCGCCTTGCCTGCGGATGTCGATGCAGCGGTTGACGCGGCTACAGCGGATGCCTCAGATGCGGAAAAAGCGGCC"
       "GCCTATGCGGCGGCCGCGGCGGCAGCCGCAGCGCGAGGTCATGGAGCACCCCCCAGTTCGAGAAGTGTAA")
REAL = str(Seq(CDS).translate(to_stop=True))             # MAALDAALPADV...
WRONG = "LMPPCLRMSMQRLTRLQRMPQMRKKRPPMRRPRRQPQ"            # the +1 frame, from the TTG
FLANK = "CTAG" * 60                                       # a stop in every frame, no start codons
S0 = len(FLANK)                                           # the CDS begins at base S0 + 1
FAILS = []


def check(label, ok, extra=""):
    print(("PASS " if ok else "FAIL ") + label + ("" if ok or extra == "" else "  -> " + str(extra)))
    if not ok:
        FAILS.append(label)


def main():
    check("setup: the real protein starts MAALDAAL and the +1 frame really holds the wrong peptide",
          REAL.startswith("MAALDAAL") and WRONG in str(Seq(CDS[1:] + "A").translate()) + str(Seq(CDS[1:-1]).translate()), REAL[:12])
    rec = SeqRecord(Seq(FLANK + CDS + FLANK), id="p1", name="p1", annotations={"molecule_type": "DNA", "topology": "circular"})
    with open(os.path.join(R.GB_DIR, "plasmid_1.gb"), "w") as fh:
        fh.write(rec.format("genbank"))
    with TestClient(app) as c:
        with R.get_db() as conn:
            conn.execute("INSERT INTO plasmids (id,name,use,project,created) VALUES (1,'pA','','p','now')")
            # a gBlock: BsaI site + overhang, then the gene WITHOUT its ATG (the vector gives it), then a stop
            gb = "GGTCTCA" + "A" + CDS[3:] + "TGAGACC"
            conn.execute("INSERT INTO gblocks (id,name,sequence,length,created) VALUES (1,'gb',?,?,'now')", (gb, len(gb)))
            conn.commit()
        g0 = gb.index(CDS[3:]) + 1                         # 1-based start of the gene part
        gend = g0 + len(CDS[3:]) - 1

        def tr(kind, i, s, e):
            r = c.get("/api/protein/dna/%s/%d/translate" % (kind, i), params={"coding_start": s, "coding_end": e})
            return r.json()["translation"]

        # ── plasmid: search for a start codon, and say when it was not at the region's first base
        t = tr("plasmid", 1, S0 + 1, S0 + len(CDS))
        check("plasmid: a region that starts at the ATG gives the real protein", t["protein"] == REAL, t["protein"][:14])
        check("plasmid: ...with no start-offset warning", not any("into the region" in w for w in t["warnings"]), t["warnings"])
        t = tr("plasmid", 1, S0 + 4, S0 + len(CDS))        # one codon after the ATG
        check("plasmid: a region that starts after the ATG is still searched (the +1 frame, as documented)", t["protein"].startswith("LMPPC"), t["protein"][:10])
        check("plasmid: ...but it now says it did not start at the region's first base",
              any("into the region" in w for w in t["warnings"]) and t["start_codon"] == "TTG", t["warnings"])

        # ── gBlock: no start codon of its own, so codon 1 is the first base of the region
        t = tr("gblock", 1, g0, gend)
        check("gblock: a region is translated from its first base (no start codon needed)", t["protein"] == REAL[1:], t["protein"][:14])
        check("gblock: ...and not the +1 frame", not t["protein"].startswith("LMPPC"))
        check("gblock: ...with no start-codon complaint", not any("start codon" in w.lower() for w in t["warnings"]), t["warnings"])
        t2 = tr("gblock", 1, g0 + 3, gend)                 # starting one codon later is one residue shorter
        check("gblock: starting a codon later just drops that residue", t2["protein"] == REAL[2:], t2["protein"][:14])

        # ── a saved protein on a gBlock, region given, not marked exact
        r = c.post("/api/protein/proteins", json={"name": "from gblock", "dna_kind": "gblock", "dna_id": 1,
                                                  "coding_start": g0, "coding_end": gend})
        check("saved protein on a gBlock translates from its first base", r.status_code == 200 and r.json().get("protein_seq") == REAL[1:],
              (r.status_code, (r.json() or {}).get("protein_seq", "")[:14]))

        # ── a saved protein from a plasmid, saved without its Met (the library's exact span)
        a = c.post("/api/protein/adopt", json={
            "poi_sequence": REAL[1:], "name": "Met-less", "annotate": False,
            "occurrences": [{"kind": "plasmid", "id": 1, "start": S0 + 1, "end": S0 + len(CDS), "strand": 1}]})
        check("setup: the Met-less protein was saved", a.status_code == 200, a.text[:120])
        pid = a.json()["protein_id"]
        with R.get_db() as conn:
            row = dict(conn.execute("SELECT * FROM proteins WHERE id=?", (pid,)).fetchone())
        check("the library holds the real protein, without its Met", row["protein_seq"] == REAL[1:], row["protein_seq"][:14])
        _, tr_row = R._translation_for_row(row)
        check("exact translation does not call codon 1 a bad start codon", not any("Non-canonical" in w for w in tr_row["warnings"]), tr_row["warnings"])

        # ── Boltz folds that same sequence
        seq, _dna, _name = B._protein_from_saved(pid)
        check("Boltz folds the library's own sequence, not the +1 frame", seq == REAL[1:] and not seq.startswith("LMPPC"), seq[:14])

        # ── Boltz's raw-paste translator says where it started
        prot, meta = B._translate_dna(FLANK + CDS, S0 + 1, None)
        check("raw paste: a region at the ATG has no offset warning", prot == REAL and "warnings" not in meta, meta)
        prot, meta = B._translate_dna(FLANK + CDS, S0 + 4, None)
        check("raw paste: a region after the ATG is flagged", prot.startswith("LMPPC") and meta.get("start_offset", 0) > 0 and meta.get("warnings"), meta)

    print("FAILED: %s" % (FAILS if FAILS else "none"))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())

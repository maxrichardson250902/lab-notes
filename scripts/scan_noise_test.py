"""The CDS scan hides ORFs that are probably another frame of a real gene, and short ORFs that
have nothing behind them.

Run inside the container against a TEMPORARY database:

    docker compose exec -T lab-notes python3 scripts/scan_noise_test.py

A random stretch of DNA has stop-free runs in its other frames, so a real gene is shadowed by
short ORFs inside it. The scan flagged them ("probably another frame") but still listed every one,
so a real library showed dozens of cards that were the same gene again. They are now hidden by
default (`hide_other_frame`), with a count, and can be shown.

A short ORF (under `short_aa`, 100) is listed only when something stands behind it: an annotation,
a recognised tag or fusion part, a gBlock with a BsaI site that carries the same protein, or a
protein already in the library. Random 40-60 aa ORFs recur in every plasmid of a shared backbone
and have none of these. Exits 0 when every check passes.
"""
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
from Bio.SeqFeature import SeqFeature, FeatureLocation

random.seed(1)
CODON = {}
for _c, _a in CodonTable.unambiguous_dna_by_id[1].forward_table.items():
    CODON.setdefault(_a, _c)
FAILS = []


def check(label, ok, extra=""):
    print(("PASS " if ok else "FAIL ") + label + ("" if ok or extra == "" else "  -> " + str(extra)))
    if not ok:
        FAILS.append(label)


def main():
    gene = "M" + "".join(random.choice("ADEFGHIKLNPQRSTVWY") for _ in range(367))
    cds = "".join(CODON[a] for a in gene) + "TAA"
    flank = "CTAG" * 60
    rec = SeqRecord(Seq(flank + cds + flank), id="p1", name="p1", annotations={"molecule_type": "DNA", "topology": "circular"})
    with open(os.path.join(R.GB_DIR, "plasmid_1.gb"), "w") as fh:
        fh.write(rec.format("genbank"))
    with TestClient(app) as c:
        with R.get_db() as conn:
            conn.execute("INSERT INTO plasmids (id,name,use,project,created) VALUES (1,'pGene','','p','now')")
            conn.commit()
        # (the short-ORF filter is its own check, further down, so it is off for this part)
        body = {"sources": ["plasmid"], "targets": ["plasmid"], "common_threshold": 0, "min_aa": 50, "hide_short_unsupported": False}
        shown = c.post("/api/protein/cds-scan", json=dict(body, hide_other_frame=False)).json()
        flagged = [i for i in shown["items"] if i.get("probable_other_frame")]
        check("setup: the gene has other-frame ORFs inside it, and the scan flags them", len(flagged) >= 1 and len(shown["items"]) >= 2, (len(shown["items"]), len(flagged)))
        check("with hiding off, every card is listed (as before)", shown["hidden_other_frame"] == 0, shown["hidden_other_frame"])

        hid = c.post("/api/protein/cds-scan", json=body).json()
        check("by default the flagged cards are hidden", not any(i.get("probable_other_frame") for i in hid["items"]), len(hid["items"]))
        check("...and counted", hid["hidden_other_frame"] == len(flagged), (hid["hidden_other_frame"], len(flagged)))
        check("the real gene is still there, whole", any(i["aa_len"] == len(gene) for i in hid["items"]), [i["aa_len"] for i in hid["items"]])
        check("nothing else was lost", len(hid["items"]) + hid["hidden_other_frame"] == len(shown["items"]))

        short_orfs(c)

    print("FAILED: %s" % (FAILS if FAILS else "none"))
    return 1 if FAILS else 0


def short_orfs(c):
    aa = lambda n: "".join(random.choice("ADEFGHIKLNPQRSTVWY") for _ in range(n))
    nt = lambda p, stop=True: "".join(CODON[a] for a in p) + ("TAA" if stop else "")
    flank = "CTAG" * 60

    def plasmid(i, name, protein, annotate=None):
        cds = nt(protein)
        rec = SeqRecord(Seq(flank + cds + flank), id="q%d" % i, name="q%d" % i, annotations={"molecule_type": "DNA", "topology": "circular"})
        if annotate:
            rec.features.append(SeqFeature(FeatureLocation(len(flank), len(flank) + len(cds), strand=1), type="CDS",
                                           qualifiers={"label": [annotate], "translation": [protein]}))
        with open(os.path.join(R.GB_DIR, "plasmid_%d.gb" % i), "w") as fh:
            fh.write(rec.format("genbank"))
        with R.get_db() as conn:
            conn.execute("INSERT INTO plasmids (id,name,use,project,created) VALUES (?,?,'','p','now')", (i, name))
            conn.commit()

    def gblock(i, name, seq):
        with R.get_db() as conn:
            conn.execute("INSERT INTO gblocks (id,name,sequence,length,use,created) VALUES (?,?,?,?,?,'now')", (i, name, seq, len(seq), name))
            conn.commit()

    noise, tagged, annotated, withgb, nosite, library = aa(59), aa(54), aa(59), aa(59), aa(59), aa(59)
    longer = aa(149)
    plasmid(2, "pNoise", "M" + noise)
    plasmid(3, "pTagged", "M" + "HHHHHH" + tagged)
    plasmid(4, "pAnnotated", "M" + annotated, annotate="smallPeptide")
    plasmid(5, "pWithGblock", "M" + withgb)
    plasmid(6, "pNoSiteGblock", "M" + nosite)
    plasmid(7, "pLong", "M" + longer)
    plasmid(8, "pSaved", "M" + library)
    gblock(1, "gWithSite", "TTTT" + "GGTCTC" + "A" + "ACCG" + nt(withgb, False) + "AGGT" + "A" + "GAGACC" + "TTTT")
    gblock(2, "gNoSite", "ATG" + nt(nosite))
    # a short protein that is already saved
    a = c.post("/api/protein/adopt", json={"poi_sequence": "M" + library, "name": "Saved short", "annotate": False, "occurrences": [
        {"kind": "plasmid", "id": 8, "start": len(flank) + 1, "end": len(flank) + 3 * (len(library) + 1) + 3, "strand": 1}]})
    check("setup: the short protein was saved", a.status_code == 200, a.text[:120])

    body = {"sources": ["plasmid"], "targets": ["plasmid", "gblock"], "common_threshold": 0, "min_aa": 50, "link_known": False}
    off = c.post("/api/protein/cds-scan", json=dict(body, hide_short_unsupported=False)).json()
    on = c.post("/api/protein/cds-scan", json=body).json()

    def where(res):
        names = set()
        for it in res["items"]:
            for o in it["occurrences"]:
                names.add(o["name"])
        return names

    seen_off, seen_on = where(off), where(on)
    check("with the filter off, every short ORF is listed (as before)",
          {"pNoise", "pTagged", "pAnnotated", "pWithGblock", "pNoSiteGblock", "pLong"} <= seen_off, sorted(seen_off))
    check("an unsupported short ORF is hidden", "pNoise" not in seen_on, sorted(seen_on))
    check("a short ORF with a recognised tag is kept", "pTagged" in seen_on)
    check("a short ORF the .gb annotates is kept", "pAnnotated" in seen_on)
    check("a short ORF that a gBlock with a BsaI site carries is kept", "pWithGblock" in seen_on)
    check("a short ORF whose gBlock has NO restriction site is not supported by it", "pNoSiteGblock" not in seen_on)
    check("an ORF of 100 aa or more is kept with no evidence", "pLong" in seen_on)
    check("the hidden ones are counted", on["hidden_short"] >= 2 and off["hidden_short"] == 0, (on["hidden_short"], off["hidden_short"]))
    narrow = c.post("/api/protein/cds-scan", json=dict(body, short_aa=40)).json()
    check("the cut-off is adjustable: under 40 aa nothing here counts as short", "pNoise" in where(narrow) and narrow["hidden_short"] == 0, narrow["hidden_short"])


if __name__ == "__main__":
    sys.exit(main())

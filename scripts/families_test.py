"""Families of related parts: WT from the earliest record (a gBlock), mutants under it, backbone hidden.

Run inside the container against a TEMPORARY database:

    docker compose exec -T lab-notes python3 scripts/families_test.py

The world: a gBlock that stores HIS-MBP-TEV (no start codon, between two BsaI sites), a gBlock
for one protein, six plasmids that fuse MBP to different proteins (one of them to a point mutant
of the gBlock's protein), and a "lacZ" present in five plasmids with no gBlock. Exits 0 when every
check passes.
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
import features.protein.cds_scan as C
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

random.seed(11)
CODON = {}
for _c, _a in CodonTable.unambiguous_dna_by_id[1].forward_table.items():
    CODON.setdefault(_a, _c)
FAILS = []


def check(label, ok, extra=""):
    print(("PASS " if ok else "FAIL ") + label + ("" if ok or extra == "" else "  -> " + str(extra)))
    if not ok:
        FAILS.append(label)


def aa(n):
    return "".join(random.choice("ADEFGHIKLNPQRSTVWY") for _ in range(n))


def nt(p, stop=False):
    return "".join(CODON[a] for a in p) + ("TAA" if stop else "")


FLANK = "CTAG" * 60
HIS6, TEV = "HHHHHH", "ENLYFQG"
MBP, POI1 = aa(367), aa(120)
POI2 = POI1[:40] + ("G" if POI1[40] != "G" else "A") + POI1[41:]          # a point mutant
OTHERS = [aa(120) for _ in range(4)]
LACZ = aa(250)


def gb_seq(protein):
    # BsaI site + spacer, a 4-base overhang, the gene WITHOUT a start codon, the 3' overhang
    # (AGGT reads as an extra Arg), spacer, the site again
    return "TTTT" + "GGTCTC" + "A" + "ACCG" + nt(protein) + "AGGT" + "A" + "GAGACC" + "TTTT"


def plasmid(i, name, protein):
    rec = SeqRecord(Seq(FLANK + nt(protein, True) + FLANK), id="p%d" % i, name="p%d" % i,
                    annotations={"molecule_type": "DNA", "topology": "circular"})
    with open(os.path.join(R.GB_DIR, "plasmid_%d.gb" % i), "w") as fh:
        fh.write(rec.format("genbank"))
    with R.get_db() as conn:
        conn.execute("INSERT INTO plasmids (id,name,use,project,created) VALUES (?,?,'','p',?)", (i, name, "2026-02-%02d" % i))
        conn.commit()


def gblock(i, name, use, protein):
    s = gb_seq(protein)
    with R.get_db() as conn:
        conn.execute("INSERT INTO gblocks (id,name,sequence,length,use,created) VALUES (?,?,?,?,?,?)",
                     (i, name, s, len(s), use, "2026-03-%02d" % i))      # gBlocks are LATER by date but must still count as earlier
        conn.commit()


def main():
    reg = C.bsai_region(gb_seq(MBP))
    check("bsai_region: starts after the site and one spacer base, ends before the other spacer", reg is not None and reg[1] - reg[0] == 4 + 3 * len(MBP) + 4, reg)

    with TestClient(app) as c:
        plasmids = [(1, "pMBP-POI1", POI1), (2, "pMBP-POI2", POI2)] + [(3 + i, "pMBP-X%d" % i, OTHERS[i]) for i in range(4)]
        for i, name, poi in plasmids:
            plasmid(i, name, "M" + HIS6 + MBP + TEV + poi)
        for k in range(5):
            plasmid(20 + k, "pBackbone%d" % k, "M" + LACZ)
        gblock(1, "gHIS-MBP-TEV", "MBP with His tag and TEV site", HIS6 + MBP + TEV)
        gblock(2, "gPOI1", "Protein One", POI1)
        r = c.post("/api/protein/families", json={}).json()
        fams = r["families"]
        check("the backbone part (5 plasmids, no gBlock) is hidden", r["hidden_common"] == 1, r["hidden_common"])
        check("single-record parts are left out", r["left_out"] >= 4, r["left_out"])
        check("two families remain: MBP and POI1 with its mutant", len(fams) == 2, [f["wt"]["suggested_name"] for f in fams])
        mbp = next((f for f in fams if f["wt"]["aa_len"] == len(MBP)), None)
        p1 = next((f for f in fams if f["wt"]["aa_len"] == len(POI1)), None)
        check("both families were found", mbp is not None and p1 is not None)

        check("MBP: the WT comes from the gBlock (a gBlock counts as earlier, whatever its date)",
              mbp["wt_from_gblock"] and mbp["wt"]["first"]["kind"] == "gblock", mbp["wt"]["first"])
        check("MBP: kept although it is in 6 plasmids, because a gBlock carries it", mbp["plasmids"] == 6 and mbp["gblocks"] == 1)
        check("MBP: the WT is exactly MBP (the overhang residues are not part of it)", mbp["wt"]["protein"] == MBP, len(mbp["wt"]["protein"]))
        check("MBP: all seven records are placed, with spans cut to the protein",
              len(mbp["wt"]["occurrences"]) == 7 and all(o["placed"] for o in mbp["wt"]["occurrences"]), [o["placed"] for o in mbp["wt"]["occurrences"]])
        check("MBP: tags and the TEV site are not part of the family", mbp["mutants"] == [])
        check("MBP: the name comes from the gBlock's note, tags dropped", mbp["wt"]["suggested_name"] == "MBP", mbp["wt"]["name_options"])

        check("POI1: the WT comes from the gBlock, with the plasmid that carries it", p1["wt_from_gblock"] and len(p1["wt"]["occurrences"]) == 2,
              (p1["wt"]["first"], len(p1["wt"]["occurrences"])))
        check("POI1: the point mutant in the other plasmid hangs under it", len(p1["mutants"]) == 1 and p1["mutants"][0]["mutations"] != "", p1["mutants"])
        check("POI1: the mutant is named after the WT and its change", p1["wt"]["suggested_name"] in p1["mutants"][0]["suggested_name"])

        # ── apply it the way the browser does: WT first with every record, then the mutant under it
        made = {}
        for label, fam in (("MBP", mbp), ("POI1", p1)):
            occs = [{"kind": o["kind"], "id": o["id"], "start": o["start"], "end": o["end"], "strand": o["strand"]}
                    for o in fam["wt"]["occurrences"] if o["placed"]]
            a = c.post("/api/protein/adopt", json={"poi_sequence": fam["wt"]["protein"], "name": fam["wt"]["suggested_name"] or label,
                                                   "occurrences": occs, "annotate": False})
            check("apply: %s WT is saved" % label, a.status_code == 200 and a.json()["created"], a.text[:160])
            made[label] = a.json()["protein_id"]
            for m in fam["mutants"]:
                mo = [{"kind": o["kind"], "id": o["id"], "start": o["start"], "end": o["end"], "strand": o["strand"]} for o in m["occurrences"] if o["placed"]]
                b = c.post("/api/protein/adopt", json={"poi_sequence": m["protein"], "name": m["suggested_name"], "occurrences": mo,
                                                       "annotate": False, "parent_id": made[label]})
                check("apply: the mutant is saved under the WT", b.status_code == 200 and b.json()["created"], b.text[:160])
                made[label + "-mut"] = b.json()["protein_id"]
        prot = {p["id"]: p for p in c.get("/api/protein/proteins").json()["items"]}
        check("apply: MBP is in the library as MBP, from the gBlock's span", prot[made["MBP"]]["protein_seq"] == MBP, prot[made["MBP"]]["protein_seq"][:12])
        links = c.get("/api/protein/proteins/%d/links" % made["MBP"]).json()
        items = links.get("items", links if isinstance(links, list) else [])
        check("apply: MBP is linked to the gBlock and all six plasmids", len(items) == 7, len(items))
        check("apply: the mutant's parent is the POI1 WT, as a mutant",
              prot[made["POI1-mut"]]["parent_id"] == made["POI1"] and prot[made["POI1-mut"]]["relation"] == "mutant",
              (prot[made["POI1-mut"]]["parent_id"], prot[made["POI1-mut"]]["relation"]))

        # asking again: what is saved is recognised, and nothing new is proposed as unsaved
        r2 = c.post("/api/protein/families", json={}).json()
        again = {f["wt"]["aa_len"]: f["wt"]["library"] for f in r2["families"]}
        check("asked again, the WTs are marked as already in the library", all(v for v in again.values()) and len(again) == 2, again)

    print("FAILED: %s" % (FAILS if FAILS else "none"))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())

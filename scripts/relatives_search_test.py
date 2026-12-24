"""Finding a protein's relatives in other plasmids and in gBlocks (which have no start codon).

Run inside the container against a TEMPORARY database:

    docker compose exec -T lab-notes python3 scripts/relatives_search_test.py

A gBlock has no start codon of its own (the BsaI overhang it is assembled into supplies it),
so a search that begins at ATG/GTG/TTG missed it, or found only the part after its first
internal start codon (80 of 150 residues in the case that was measured). gBlocks are now read
from stop to stop. Exits 0 when every check passes.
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

random.seed(7)
CODON = {}
for _c, _a in CodonTable.unambiguous_dna_by_id[1].forward_table.items():
    CODON.setdefault(_a, _c)
FAILS = []


def check(label, ok, extra=""):
    print(("PASS " if ok else "FAIL ") + label + ("" if ok or extra == "" else "  -> " + str(extra)))
    if not ok:
        FAILS.append(label)


def prot(n):
    return "M" + "".join(random.choice("ADEFGHIKLNPQRSTVWY") for _ in range(n))


def nt(p, stop=True):
    return "".join(CODON[a] for a in p) + ("TAA" if stop else "")


FLANK = "CTAG" * 60                     # a stop in every frame, no start codon
WT, OTHER = prot(150), prot(140)
MUT = WT[:60] + ("G" if WT[60] == "W" else "W") + WT[61:]
ov = lambda body: "GGTCTCA" + "A" + body + "TGAGACC"      # BsaI + overhang; the vector supplies the ATG


def plasmid(i, name, cds):
    rec = SeqRecord(Seq(FLANK + cds + FLANK), id="p%d" % i, name="p%d" % i,
                    annotations={"molecule_type": "DNA", "topology": "circular"})
    with open(os.path.join(R.GB_DIR, "plasmid_%d.gb" % i), "w") as fh:
        fh.write(rec.format("genbank"))
    with R.get_db() as conn:
        conn.execute("INSERT INTO plasmids (id,name,use,project,created) VALUES (?,?,'','p','now')", (i, name))
        conn.commit()


def gblock(i, name, seq):
    with R.get_db() as conn:
        conn.execute("INSERT INTO gblocks (id,name,sequence,length,created) VALUES (?,?,?,?,'now')", (i, name, seq, len(seq)))
        conn.commit()


def main():
    # ── the pieces
    segs = C.frame_segments(ov(nt(WT, False)[3:]), 50)
    check("frame_segments: finds the whole gene in a gBlock that has no ATG", any(WT[1:] in s["protein"] for s in segs), [len(s["protein"]) for s in segs])
    rcseq = str(Seq(ov(nt(WT, False)[3:])).reverse_complement())
    segs_rc = C.frame_segments(rcseq, 50)
    ok = False
    for s in segs_rc:
        if WT[1:] in s["protein"]:
            frag = str(Seq(rcseq[s["start"]:s["end"]]).reverse_complement())
            ok = WT[1:] in str(Seq(frag[:len(frag) - len(frag) % 3]).translate())
    check("frame_segments: a reversed gBlock gives forward coordinates that read back to the gene", ok)
    check("trim_to_reference: exact, with overhang residues in front", C.trim_to_reference("SQ" + WT[1:], WT) == 2)
    near = WT[1:60] + ("G" if WT[60] == "W" else "W") + WT[61:]
    check("trim_to_reference: one substitution still fits", C.trim_to_reference("SQ" + near, WT) == 2)
    check("trim_to_reference: an unrelated protein does not", C.trim_to_reference("SQ" + OTHER[1:], WT) is None)

    with TestClient(app) as c:
        plasmid(1, "p WT", nt(WT))
        plasmid(2, "p mutant", nt(MUT))
        plasmid(3, "p other", nt(OTHER))
        gblock(1, "gb WT", ov(nt(WT, False)[3:]))
        gblock(2, "gb WT + His6", ov(nt(WT, False)[3:] + "CACCACCACCACCACCAC"))
        gblock(3, "gb other", ov(nt(OTHER, False)[3:]))
        gblock(4, "gb mutant", ov(nt(MUT, False)[3:]))
        gblock(5, "gb WT reversed", rcseq)
        gblock(6, "gb noise", "".join(random.choice("ACGT") for _ in range(900)))
        a = c.post("/api/protein/adopt", json={"poi_sequence": WT, "name": "WT", "annotate": False, "occurrences": [
            {"kind": "plasmid", "id": 1, "start": len(FLANK) + 1, "end": len(FLANK) + len(nt(WT)), "strand": 1}]}).json()
        pid = a["protein_id"]

        # ── Find more records from the protein
        r = c.post("/api/protein/proteins/%d/find-variants" % pid, json={"kinds": ["plasmid", "gblock"]}).json()
        got = {it["name"]: it for it in r["items"]}
        want = {"gb WT", "gb WT + His6", "gb WT reversed", "gb mutant", "p mutant", "p WT"}
        check("find: the gBlocks and the other plasmids that carry the protein are all found", set(got) == want, sorted(got))
        check("find: a gBlock without a start codon is found whole (exact copy)", not got["gb WT"]["mutant"] and got["gb WT"]["kind"] == "gblock")
        check("find: a tag in the gBlock is recognised", "His6" in got["gb WT + His6"]["architecture"], got["gb WT + His6"]["architecture"])
        check("find: a gBlock given in the reverse orientation is found", got["gb WT reversed"]["strand"] == -1, got["gb WT reversed"].get("strand"))
        check("find: a point mutant in a gBlock is reported as one", got["gb mutant"]["mutant"] and bool(got["gb mutant"]["mutations"]), got["gb mutant"])
        check("find: a point mutant in another plasmid is reported as one", got["p mutant"]["mutant"] and bool(got["p mutant"]["mutations"]))
        check("find: unrelated records and random DNA are not matched", "gb other" not in got and "p other" not in got and "gb noise" not in got)
        check("find: the plasmid already linked is marked linked", got["p WT"]["linked"] and not got["gb WT"]["linked"])

        # ── linking what was found (what the "Link" buttons send)
        def link(name, **kw):
            it = got[name]
            return c.post("/api/protein/adopt", json=dict({
                "poi_sequence": WT, "protein_id": pid, "annotate": False,
                "occurrences": [{"kind": it["kind"], "id": it["id"], "start": it["start"], "end": it["end"], "strand": it["strand"]}]}, **kw))
        lw = link("gb WT")
        check("link: the gBlock without a start codon links to the protein", lw.status_code == 200 and not lw.json()["created"], lw.text[:160])
        lm = link("gb mutant", allow_mutants=True)
        check("link: so does a mutant gBlock", lm.status_code == 200, lm.text[:160])
        links = c.get("/api/protein/proteins/%d/links" % pid).json()
        names = sorted((x.get("dna_kind"), x.get("dna_id")) for x in links.get("items", links if isinstance(links, list) else []))
        check("link: the protein now has its plasmid and both gBlocks", ("gblock", 1) in names and ("gblock", 4) in names and ("plasmid", 1) in names, names)
        v = c.get("/api/protein/proteins/%d/variants" % pid).json()
        labels = {x.get("source_name") or x.get("name") or x.get("label"): x for x in v.get("items", [])}
        check("link: the variants table lists the gBlock rows", len(v.get("items", [])) >= 2, [x.get("label") for x in v.get("items", [])])

        # ── the CDS scan, with gBlocks as search targets
        s = c.post("/api/protein/cds-scan", json={"sources": ["plasmid"], "targets": ["plasmid", "gblock"],
                                                  "common_threshold": 0, "min_aa": 50}).json()
        item = [i for i in s["items"] if i["occurrences"][0]["name"] == "p WT" and i["aa_len"] == len(WT)][0]
        matched = {rr["name"]: m["relation"] for m in item.get("matches", []) for rr in m.get("records", [])}
        check("scan: the plasmid's protein lists the gBlocks that carry it", {"gb WT", "gb WT + His6", "gb WT reversed", "gb mutant", "p mutant"} <= set(matched), matched)
        check("scan: a gBlock copy is the same protein, not 'one residue shorter'", matched.get("gb WT") in ("identical", "codon_optimised"), matched.get("gb WT"))
        check("scan: unrelated gBlocks are not listed for it", "gb other" not in matched and "gb noise" not in matched)
        # a gBlock scanned as a SOURCE is unchanged: no frame reading, so no overhang codons in a new protein
        s2 = c.post("/api/protein/cds-scan", json={"sources": ["gblock"], "targets": ["gblock"], "common_threshold": 0, "min_aa": 50}).json()
        check("scan: as a source, gBlocks are not read stop to stop (no overhang in a new protein)",
              all("frame_scan" not in str(i.get("sources", "")) for i in s2["items"]))

    print("FAILED: %s" % (FAILS if FAILS else "none"))
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())

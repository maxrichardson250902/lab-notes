"""GenBank molecule type: every .gb the app writes says ds-DNA, and old files are downloaded that way too.

The LOCUS line of a GenBank file holds the molecule type (DNA, ds-DNA, RNA ...) and the shape (linear or circular):

    LOCUS       pMR045      5123 bp    ds-DNA  circular UNK 01-JAN-1980

"ds-DNA" is written with a lower-case ds and a capital DNA (the form SnapGene and the GenBank documentation use). BioPython wrote plain "DNA".
The app writes .gb files from several places (cloning, the DNA manager imports, the circuit designer, the Save popup), all through BioPython's
GenBank writer, so ONE change there covers them all: install() wraps the writer's first-line method so a record whose molecule type is DNA is
written as ds-DNA. Nothing else about the record changes.

Files already stored keep the DNA they were written with (nothing on disk is rewritten behind your back). locus_dsdna() is what the
.gb download uses to hand them over with ds-DNA, changing only that word on the LOCUS line and keeping every column where it was.
"""
import re

from fastapi import APIRouter

router = APIRouter(prefix="/api", tags=["gb_dsdna"])

MOLECULE = "ds-DNA"
# LOCUS, name, length, "bp", then the molecule type DNA and the shape. Group 1 is everything before DNA, group 2 the spaces after it.
_LOCUS = re.compile(r"^(LOCUS\s.*?\sbp\s+)(?:DNA|dna)(\s+)(?=linear|circular)")


def locus_dsdna(data):
    """The text (str or bytes) of a .gb file with DNA on its LOCUS line turned into ds-DNA. Anything else is returned exactly as it was."""
    is_bytes = isinstance(data, (bytes, bytearray))
    text = data.decode("utf-8", "surrogateescape") if is_bytes else data
    nl = text.find("\n")
    first, rest = (text, "") if nl < 0 else (text[:nl], text[nl:])
    m = _LOCUS.match(first)
    if m:
        # "ds-" is three characters longer than the three it replaces: take them from the padding so the shape and date stay in their columns
        pad = " " * max(1, len(m.group(2)) - (len(MOLECULE) - 3))
        first = m.group(1) + MOLECULE + pad + first[m.end():]
    out = first + rest
    return out.encode("utf-8", "surrogateescape") if is_bytes else out


def install():
    try:
        from Bio.SeqIO import InsdcIO
        writer = InsdcIO.GenBankWriter
        orig = writer._write_the_first_line
    except Exception as e:                         # a BioPython without that method: leave the writer alone
        print("  gb_dsdna: not installed (%s: %s)" % (type(e).__name__, e))
        return False
    if getattr(orig, "_dsdna", False):
        return True

    def _first_line(self, record):
        mt = record.annotations.get("molecule_type")
        if isinstance(mt, str) and mt.strip().upper() in ("DNA", "DS-DNA"):
            record.annotations["molecule_type"] = MOLECULE
            try:
                return orig(self, record)
            finally:
                record.annotations["molecule_type"] = mt     # the caller's record is left as it was
        return orig(self, record)

    _first_line._dsdna = True
    writer._write_the_first_line = _first_line
    return True


INSTALLED = install()


@router.get("/gb/molecule-type")
def molecule_type():
    return {"molecule_type": MOLECULE, "writer_patched": bool(INSTALLED)}

"""Editable metadata presets (protocol-presets v1).

The preset library ("Load from preset..." in the protocol editor: Colony PCR, Standard PCR, DNA gel, ...) used to be a Python dictionary, so adding or changing one meant editing code.
It now lives in a table. The built-in presets are copied into it once (so every one of them can be edited, renamed or deleted), your own presets are added beside them, and:
  * a built-in you delete stays deleted (it is remembered in metadata_presets_deleted) until you ask for the defaults back;
  * a built-in you changed can be reset to the version that shipped (POST /{slug}/reset);
  * the old dictionary (features.protocols.router.METADATA_PRESETS), which the Claude-import code reads, is replaced by a live view of the table, so "Preset: my_slug" in an import works for your presets too.
This module's name sorts before `protocols`, so its GET /api/protocol-metadata-presets answers first (same response shape as before, plus builtin / modified / sort).

Routes: GET /api/protocol-metadata-presets, POST (create), PUT /{slug} (label and / or schema), DELETE /{slug}, POST /{slug}/reset, POST /restore-defaults.
A schema is {"fields": [...]} with field types text, number, table, dna and group (a repeating set of text / number / dna sub-fields; see static/features/protocols.js).
"""
import json
import re
from collections.abc import Mapping
from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from core.database import get_db, register_table, register_seed
from features.protocols import router as _pr                       # imported first so the original dictionary can be captured

router = APIRouter(prefix="/api", tags=["protocol_presets"])

register_table("metadata_presets", """CREATE TABLE IF NOT EXISTS metadata_presets (
    slug TEXT PRIMARY KEY, label TEXT NOT NULL, schema TEXT NOT NULL,
    builtin INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL)""")
register_table("metadata_presets_deleted", "CREATE TABLE IF NOT EXISTS metadata_presets_deleted (slug TEXT PRIMARY KEY)")

DNA_KINDS = ("primer", "plasmid", "gblock", "part", "kitpart")
_PLASMIDS = ["plasmid", "gblock", "part", "kitpart"]

# two examples of the new group field, shipped as built-ins
_EXTRA = {
    "dna_gel_planner": {
        "label": "DNA gel (planner)",
        "schema": {"fields": [
            {"id": "agarose_pct", "label": "Agarose %", "type": "number", "default": 1.0},
            {"id": "buffer", "label": "Buffer", "type": "text", "default": "TAE"},
            {"id": "voltage", "label": "Voltage", "type": "number", "default": 100},
            {"id": "time_min", "label": "Run time (min)", "type": "number", "default": 30},
            {"id": "wells", "label": "Wells", "type": "gel", "columns": [
                {"id": "lane", "label": "Lane", "type": "number"}, {"id": "sample", "label": "Sample", "type": "text"},
                {"id": "vol_ul", "label": "Volume (\u00b5L)", "type": "number"}, {"id": "expected", "label": "Expected size (bp)", "type": "text"}],
             "comb": 12, "ladder": "1 kb Plus", "ladder_pos": "ends"},
        ]},
    },
    "pcr_multi": {
        "label": "PCR (several reactions)",
        "schema": {"fields": [
            {"id": "polymerase", "label": "Polymerase", "type": "text", "default": "Q5"},
            {"id": "cycles", "label": "Cycles", "type": "number", "default": 30},
            {"id": "reactions", "label": "Reactions", "type": "group", "item_label": "Reaction", "fields": [
                {"id": "template", "label": "Template", "type": "dna", "dna_types": _PLASMIDS},
                {"id": "fwd", "label": "Forward primer", "type": "dna", "dna_types": ["primer"]},
                {"id": "rev", "label": "Reverse primer", "type": "dna", "dna_types": ["primer"]},
                {"id": "anneal_c", "label": "Annealing (°C)", "type": "number", "default": 60},
                {"id": "extension_s", "label": "Extension (sec)", "type": "number", "default": 60},
                {"id": "expected_bp", "label": "Expected size (bp)", "type": "number"},
            ]},
        ]},
    },
    "transformation_multi": {
        "label": "Transformation (several constructs)",
        "schema": {"fields": [
            {"id": "strain", "label": "Strain", "type": "text", "default": "DH5α"},
            {"id": "recovery_min", "label": "Recovery (min)", "type": "number", "default": 60},
            {"id": "constructs", "label": "Constructs", "type": "group", "item_label": "Construct", "fields": [
                {"id": "dna", "label": "DNA", "type": "dna", "dna_types": _PLASMIDS},
                {"id": "dna_ng", "label": "DNA (ng)", "type": "number"},
                {"id": "vol_plated", "label": "Plated (µL)", "type": "number", "default": 100},
                {"id": "antibiotic", "label": "Antibiotic", "type": "text"},
                {"id": "colonies_obs", "label": "Colonies observed", "type": "number"},
            ]},
        ]},
    },
}
BUILTIN = {}
for _slug, _p in list(_pr.METADATA_PRESETS.items()):                # the original, shipped dictionary
    BUILTIN[_slug] = {"label": _p["label"], "schema": json.loads(json.dumps(_p["schema"]))}
for _slug, _p in _EXTRA.items():
    BUILTIN.setdefault(_slug, _p)


def _now():
    return datetime.utcnow().isoformat()


def _seed(conn):
    """Copy any built-in preset that is not in the table yet (and has not been deleted on purpose)."""
    have = {r["slug"] for r in conn.execute("SELECT slug FROM metadata_presets").fetchall()}
    gone = {r["slug"] for r in conn.execute("SELECT slug FROM metadata_presets_deleted").fetchall()}
    now = _now()
    for i, (slug, p) in enumerate(BUILTIN.items()):
        if slug in have or slug in gone:
            continue
        conn.execute("INSERT INTO metadata_presets (slug,label,schema,builtin,sort,created,updated) VALUES (?,?,?,?,?,?,?)",
                     (slug, p["label"], json.dumps(p["schema"]), 1, i, now, now))


register_seed(_seed)


# ---- cleaning a schema that came from the browser ---------------------------------------------------------------------------------------------------
def _num_or_text(v):
    if isinstance(v, bool) or v is None or v == "":
        return None
    if isinstance(v, (int, float, str)):
        return v
    return None


def _uniq(base, used):
    base = (str(base).strip() or "field")
    out, n = base, 1
    while out in used:
        n += 1
        out = "%s_%d" % (base, n)
    used.add(out)
    return out


def _clean_dna_types(v):
    t = [x for x in v if x in DNA_KINDS] if isinstance(v, list) else []
    return t or list(DNA_KINDS)


def _clean_sub(f, used):
    """A sub-field of a group (or a column of a table): text, number or dna."""
    if not isinstance(f, dict):
        return None
    fid = f.get("id")
    if not isinstance(fid, str) or not fid.strip():
        return None
    t = f.get("type") if f.get("type") in ("text", "number", "dna") else "text"
    out = {"id": _uniq(fid, used), "label": str(f.get("label") or fid).strip() or fid.strip(), "type": t}
    d = _num_or_text(f.get("default"))
    if d is not None and t != "dna":
        out["default"] = d
    if t == "dna":
        out["dna_types"] = _clean_dna_types(f.get("dna_types"))
    return out


def clean_schema(raw: Any) -> dict:
    if not isinstance(raw, dict) or not isinstance(raw.get("fields"), list):
        raise HTTPException(400, 'A preset needs a schema like {"fields": [...]}')
    used, fields = set(), []
    for f in raw["fields"]:
        if not isinstance(f, dict):
            continue
        fid = f.get("id")
        if not isinstance(fid, str) or not fid.strip():
            continue
        t = f.get("type") if f.get("type") in ("text", "number", "table", "dna", "group", "gel") else "text"
        out = {"id": _uniq(fid, used), "label": str(f.get("label") or fid).strip() or fid.strip(), "type": t}
        d = _num_or_text(f.get("default"))
        if d is not None and t in ("text", "number"):
            out["default"] = d
        if t == "dna":
            out["dna_types"] = _clean_dna_types(f.get("dna_types"))
        if t == "table":
            cu, cols = set(), []
            for c in (f.get("columns") if isinstance(f.get("columns"), list) else []):
                if isinstance(c, dict) and isinstance(c.get("id"), str) and c["id"].strip():
                    cols.append({"id": _uniq(c["id"], cu), "label": str(c.get("label") or c["id"]).strip() or c["id"].strip(), "type": "number" if c.get("type") == "number" else "text"})
            out["columns"] = cols or [{"id": "col1", "label": "Column", "type": "text"}]
        if t == "gel":                                                  # the gel planner (static/features/gel_plan.js): fixed columns, comb size, ladder
            out["columns"] = [{"id": "lane", "label": "Lane", "type": "number"}, {"id": "sample", "label": "Sample", "type": "text"},
                              {"id": "vol_ul", "label": "Volume (\u00b5L)", "type": "number"}, {"id": "expected", "label": "Expected size (bp)", "type": "text"}]
            try:
                out["comb"] = max(1, min(48, int(f.get("comb") or 12)))
            except (TypeError, ValueError):
                out["comb"] = 12
            out["ladder"] = str(f.get("ladder") or "1 kb Plus").strip()[:60] or "1 kb Plus"
            out["ladder_pos"] = f.get("ladder_pos") if f.get("ladder_pos") in ("ends", "first", "none") else "ends"
        if t == "group":
            su, subs = set(), []
            for s in (f.get("fields") if isinstance(f.get("fields"), list) else []):
                c = _clean_sub(s, su)
                if c:
                    subs.append(c)
            out["fields"] = subs or [{"id": "field", "label": "Field", "type": "text"}]
            out["item_label"] = str(f.get("item_label") or "").strip()[:40]
        fields.append(out)
    if not fields:
        raise HTTPException(400, "A preset needs at least one field")
    return {"fields": fields}


def _slug_for(conn, label):
    base = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:40] or "preset"
    if base == "custom":
        base = "custom_preset"
    out, n = base, 1
    while conn.execute("SELECT 1 FROM metadata_presets WHERE slug=?", (out,)).fetchone() or out in BUILTIN:
        n += 1
        out = "%s_%d" % (base, n)
    return out


def _view(r):
    schema = json.loads(r["schema"])
    b = BUILTIN.get(r["slug"]) if r["builtin"] else None
    return {"label": r["label"], "schema": schema, "builtin": bool(r["builtin"]), "sort": r["sort"],
            "modified": bool(b and (r["label"] != b["label"] or schema != b["schema"]))}


class _Live(Mapping):
    """Stands in for the old METADATA_PRESETS dictionary: slug -> {"label", "schema"}, read from the table every time (so every worker agrees)."""
    def __getitem__(self, slug):
        with get_db() as c:
            r = c.execute("SELECT label, schema FROM metadata_presets WHERE slug=?", (slug,)).fetchone()
        if not r:
            raise KeyError(slug)
        return {"label": r["label"], "schema": json.loads(r["schema"])}

    def __iter__(self):
        with get_db() as c:
            rows = [r["slug"] for r in c.execute("SELECT slug FROM metadata_presets ORDER BY sort, label").fetchall()]
        return iter(rows)

    def __len__(self):
        with get_db() as c:
            return c.execute("SELECT COUNT(*) FROM metadata_presets").fetchone()[0]


_pr.METADATA_PRESETS = _Live()


# ---- routes ----------------------------------------------------------------------------------------------------------------------------------------
@router.get("/protocol-metadata-presets")
def list_presets():
    with get_db() as c:
        rows = c.execute("SELECT * FROM metadata_presets ORDER BY sort, label COLLATE NOCASE").fetchall()
    return {"presets": {r["slug"]: _view(r) for r in rows}}


class PresetCreate(BaseModel):
    label: str
    schema_: Any = Field(None, alias="schema")          # "schema" is also a pydantic method name, so the field is aliased


class PresetUpdate(BaseModel):
    label: Optional[str] = None
    schema_: Optional[Any] = Field(None, alias="schema")


@router.post("/protocol-metadata-presets")
def create_preset(body: PresetCreate):
    label = (body.label or "").strip()
    if not label:
        raise HTTPException(400, "Give the preset a name")
    schema = clean_schema(body.schema_)
    with get_db() as c:
        if c.execute("SELECT 1 FROM metadata_presets WHERE lower(label)=lower(?)", (label,)).fetchone():
            raise HTTPException(409, "There is already a preset called \u201c%s\u201d" % label)
        slug = _slug_for(c, label)
        top = c.execute("SELECT COALESCE(MAX(sort), 0) FROM metadata_presets").fetchone()[0]
        now = _now()
        c.execute("INSERT INTO metadata_presets (slug,label,schema,builtin,sort,created,updated) VALUES (?,?,?,?,?,?,?)", (slug, label, json.dumps(schema), 0, top + 1, now, now))
        c.commit()
        return {"slug": slug, **_view(c.execute("SELECT * FROM metadata_presets WHERE slug=?", (slug,)).fetchone())}


@router.put("/protocol-metadata-presets/{slug}")
def update_preset(slug: str, body: PresetUpdate):
    with get_db() as c:
        r = c.execute("SELECT * FROM metadata_presets WHERE slug=?", (slug,)).fetchone()
        if not r:
            raise HTTPException(404, "Not found")
        label, schema = r["label"], r["schema"]
        if body.label is not None:
            label = body.label.strip()
            if not label:
                raise HTTPException(400, "Give the preset a name")
            if c.execute("SELECT 1 FROM metadata_presets WHERE lower(label)=lower(?) AND slug<>?", (label, slug)).fetchone():
                raise HTTPException(409, "There is already a preset called \u201c%s\u201d" % label)
        if body.schema_ is not None:
            schema = json.dumps(clean_schema(body.schema_))
        c.execute("UPDATE metadata_presets SET label=?, schema=?, updated=? WHERE slug=?", (label, schema, _now(), slug))
        c.commit()
        return {"slug": slug, **_view(c.execute("SELECT * FROM metadata_presets WHERE slug=?", (slug,)).fetchone())}


@router.delete("/protocol-metadata-presets/{slug}")
def delete_preset(slug: str):
    with get_db() as c:
        r = c.execute("SELECT builtin FROM metadata_presets WHERE slug=?", (slug,)).fetchone()
        if not r:
            raise HTTPException(404, "Not found")
        c.execute("DELETE FROM metadata_presets WHERE slug=?", (slug,))
        if r["builtin"]:
            c.execute("INSERT OR IGNORE INTO metadata_presets_deleted (slug) VALUES (?)", (slug,))
        c.commit()
    return {"deleted": slug}


@router.post("/protocol-metadata-presets/restore-defaults")
def restore_defaults():
    with get_db() as c:
        c.execute("DELETE FROM metadata_presets_deleted")
        _seed(c)
        c.commit()
        n = c.execute("SELECT COUNT(*) FROM metadata_presets").fetchone()[0]
    return {"presets": n}


@router.post("/protocol-metadata-presets/{slug}/reset")
def reset_preset(slug: str):
    b = BUILTIN.get(slug)
    if not b:
        raise HTTPException(400, "Only a built-in preset can be reset to its default")
    with get_db() as c:
        r = c.execute("SELECT 1 FROM metadata_presets WHERE slug=?", (slug,)).fetchone()
        if not r:
            raise HTTPException(404, "Not found (restore the defaults to bring it back)")
        c.execute("UPDATE metadata_presets SET label=?, schema=?, updated=? WHERE slug=?", (b["label"], json.dumps(b["schema"]), _now(), slug))
        c.commit()
        return {"slug": slug, **_view(c.execute("SELECT * FROM metadata_presets WHERE slug=?", (slug,)).fetchone())}

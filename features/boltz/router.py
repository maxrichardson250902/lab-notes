"""Boltz feature — structure-prediction job queue and 3090 runner.

Submitting a job here validates the protein (from a pasted sequence, a
DNA region translated from its first start codon, or a saved protein),
builds a Boltz-1 YAML input, and records the job. When the runner is
configured (BOLTZ_PC_MAC, BOLTZ_PC_IP and BOLTZ_PC_USER set), the job is
dispatched in a background thread: wake the 3090 with a Wake-on-LAN
magic packet, wait for SSH, scp the YAML over, run `boltz predict`,
pull the output back and publish it — to the SMB share (reusing the
backup feature's SMB settings) when one is configured, otherwise to
/data/boltz_results. With no runner configured, jobs queue as
'pending' with downloadable YAML/FASTA, exactly as before.

This is the boltz-ui / boltz-pipeline runner, ported in: the magic
packet is stdlib-only and results come back via `scp -r`, so the
image needs no extra packages. Results are always kept in the local
results dir as well, and mirrored to SMB when configured; the results
endpoints serve from whichever location was published.
"""
import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, PlainTextResponse, Response
from pydantic import BaseModel

from core.database import register_table, register_seed, ensure_column, get_db

register_table("boltz_jobs", """CREATE TABLE IF NOT EXISTS boltz_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    protein_id INTEGER,
    source TEXT DEFAULT 'manual',
    source_ref TEXT DEFAULT '',
    protein_sequence TEXT NOT NULL,
    dna_sequence TEXT DEFAULT '',
    parameters TEXT NOT NULL DEFAULT '{}',
    yaml TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT DEFAULT '',
    created TEXT NOT NULL,
    updated TEXT NOT NULL)""")

register_table("boltz_job_events", """CREATE TABLE IF NOT EXISTS boltz_job_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    ts TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'info',
    message TEXT NOT NULL)""")


def _add_results_location_column(conn):
    ensure_column(conn, "boltz_jobs", "results_location", "TEXT DEFAULT ''")


register_seed(_add_results_location_column)

router = APIRouter(prefix="/api", tags=["boltz"])

AA_LETTERS = set("ACDEFGHIKLMNPQRSTVWY")
START_CODONS = ("ATG", "GTG", "TTG")
CODON_TO_AA = {
    'TTT': 'F', 'TTC': 'F', 'TTA': 'L', 'TTG': 'L', 'CTT': 'L', 'CTC': 'L',
    'CTA': 'L', 'CTG': 'L', 'ATT': 'I', 'ATC': 'I', 'ATA': 'I', 'ATG': 'M',
    'GTT': 'V', 'GTC': 'V', 'GTA': 'V', 'GTG': 'V', 'TCT': 'S', 'TCC': 'S',
    'TCA': 'S', 'TCG': 'S', 'CCT': 'P', 'CCC': 'P', 'CCA': 'P', 'CCG': 'P',
    'ACT': 'T', 'ACC': 'T', 'ACA': 'T', 'ACG': 'T', 'GCT': 'A', 'GCC': 'A',
    'GCA': 'A', 'GCG': 'A', 'TAT': 'Y', 'TAC': 'Y', 'TAA': '*', 'TAG': '*',
    'CAT': 'H', 'CAC': 'H', 'CAA': 'Q', 'CAG': 'Q', 'AAT': 'N', 'AAC': 'N',
    'AAA': 'K', 'AAG': 'K', 'GAT': 'D', 'GAC': 'D', 'GAA': 'E', 'GAG': 'E',
    'TGT': 'C', 'TGC': 'C', 'TGA': '*', 'TGG': 'W', 'CGT': 'R', 'CGC': 'R',
    'CGA': 'R', 'CGG': 'R', 'AGT': 'S', 'AGC': 'S', 'AGA': 'R', 'AGG': 'R',
    'GGT': 'G', 'GGC': 'G', 'GGA': 'G', 'GGG': 'G',
}
JOB_STATUSES = ("pending", "waking", "dispatched", "running", "done", "error", "cancelled")


# ── Config (read live, like core/llm.py) ─────────────────────────────────────

def _env(name, default=""):
    return os.getenv(name, default) or default


def _int_env(name, default):
    try:
        return int(_env(name, str(default)))
    except (TypeError, ValueError):
        return default


def _runner_config():
    return {
        "pc_mac": _env("BOLTZ_PC_MAC").strip(),
        "pc_ip": _env("BOLTZ_PC_IP").strip(),
        "pc_user": _env("BOLTZ_PC_USER").strip(),
        "pc_ssh_port": _int_env("BOLTZ_PC_SSH_PORT", 22),
        "workdir": _env("BOLTZ_WORKDIR", "/home/your_username/boltz-jobs").strip()
                   or "/home/your_username/boltz-jobs",
        "boot_timeout": _int_env("BOLTZ_BOOT_TIMEOUT", 120),
        "job_timeout": _int_env("BOLTZ_JOB_TIMEOUT", 3600),
        "results_dir": _env("BOLTZ_RESULTS_DIR", "/data/boltz_results").strip()
                       or "/data/boltz_results",
        "smb_path": _env("BOLTZ_SMB_PATH", "boltz_results").strip("\\/ ") or "boltz_results",
    }


def _runner_configured():
    cfg = _runner_config()
    return bool(cfg["pc_mac"] and cfg["pc_ip"] and cfg["pc_user"])


def _smb_settings():
    """Reuse the backup feature's SMB settings (read-only). None if unset."""
    try:
        with get_db() as conn:
            row = conn.execute(
                "SELECT smb_host, smb_share, smb_user, smb_password, smb_path "
                "FROM backup_settings WHERE id=1").fetchone()
    except Exception:
        return None
    if not row or not row["smb_host"]:
        return None
    return dict(row)


def _smb_configured():
    return _smb_settings() is not None


# ── Small DB helpers ──────────────────────────────────────────────────────────

def _now():
    return datetime.utcnow().isoformat()


def _log_event(job_id, message, level="info"):
    """Append to the job log. Never raises — logging must not kill a job."""
    try:
        with get_db() as conn:
            conn.execute(
                "INSERT INTO boltz_job_events (job_id, ts, level, message) VALUES (?,?,?,?)",
                (job_id, _now(), level, message))
            conn.commit()
    except Exception:
        pass


def _set_status(job_id, status, error=""):
    with get_db() as conn:
        conn.execute("UPDATE boltz_jobs SET status=?, error=?, updated=? WHERE id=?",
                     (status, error or "", _now(), job_id))
        conn.commit()


def _get_job_row(job_id):
    with get_db() as conn:
        row = conn.execute("SELECT * FROM boltz_jobs WHERE id=?", (job_id,)).fetchone()
    return dict(row) if row else None


def _begin_run(job_id):
    """Atomically claim a pending job for the runner thread (4 uvicorn
    workers can all see a submit; only one wins the claim)."""
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE boltz_jobs SET status='waking', updated=? WHERE id=? AND status='pending'",
            (_now(), job_id))
        conn.commit()
        return cur.rowcount == 1


def _start_runner_thread(job_id):
    threading.Thread(target=_run_job, args=(job_id,), daemon=True).start()


# ── 3090 helpers ──────────────────────────────────────────────────────────────

def _wake_pc(mac):
    """Send a Wake-on-LAN magic packet to mac ('AA:BB:CC:DD:EE:FF')."""
    try:
        mac_bytes = bytes(int(part, 16) for part in mac.split(":") if part)
    except ValueError:
        raise ValueError("BOLTZ_PC_MAC is not a valid MAC address: %r" % mac)
    if len(mac_bytes) != 6:
        raise ValueError("BOLTZ_PC_MAC must have 6 octets: %r" % mac)
    packet = b"\xff" * 6 + mac_bytes * 16
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.sendto(packet, ("255.255.255.255", 9))
    return True


def _wait_for_ssh(ip, port, timeout):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with socket.create_connection((ip, port), timeout=3):
                return True
        except OSError:
            time.sleep(5)
    return False


def _ssh_opts(port):
    return ["-o", "StrictHostKeyChecking=no", "-o", "ConnectTimeout=10",
            "-o", "BatchMode=yes", "-p", str(port)]


def _ssh_run(cfg, cmd, timeout=60):
    return subprocess.run(
        ["ssh"] + _ssh_opts(cfg["pc_ssh_port"])
        + ["%s@%s" % (cfg["pc_user"], cfg["pc_ip"]), cmd],
        capture_output=True, text=True, timeout=timeout)


def _scp_to(cfg, local, remote):
    subprocess.run(
        ["scp"] + _ssh_opts(cfg["pc_ssh_port"])
        + [str(local), "%s@%s:%s" % (cfg["pc_user"], cfg["pc_ip"], remote)],
        capture_output=True, text=True, timeout=300, check=True)


def _scp_from(cfg, remote_dir, local_dir):
    Path(local_dir).mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        ["scp", "-r"] + _ssh_opts(cfg["pc_ssh_port"]) + [
            "%s@%s:%s/." % (cfg["pc_user"], cfg["pc_ip"], remote_dir.rstrip("/")),
            str(local_dir)],
        capture_output=True, text=True, timeout=3600)
    if result.returncode != 0:
        raise RuntimeError("scp from %s failed: %s"
                           % (remote_dir, result.stderr.strip()[-500:]))


# ── SMB results publishing ────────────────────────────────────────────────────

def _smb_base(s, job_id):
    sub = (s.get("smb_path") or "lab_backups").strip("\\/")
    return "\\\\%s\\%s\\%s\\%s\\%s" % (
        s["smb_host"], s["smb_share"], sub,
        _env("BOLTZ_SMB_PATH", "boltz_results").strip("\\/ ") or "boltz_results",
        job_id)


def _smb_upload_dir(local_dir, job_id):
    """Recursively upload a local directory to the SMB share (same
    smbclient pattern as the backup feature). Returns file count."""
    import smbclient
    s = _smb_settings()
    base = _smb_base(s, job_id)
    smbclient.register_session(s["smb_host"], username=s.get("smb_user", ""),
                               password=s.get("smb_password", ""))
    count = 0
    for root, _dirs, files in os.walk(local_dir):
        for fn in files:
            local_path = os.path.join(root, fn)
            rel = os.path.relpath(local_path, local_dir).replace(os.sep, "\\")
            remote = base + "\\" + rel
            try:
                smbclient.makedirs(os.path.dirname(remote), exist_ok=True)
            except Exception:
                pass
            with open(local_path, "rb") as local, \
                    smbclient.open_file(remote, mode="wb") as remote_f:
                shutil.copyfileobj(local, remote_f)
            count += 1
    return count


def _smb_list(job_id):
    import smbclient
    s = _smb_settings()
    base = _smb_base(s, job_id)
    smbclient.register_session(s["smb_host"], username=s.get("smb_user", ""),
                               password=s.get("smb_password", ""))
    items = []

    def walk(remote_dir, rel_prefix):
        for name in smbclient.listdir(remote_dir):
            remote = remote_dir + "\\" + name
            rel = (rel_prefix + "/" + name) if rel_prefix else name
            try:
                smbclient.listdir(remote)  # succeeds only for directories
            except Exception:
                try:
                    size = smbclient.getsize(remote)
                except Exception:
                    size = 0
                items.append({"path": rel, "size": size})
            else:
                walk(remote, rel)

    walk(base, "")
    return sorted(items, key=lambda x: x["path"])


def _smb_read(job_id, rel_path):
    import smbclient
    s = _smb_settings()
    remote = _smb_base(s, job_id) + "\\" + rel_path.replace("/", "\\")
    smbclient.register_session(s["smb_host"], username=s.get("smb_user", ""),
                               password=s.get("smb_password", ""))
    with smbclient.open_file(remote, mode="rb") as f:
        return f.read()


def _publish_results(job_id, output_dir):
    """Copy output to the local results dir, and mirror it to SMB when
    configured. Returns 'smb' or 'local' (where the UI should serve from)."""
    cfg = _runner_config()
    dest = Path(cfg["results_dir"]) / str(job_id)
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(output_dir, dest)
    location = "local"
    if _smb_configured():
        try:
            _smb_upload_dir(dest, job_id)
            location = "smb"
            _log_event(job_id, "Results uploaded to SMB share.")
        except Exception as e:
            _log_event(job_id, "SMB upload failed (%s) — results kept locally." % e,
                       "warning")
    return location


def _list_results(job_id, row):
    """(items, location) for a job's results, SMB first when published there."""
    if row.get("results_location") == "smb" and _smb_configured():
        try:
            return _smb_list(job_id), "smb"
        except Exception:
            pass  # fall through to the local copy
    local = Path(_runner_config()["results_dir"]) / str(job_id)
    items = []
    if local.is_dir():
        for root, _dirs, files in os.walk(local):
            for fn in files:
                p = Path(root) / fn
                items.append({"path": p.relative_to(local).as_posix(),
                              "size": p.stat().st_size})
    return sorted(items, key=lambda x: x["path"]), "local"


# ── Runner ────────────────────────────────────────────────────────────────────

def _run_job(job_id):
    """Full pipeline: wake -> transfer -> predict -> retrieve -> publish.
    Runs in a daemon thread after _begin_run() claimed the job."""
    cfg = _runner_config()
    job = _get_job_row(job_id)
    if not job:
        return
    try:
        _log_event(job_id, "Waking 3090 (%s)..." % cfg["pc_ip"])
        _wake_pc(cfg["pc_mac"])
        if not _wait_for_ssh(cfg["pc_ip"], cfg["pc_ssh_port"], cfg["boot_timeout"]):
            raise TimeoutError("3090 did not come online in time")
        time.sleep(5)

        remote = "%s/%s" % (cfg["workdir"].rstrip("/"), job_id)
        res = _ssh_run(cfg, "mkdir -p %s" % remote)
        if res.returncode != 0:
            raise RuntimeError("Could not create remote dir: %s"
                               % res.stderr.strip()[-300:])

        staging = Path(cfg["results_dir"]) / ".staging" / str(job_id)
        staging.mkdir(parents=True, exist_ok=True)
        (staging / "input.yaml").write_text(job["yaml"])
        _log_event(job_id, "Copying input to 3090...")
        _scp_to(cfg, staging / "input.yaml", remote + "/input.yaml")

        _set_status(job_id, "running")
        _log_event(job_id, "Running Boltz prediction...")
        res = _ssh_run(cfg, "cd %s && boltz predict input.yaml --out_dir %s/output "
                            "--accelerator gpu --devices 1" % (remote, remote),
                       timeout=cfg["job_timeout"])
        if res.returncode != 0:
            raise RuntimeError("Boltz failed:\n" + res.stderr[-2000:])

        _log_event(job_id, "Syncing results back...")
        _scp_from(cfg, remote + "/output", staging / "output")
        (staging / "output" / "DONE.txt").write_text(
            "Job: %d\nName: %s\nCompleted: %s\n" % (job_id, job["name"], _now()))
        location = _publish_results(job_id, staging / "output")
        shutil.rmtree(staging, ignore_errors=True)
        try:
            _ssh_run(cfg, "rm -rf %s" % remote, timeout=60)
        except Exception:
            pass

        _set_status(job_id, "done")
        with get_db() as conn:
            conn.execute("UPDATE boltz_jobs SET results_location=?, updated=? WHERE id=?",
                         (location, _now(), job_id))
            conn.commit()
        _log_event(job_id, "Done. Results published (%s)." % location)
    except Exception as e:
        _set_status(job_id, "error", str(e)[:2000])
        _log_event(job_id, "FAILED: %s" % e, "error")


# ── Sequence handling (unchanged from the queue-only version) ────────────────

def _clean_dna(seq):
    return "".join(ch for ch in (seq or "").upper() if ch.isalpha()).replace("U", "T")


def _translate_dna(dna, start=None, end=None):
    """Translate from the first start codon in the optional 1-based,
    inclusive region. Raises ValueError with a user-facing reason."""
    seq = _clean_dna(dna)
    if not seq:
        raise ValueError("No DNA sequence given")
    start_idx = max(0, int(start) - 1) if start is not None else 0
    end_idx = min(len(seq), int(end)) if end is not None else len(seq)
    if end_idx <= start_idx:
        raise ValueError("DNA region is empty or inverted")
    region = seq[start_idx:end_idx]
    pos = None
    for i in range(0, max(0, len(region) - 2)):
        if region[i:i + 3] in START_CODONS:
            pos = i
            break
    if pos is None:
        raise ValueError("No start codon (ATG/GTG/TTG) in the DNA region")
    aa = []
    i = pos
    while i + 3 <= len(region):
        a = CODON_TO_AA.get(region[i:i + 3], "X")
        if a == "*":
            break
        aa.append(a)
        i += 3
    if not aa:
        raise ValueError("Start codon is immediately followed by a stop codon")
    return "".join(aa), {"start_codon": region[pos:pos + 3], "start_pos": start_idx + pos + 1}


def _validate_protein(seq):
    seq = "".join((seq or "").split()).upper()
    if len(seq) < 2:
        raise ValueError("Protein sequence needs at least 2 residues")
    bad = sorted(set(c for c in seq if c not in AA_LETTERS))
    if bad:
        raise ValueError("Not a protein sequence — unexpected characters: " + ", ".join(bad))
    return seq


CHAIN_IDS = "ABCDEFGH"
MAX_COPIES = len(CHAIN_IDS)


def _int_param(value, default, lo, hi):
    try:
        return max(lo, min(hi, int(value)))
    except (TypeError, ValueError):
        return default


def _make_yaml(name, sequence, settings):
    recycle = _int_param(settings.get("recycle"), 3, 0, 10)
    samples = _int_param(settings.get("diffusion_samples"), 1, 1, 20)
    seed = _int_param(settings.get("seed"), 42, 0, 999999)
    msa = "auto" if settings.get("use_msa", True) else "single_sequence"
    # `copies` drives homo-oligomer runs: a dimer is literally the same
    # sequence written twice under two chain ids. Boltz has no "count"
    # key, so the block is repeated. copies=1 reproduces the old output
    # byte-for-byte, so existing jobs are unaffected.
    copies = _int_param(settings.get("copies"), 1, 1, MAX_COPIES)
    lines = ["version: 1", "sequences:"]
    for i in range(copies):
        lines += [
            "  - protein:",
            "      id: " + CHAIN_IDS[i],
            "      sequence: " + sequence,
            "      msa: " + msa,
        ]
    lines += [
        "settings:",
        "  recycle: %d" % recycle,
        "  diffusion_samples: %d" % samples,
        "  seed: %d" % seed,
    ]
    return "\n".join(lines) + "\n"


def _protein_from_saved(protein_id):
    """Resolve a saved protein to (protein sequence, dna sequence, source_ref).
    Reuses the protein feature's DNA lookup; raises HTTPException on failure."""
    try:
        from features.protein.router import _get_dna_component, _translate_from_start
    except Exception as e:
        raise HTTPException(503, "Protein lookup unavailable: %s" % e)
    with get_db() as conn:
        row = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Protein not found")
    row = dict(row)
    if not row.get("dna_kind") or not row.get("dna_id"):
        raise HTTPException(400, "That protein has no DNA component linked")
    comp = _get_dna_component(row["dna_kind"], row["dna_id"])
    if not comp["found"]:
        raise HTTPException(404, "DNA component not found")
    if row.get("coding_start") or row.get("coding_end"):
        tr = _translate_from_start(comp["sequence"], row.get("coding_start"), row.get("coding_end"))
    elif comp.get("cds_sequence"):
        tr = _translate_from_start(comp["cds_sequence"])
    else:
        tr = _translate_from_start(comp["sequence"])
    if not tr.get("ok"):
        raise HTTPException(400, "; ".join(tr.get("warnings") or ["Could not translate"]))
    return tr["protein"], comp["sequence"], (row.get("name") or ("protein %s" % protein_id))


# ── API models ────────────────────────────────────────────────────────────────

class SubmitJob(BaseModel):
    name: Optional[str] = None
    protein_sequence: Optional[str] = None
    dna_sequence: Optional[str] = None
    dna_start: Optional[int] = None
    dna_end: Optional[int] = None
    protein_id: Optional[int] = None
    source: Optional[str] = "manual"  # manual | protein | cloning | dna | boltz
    source_ref: Optional[str] = ""
    parameters: Optional[dict] = None


class StatusBody(BaseModel):
    status: str
    error: Optional[str] = ""


# ── Routes ────────────────────────────────────────────────────────────────────

@router.post("/boltz/submit")
def submit_job(body: SubmitJob):
    dna_sequence = body.dna_sequence or ""
    protein_sequence = body.protein_sequence
    source_ref = body.source_ref or ""
    try:
        if protein_sequence:
            protein_sequence = _validate_protein(protein_sequence)
        elif body.dna_sequence:
            protein_sequence, meta = _translate_dna(body.dna_sequence, body.dna_start, body.dna_end)
            source_ref = source_ref or "DNA %s-%s (start %s at %s)" % (
                body.dna_start or 1, body.dna_end or len(_clean_dna(body.dna_sequence)),
                meta["start_codon"], meta["start_pos"])
        elif body.protein_id:
            protein_sequence, dna_sequence, resolved_ref = _protein_from_saved(body.protein_id)
            source_ref = source_ref or resolved_ref
        else:
            raise ValueError("Give a protein sequence, a DNA sequence, or a protein_id")
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(400, str(e))
    params = body.parameters if isinstance(body.parameters, dict) else {}
    name = (body.name or source_ref or "boltz job").strip()[:200]
    now = datetime.utcnow().isoformat()
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO boltz_jobs (name, protein_id, source, source_ref, protein_sequence, dna_sequence, parameters, yaml, status, error, created, updated) "
            "VALUES (?,?,?,?,?,?,?,?,?,'pending','',?,?)",
            (name, body.protein_id, body.source or "manual", source_ref, protein_sequence,
             dna_sequence, json.dumps(params), _make_yaml(name, protein_sequence, params), now, now))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM boltz_jobs WHERE id=?", (cur.lastrowid,)).fetchone())
    dispatched = False
    if _runner_configured() and _begin_run(row["id"]):
        _start_runner_thread(row["id"])
        dispatched = True
        row["status"] = "waking"
    row["dispatched"] = dispatched
    row["note"] = ("Dispatched to the 3090 runner — watch the job log for progress."
                   if dispatched else
                   "Queued locally — no Boltz runner is configured yet (set BOLTZ_PC_MAC, "
                   "BOLTZ_PC_IP and BOLTZ_PC_USER); download the YAML to run it.")
    return row


@router.get("/boltz/runner")
def runner_status():
    cfg = _runner_config()
    return {
        "configured": _runner_configured(),
        "pc_ip": cfg["pc_ip"] or None,
        "pc_user": cfg["pc_user"] or None,
        "workdir": cfg["workdir"],
        "smb_configured": _smb_configured(),
        "results_location": "smb" if _smb_configured() else "local",
    }


@router.get("/boltz/jobs")
def list_jobs():
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM boltz_jobs ORDER BY created DESC LIMIT 100").fetchall()
    return {"items": [dict(r) for r in rows]}


@router.get("/boltz/jobs/{job_id}")
def get_job(job_id: int):
    row = _get_job_row(job_id)
    if not row:
        raise HTTPException(404, "Boltz job not found")
    return row


@router.get("/boltz/jobs/{job_id}/yaml")
def download_yaml(job_id: int):
    row = _get_job_row(job_id)
    if not row:
        raise HTTPException(404, "Boltz job not found")
    return PlainTextResponse(row["yaml"], media_type="text/yaml",
                             headers={"Content-Disposition": 'attachment; filename="%s.yaml"' % re.sub(r"[^A-Za-z0-9._-]", "_", row["name"])})


@router.get("/boltz/jobs/{job_id}/fasta")
def download_fasta(job_id: int):
    row = _get_job_row(job_id)
    if not row:
        raise HTTPException(404, "Boltz job not found")
    text = ">%s\n%s\n" % (row["name"], row["protein_sequence"])
    return PlainTextResponse(text, media_type="text/plain",
                             headers={"Content-Disposition": 'attachment; filename="%s.fasta"' % re.sub(r"[^A-Za-z0-9._-]", "_", row["name"])})


@router.get("/boltz/jobs/{job_id}/log")
def job_log(job_id: int):
    if not _get_job_row(job_id):
        raise HTTPException(404, "Boltz job not found")
    with get_db() as conn:
        rows = conn.execute(
            "SELECT ts, level, message FROM boltz_job_events WHERE job_id=? ORDER BY id",
            (job_id,)).fetchall()
    return {"items": [dict(r) for r in rows]}


@router.get("/boltz/jobs/{job_id}/results")
def list_results(job_id: int):
    row = _get_job_row(job_id)
    if not row:
        raise HTTPException(404, "Boltz job not found")
    items, location = _list_results(job_id, row)
    return {"items": items, "location": location}


@router.get("/boltz/jobs/{job_id}/results/{rel_path:path}")
def download_result(job_id: int, rel_path: str):
    row = _get_job_row(job_id)
    if not row:
        raise HTTPException(404, "Boltz job not found")
    parts = rel_path.replace("\\", "/").split("/")
    if not rel_path or rel_path.startswith("/") or any(p in ("", ".", "..") for p in parts):
        raise HTTPException(400, "invalid result path")
    if row.get("results_location") == "smb" and _smb_configured():
        try:
            data = _smb_read(job_id, rel_path)
            return Response(content=data, media_type="application/octet-stream",
                            headers={"Content-Disposition": 'attachment; filename="%s"' % parts[-1]})
        except Exception:
            pass  # fall through to the local copy
    local = Path(_runner_config()["results_dir"]) / str(job_id) / rel_path
    if not local.is_file():
        raise HTTPException(404, "Result file not found")
    return FileResponse(local, filename=parts[-1], media_type="application/octet-stream")


@router.post("/boltz/jobs/{job_id}/rerun")
def rerun_job(job_id: int):
    row = _get_job_row(job_id)
    if not row:
        raise HTTPException(404, "Boltz job not found")
    if row["status"] not in ("pending", "error"):
        raise HTTPException(409, "Only pending or errored jobs can be re-run")
    if not _runner_configured():
        raise HTTPException(400, "Boltz runner is not configured (set BOLTZ_PC_MAC, "
                                 "BOLTZ_PC_IP and BOLTZ_PC_USER)")
    with get_db() as conn:
        conn.execute("UPDATE boltz_jobs SET status='pending', error='', updated=? WHERE id=?",
                     (_now(), job_id))
        conn.commit()
    if not _begin_run(job_id):
        raise HTTPException(409, "Job was claimed by another worker")
    _start_runner_thread(job_id)
    row = _get_job_row(job_id)
    row["dispatched"] = True
    row["note"] = "Re-dispatched to the 3090 runner."
    return row


@router.post("/boltz/jobs/{job_id}/status")
def update_job_status(job_id: int, body: StatusBody):
    if body.status not in JOB_STATUSES:
        raise HTTPException(400, "status must be one of " + ", ".join(JOB_STATUSES))
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM boltz_jobs WHERE id=?", (job_id,)).fetchone():
            raise HTTPException(404, "Boltz job not found")
        conn.execute("UPDATE boltz_jobs SET status=?, error=?, updated=? WHERE id=?",
                     (body.status, body.error or "", datetime.utcnow().isoformat(), job_id))
        conn.commit()
        row = dict(conn.execute("SELECT * FROM boltz_jobs WHERE id=?", (job_id,)).fetchone())
    return row


@router.delete("/boltz/jobs/{job_id}")
def delete_job(job_id: int):
    with get_db() as conn:
        conn.execute("DELETE FROM boltz_jobs WHERE id=?", (job_id,))
        conn.execute("DELETE FROM boltz_job_events WHERE job_id=?", (job_id,))
        conn.commit()
    return {"ok": True}

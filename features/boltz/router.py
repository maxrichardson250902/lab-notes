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
import fcntl
import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
import uuid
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
# Codon table, start codons and DNA cleaning are shared with the protein feature.
from features.protein.dna_utils import CODON_TO_AA, START_CODONS, clean_dna as _clean_dna

JOB_STATUSES = ("pending", "waking", "waiting-gpu", "running", "done", "error", "cancelled")
# Statuses a job passes through while it is queued or running. Only these can be cancelled.
ACTIVE_STATUSES = ("pending", "waking", "waiting-gpu", "running")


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
        # Absolute path: an SSH command runs a non-interactive shell, which
        # does not source .bashrc, so conda is NOT on PATH and a bare
        # "boltz" fails with command-not-found.
        "remote_bin": _env("BOLTZ_REMOTE_BIN", "boltz").strip() or "boltz",
        # Comma-separated env vars to clear before running boltz remotely.
        "env_unset": _env("BOLTZ_ENV_UNSET", "OMP_STACKSIZE").strip(),
        # Extra flags appended to `boltz predict`. --no_kernels is needed
        # when cuequivariance_ops_torch is missing: boltz otherwise dies
        # importing triangle_multiplicative_update mid-prediction, and
        # that package is not on PyPI.
        "extra_args": _env("BOLTZ_EXTRA_ARGS").strip(),
        # VRAM at or below this (MiB) counts as "GPU free". An idle desktop
        # sits around 1.3 GB; a loaded 30B model is many times that.
        "gpu_free_mib": _int_env("BOLTZ_GPU_FREE_MIB", 3000),
        # How long to wait for the LLM to release the GPU before giving up.
        "gpu_wait": _int_env("BOLTZ_GPU_WAIT", 1800),
        "wake_url": (_env("WAKE_BASE_URL").strip().rstrip("/")),
        "pc_ip": _env("BOLTZ_PC_IP").strip(),
        "pc_user": _env("BOLTZ_PC_USER").strip(),
        "pc_ssh_port": _int_env("BOLTZ_PC_SSH_PORT", 22),
        "workdir": (_env("BOLTZ_WORKDIR").strip()
                    or _env("BOLTZ_PC_WORKDIR").strip()
                    or "/home/your_username/boltz-jobs"),
        "boot_timeout": _int_env("BOLTZ_BOOT_TIMEOUT", 120),
        "job_timeout": _int_env("BOLTZ_JOB_TIMEOUT", 3600),
        "results_dir": _env("BOLTZ_RESULTS_DIR", "/data/boltz_results").strip()
                       or "/data/boltz_results",
        "smb_path": _env("BOLTZ_SMB_PATH", "boltz_results").strip("\\/ ") or "boltz_results",
    }


def _runner_configured():
    """IP and user are required. MAC is optional: it is only used for the
    raw Wake-on-LAN fallback, and a WoL broadcast cannot cross subnets
    anyway, so the wake service is the primary route."""
    cfg = _runner_config()
    return bool(cfg["pc_ip"] and cfg["pc_user"])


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


def _wake_cf_headers():
    cid = _env("CF_ACCESS_CLIENT_ID")
    sec = _env("CF_ACCESS_CLIENT_SECRET")
    if cid and sec:
        return {"CF-Access-Client-Id": cid, "CF-Access-Client-Secret": sec}
    return {}


def _wake_status(cfg):
    """GET the wake service's /api/status, or None if unreachable.

    The wake service is not in this repo, so every field is optional and
    types are not guaranteed — `busy` has been observed as an empty string
    rather than a boolean, so nothing here assumes a bool.
    """
    if not cfg.get("wake_url"):
        return None
    try:
        import httpx
        with httpx.Client(timeout=10) as client:
            r = client.get(cfg["wake_url"] + "/api/status", headers=_wake_cf_headers())
        if r.status_code != 200:
            return None
        data = r.json()
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _wake_action(cfg, action):
    """POST /api/wake or /api/llm-stop on the wake service. Returns ok."""
    if not cfg.get("wake_url"):
        return False
    try:
        import httpx
        with httpx.Client(timeout=15) as client:
            r = client.post(cfg["wake_url"] + "/api/" + action,
                            headers={**_wake_cf_headers(), "X-Wake": "1"})
        return r.status_code < 400
    except Exception:
        return False


def _truthy(value):
    """The wake service returns "" for false and may return strings."""
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "yes", "on", "busy")
    return bool(value)


def _gpu_used_mib(cfg):
    """VRAM in use on the workstation, or None if it cannot be read.

    Asked over SSH rather than taken from the wake service's cached
    `detail`, so the number is current at the moment we check it.
    """
    try:
        res = _ssh_run(cfg, "nvidia-smi --query-gpu=memory.used "
                            "--format=csv,noheader,nounits", timeout=20)
        if res.returncode != 0:
            return None
        return int(res.stdout.strip().splitlines()[0].strip())
    except Exception:
        return None


def _wait_for_gpu(job_id, cfg):
    """Block until the LLM releases the GPU.

    The LLM and Boltz cannot share the 3090, and the chosen policy is to
    WAIT rather than stop the model — killing it could drop a request in
    flight. Bounded, so a job can never sit in 'waking' indefinitely:
    on timeout it errors with a message naming what is holding the GPU.
    """
    deadline = time.time() + max(0, cfg["gpu_wait"])
    announced = False
    while True:
        status = _wake_status(cfg) or {}
        llm_up = _truthy(status.get("llm_ready"))
        used = _gpu_used_mib(cfg)
        if used is None:
            # Cannot read VRAM; fall back to the wake service's view alone
            # rather than blocking forever on a missing nvidia-smi.
            if not llm_up:
                _log_event(job_id, "Could not read GPU memory; LLM reports idle, continuing.")
                return
        elif used <= cfg["gpu_free_mib"] and not llm_up:
            _log_event(job_id, "GPU free (%d MiB used). Taking it." % used)
            return
        if not announced:
            _log_event(job_id, "Waiting for the LLM to release the GPU (%s MiB used, llm_ready=%s)."
                       % (used if used is not None else "?", llm_up))
            announced = True
        if time.time() >= deadline:
            raise TimeoutError(
                "GPU still busy after %ds (%s MiB used, llm_ready=%s). The LLM holds the 3090 — "
                "stop it from the LLM status panel, then re-run this job."
                % (cfg["gpu_wait"], used if used is not None else "?", llm_up))
        time.sleep(15)


def _wait_for_ssh(ip, port, timeout):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with socket.create_connection((ip, port), timeout=3):
                return True
        except OSError:
            time.sleep(5)
    return False


# ssh takes the port as -p, scp as -P. Sharing one option list between
# them made scp read the port number as a source FILE, which is why every
# transfer died with exit status 255.
_SSH_BASE_OPTS = ["-o", "StrictHostKeyChecking=no", "-o", "ConnectTimeout=10",
                  "-o", "BatchMode=yes"]


def _ssh_opts(port):
    return _SSH_BASE_OPTS + ["-p", str(port)]


def _scp_opts(port):
    return _SSH_BASE_OPTS + ["-P", str(port)]


def _ssh_run(cfg, cmd, timeout=60):
    return subprocess.run(
        ["ssh"] + _ssh_opts(cfg["pc_ssh_port"])
        + ["%s@%s" % (cfg["pc_user"], cfg["pc_ip"]), cmd],
        capture_output=True, text=True, timeout=timeout)


def _scp_to(cfg, local, remote):
    result = subprocess.run(
        ["scp"] + _scp_opts(cfg["pc_ssh_port"])
        + [str(local), "%s@%s:%s" % (cfg["pc_user"], cfg["pc_ip"], remote)],
        capture_output=True, text=True, timeout=300)
    # check=True would raise CalledProcessError, whose message shows the
    # whole argv but not stderr — which is where the actual reason is.
    if result.returncode != 0:
        raise RuntimeError("scp to %s failed (exit %d): %s"
                           % (remote, result.returncode,
                              result.stderr.strip()[-500:] or "no stderr"))


def _scp_from(cfg, remote_dir, local_dir):
    Path(local_dir).mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        ["scp", "-r"] + _scp_opts(cfg["pc_ssh_port"]) + [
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


def _attach_to_protein(job_id, protein_id, local_dir):
    """Copy the best model into the protein feature's file store and add a
    protein_structures row, so a finished job shows up in the 3D viewer.

    Boltz ranks its models, so *_model_0.cif is the best one. Only that is
    attached — attaching all five would clutter the structure list, and the
    rest stay available through the job's Results view.
    """
    from pathlib import Path as _P
    try:
        from features.protein.router import PROTEIN_FILES_DIR
    except Exception as e:
        _log_event(job_id, "Could not reach the protein feature to attach: %s" % e, "warning")
        return None
    cifs = sorted(_P(local_dir).rglob("*.cif"))
    if not cifs:
        return None
    best = next((c for c in cifs if "model_0" in c.name), cifs[0])
    stored = "%s.cif" % uuid.uuid4().hex
    try:
        shutil.copy(best, os.path.join(PROTEIN_FILES_DIR, stored))
        size = os.path.getsize(os.path.join(PROTEIN_FILES_DIR, stored))
    except Exception as e:
        _log_event(job_id, "Could not copy the model into the protein store: %s" % e, "warning")
        return None
    now = _now()
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM proteins WHERE id=?", (protein_id,)).fetchone():
            _log_event(job_id, "Protein %s no longer exists; model not attached." % protein_id,
                       "warning")
            return None
        cur = conn.execute(
            "INSERT INTO protein_structures (protein_id, name, file_kind, filename, "
            "stored_name, source, notes, size, created) VALUES (?,?,?,?,?,?,?,?,?)",
            (protein_id, "%s \u00b7 job %d" % ((conn.execute("SELECT source_ref FROM boltz_jobs WHERE id=?", (job_id,)).fetchone() or {"source_ref": ""})["source_ref"] or best.stem, job_id), "cif", best.name,
             stored, "Boltz job %d" % job_id,
             "Predicted model. B-factor column holds pLDDT (0-100), not crystallographic B.",
             size, now))
        conn.commit()
        sid = cur.lastrowid
    _log_event(job_id, "Attached %s to protein %s (structure #%d)." % (best.name, protein_id, sid))
    return sid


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

# ── One job on the GPU at a time ─────────────────────────────────────────────
# Every job used to check "is the GPU free?" and then start. Submit several at
# once and they all checked in the same instant, all saw a free GPU, and all
# started: a dozen Boltz processes on one 3090 froze the workstation. The
# check cannot be fixed by looking harder, because the GPU only fills AFTER a
# job has started loading. So jobs take turns on a lock instead. It is a file
# lock on the shared /data volume, so it holds across the four uvicorn workers
# and their threads, and the OS drops it if a worker dies mid-job.
GPU_LOCK_PATH = os.environ.get("BOLTZ_LOCK_FILE", "/data/boltz_gpu.lock")


def _take_gpu_slot(job_id):
    """Block until this job is next. Returns the open lock file, or None when
    the job was cancelled (marked error, deleted) while it waited."""
    fh = open(GPU_LOCK_PATH, "a")
    told = False
    while True:
        try:
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return fh
        except OSError:
            pass
        row = _get_job_row(job_id)
        if not row or row["status"] not in ("waking", "waiting-gpu", "pending"):
            fh.close()
            return None
        if not told:
            _set_status(job_id, "waiting-gpu")
            _log_event(job_id, "Queued: another fold is using the GPU. Starting when it finishes.")
            told = True
        time.sleep(5)


def _run_job(job_id):
    """Run one job, but only when no other Boltz job holds the GPU."""
    try:
        fh = _take_gpu_slot(job_id)
    except Exception as e:
        _set_status(job_id, "error", "Could not take a place in the queue: %s" % e)
        _log_event(job_id, "FAILED: could not take the GPU lock (%s): %s" % (GPU_LOCK_PATH, e), "error")
        return
    if fh is None:
        return
    try:
        _run_job_inner(job_id)
    finally:
        try:
            fcntl.flock(fh, fcntl.LOCK_UN)
        finally:
            fh.close()


def _is_cancelled(job_id):
    row = _get_job_row(job_id)
    return bool(row) and row["status"] == "cancelled"


def _kill_remote(job_id):
    """Stop this job's `boltz predict` on the workstation. Never raises: the
    job is already marked, this only frees the GPU."""
    try:
        cfg = _runner_config()
        remote = "%s/%s" % (cfg["workdir"].rstrip("/"), job_id)
        # [b] keeps the pattern from matching the shell that runs it
        res = _ssh_run(cfg, "pkill -f '[b]oltz predict.* --out_dir %s/output'" % remote, timeout=30)
        _log_event(job_id, "Asked the workstation to stop this job (pkill exit %s)." % res.returncode)
    except Exception as e:
        _log_event(job_id, "Could not stop it on the workstation: %s" % e, "warning")


def _ssh_run_predict(job_id, cfg, cmd):
    """The long `boltz predict` call. On a timeout subprocess.run kills only
    the local ssh client, so the remote process would keep the GPU after the
    lock is released; stop it explicitly."""
    try:
        return _ssh_run(cfg, cmd, timeout=cfg["job_timeout"])
    except subprocess.TimeoutExpired:
        _kill_remote(job_id)
        raise


def _reconcile_stale_jobs(conn):
    """At start-up, mark jobs that a restart left in waking / waiting-gpu /
    running as errors. Only when nobody holds the GPU lock: then no job is
    running in any worker, so those rows are leftovers. (A restart of ONE
    worker while another has jobs queued but not yet running could mark
    those as errors too; a container restart, the usual case, cannot.)
    Takes the connection register_seed passes in: the start-up transaction is
    still open, so get_db() would block."""
    try:
        fh = open(GPU_LOCK_PATH, "a")
    except OSError:
        return
    try:
        try:
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return
        ids = [r[0] for r in conn.execute(
            "SELECT id FROM boltz_jobs WHERE status IN ('waking','waiting-gpu','running')").fetchall()]
        for jid in ids:
            conn.execute("UPDATE boltz_jobs SET status='error', error=?, updated=? WHERE id=?",
                         ("Interrupted by a restart", _now(), jid))
            conn.execute("INSERT INTO boltz_job_events (job_id, ts, level, message) VALUES (?,?,?,?)",
                         (jid, _now(), "warning", "Interrupted by a restart; marked as an error."))
    except Exception:
        pass        # a seed that raises would stop every worker from starting
    finally:
        fh.close()


register_seed(_reconcile_stale_jobs)


def _run_job_inner(job_id):
    """Full pipeline: wake -> transfer -> predict -> retrieve -> publish.
    Runs in a daemon thread after _begin_run() claimed the job."""
    cfg = _runner_config()
    job = _get_job_row(job_id)
    if not job:
        return
    try:
        # Wake through the wake service when one is configured: it is the
        # component that actually knows host state, and a raw WoL broadcast
        # from inside a container cannot cross a bridge network or a subnet
        # boundary. The magic packet stays as a fallback.
        status = _wake_status(cfg)
        if status is not None and _truthy(status.get("host_up")):
            _log_event(job_id, "Workstation already awake.")
        else:
            if _wake_action(cfg, "wake"):
                _log_event(job_id, "Asked the wake service to wake the 3090 (%s)..." % cfg["pc_ip"])
            elif cfg["pc_mac"]:
                _log_event(job_id, "Wake service unavailable; sending a Wake-on-LAN packet...")
                _wake_pc(cfg["pc_mac"])
            else:
                _log_event(job_id, "Wake service unavailable and no BOLTZ_PC_MAC set; "
                                   "trying SSH anyway.", "warn")
            if not _wait_for_ssh(cfg["pc_ip"], cfg["pc_ssh_port"], cfg["boot_timeout"]):
                raise TimeoutError("3090 did not come online in time")
            time.sleep(5)

        # The LLM and Boltz cannot share the GPU. Wait for it, never kill it.
        if _is_cancelled(job_id):
            return
        _set_status(job_id, "waiting-gpu")
        _wait_for_gpu(job_id, cfg)
        if _is_cancelled(job_id):
            return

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

        if _is_cancelled(job_id):
            return
        _set_status(job_id, "running")
        _log_event(job_id, "Running Boltz prediction...")
        try:
            job_params = json.loads(job.get("parameters") or "{}")
        except Exception:
            job_params = {}
        msa_flag = " --use_msa_server" if job_params.get("use_msa", True) else ""
        # `env -u OMP_STACKSIZE`: that variable is set in the workstation's
        # .bashrc for ORCA and poisons torch's import-time stack walk,
        # producing nonsense errors like
        # "AttributeError: 'DispatchKey' object has no attribute 'setdefault'".
        # Setting it empty does NOT unset it, so -u is required.
        unset = "".join(" -u %s" % v for v in cfg["env_unset"].split(",") if v.strip())
        extra = (" " + cfg["extra_args"]) if cfg["extra_args"] else ""
        res = _ssh_run_predict(job_id, cfg, "cd %s && env%s %s predict input.yaml --out_dir %s/output "
                            "--accelerator gpu --devices 1%s%s"
                            % (remote, unset, cfg["remote_bin"], remote, msa_flag, extra))
        if res.returncode != 0:
            raise RuntimeError("Boltz failed:\n" + res.stderr[-2000:])

        _log_event(job_id, "Syncing results back...")
        _scp_from(cfg, remote + "/output", staging / "output")

        # Boltz can exit 0 having only "processed" the input — an invalid
        # msa value did exactly that, producing a manifest and no model.
        # Without this check the job reported done with no structures.
        structures = [f for f in (staging / "output").rglob("*")
                      if f.suffix.lower() in (".cif", ".pdb", ".mmcif")]
        if not structures:
            produced = sorted(p.name for p in (staging / "output").rglob("*") if p.is_file())[:8]
            raise RuntimeError(
                "Boltz exited cleanly but produced no structure files. "
                "Output contained: %s. Check the input YAML and whether an MSA "
                "server was reachable." % (", ".join(produced) or "nothing"))
        _log_event(job_id, "Got %d structure file(s)." % len(structures))
        (staging / "output" / "DONE.txt").write_text(
            "Job: %d\nName: %s\nCompleted: %s\n" % (job_id, job["name"], _now()))
        location = _publish_results(job_id, staging / "output")
        # _publish_results copies into the local results dir; attach from
        # there because staging is about to be removed.
        dest_for_attach = Path(cfg["results_dir"]) / str(job_id)
        shutil.rmtree(staging, ignore_errors=True)
        try:
            _ssh_run(cfg, "rm -rf %s" % remote, timeout=60)
        except Exception:
            pass

        # A variant fold carries its WT protein in the parameters: the job is
        # about the variant's own sequence, so protein_id must not drive the
        # translation, but the finished model still belongs to that protein.
        attach_to = job.get("protein_id")
        if not attach_to:
            try:
                attach_to = int((json.loads(job.get("parameters") or "{}")).get("attach_protein_id") or 0) or None
            except Exception:
                attach_to = None
        if attach_to:
            _attach_to_protein(job_id, attach_to, dest_for_attach)
        else:
            _log_event(job_id, "No protein linked to this job — use Attach on the job to "
                               "add the model to a protein.")

        _set_status(job_id, "done")
        with get_db() as conn:
            conn.execute("UPDATE boltz_jobs SET results_location=?, updated=? WHERE id=?",
                         (location, _now(), job_id))
            conn.commit()
        _log_event(job_id, "Done. Results published (%s)." % location)
    except Exception as e:
        if _is_cancelled(job_id):
            return                  # the person stopped it; do not turn that into an error
        _set_status(job_id, "error", str(e)[:2000])
        _log_event(job_id, "FAILED: %s" % e, "error")


# ── Sequence handling (unchanged from the queue-only version) ────────────────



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
    meta = {"start_codon": region[pos:pos + 3], "start_pos": start_idx + pos + 1, "start_offset": pos}
    if pos > 0:
        meta["warnings"] = ["Translation starts at the first start codon, %d base%s into the region (frame %d), not at "
                            "its first base. If the region begins inside the gene, give it from its first base."
                            % (pos, "" if pos == 1 else "s", (pos % 3) + 1)]
    return "".join(aa), meta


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


ENTITY_TYPES = ("protein", "dna", "rna", "ligand")
NT_LETTERS = set("ACGTUN")


def _make_yaml_chains(chains, settings):
    """YAML for a mixed set of entities, each with its own copy count.

    Each entry is {"type": protein|dna|rna|ligand, "sequence"|"ccd"|"smiles",
    "copies"}. Boltz 2 takes polymers as `sequence` and small molecules as a
    `ligand` block carrying either a CCD code (FE2, ZN, SAH...) or SMILES,
    which is how ions and cofactors are expressed — there is no separate
    "ion" type. `msa` applies to protein chains only.
    """
    recycle = _int_param(settings.get("recycle"), 3, 0, 10)
    samples = _int_param(settings.get("diffusion_samples"), 1, 1, 20)
    seed = _int_param(settings.get("seed"), 42, 0, 999999)
    # Boltz 2: `msa: empty` means single-sequence. There is no
    # "single_sequence" value, and the old code emitted one — Boltz then
    # processed the input and exited 0 without predicting anything.
    # For a real MSA the key is omitted and --use_msa_server is passed.
    use_msa = bool(settings.get("use_msa", True))
    lines = ["version: 1", "sequences:"]
    n = 0
    for ch in chains:
        kind = (ch.get("type") or "protein").lower()
        if kind not in ENTITY_TYPES:
            kind = "protein"
        for _ in range(max(1, min(MAX_COPIES, int(ch.get("copies") or 1)))):
            if n >= MAX_COPIES:
                break
            cid = CHAIN_IDS[n]
            if kind == "ligand":
                code = (ch.get("ccd") or "").strip()
                smiles = (ch.get("smiles") or "").strip()
                if not code and not smiles:
                    continue
                lines += ["  - ligand:", "      id: " + cid]
                if code:
                    lines.append("      ccd: " + code)
                else:
                    # Quoted: SMILES routinely contain characters YAML would
                    # otherwise read as structure.
                    lines.append("      smiles: '" + smiles.replace("'", "''") + "'")
            else:
                seq = (ch.get("sequence") or "").strip()
                if not seq:
                    continue
                lines += ["  - " + kind + ":", "      id: " + cid, "      sequence: " + seq]
                if kind == "protein" and not use_msa:
                    lines.append("      msa: empty")
            n += 1
    lines += ["settings:", "  recycle: %d" % recycle,
              "  diffusion_samples: %d" % samples, "  seed: %d" % seed]
    return "\n".join(lines) + "\n"


def _make_yaml(name, sequence, settings):
    # `copies` drives homo-oligomer runs: a dimer is literally the same
    # sequence written twice under two chain ids. Boltz has no "count"
    # key, so the block is repeated. copies=1 reproduces the old output
    # byte-for-byte, so existing jobs are unaffected. Everything else in
    # `settings` is read by _make_yaml_chains.
    copies = _int_param(settings.get("copies"), 1, 1, MAX_COPIES)
    return _make_yaml_chains([{"sequence": sequence, "copies": copies}], settings)


def _protein_from_saved(protein_id):
    """Resolve a saved protein to (protein sequence, dna sequence, source_ref).
    Reuses the protein feature's DNA lookup; raises HTTPException on failure."""
    try:
        from features.protein.router import _translation_for_row
    except Exception as e:
        raise HTTPException(503, "Protein lookup unavailable: %s" % e)
    with get_db() as conn:
        row = conn.execute("SELECT * FROM proteins WHERE id=?", (protein_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Protein not found")
    row = dict(row)
    if not row.get("dna_kind") or not row.get("dna_id"):
        raise HTTPException(400, "That protein has no DNA component linked")
    # Translate exactly as the library does: its saved span (exact or searched), the strand,
    # and a CDS across the origin. This used to re-translate here, searching for the first
    # ATG/GTG/TTG and ignoring the saved span, so a protein saved without its Met was folded
    # from the wrong frame (a short Arg/Pro-rich peptide instead of the protein).
    comp, tr = _translation_for_row(row)
    if not comp or not comp.get("found"):
        raise HTTPException(404, "DNA component not found")
    if not tr.get("ok"):
        raise HTTPException(400, "; ".join(tr.get("warnings") or ["Could not translate"]))
    return tr["protein"], comp["sequence"], (row.get("name") or ("protein %s" % protein_id))


# ── API models ────────────────────────────────────────────────────────────────

class SubmitJob(BaseModel):
    name: Optional[str] = None
    # Several distinct chains, for a cofold. Each is
    # {sequence, copies?, label?}. Takes precedence over the single-sequence
    # fields when present.
    chains: Optional[list] = None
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
    chain_list = None
    try:
        if body.chains:
            chain_list = []
            for ch in body.chains:
                if not isinstance(ch, dict):
                    raise ValueError("Each entity must be an object")
                kind = (ch.get("type") or "protein").lower()
                if kind not in ENTITY_TYPES:
                    raise ValueError("Unknown entity type: %s" % kind)
                entry = {"type": kind,
                         "copies": max(1, min(MAX_COPIES, int(ch.get("copies") or 1))),
                         "label": (ch.get("label") or "")[:120]}
                if kind == "ligand":
                    code = (ch.get("ccd") or "").strip().upper()
                    smiles = (ch.get("smiles") or "").strip()
                    if code and not re.match(r"^[A-Z0-9]{1,5}$", code):
                        raise ValueError("A CCD code is 1-5 letters or digits, e.g. FE2 or SAH")
                    if not code and not smiles:
                        raise ValueError("A ligand needs a CCD code or a SMILES string")
                    entry["ccd"] = code
                    entry["smiles"] = smiles
                elif kind in ("dna", "rna"):
                    raw = "".join(c for c in (ch.get("sequence") or "").upper() if not c.isspace())
                    bad = sorted(set(c for c in raw if c not in NT_LETTERS))
                    if bad:
                        raise ValueError("Not a %s sequence — unexpected: %s" % (kind.upper(), ", ".join(bad)))
                    if not raw:
                        raise ValueError("Empty %s sequence" % kind.upper())
                    entry["sequence"] = raw
                else:
                    entry["sequence"] = _validate_protein(ch.get("sequence") or "")
                chain_list.append(entry)
            if not chain_list:
                raise ValueError("No chains given")
            total = sum(c["copies"] for c in chain_list)
            if total > MAX_COPIES:
                raise ValueError("That is %d chains; the limit is %d" % (total, MAX_COPIES))
            # protein_sequence on the row is the first polymer, for the
            # FASTA download and the sequence shown in the UI; a
            # ligand-only job legitimately has none.
            first_poly = next((c for c in chain_list if c.get("sequence")), None)
            protein_sequence = first_poly["sequence"] if first_poly else ""
            def _desc(c):
                if c["type"] == "ligand":
                    return c["label"] or c.get("ccd") or "ligand"
                return c["label"] or ("%d %s" % (len(c["sequence"]),
                                                 "aa" if c["type"] == "protein" else "nt"))
            source_ref = source_ref or " + ".join(
                _desc(c) + ("\u00d7%d" % c["copies"] if c["copies"] > 1 else "") for c in chain_list)
        elif protein_sequence:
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
            "VALUES (?,?,?,?,?,?,?,?,'pending','',?,?)",
            (name, body.protein_id, body.source or "manual", source_ref, protein_sequence,
             dna_sequence, json.dumps(params),
             (_make_yaml_chains(chain_list, params) if chain_list
              else _make_yaml(name, protein_sequence, params)), now, now))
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
    if row["status"] not in ("pending", "error", "cancelled"):
        raise HTTPException(409, "Only pending, errored or cancelled jobs can be re-run")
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


@router.post("/boltz/jobs/{job_id}/cancel")
def cancel_job(job_id: int):
    """Stop a queued or running job. A queued job simply never starts; a
    running one also has its `boltz predict` stopped on the workstation."""
    row = _get_job_row(job_id)
    if not row:
        raise HTTPException(404, "Boltz job not found")
    if row["status"] not in ACTIVE_STATUSES:
        raise HTTPException(409, "Only a queued or running job can be cancelled (this one is %s)" % row["status"])
    was_running = row["status"] == "running"
    _set_status(job_id, "cancelled")
    _log_event(job_id, "Cancelled by hand.")
    if was_running and _runner_configured():
        _kill_remote(job_id)
    return _get_job_row(job_id)


@router.delete("/boltz/jobs/{job_id}")
def delete_job(job_id: int):
    row = _get_job_row(job_id)
    if row and row["status"] in ACTIVE_STATUSES and _runner_configured():
        raise HTTPException(409, "This job is %s. Cancel it first." % row["status"])
    with get_db() as conn:
        conn.execute("DELETE FROM boltz_jobs WHERE id=?", (job_id,))
        conn.execute("DELETE FROM boltz_job_events WHERE job_id=?", (job_id,))
        conn.commit()
    return {"ok": True}


class AttachBody(BaseModel):
    protein_id: int


@router.post("/boltz/jobs/{job_id}/attach")
def attach_job(job_id: int, body: AttachBody):
    """Attach a finished job's best model to a protein.

    Needed for jobs submitted straight from a CDS scan hit, which carry a
    raw sequence and no protein_id, and for jobs that finished before
    auto-attach existed.
    """
    row = _get_job_row(job_id)
    if not row:
        raise HTTPException(404, "Job not found")
    if row.get("status") != "done":
        raise HTTPException(400, "Job is %s — only a finished job has a model to attach"
                                 % row.get("status"))
    local_dir = Path(_runner_config()["results_dir"]) / str(job_id)
    if not local_dir.is_dir():
        raise HTTPException(404, "No local results for job %d" % job_id)
    sid = _attach_to_protein(job_id, body.protein_id, local_dir)
    if not sid:
        raise HTTPException(400, "No .cif model found in this job's results")
    return {"ok": True, "structure_id": sid, "protein_id": body.protein_id}


class TranslateBody(BaseModel):
    dna_sequence: str
    dna_start: Optional[int] = None
    dna_end: Optional[int] = None


@router.post("/boltz/translate")
def translate_raw(body: TranslateBody):
    """Translate a pasted DNA sequence, for the fold launcher's Paste tab.

    The per-record translate lives in the protein feature and needs a
    saved record; this one takes loose text.
    """
    try:
        protein, meta = _translate_dna(body.dna_sequence, body.dna_start, body.dna_end)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"protein": protein, "length": len(protein), "meta": meta}

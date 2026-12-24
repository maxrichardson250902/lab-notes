"""Boltz jobs take the GPU one at a time (threads AND separate processes).

Run inside the container against a TEMPORARY database and lock file:

    docker compose exec -T lab-notes python3 scripts/boltz_queue_test.py

The real pipeline is replaced by a stub that records when it starts and ends,
so no workstation is involved. Exits 0 when every check passes, 1 otherwise.
"""
import multiprocessing
import os
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.chdir(sys.path[0])

tmp = tempfile.mkdtemp()
import core.database as cdb
cdb.DB_PATH = os.path.join(tmp, "t.db")
import features.boltz.router as B
B.GPU_LOCK_PATH = os.path.join(tmp, "gpu.lock")
LOG = os.path.join(tmp, "runs.log")


class _FastPoll:
    """The queue polls every 5 s; poll fast here. Only the module's own clock is replaced."""
    sleep = staticmethod(lambda s: time.sleep(min(s, 0.05)))
    time = staticmethod(time.time)


B.time = _FastPoll
_REAL_INNER = B._run_job_inner

FAILS = []


def check(label, ok, extra=""):
    print(("PASS " if ok else "FAIL ") + label + ("" if ok or extra == "" else "  -> " + str(extra)))
    if not ok:
        FAILS.append(label)


def stub(job_id):
    with open(LOG, "a") as fh:
        fh.write("start %d %.4f\n" % (job_id, time.time()))
    time.sleep(0.4)
    if job_id == 99:
        raise RuntimeError("boom")
    with open(LOG, "a") as fh:
        fh.write("end %d %.4f\n" % (job_id, time.time()))


def make_jobs(n, first=1):
    with B.get_db() as conn:
        for i in range(first, first + n):
            conn.execute("INSERT INTO boltz_jobs (id,name,protein_sequence,status,created,updated) VALUES (?,?,?,?,?,?)",
                         (i, "job%d" % i, "MKT", "waking", "now", "now"))
        conn.commit()


def intervals():
    runs, open_ = [], {}
    for line in open(LOG):
        k, j, t = line.split()
        if k == "start":
            open_[int(j)] = float(t)
        else:
            runs.append((open_.pop(int(j)), float(t), int(j)))
    return sorted(runs), open_


def overlaps(runs):
    return [(a[2], b[2]) for a, b in zip(runs, runs[1:]) if b[0] < a[1]]


def child(ids):
    ts = [threading.Thread(target=B._run_job, args=(i,)) for i in ids]
    [t.start() for t in ts]
    [t.join() for t in ts]


def main():
    cdb.init_all_tables()
    B._run_job_inner = stub

    # 1. eight jobs submitted at the same instant, in threads
    make_jobs(8)
    t0 = time.time()
    ts = [threading.Thread(target=B._run_job, args=(i,)) for i in range(1, 9)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    runs, still = intervals()
    check("threads: all 8 jobs ran", len(runs) == 8 and not still, (len(runs), still))
    check("threads: none overlapped", not overlaps(runs), overlaps(runs))
    check("threads: they took turns (8 x 0.4s, not 0.4s)", time.time() - t0 > 8 * 0.4 * 0.9, time.time() - t0)
    with B.get_db() as conn:
        queued = conn.execute("SELECT COUNT(DISTINCT job_id) AS n FROM boltz_job_events WHERE message LIKE 'Queued:%'").fetchone()["n"]
    check("threads: waiting jobs say they are queued", queued >= 6, queued)

    # 2. separate processes (the four uvicorn workers), three threads each
    open(LOG, "w").close()
    make_jobs(6, first=20)
    ctx = multiprocessing.get_context("fork")
    ps = [ctx.Process(target=child, args=([20, 21, 22],)), ctx.Process(target=child, args=([23, 24, 25],))]
    [p.start() for p in ps]
    [p.join() for p in ps]
    runs, still = intervals()
    check("processes: all 6 jobs ran", len(runs) == 6 and not still, (len(runs), still))
    check("processes: none overlapped", not overlaps(runs), overlaps(runs))

    # 3. a job cancelled while it waits never runs
    open(LOG, "w").close()
    make_jobs(2, first=40)
    first = threading.Thread(target=B._run_job, args=(40,))
    first.start(); time.sleep(0.1)
    second = threading.Thread(target=B._run_job, args=(41,))
    second.start(); time.sleep(0.1)
    B._set_status(41, "error", "cancelled")
    first.join(); second.join()
    runs, _ = intervals()
    check("cancel: the cancelled job did not run", [r[2] for r in runs] == [40], runs)

    # 4. a crash releases the slot
    open(LOG, "w").close()
    make_jobs(2, first=99)           # ids 99 (crashes) and 100
    ts = [threading.Thread(target=lambda i=i: _safe(i)) for i in (99, 100)]
    [t.start() for t in ts]; [t.join() for t in ts]
    runs, _ = intervals()
    check("crash: the next job still got its turn", 100 in [r[2] for r in runs], runs)

    # 5. cancel and delete
    from fastapi import HTTPException
    open(LOG, "w").close()

    def status_of(i):
        return B._get_job_row(i)["status"]

    def set_job(i, st):
        with B.get_db() as conn:
            conn.execute("INSERT OR REPLACE INTO boltz_jobs (id,name,protein_sequence,status,created,updated) VALUES (?,?,?,?,?,?)",
                         (i, "job%d" % i, "MKT", st, "now", "now"))
            conn.commit()

    for i, st in ((60, "pending"), (61, "waking"), (62, "waiting-gpu"), (63, "running")):
        set_job(i, st)
        B.cancel_job(i)
        check("cancel: the %s job becomes cancelled" % st, status_of(i) == "cancelled", status_of(i))
    for i, st in ((64, "done"), (65, "error"), (66, "cancelled")):
        set_job(i, st)
        try:
            B.cancel_job(i)
            ok = False
        except HTTPException as e:
            ok = e.status_code == 409
        check("cancel: the %s job is refused with 409" % st, ok)
    try:
        B.cancel_job(9999)
        ok = False
    except HTTPException as e:
        ok = e.status_code == 404
    check("cancel: an unknown job is 404", ok)

    killed = []
    B._kill_remote = lambda jid: killed.append(jid)
    B._runner_configured = lambda: True
    set_job(67, "running"); B.cancel_job(67)
    set_job(68, "waiting-gpu"); B.cancel_job(68)
    check("cancel: a running job is stopped on the workstation, a queued one is not", killed == [67], killed)

    set_job(70, "running")
    try:
        B.delete_job(70)
        ok = False
    except HTTPException as e:
        ok = e.status_code == 409
    check("delete: an active job is refused while the runner is configured", ok and B._get_job_row(70) is not None)
    set_job(71, "done"); B.delete_job(71)
    check("delete: a finished job is deleted", B._get_job_row(71) is None)
    B._runner_configured = lambda: False
    set_job(72, "pending"); B.delete_job(72)
    check("delete: a pending job is deleted when no runner is configured (nothing will run it)", B._get_job_row(72) is None)

    # 5b. only pending, errored or cancelled jobs can be re-run
    B._runner_configured = lambda: False
    for i, st, want in ((75, "cancelled", 400), (76, "error", 400), (77, "done", 409), (78, "running", 409)):
        set_job(i, st)
        try:
            B.rerun_job(i)
            got = 200
        except HTTPException as e:
            got = e.status_code
        check("re-run: a %s job is %s" % (st, "allowed (runner check next)" if want == 400 else "refused"), got == want, got)

    # 6. a job cancelled while it is being woken never reaches the GPU
    B._runner_configured = lambda: True
    B._wake_status = lambda cfg: {"host_up": True}
    calls = []
    B._ssh_run = lambda *a, **k: calls.append(a) or (_ for _ in ()).throw(AssertionError("ssh used for a cancelled job"))
    set_job(73, "cancelled")
    _REAL_INNER(73)
    check("cancel: a cancelled job stops before it asks for the GPU", status_of(73) == "cancelled" and not calls, status_of(73))

    # 7. a timeout on the long ssh call stops the process on the workstation
    import subprocess
    killed.clear()
    B._ssh_run = lambda *a, **k: (_ for _ in ()).throw(subprocess.TimeoutExpired("ssh", 1))
    try:
        B._ssh_run_predict(80, {"job_timeout": 1}, "boltz predict")
        ok = False
    except subprocess.TimeoutExpired:
        ok = True
    check("timeout: the remote process is stopped and the error still propagates", ok and killed == [80], killed)

    # 8. after a restart, stale rows are recovered, but only when no job holds the GPU
    import fcntl
    for i, st in ((90, "waking"), (91, "waiting-gpu"), (92, "running"), (93, "pending"), (94, "done")):
        set_job(i, st)
    held = open(B.GPU_LOCK_PATH, "a")
    fcntl.flock(held, fcntl.LOCK_EX)
    with B.get_db() as conn:
        B._reconcile_stale_jobs(conn); conn.commit()
    check("restart: with a job holding the GPU, rows are left alone",
          [status_of(i) for i in (90, 91, 92, 93, 94)] == ["waking", "waiting-gpu", "running", "pending", "done"])
    fcntl.flock(held, fcntl.LOCK_UN); held.close()
    with B.get_db() as conn:
        B._reconcile_stale_jobs(conn); conn.commit()
    check("restart: with nothing holding the GPU, stuck rows become errors",
          [status_of(i) for i in (90, 91, 92)] == ["error"] * 3, [status_of(i) for i in (90, 91, 92)])
    check("restart: pending and done rows are untouched", status_of(93) == "pending" and status_of(94) == "done")
    check("restart: the reason is on the row", B._get_job_row(90)["error"] == "Interrupted by a restart")

    print("FAILED: %s" % (FAILS if FAILS else "none"))
    return 1 if FAILS else 0


def _safe(i):
    try:
        B._run_job(i)
    except RuntimeError:
        pass


if __name__ == "__main__":
    sys.exit(main())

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

    print("FAILED: %s" % (FAILS if FAILS else "none"))
    return 1 if FAILS else 0


def _safe(i):
    try:
        B._run_job(i)
    except RuntimeError:
        pass


if __name__ == "__main__":
    sys.exit(main())

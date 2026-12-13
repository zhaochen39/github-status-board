import io
import json
import unittest
import zipfile
from copy import deepcopy

from gsb.config import Config
from gsb.perf import is_perf_artifact, parse_perf_blob, project_perf
from gsb.project import run_details, slim_run

SHA = "4424b8da3fb33702ce0cd1a5df4b1ea1df728c40"


def archive(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, value in files.items():
            z.writestr(name, value)
    return buf.getvalue()


def perf_zip(machine):
    return archive({
        "size.json": json.dumps({"machine": machine, "rows": [
            {"component": "installer", "durationMs": 529.8, "budget": 830, "verdict": "ok", "sessionKind": "size"}]}),
        "install.json": json.dumps({"machine": machine, "rows": [
            {"component": "install-dit", "durationMs": 42000, "budget": 180000, "verdict": "ok", "sessionKind": "install"}]}),
        "sessions.json": json.dumps({"machine": machine, "sessions": [{"kind": "first", "rows": [
            {"component": "shell-boot", "durationMs": 7216, "budget": 30000, "verdict": "ok"}]}]}),
        "uninstall.json": json.dumps({"machine": machine, "rows": [
            {"component": "processes", "durationMs": None, "verdict": "ok", "sessionKind": "uninstall"}]}),
        "trend.json": json.dumps({"history": []}),
    })


def named_perf_zip(machine, platform="win", linux=False):
    """Artifacts named by metric (perf-<metric id>-<platform>.json), plus the
    helper / history files that carry no metric rows."""
    chat_rows = [
        {"component": "run-enqueue", "durationMs": 90, "budget": 10000, "verdict": "ok", "sessionKind": "first"},
        {"component": "first-chat-e2e", "durationMs": 17785, "budget": 180000, "verdict": "ok", "sessionKind": "first"},
        {"component": "run-enqueue", "durationMs": None, "budget": 10000, "verdict": "skipped",
         "note": "no chat in this session (pure launch smoke)", "sessionKind": "warm"}]
    files = {
        f"perf-1-installer-size-{platform}.json": json.dumps({"machine": machine, "kind": "size", "rows": [
            {"component": "installer", "durationMs": 527.3, "budget": 880, "verdict": "ok", "sessionKind": "size"}]}),
        f"perf-2-install-duration-{platform}.json": json.dumps({"machine": machine, "kind": "install", "rows": [
            {"component": "install-nsis", "durationMs": 80923, "budget": 300000, "verdict": "ok", "sessionKind": "install"}]}),
        f"perf-5-first-chat-{platform}.json": json.dumps({"machine": machine, "kind": "first-chat", "rows": chat_rows}),
        f"perf-6-uninstall-residue-{platform}.json": json.dumps({"machine": machine, "kind": "uninstall", "rows": [
            {"component": "processes", "durationMs": None, "verdict": "ok", "sessionKind": "uninstall"}]}),
        f"perf-6-residue-scan-targets-{platform}.json": json.dumps({"machine": machine, "kind": "residue-scan-targets",
                                                                    "smokeDir": "C:/tmp", "rows": []}),
        f"perf-history-{platform}.json": json.dumps({"history": [{"runId": "1", "gates": [
            {"gate": "sessions", "machine": machine, "rows": [
                {"component": "shell-boot", "sessionKind": "first", "durationMs": 1, "verdict": "ok"}]}]}]}),
        f"perf-capability-{platform}.json": json.dumps({"machine": machine, "measured": ["size.installer"],
                                                        "notMeasured": ["sessions.first"]}),
    }
    if not linux:
        files[f"perf-3-cold-start-{platform}.json"] = json.dumps({"machine": machine, "kind": "cold-start", "rows": [
            {"component": "shell-boot", "durationMs": 4484, "budget": 30000, "verdict": "ok", "sessionKind": "first"}]})
        files[f"perf-4-warm-start-{platform}.json"] = json.dumps({"machine": machine, "kind": "warm-start", "rows": [
            {"component": "shell-boot", "durationMs": 1055, "budget": 30000, "verdict": "ok", "sessionKind": "warm"}]})
    else:
        # Linux is a single-file binary: no shell sessions (③④), and ⑤ arrives in
        # the session shape because its api-only gate has no session to slice at.
        files[f"perf-5-first-chat-{platform}.json"] = json.dumps(
            {"machine": machine, "sessions": [{"kind": "first", "rows": chat_rows[:2]}]})
    return archive(files)


class GH:
    def __init__(self, artifacts, blobs):
        self.artifacts, self.blobs, self.downloads = artifacts, blobs, []

    def paginate(self, path, *args, **kw):
        return [] if path.endswith("/jobs") else self.artifacts

    def download_artifact(self, repo, ident, **kw):
        self.downloads.append(ident)
        return self.blobs[ident]


def run():
    return slim_run({"id": 47830493025, "name": "CI", "event": "workflow_dispatch", "head_branch": "backend/hyperbot",
                     "head_sha": SHA, "html_url": "https://github.com/openJiuwen-ai/sciencediscovery/actions/runs/47830493025",
                     "created_at": "2026-12-07T13:25:59Z", "status": "completed", "conclusion": "failure"}, {})


class PerfIngestTests(unittest.TestCase):
    def test_perf_artifact_name_prefix(self):
        self.assertTrue(is_perf_artifact("perf-metrics"))
        self.assertTrue(is_perf_artifact(f"perf-metrics-macos-arm64-{SHA}"))
        self.assertTrue(is_perf_artifact(f"perf-metrics-windows-x64-{SHA}"))
        self.assertFalse(is_perf_artifact(f"perf-smoke-shell-log-{SHA}"))
        self.assertFalse(is_perf_artifact("e2e-results"))

    def test_platform_suffixed_perf_artifacts_populate_perf(self):
        mac, win = f"perf-metrics-macos-arm64-{SHA}", f"perf-metrics-windows-x64-{SHA}"
        gh = GH([
            {"id": 1, "name": mac},
            {"id": 2, "name": win},
            {"id": 3, "name": "perf-metrics"},
            {"id": 4, "name": f"perf-smoke-shell-log-{SHA}"},
            {"id": 5, "name": "node-coverage-summary-nightly-abc"},
        ], {1: perf_zip("macos-15-arm64"), 2: perf_zip("windows-latest-x64"), 3: perf_zip("linux"),
            4: archive({"smoke-shell.log": "x"}), 5: archive({"summary.json": "{}"})})
        r = run()
        run_details(gh, Config(repo="openJiuwen-ai/sciencediscovery"), r, parser_version=6)
        by_name = {t["name"]: t for t in r["tests"]}
        self.assertEqual(set(by_name), {mac, win, "perf-metrics"})
        self.assertNotIn(4, gh.downloads)
        self.assertEqual(by_name[mac]["perf"]["machine"], "macos-15-arm64")
        self.assertEqual({row["metric"] for row in by_name[mac]["perf"]["rows"]}, {"size", "install", "first", "uninstall"})
        self.assertIsNone(by_name[mac]["counts"])
        perf = project_perf([r])
        self.assertEqual(sorted(x["machine"] for x in perf["runs"]), ["linux", "macos-15-arm64", "windows-latest-x64"])
        self.assertEqual({x["artifact"] for x in perf["runs"]}, {mac, win, "perf-metrics"})

    def test_metric_named_perf_files_populate_six_metrics(self):
        parsed = parse_perf_blob(named_perf_zip("windows-latest-x64"))
        self.assertEqual(parsed["machine"], "windows-latest-x64")
        rows = parsed["rows"]
        # Scan targets, two-strike history and capability files carry no metric rows.
        self.assertEqual(len(rows), 8)
        by_metric = {}
        for row in rows:
            by_metric.setdefault(row["metric"], []).append(row)
        self.assertEqual({key: len(value) for key, value in by_metric.items()},
                         {"size": 1, "install": 1, "first": 1, "warm": 1, "chat": 3, "uninstall": 1})
        self.assertEqual({row["metric"]: row["raw_unit"] for row in rows},
                         {"size": "MB", "install": "ms", "first": "ms", "warm": "ms", "chat": "ms", "uninstall": "处"})
        chat = by_metric["chat"]
        self.assertEqual({row["component"] for row in chat}, {"run-enqueue", "first-chat-e2e"})
        # The file names the metric; rows keep the session kind they were measured in.
        self.assertEqual({row["sessionKind"] for row in chat}, {"first", "warm"})
        self.assertEqual([row["verdict"] for row in chat].count("skipped"), 1)

    def test_linux_first_chat_session_shape(self):
        parsed = parse_perf_blob(named_perf_zip("linux-x64", "linux", linux=True))
        chat = [row for row in parsed["rows"] if row["metric"] == "chat"]
        self.assertEqual([row["component"] for row in chat], ["run-enqueue", "first-chat-e2e"])
        self.assertEqual({row["sessionKind"] for row in chat}, {"first"})
        self.assertEqual({row["metric"] for row in parsed["rows"]}, {"size", "install", "chat", "uninstall"})

    def test_metric_named_files_win_over_legacy_names(self):
        both = archive({
            "sessions.json": json.dumps({"machine": "windows-latest-x64", "sessions": [{"kind": "first", "rows": [
                {"component": "shell-boot", "durationMs": 1, "verdict": "ok"}]}]}),
            "perf-3-cold-start-win.json": json.dumps({"machine": "windows-latest-x64", "kind": "cold-start", "rows": [
                {"component": "shell-boot", "durationMs": 4484, "verdict": "ok", "sessionKind": "first"}]}),
        })
        parsed = parse_perf_blob(both)
        self.assertEqual([(row["metric"], row["durationMs"]) for row in parsed["rows"]], [("first", 4484.0)])

    def test_legacy_names_still_parse(self):
        parsed = parse_perf_blob(perf_zip("macos-15-arm64"))
        self.assertEqual({row["metric"] for row in parsed["rows"]}, {"size", "install", "first", "uninstall"})
        self.assertEqual({row["metric"]: row["raw_unit"] for row in parsed["rows"]},
                         {"size": "MB", "install": "ms", "first": "ms", "uninstall": "处"})

    def test_perf_artifact_ingested_by_an_older_perf_parser_is_read_again(self):
        name = f"perf-metrics-windows-x64-{SHA}"
        first = GH([{"id": 1, "name": name}], {1: perf_zip("windows-latest-x64")})
        r = run()
        run_details(first, Config(repo="openJiuwen-ai/sciencediscovery"), r, parser_version=6)
        cached = deepcopy(r)
        # An entry stored before the perf parser learned the metric-named files.
        old_identity = cached["tests"][0]["cache_key"][:-1]
        cached["tests"][0]["cache_key"] = old_identity
        cached["inspected"] = {"1": old_identity}
        again = GH([{"id": 1, "name": name}], {1: named_perf_zip("windows-latest-x64")})
        r2 = run()
        run_details(again, Config(repo="openJiuwen-ai/sciencediscovery"), r2, cache=cached, parser_version=6)
        self.assertEqual(again.downloads, [1])
        metrics = {row["metric"] for t in r2["tests"] if t.get("perf") for row in t["perf"]["rows"]}
        self.assertEqual(metrics, {"size", "install", "first", "warm", "chat", "uninstall"})

    def test_perf_survives_expired_and_deleted_artifacts(self):
        mac = f"perf-metrics-macos-arm64-{SHA}"
        gh = GH([{"id": 1, "name": mac}], {1: perf_zip("macos-15-arm64")})
        r = run()
        run_details(gh, Config(repo="openJiuwen-ai/sciencediscovery"), r, parser_version=6)
        cached = deepcopy(r)
        expired = GH([{"id": 1, "name": mac, "expired": True}], {})
        r2 = run()
        run_details(expired, Config(repo="openJiuwen-ai/sciencediscovery"), r2, cache=cached, parser_version=6)
        self.assertEqual(expired.downloads, [])
        self.assertTrue(project_perf([r2]))
        deleted = GH([], {})
        r3 = run()
        run_details(deleted, Config(repo="openJiuwen-ai/sciencediscovery"), r3, cache=cached, parser_version=6)
        self.assertTrue(project_perf([r3]))

    def test_cached_perf_is_not_downloaded_again(self):
        mac = f"perf-metrics-macos-arm64-{SHA}"
        gh = GH([{"id": 1, "name": mac}], {1: perf_zip("macos-15-arm64")})
        r = run()
        run_details(gh, Config(repo="openJiuwen-ai/sciencediscovery"), r, parser_version=6)
        again = GH([{"id": 1, "name": mac}], {1: perf_zip("macos-15-arm64")})
        r2 = run()
        run_details(again, Config(repo="openJiuwen-ai/sciencediscovery"), r2, cache=deepcopy(r), parser_version=6)
        self.assertEqual(again.downloads, [])
        self.assertTrue(project_perf([r2]))

    def test_real_ci_perf_zip_bytes(self):
        import os
        path = "/tmp/perfchk/16069190788.zip"
        if not os.path.exists(path):
            self.skipTest("real artifact not downloaded")
        with open(path, "rb") as fh:
            parsed = parse_perf_blob(fh.read())
        self.assertEqual(parsed["machine"], "macos-15-arm64")
        self.assertTrue(parsed["rows"])




class PerfBackfillQueueTests(unittest.TestCase):
    def setUp(self):
        from pathlib import Path
        import tempfile
        from gsb.sync import Sync, stamp, PERF_INGEST_VERSION
        from datetime import datetime, timezone, timedelta
        self.ROOT = Path(__file__).resolve().parents[1]
        (self.ROOT / ".tmp").mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=self.ROOT / ".tmp")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.NOW = datetime(2026, 12, 8, 12, tzinfo=timezone.utc)
        self.REPO = "example/source"
        self.PERF_INGEST_VERSION = PERF_INGEST_VERSION

    def _sync(self):
        from gsb.sync import Sync
        repo = self.REPO

        class GH:
            token = "t"

            def get(self, path, params=None):
                return {"created_at": "2026-01-01T00:00:00Z", "html_url": f"https://github.com/{repo}",
                        "default_branch": "main", "private": False, "visibility": "public"}

        gh = GH()
        sync = Sync(gh, self.root, self.REPO, now=self.NOW)
        sync.meta = gh.get("/repos/" + self.REPO)
        return sync

    def _desktop_row(self, run_id, *, with_perf=False, ingest=None, conclusion="success"):
        from gsb.sync import stamp
        from datetime import timedelta
        row = {
            "id": run_id, "attempt": 1, "name": "CI", "workflow_id": 1, "channel": "gate",
            "event": "workflow_dispatch", "status": "completed", "conclusion": "failure",
            "branch": "backend/hyperbot", "sha": "a" * 40, "created_at": stamp(self.NOW - timedelta(hours=1)),
            "started_at": stamp(self.NOW - timedelta(hours=1)), "updated_at": stamp(self.NOW - timedelta(minutes=30)),
            "url": f"https://github.com/{self.REPO}/actions/runs/{run_id}", "pull_requests": [],
            "tests": [], "jobs": [
                {"name": "Windows desktop installer", "status": "completed", "conclusion": conclusion,
                 "url": "", "failed_steps": []},
                {"name": "macOS desktop installer (arm64)", "status": "completed", "conclusion": conclusion,
                 "url": "", "failed_steps": []},
            ], "jobs_status": "available", "reports_status": "partial", "metrics_version": 6,
        }
        if with_perf:
            row["tests"] = [{"artifact_id": 1, "name": f"perf-metrics-macos-arm64-{SHA}", "counts": None,
                             "perf": {"machine": "macos-15-arm64", "rows": [
                                 {"component": "installer", "metric": "size", "durationMs": 1}]}}]
        if ingest is not None:
            row["perf_ingest_version"] = ingest
        return row

    def test_queue_perf_backfill_requeues_desktop_runs_missing_perf(self):
        from gsb.history import History
        sync = self._sync()
        history = sync.history
        history.put("runs", self._desktop_row(47830493025))
        history.put("runs", self._desktop_row(100, with_perf=True))
        history.put("runs", self._desktop_row(200, ingest=self.PERF_INGEST_VERSION))
        history.put("runs", self._desktop_row(300, conclusion="skipped"))
        skipped = self._desktop_row(400)
        skipped["jobs"] = [{"name": "UT", "status": "completed", "conclusion": "success", "url": "", "failed_steps": []}]
        history.put("runs", skipped)
        sync.queue_perf_backfill(limit=10)
        self.assertIn("run:47830493025-1", sync.state["pending"])
        self.assertEqual(sync.state["pending"]["run:47830493025-1"]["after"], 0)
        self.assertNotIn("run:100-1", sync.state["pending"])
        self.assertNotIn("run:200-1", sync.state["pending"])
        self.assertNotIn("run:300-1", sync.state["pending"])
        self.assertNotIn("run:400-1", sync.state["pending"])

    def test_pending_prioritizes_perf_ingest_over_older_backlog(self):
        from gsb.sync import stamp
        from datetime import timedelta
        from unittest.mock import patch
        sync = self._sync()
        target = self._desktop_row(47830493025)
        sync.history.put("runs", target)
        # Flood the queue with older gate runs that do not need perf.
        for i in range(1, 40):
            other = {
                "id": i, "attempt": 1, "name": "CI", "workflow_id": 1, "channel": "gate",
                "event": "push", "status": "completed", "conclusion": "success",
                "branch": "main", "sha": "b" * 40, "created_at": stamp(self.NOW - timedelta(days=10)),
                "updated_at": stamp(self.NOW - timedelta(days=9)), "url": f"https://example/{i}",
                "pull_requests": [], "tests": [], "jobs": [], "jobs_status": "available",
                "reports_status": "available", "metrics_version": 6,
            }
            sync.history.put("runs", other)
            sync.state["pending"][f"run:{i}-1"] = {"due": stamp(self.NOW - timedelta(days=5)), "tries": 1, "after": 0}
        sync.queue_perf_backfill()
        seen = []

        def details(_gh, _cfg, row, **_kw):
            seen.append(row["id"])
            row.update(reports_status="partial", jobs_status="available")
            if row["id"] == 47830493025:
                row["tests"] = [{"artifact_id": 9, "name": f"perf-metrics-windows-x64-{SHA}", "counts": None,
                                 "status": "available",
                                 "perf": {"machine": "windows-latest-x64", "rows": [
                                     {"component": "installer", "metric": "size", "durationMs": 2}]}}]
            return row

        with patch("gsb.sync.run_details", side_effect=details):
            sync.pending(count=8)
        self.assertIn(47830493025, seen[:4])
        stored = sync.history.get("runs", "47830493025-1")
        self.assertEqual(stored.get("perf_ingest_version"), self.PERF_INGEST_VERSION)
        self.assertTrue(any(t.get("perf") for t in stored.get("tests") or []))


    def test_queue_perf_backfill_includes_never_inspected_package_runs(self):
        """Package / CI rows with empty jobs still need a perf-metrics-* pass."""
        sync = self._sync()
        history = sync.history
        from gsb.sync import stamp
        from datetime import timedelta
        for run_id, name, event in (
            (47796489501, "Package", "workflow_dispatch"),
            (47785223281, "CI", "workflow_dispatch"),
            (47810158837, "Package", "workflow_dispatch"),
        ):
            row = {
                "id": run_id, "attempt": 1, "name": name, "workflow_id": 1, "channel": "gate",
                "event": event, "status": "completed", "conclusion": "failure",
                "branch": "backend/hyperbot" if run_id != 47810158837 else "main",
                "sha": "c" * 40, "created_at": stamp(self.NOW - timedelta(hours=2)),
                "updated_at": stamp(self.NOW - timedelta(hours=1)),
                "url": f"https://github.com/{self.REPO}/actions/runs/{run_id}",
                "pull_requests": [], "tests": [], "jobs": [],
                "jobs_status": "not_inspected", "reports_status": "not_inspected",
                "metrics_version": 6,
            }
            history.put("runs", row)
        # Unrelated completed push with no desktop signal must stay out.
        other = {
            "id": 99, "attempt": 1, "name": "Docs", "workflow_id": 2, "channel": "other",
            "event": "push", "status": "completed", "conclusion": "success",
            "branch": "main", "sha": "d" * 40, "created_at": stamp(self.NOW - timedelta(hours=2)),
            "updated_at": stamp(self.NOW - timedelta(hours=1)), "url": "https://example/99",
            "pull_requests": [], "tests": [], "jobs": [],
            "jobs_status": "not_inspected", "reports_status": "not_inspected", "metrics_version": 6,
        }
        history.put("runs", other)
        # Partial Package inspection (desktop job cache incomplete) still counts.
        partial = self._desktop_row(47807224499, conclusion="skipped")
        partial["name"] = "Package"
        history.put("runs", partial)
        sync.queue_perf_backfill(limit=20)
        for run_id in (47796489501, 47785223281, 47810158837, 47807224499):
            self.assertIn(f"run:{run_id}-1", sync.state["pending"], run_id)
        self.assertNotIn("run:99-1", sync.state["pending"])


    def test_pending_perf_processes_never_inspected_package_before_backlog(self):
        from gsb.sync import stamp
        from datetime import timedelta
        from unittest.mock import patch
        sync = self._sync()
        from gsb.sync import stamp as st
        row = {
            "id": 47796489501, "attempt": 1, "name": "Package", "workflow_id": 1, "channel": "gate",
            "event": "workflow_dispatch", "status": "completed", "conclusion": "success",
            "branch": "backend/hyperbot", "sha": "e" * 40, "created_at": stamp(self.NOW - timedelta(hours=2)),
            "updated_at": stamp(self.NOW - timedelta(hours=1)), "url": "https://example/47796489501",
            "pull_requests": [], "tests": [], "jobs": [],
            "jobs_status": "not_inspected", "reports_status": "not_inspected", "metrics_version": 6,
        }
        sync.history.put("runs", row)
        sync.queue_perf_backfill()
        seen = []

        def details(_gh, _cfg, run, **_kw):
            seen.append(run["id"])
            run.update(reports_status="partial", jobs_status="available",
                       jobs=[{"name": "Gate / macOS desktop installer (arm64)", "status": "completed",
                              "conclusion": "success", "url": "", "failed_steps": []}],
                       tests=[{"artifact_id": 7, "name": f"perf-metrics-macos-arm64-{SHA}", "counts": None,
                               "status": "available",
                               "perf": {"machine": "macos-15-arm64", "rows": [
                                   {"component": "installer", "metric": "size", "durationMs": 1}]}}])
            return run

        with patch("gsb.sync.run_details", side_effect=details):
            sync.pending_perf(count=4)
        self.assertEqual(seen, [47796489501])
        stored = sync.history.get("runs", "47796489501-1")
        self.assertTrue(any(t.get("perf") for t in stored.get("tests") or []))
        self.assertEqual(stored.get("perf_ingest_version"), self.PERF_INGEST_VERSION)



    def test_late_perf_ingest_after_runs_flip_completed(self):
        """Package still in_progress at early pending_perf must be ingested after runs()."""
        from gsb.sync import stamp
        from datetime import timedelta
        from unittest.mock import patch
        sync = self._sync()
        # Burn the shared budget so a trailing details pass would skip this key.
        sync.gh.left = 0
        row = {
            "id": 47990878012, "attempt": 1, "name": "Package", "workflow_id": 1, "channel": "gate",
            "event": "workflow_dispatch", "status": "completed", "conclusion": "success",
            "branch": "backend/hyperbot", "sha": "0" * 40, "created_at": stamp(self.NOW - timedelta(hours=1)),
            "updated_at": stamp(self.NOW - timedelta(minutes=10)), "url": "https://example/47990878012",
            "pull_requests": [], "tests": [], "jobs": [],
            "jobs_status": "not_inspected", "reports_status": "not_inspected", "metrics_version": 6,
        }
        sync.history.put("runs", row)
        seen = []

        def details(_gh, _cfg, run, **_kw):
            seen.append(run["id"])
            run.update(reports_status="partial", jobs_status="available",
                       jobs=[{"name": "Gate / Windows desktop installer", "status": "completed",
                              "conclusion": "success", "url": "", "failed_steps": []}],
                       tests=[{"artifact_id": 9, "name": "perf-metrics-windows-x64-01db2b8c", "counts": None,
                               "status": "available",
                               "perf": {"machine": "windows-latest-x64", "rows": [
                                   {"component": "shell-boot", "metric": "first", "durationMs": 3186,
                                    "verdict": "ok"},
                                   {"component": "agent-ready", "metric": "first", "durationMs": None,
                                    "verdict": "hang"}]}}])
            return run

        with patch("gsb.sync.run_details", side_effect=details):
            sync.late_perf_ingest()
        self.assertEqual(seen, [47990878012])
        stored = sync.history.get("runs", "47990878012-1")
        self.assertTrue(any(t.get("perf") for t in stored.get("tests") or []))
        self.assertEqual(stored.get("perf_ingest_version"), self.PERF_INGEST_VERSION)
        # Shared budget stays exhausted; the reserved phase must not refill it.
        self.assertEqual(sync.gh.left, 0)

    def test_pending_perf_prefers_package_over_newer_ci_dispatch(self):
        from gsb.sync import stamp
        from datetime import timedelta
        from unittest.mock import patch
        sync = self._sync()
        package = {
            "id": 47990878012, "attempt": 1, "name": "Package", "workflow_id": 1, "channel": "gate",
            "event": "workflow_dispatch", "status": "completed", "conclusion": "success",
            "branch": "backend/hyperbot", "sha": "a" * 40, "created_at": stamp(self.NOW - timedelta(hours=2)),
            "updated_at": stamp(self.NOW - timedelta(hours=1)), "url": "https://example/47990878012",
            "pull_requests": [], "tests": [], "jobs": [],
            "jobs_status": "not_inspected", "reports_status": "not_inspected", "metrics_version": 6,
        }
        newer_ci = {
            "id": 47999358808, "attempt": 1, "name": "CI", "workflow_id": 2, "channel": "gate",
            "event": "workflow_dispatch", "status": "completed", "conclusion": "success",
            "branch": "main", "sha": "b" * 40, "created_at": stamp(self.NOW - timedelta(minutes=5)),
            "updated_at": stamp(self.NOW - timedelta(minutes=1)), "url": "https://example/47999358808",
            "pull_requests": [], "tests": [], "jobs": [],
            "jobs_status": "not_inspected", "reports_status": "not_inspected", "metrics_version": 6,
        }
        for row in (package, newer_ci):
            sync.history.put("runs", row)
            sync.state["pending"][f"run:{row['id']}-1"] = {"due": stamp(self.NOW), "tries": 0}
        seen = []

        def details(_gh, _cfg, run, **_kw):
            seen.append(run["id"])
            run.update(reports_status="missing", jobs_status="available", jobs=[], tests=[])
            return run

        with patch("gsb.sync.run_details", side_effect=details):
            sync.pending_perf(count=1)
        self.assertEqual(seen, [47990878012])

    def test_pending_perf_prefers_newest_run_ids(self):
        from gsb.sync import stamp
        from datetime import timedelta
        from unittest.mock import patch
        sync = self._sync()
        # Flood with older Package rows that also need perf ingest.
        for run_id in range(1000, 1020):
            row = {
                "id": run_id, "attempt": 1, "name": "Package", "workflow_id": 1, "channel": "gate",
                "event": "workflow_dispatch", "status": "completed", "conclusion": "success",
                "branch": "main", "sha": "f" * 40, "created_at": stamp(self.NOW - timedelta(days=20)),
                "updated_at": stamp(self.NOW - timedelta(days=19)), "url": f"https://example/{run_id}",
                "pull_requests": [], "tests": [], "jobs": [],
                "jobs_status": "not_inspected", "reports_status": "not_inspected", "metrics_version": 6,
            }
            sync.history.put("runs", row)
            sync.state["pending"][f"run:{run_id}-1"] = {"due": stamp(self.NOW - timedelta(days=1)), "tries": 0}
        target = {
            "id": 47863931278, "attempt": 1, "name": "Package", "workflow_id": 1, "channel": "gate",
            "event": "workflow_dispatch", "status": "completed", "conclusion": "failure",
            "branch": "nightly", "sha": "1" * 40, "created_at": stamp(self.NOW - timedelta(hours=1)),
            "updated_at": stamp(self.NOW - timedelta(minutes=30)), "url": "https://example/47863931278",
            "pull_requests": [], "tests": [], "jobs": [],
            "jobs_status": "not_inspected", "reports_status": "not_inspected", "metrics_version": 6,
        }
        sync.history.put("runs", target)
        sync.queue_perf_backfill()
        seen = []

        def details(_gh, _cfg, run, **_kw):
            seen.append(run["id"])
            run.update(reports_status="partial", jobs_status="available",
                       tests=[{"artifact_id": 1, "name": f"perf-metrics-windows-x64-{SHA}", "counts": None,
                               "status": "available",
                               "perf": {"machine": "windows-latest-x64", "rows": [
                                   {"component": "installer", "metric": "size", "durationMs": 1}]}}])
            return run

        with patch("gsb.sync.run_details", side_effect=details):
            sync.pending_perf(count=4)
        self.assertIn(47863931278, seen[:4])
        self.assertEqual(seen[0], 47863931278)

    def test_unfinished_package_ingests_linux_perf_and_rechecks_after_completion(self):
        """Package 48001338203: Linux perf-metrics uploaded while Windows job still running."""
        from gsb.sync import stamp
        from datetime import timedelta
        from unittest.mock import patch
        sync = self._sync()
        created = stamp(self.NOW - timedelta(minutes=30))
        updated = stamp(self.NOW - timedelta(minutes=20))
        sha = "0" * 40
        row = {
            "id": 48001338203, "attempt": 1, "name": "Package", "workflow_id": 1, "channel": "gate",
            "event": "workflow_dispatch", "status": "in_progress", "conclusion": None,
            "branch": "backend/hyperbot", "sha": sha, "created_at": created,
            "started_at": created, "updated_at": updated, "url": "https://example/48001338203",
            "pull_requests": [], "tests": [], "jobs": [],
            "jobs_status": "not_inspected", "reports_status": "not_inspected", "metrics_version": 6,
        }
        sync.history.put("runs", row)
        sync.state["pending"]["run:48001338203-1"] = {"due": stamp(self.NOW - timedelta(minutes=1)), "tries": 0}
        self.assertTrue(sync.needs_perf_ingest("run:48001338203-1"))
        platforms = ["linux-x64"]
        raw_state = {"status": "in_progress", "conclusion": None}

        def gh_get(path, params=None):
            if "/actions/runs/48001338203/attempts/" in path:
                return {
                    "id": 48001338203, "name": "Package", "workflow_id": 1, "event": "workflow_dispatch",
                    "status": raw_state["status"], "conclusion": raw_state["conclusion"],
                    "head_branch": "backend/hyperbot", "head_sha": sha,
                    "created_at": created, "run_started_at": created, "updated_at": updated,
                    "html_url": "https://example/48001338203", "run_attempt": 1,
                    "display_title": "Package", "pull_requests": [],
                    "head_repository": {"full_name": self.REPO},
                }
            return {"created_at": "2026-01-01T00:00:00Z", "html_url": f"https://github.com/{self.REPO}",
                    "default_branch": "main", "private": False, "visibility": "public"}

        sync.gh.get = gh_get

        def details(_gh, _cfg, run, **_kw):
            run.update(reports_status="partial", jobs_status="available",
                       tests=[{"artifact_id": i, "name": f"perf-metrics-{m}-054f8e05", "counts": None,
                               "status": "available",
                               "perf": {"machine": m, "rows": [
                                   {"component": "installer", "metric": "size", "durationMs": 489.6}]}}
                              for i, m in enumerate(platforms, 1)])
            return run

        with patch("gsb.sync.run_details", side_effect=details):
            sync.pending_perf()
        stored = sync.history.get("runs", "48001338203-1")
        self.assertTrue(sync.has_perf_metrics(stored))
        self.assertTrue(stored.get("perf_open"))
        self.assertNotEqual(stored.get("perf_ingest_version"), self.PERF_INGEST_VERSION)
        # Still running: keep polling for more platform artifacts.
        self.assertTrue(sync.needs_perf_ingest("run:48001338203-1"))

        # Run completes and a Windows artifact appears afterwards.
        raw_state["status"] = "completed"
        raw_state["conclusion"] = "success"
        platforms.append("windows-latest-x64")
        sync.state["pending"]["run:48001338203-1"] = {"due": stamp(sync.now), "tries": 0, "after": 0}
        self.assertTrue(sync.needs_perf_ingest("run:48001338203-1"))
        with patch("gsb.sync.run_details", side_effect=details):
            sync.pending_perf()
        stored = sync.history.get("runs", "48001338203-1")
        machines = {t["perf"]["machine"] for t in stored["tests"] if t.get("perf")}
        self.assertEqual(machines, {"linux-x64", "windows-latest-x64"})
        self.assertEqual(stored.get("perf_ingest_version"), self.PERF_INGEST_VERSION)
        self.assertFalse(stored.get("perf_open"))
        self.assertFalse(sync.needs_perf_ingest("run:48001338203-1"))


if __name__ == "__main__":
    unittest.main()

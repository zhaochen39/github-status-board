import json
import tempfile
import types
import unittest
from datetime import datetime, timezone
from pathlib import Path

from gsb.history import History
from gsb.sync import Sync

BUCKET = "runs/000000049067"
RUN_ID = 49067565639


def _write(root, relative, payload):
    path = Path(root) / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


class RerunSweepTests(unittest.TestCase):
    def history(self, root, rows, e2e_records=()):
        records = {f"{row['id']}-{row['attempt']}": row for row in rows}
        _write(root, f"site/data/history/records/{BUCKET}.json", records)
        _write(root, f"site/data/history/index/{BUCKET}.json",
               {key: History._summary(row) for key, row in records.items()})
        _write(root, "site/data/history/manifest.json", {"schema": 1, "totals": {}, "shards": {BUCKET: {
            "kind": "runs", "count": len(records), "index": f"index/{BUCKET}.json",
            "records": f"records/{BUCKET}.json", "revision": "test"}}})
        _write(root, "site/data/e2e/index.json", {"records": list(e2e_records)})
        return History(root)

    def sweep(self, history, run_payload, now):
        calls, saved = [], []

        class FakeGitHub:
            def get(self, url, params=None):
                calls.append(url)
                return run_payload

        fake = types.SimpleNamespace(history=history, now=now, gh=FakeGitHub(),
                                     base="/repos/example/source", state={"errors": {}},
                                     settings={}, swept_jobs=[])
        fake.save_run = lambda raw: saved.append(raw["id"])
        fake._e2e_artifacts = types.MethodType(Sync._e2e_artifacts, fake)
        fake._rerun_evidence = Sync._rerun_evidence
        types.MethodType(Sync.sweep_reruns, fake)()
        return calls, saved

    def stale_row(self, updated_at="2026-12-13T13:58:20Z"):
        return {"id": RUN_ID, "attempt": 1, "status": "completed", "conclusion": "failure",
                "created_at": "2026-12-13T04:37:56Z", "updated_at": updated_at,
                "tests": [{"name": "e2e-results", "created_at": "2026-12-13T13:58:16Z"},
                          {"name": "e2e-results", "created_at": "2026-12-13T14:24:24Z"}]}

    def test_index_rows_carry_no_artifacts(self):
        row = self.stale_row()
        self.assertFalse(Sync._rerun_evidence(History._summary(row)))
        self.assertTrue(Sync._rerun_evidence(row))

    def test_sweep_refreshes_a_run_whose_record_is_stale(self):
        with tempfile.TemporaryDirectory() as root:
            history = self.history(root, [self.stale_row()])
            _calls, saved = self.sweep(history, {
                "id": RUN_ID, "run_attempt": 2, "status": "completed", "conclusion": "success",
                "updated_at": "2026-12-13T14:24:28Z"}, datetime(2026, 12, 14, 10, 30, tzinfo=timezone.utc))
            self.assertEqual(saved, [RUN_ID])

    def test_sweep_finds_an_old_rerun_through_the_e2e_index(self):
        with tempfile.TemporaryDirectory() as root:
            row = self.stale_row(updated_at="2026-11-01T00:00:00Z")
            row["tests"] = []
            history = self.history(root, [row], e2e_records=[
                {"run_id": RUN_ID, "created_at": "2026-11-01T00:10:00Z"},
                {"run_id": RUN_ID, "created_at": "2026-12-13T14:24:24Z"}])
            _calls, saved = self.sweep(history, {
                "id": RUN_ID, "run_attempt": 2, "status": "completed", "conclusion": "success",
                "updated_at": "2026-12-13T14:24:28Z"}, datetime(2026, 12, 14, 10, 30, tzinfo=timezone.utc))
            self.assertEqual(saved, [RUN_ID])

    def test_unchanged_run_is_not_requeued(self):
        with tempfile.TemporaryDirectory() as root:
            row = self.stale_row()
            row["tests"] = []
            history = self.history(root, [row])
            calls, saved = self.sweep(history, {
                "id": RUN_ID, "run_attempt": 1, "status": "completed", "conclusion": "failure",
                "updated_at": row["updated_at"]}, datetime(2026, 12, 14, 10, 30, tzinfo=timezone.utc))
            self.assertEqual(len(calls), 1)
            self.assertEqual(saved, [])

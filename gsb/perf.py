"""Parse desktop performance 6-metric artifacts (size / install / cold / warm / chat / uninstall JSON)."""
from __future__ import annotations

import io
import json
import re
import zipfile

# CI names desktop perf artifacts perf-metrics or perf-metrics-<platform>-<sha>.
# perf-smoke-shell-log-* is a log bundle, not metrics.
PERF_ARTIFACT_NAME = re.compile(r"^perf-metrics(?:-|$)", re.I)

# Bumped when the reader learns new artifact files. Cached / already inspected
# perf artifacts are then read again, without re-downloading the large test
# report artifacts that key off the report parser version.
PERF_PARSER_VERSION = 2


def is_perf_artifact(name) -> bool:
    return bool(PERF_ARTIFACT_NAME.match(str(name or "")))


CHAT_COMPONENTS = frozenset({
    "run-enqueue", "run-schedule", "agent-build", "skills-list",
    "skills-import", "model-dispatch", "first-byte", "recording-done",
    "first-chat-e2e",      # 首对话窗口总时长：归入⑤chat，避免落在③/④
})

# Metric files named by metric: perf-<metric id>-<win|mac|linux>.json.
# Metric id -> (board metric key, physical unit written by the CI producer).
PERF_METRIC_IDS = {
    "1-installer-size": ("size", "MB"),
    "2-install-duration": ("install", "ms"),
    "3-cold-start": ("first", "ms"),
    "4-warm-start": ("warm", "ms"),
    "5-first-chat": ("chat", "ms"),
    "6-uninstall-residue": ("uninstall", "处"),
}
PERF_METRIC_FILE = re.compile(r"^perf-([0-9]-[a-z-]+)-(?:win|mac|linux)\.json$")

# Pre-rename names, still inside the artifact retention window. sessions.json
# held ③④⑤ together, so it carries no single metric key.
LEGACY_METRIC_FILES = {
    "size.json": ("size", "MB"),
    "install.json": ("install", "ms"),
    "sessions.json": (None, "ms"),
    "uninstall.json": ("uninstall", "处"),
}

# Legacy fallbacks shared by ③④⑤; a new file for any of them retires sessions.json.
LEGACY_SESSIONS_METRICS = frozenset({"first", "warm", "chat"})


def _metric_file(base: str) -> tuple[str | None, str, bool] | None:
    """(metric key or None, raw unit, is_new_name) for a perf file name, else None.

    Helper files (perf-history-*, perf-capability-*, perf-6-residue-scan-targets-*)
    are not one of the six metrics and are never read as rows.
    """
    match = PERF_METRIC_FILE.match(base)
    if match:
        spec = PERF_METRIC_IDS.get(match.group(1))
        return (spec[0], spec[1], True) if spec else None
    spec = LEGACY_METRIC_FILES.get(base)
    return (spec[0], spec[1], False) if spec else None


def _infer_metric(file_name: str, row: dict) -> str:
    kind = str(row.get("metric") or row.get("sessionKind") or "").strip().lower()
    if kind in ("size", "install", "first", "warm", "chat", "uninstall"):
        if kind in ("first", "warm") and str(row.get("component") or "").lower() in CHAT_COMPONENTS:
            return "chat"
        return kind
    if file_name == "size.json":
        return "size"
    if file_name == "install.json":
        return "install"
    if file_name == "uninstall.json":
        return "uninstall"
    if str(row.get("component") or "").lower() in CHAT_COMPONENTS:
        return "chat"
    return "first"


def _infer_raw_unit(file_name: str, doc_kind: str | None) -> str | None:
    """Physical unit of raw durationMs/budget values as written by the CI producer.

    Returns one of 'ms' / 'MB' / '处' / None. Downstream UI decides its own display unit
    (install 卡=秒 / first,warm,chat 卡=毫秒 / size 卡=MB / uninstall 卡=处); consumers that
    prefer producer truth over UI contract (e.g. the dashboard's perfStoredToDisplay)
    can fall back to this field when present.
    """
    base = file_name.lower()
    kind = (doc_kind or "").strip().lower()
    if base == "uninstall.json" or kind == "uninstall":
        return "处"
    if base == "size.json" or kind == "size":
        return "MB"
    if base == "install.json" or kind == "install":
        return "ms"
    if base == "sessions.json":
        return "ms"
    return None


def _extract_rows(file_name: str, doc, metric: str | None = None, raw_unit: str | None = None) -> tuple[str | None, list[dict]]:
    machine = None
    raw_rows = []
    top_kind = None
    if isinstance(doc, dict):
        top_kind = doc.get("kind") or None
        machine = doc.get("machine") or doc.get("platform")
        for key in ("rows", "components", "results", "items"):
            if isinstance(doc.get(key), list):
                raw_rows.extend(doc[key])
        if isinstance(doc.get("sessions"), list):
            for sess in doc["sessions"]:
                if isinstance(sess, dict):
                    machine = machine or sess.get("machine")
                    sk = sess.get("sessionKind") or sess.get("kind")
                    for key in ("rows", "components", "results"):
                        if isinstance(sess.get(key), list):
                            for item in sess[key]:
                                if isinstance(item, dict):
                                    raw_rows.append({"sessionKind": sk, **item})
    elif isinstance(doc, list):
        raw_rows = doc
    if raw_unit is None:
        raw_unit = _infer_raw_unit(file_name, top_kind)
    rows = []
    for item in raw_rows:
        if not isinstance(item, dict) or not item.get("component"):
            continue
        val = item.get("durationMs")
        if val is None and "value" in item:
            val = item.get("value")
        # Never fabricate 0 for missing / unmeasured rows.
        num_val = float(val) if isinstance(val, (int, float)) and not isinstance(val, bool) else None
        budget = item.get("budget")
        num_budget = float(budget) if isinstance(budget, (int, float)) and not isinstance(budget, bool) else None
        verdict = str(item.get("verdict") or ("skipped" if num_val is None else "ok")).strip().lower()
        note = str(item.get("note") or item.get("missing") or "").strip()[:240]
        # A file named by metric is that metric; rows keep their own sessionKind.
        row_metric = metric or _infer_metric(file_name, item)
        rows.append({
            "component": str(item["component"])[:120],
            "metric": row_metric,
            "sessionKind": str(item.get("sessionKind") or row_metric)[:32],
            "durationMs": num_val,
            "budget": num_budget,
            "verdict": verdict,
            "note": note,
            "raw_unit": raw_unit,       # producer truth for downstream unit display
        })
    return (str(machine) if machine else None), rows


def parse_perf_zip(zf: zipfile.ZipFile, names: list[str]) -> dict | None:
    """Extract normalized 6-metric performance rows from a perf-metrics artifact ZIP."""
    machine = None
    rows: list[dict] = []
    files = []
    for entry in names:
        base = entry.rsplit("/", 1)[-1].lower()
        spec = _metric_file(base)
        if spec:
            files.append((entry, base, spec[0], spec[1], spec[2]))
    new_metrics = {metric for _entry, _base, metric, _unit, is_new in files if is_new and metric}

    def keep(file) -> bool:
        _entry, _base, metric, _unit, is_new = file
        if is_new:
            return True
        if metric is None:      # legacy sessions.json carried ③④⑤ together
            return not (new_metrics & LEGACY_SESSIONS_METRICS)
        return metric not in new_metrics

    # New names win: a legacy file is only read when its metric has no new file.
    for entry, base, metric, raw_unit, _is_new in filter(keep, files):
        try:
            doc = json.loads(zf.read(entry))
        except (ValueError, KeyError, zipfile.BadZipFile):
            continue
        found_machine, found_rows = _extract_rows(base, doc, metric, raw_unit)
        if found_machine and not machine:
            machine = found_machine
        rows.extend(found_rows)
    if not rows:
        return None
    return {"machine": machine or "default", "rows": rows}


def parse_perf_blob(blob: bytes) -> dict | None:
    """parse_perf_zip on raw artifact bytes; None when the bytes are not a readable zip."""
    try:
        with zipfile.ZipFile(io.BytesIO(blob)) as zf:
            return parse_perf_zip(zf, zf.namelist())
    except (zipfile.BadZipFile, OSError):
        return None


def project_perf(runs: list[dict], limit: int = 30) -> dict | None:
    """Collect per-run performance snapshots for the dashboard Performance tab."""
    out = []
    for run in runs:
        gate = "release" if run.get("channel") == "release" else "nightly"
        for art in run.get("tests") or []:
            perf = art.get("perf")
            if not isinstance(perf, dict) or not perf.get("rows"):
                continue
            out.append({
                "run_id": run.get("id"),
                "attempt": run.get("attempt", 1),
                "branch": run.get("branch"),
                "created_at": run.get("created_at"),
                "url": art.get("url") or run.get("url"),
                "artifact": art.get("name") or "perf-metrics",
                "machine": perf.get("machine") or "default",
                "gate": gate,
                "rows": perf["rows"],
            })
    if not out:
        return None
    out.sort(key=lambda r: (str(r.get("created_at") or ""), int(r.get("run_id") or 0)))
    return {"runs": out[-limit:]}

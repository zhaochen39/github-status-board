"""Parse desktop performance 6-metric artifacts (size / install / sessions / uninstall JSON)."""
from __future__ import annotations

import io
import json
import re
import zipfile

# CI names desktop perf artifacts perf-metrics or perf-metrics-<platform>-<sha>.
# perf-smoke-shell-log-* is a log bundle, not metrics.
PERF_ARTIFACT_NAME = re.compile(r"^perf-metrics(?:-|$)", re.I)

# Bumped when the reader learns new artifact files. It is part of the cache
# identity of perf artifacts only, so a new reader reads them again while the
# large test-report artifacts keep keying off the report parser version.
PERF_PARSER_VERSION = 2


def is_perf_artifact(name) -> bool:
    return bool(PERF_ARTIFACT_NAME.match(str(name or "")))


# Before PR #2351 every metric was stored under one of these four names. The
# PR gives each metric its own platform-qualified file name. Readers accept both
# layouts so artifacts collected before the rename remain usable.
LEGACY_PERF_FILES = frozenset({"size.json", "install.json", "sessions.json", "uninstall.json"})
# Kept as a public compatibility alias for callers that only need the legacy
# contract's fixed names. Preserve the historical order for callers that
# iterate over this tuple.
PERF_FILES = ("size.json", "install.json", "sessions.json", "uninstall.json")
NEW_PERF_FILE = re.compile(
    r"^perf-(?P<metric>1-installer-size|2-install-duration|3-cold-start|"
    r"4-warm-start|5-first-chat|6-uninstall-residue)-(?P<platform>win|mac|linux)\.json$",
    re.I,
)
NEW_METRIC_NAMES = {
    "1-installer-size": "size",
    "2-install-duration": "install",
    "3-cold-start": "first",
    "4-warm-start": "warm",
    "5-first-chat": "chat",
    "6-uninstall-residue": "uninstall",
}
CHAT_COMPONENTS = frozenset({
    "run-enqueue", "run-schedule", "agent-build", "skills-list",
    "skills-import", "model-dispatch", "first-byte", "recording-done",
    "first-chat-e2e",      # 首对话窗口总时长：归入⑤chat，避免落在③/④
})

# Physical units written by CI into durationMs / budget fields per file contract.
# size.json installer MB values are stuffed into durationMs (contract debt);
# everything else is genuine milliseconds.
_KIND_UNIT_OVERRIDE = {
    "uninstall": "处",
    "size": "MB",
    "install": "ms",        # installer.durationMs 是毫秒；UI 卡 unit='s' 会除 1000
}


def _file_metric(file_name: str) -> str | None:
    base = file_name.rsplit("/", 1)[-1].lower()
    if base == "size.json":
        return "size"
    if base == "install.json":
        return "install"
    if base == "uninstall.json":
        return "uninstall"
    match = NEW_PERF_FILE.fullmatch(base)
    return NEW_METRIC_NAMES.get(match.group("metric")) if match else None


def _infer_metric(file_name: str, row: dict) -> str:
    # New files are authoritative. In particular, the ⑤ file contains the
    # first-chat window row whose legacy sessionKind is still "first".
    file_metric = _file_metric(file_name)
    if file_metric:
        return file_metric
    kind = str(row.get("metric") or row.get("sessionKind") or "").strip().lower()
    if kind in ("size", "install", "first", "warm", "chat", "uninstall"):
        if kind in ("first", "warm") and str(row.get("component") or "").lower() in CHAT_COMPONENTS:
            return "chat"
        return kind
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
    file_metric = _file_metric(base)
    if file_metric == "uninstall" or base == "uninstall.json" or kind == "uninstall":
        return "处"
    if file_metric == "size" or base == "size.json" or kind == "size":
        return "MB"
    if file_metric == "install" or base == "install.json" or kind == "install":
        return "ms"
    if base == "sessions.json" or file_metric in ("first", "warm", "chat"):
        return "ms"
    return None


def _is_perf_file(file_name: str) -> bool:
    base = file_name.rsplit("/", 1)[-1].lower()
    return base in LEGACY_PERF_FILES or NEW_PERF_FILE.fullmatch(base) is not None


def _extract_rows(file_name: str, doc) -> tuple[str | None, list[dict]]:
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
        rows.append({
            "component": str(item["component"])[:120],
            "metric": _infer_metric(file_name, item),
            "sessionKind": str(item.get("sessionKind") or _infer_metric(file_name, item))[:32],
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
    metadata = {}
    for entry in names:
        base = entry.rsplit("/", 1)[-1].lower()
        if not _is_perf_file(base):
            continue
        try:
            doc = json.loads(zf.read(entry))
        except (ValueError, KeyError, zipfile.BadZipFile):
            continue
        found_machine, found_rows = _extract_rows(base, doc)
        if found_machine and not machine:
            machine = found_machine
        rows.extend(found_rows)
        # Keep document-level verdict and first-chat ledger fields available to
        # renderers that explain a red smoke run. Scalar fields are copied once
        # because all metric files share the same run metadata.
        if isinstance(doc, dict):
            for key in ("generatedAt", "exitCode", "firstChat", "accounting", "toleranceRatio", "budgetSource", "mode", "log"):
                if key in doc and key not in metadata:
                    metadata[key] = doc[key]
    if not rows:
        return None
    return {"machine": machine or "default", "rows": rows, **metadata}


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

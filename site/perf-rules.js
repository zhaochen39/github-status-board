/* Shared perf-card rules (browser via index.html; Node via require). */
'use strict';

function perfRowRank(row) {
  if (!row) return -1;
  const verdict = String(row.verdict || '').toLowerCase();
  if (row.durationMs != null && Number.isFinite(Number(row.durationMs))) return 4;
  // Uninstall gates write durationMs:null with ok/hang — still a real judgment.
  if (verdict === 'ok' || verdict === 'hang' || verdict === 'regression') return 3;
  if (verdict && verdict !== 'skipped' && verdict !== 'none') return 2;
  if (verdict === 'skipped' || verdict === 'none') return 0;
  return 1;
}

/** Prefer a measured / judged row over a later skipped warm-session placeholder. */
function preferPerfDayRow(existing, candidate) {
  if (!existing) return candidate;
  if (!candidate) return existing;
  return perfRowRank(candidate) > perfRowRank(existing) ? candidate : existing;
}

/**
 * Convert a stored CI value into the board display unit.
 *
 * Install rows keep durationMs/budget in milliseconds; PERF_METRICS unit is seconds.
 * perf-1-installer-size-*.json installer MB values are stuffed into durationMs (contract debt); the board
 * exposes that producer truth via row.raw_unit so this function prefers it when available.
 *
 * rawUnit (optional, from row.raw_unit): physical unit as written by the CI producer
 *   ('ms' | 'MB' | '处'). When present we trust it and only convert if display unit differs.
 * When absent we fall back to the legacy PERF_METRICS.contract: divide by 1000 only
 * for unit==='s' (install card).
 */
function perfStoredToDisplay(v, unit, rawUnit) {
  if (v == null || !Number.isFinite(Number(v))) return null;
  const num = Number(v);
  if (rawUnit) {
    if (rawUnit === unit) return num;
    if (rawUnit === 'ms' && unit === 's') return num / 1000;
    // Producer truth says something we don't expect — fall through to contract below.
  }
  // Legacy contract: only install card divides ms → s.
  if (unit === 's') return num / 1000;
  return num;
}

function perfFmtNumber(v, unit, rawUnit) {
  const num = perfStoredToDisplay(v, unit, rawUnit);
  if (num == null) return null;
  const txt = Math.abs(num) >= 1000 && unit === 'ms'
    ? Number(num).toLocaleString('zh-CN', { maximumFractionDigits: 0 })
    : Number(num.toFixed(unit === 's' ? 1 : 1)).toString();
  return `${txt} ${unit}`;
}

/** Human label for skipped / feature-off rows (never treat as 未测量). */
function perfSkipLabel(row) {
  if (!row) return null;
  const verdict = String(row.verdict || '').toLowerCase();
  if (verdict !== 'skipped' && verdict !== 'none') return null;
  const note = String(row.note || '');
  if (/feature\s*off|功能关闭/i.test(note)) return '跳过（功能关闭）';
  if (/no chat|本会话无对话|pure launch/i.test(note)) return '跳过（本会话无对话）';
  if (verdict === 'skipped') return '跳过';
  return null;
}

/**
 * Display a perf row. Uninstall CI writes durationMs:null with verdict ok (=0 residue)
 * or hang (=residue found); never show 未测量 for those judged rows.
 * Skipped / feature-off rows show an explicit skip reason, not 未测量.
 */
function perfFmtRow(row, unit) {
  if (!row) return '未测量';
  const numbered = perfFmtNumber(row.durationMs, unit, row.raw_unit);
  if (numbered != null) return numbered;
  const skip = perfSkipLabel(row);
  if (skip) return skip;
  const verdict = String(row.verdict || '').toLowerCase();
  const uninstall = unit === '处' || String(row.metric || row.sessionKind || '').toLowerCase() === 'uninstall';
  if (uninstall) {
    if (verdict === 'ok') return '0 处';
    if (verdict === 'hang' || verdict === 'regression') return '有残留';
  }
  if (verdict === 'hang') return 'HANG';
  return '未测量';
}

const api = { perfRowRank, preferPerfDayRow, perfStoredToDisplay, perfFmtNumber, perfSkipLabel, perfFmtRow };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else if (typeof globalThis !== 'undefined') globalThis.PerfRules = api;

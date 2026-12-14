/* GitHub 状态看板 — 单页渲染逻辑（无构建、无依赖）。
 * 数据来自同站点静态 snapshot.json；每个区块独立渲染，区块级错误只影响自己的卡片。 */
(() => {
  'use strict';

  // ------------------------------------------------------------ utilities
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-CN'));
  const pct = (v) => (v == null ? '—' : `${Number(v).toFixed(1)}%`);
  const dur = (s) => {
    if (s == null) return '—';
    s = Math.round(s);
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
    return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  };
  const hours = (h) => (h == null ? '—' : h * 60 < 1 ? '<1 分钟' : h < 1 ? `${Math.round(h * 60)} 分钟` : h < 48 ? `${h.toFixed(1)} 小时` : `${(h / 24).toFixed(1)} 天`);
  const codeify = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
  // Memory-only parts of the snapshot come back from the disk cache as {redacted:true} after a restart.
  const live = (v) => (v && typeof v === 'object' && v.redacted ? null : v);
  const pending = (v) => !!(v && typeof v === 'object' && v.redacted);
  const memoryOnlyNote = (what) => `<div class="muted">${badge('内存态', 'info')} ${esc(what)}只保留在进程内存、不写入磁盘缓存；服务刚重启，等待本轮采集（约 15 秒）后显示。</div>`;
  const ago = (iso) => {
    if (!iso) return '—';
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
    if (diff < 86400 * 60) return `${Math.floor(diff / 86400)} 天前`;
    return `${Math.floor(diff / 86400 / 30)} 个月前`;
  };
  const date = (iso) => (iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false }) : '—');
  const shortDate = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const shortDateTime = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return `${shortDate(iso)} ${[d.getHours(), d.getMinutes(), d.getSeconds()].map((value) => String(value).padStart(2, '0')).join(':')}`;
  };
  const days = (d) => (d == null ? '—' : d < 1 ? '<1 天' : `${Math.round(d)} 天`);
  const tip = (text) => ` data-tip="${esc(text)}"`;
  const link = (href, text, extra = '') => `<a href="${esc(/^https:\/\//.test(href || "") ? href : "#")}" target="_blank" rel="noopener"${extra}>${text}</a>`;
  const LAYER_COLOR = { unit: 'var(--s1)', e2e: 'var(--s2)', st: 'var(--s3)', 'ci-self': 'var(--s4)', tooling: 'var(--s5)', other: 'var(--muted)' };
  const LAYER_NAME = { unit: '单元 (unit)', e2e: '端到端 (e2e)', st: '系统/冒烟 (st)', 'ci-self': 'CI 自检', tooling: '脚本工具', other: '其他' };
  const CONCLUSION_TONE = { success: 'good', failure: 'bad', timed_out: 'bad', cancelled: '', skipped: '', in_progress: 'warn', queued: 'warn', pending: 'warn', neutral: '', action_required: 'warn', startup_failure: 'bad', error: 'bad', expected: 'warn' };
  const CONCLUSION_NAME = { success: '成功', failure: '失败', timed_out: '超时', cancelled: '取消', skipped: '跳过', in_progress: '运行中', queued: '排队', pending: '等待', neutral: '中性', action_required: '需处理', startup_failure: '启动失败', error: '错误', expected: '等待' };

  const VIEW_KEY = 'gsb.list.view', LINE_KEY = 'gsb.line', COV_SORT_KEY = 'gsb.coverage.sort';
  const loadViews = () => { try { return { issues: 'table', prs: 'table', ...JSON.parse(localStorage.getItem(VIEW_KEY) || '{}') }; } catch (e) { return { issues: 'table', prs: 'table' }; } };
  const loadLine = () => { try { return localStorage.getItem(LINE_KEY); } catch (e) { return null; } };
  const loadCovSort = () => { try { return localStorage.getItem(COV_SORT_KEY) === 'lines' ? 'lines' : 'name'; } catch (e) { return 'name'; } };
  const STATE = { snap: null, status: null, tab: 'overview', views: loadViews(), line: loadLine(), covOpen: new Set(), covSort: loadCovSort(), sort: {}, filters: { issueQ: '', issuePriority: '', issueArea: '', issueSource: '', issueChannel: '', issueType: '', issueLabel: '', issueAssignee: '', runBranch: '' }, ageFilter: { issues: null, prs: null }, coverageWeekOffset: 0, e2e: null, e2eSteps: {}, e2eFilter: { status: '', q: '' }, e2eLoading: new Set(), e2eErrors: new Set(), e2eCollapsed: new Set(), e2eGateView: { tier: '', suite: 'ALL', status: '', q: '', caseRaw: '', metric: 'score', range: 7 }, nightlyView: { range: 14, day: '', runId: '', tileId: '', metric: '' }, nightlyRunJobs: {}, nightlyRunLoading: new Set(), perfView: { machine: '', gate: 'all', range: 14, day: '', metric: 'chat', comp: '', demo: true }, hyperbotView: { suite: 'ALL', filter: 'all', q: '', caseRaw: '', demo: true }, summaryView: { tab: '', case: '', metric: 'score', status: '', q: '' }, uiE2eView: { branches: [], range: 14, runId: '', filter: 'all', category: '', q: '' }, pollTimer: null };
  const returnParams = new URLSearchParams(location.search);
  const returnFocus = { line: returnParams.get('returnLine'), caseName: returnParams.get('returnCase'), pending: !!returnParams.get('returnCase'),
    e2eKey: returnParams.get('returnE2E'), e2ePending: !!returnParams.get('returnE2E') };

  // ------------------------------------------------------------ components
  const badge = (text, tone = '', extra = '') => `<span class="badge ${tone}"${extra}>${esc(text)}</span>`;
  const conclusionBadge = (c) => badge(CONCLUSION_NAME[c] || c || '未知', CONCLUSION_TONE[c] ?? '');
  const tiles = (items) => `<div class="tiles">${items.map((t) => {
    const inner = `<div class="label"><span>${esc(t.label)}</span>${t.tag ? `<span>${t.tag}</span>` : ''}</div>
      <div class="value">${t.value}${t.unit ? `<small>${esc(t.unit)}</small>` : ''}</div>${t.sub ? `<div class="foot">${t.sub}</div>` : ''}`;
    return `<div class="tile ${t.tone || ''}">${t.href ? `<a href="${esc(t.href)}">${inner}</a>` : inner}</div>`;
  }).join('')}</div>`;
  const card = (title, body, opts = {}) => `<div class="card ${opts.span2 ? 'span2' : ''}"><h3>${esc(title)}${opts.sub ? `<span class="sub">${opts.sub}</span>` : ''}</h3>${body}</div>`;
  const empty = (text) => `<div class="empty">${esc(text)}</div>`;
  const kv = (pairs) => `<dl class="kv">${pairs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
  const sectionHead = (title, sub = '') => `<div class="section-head"><h2>${esc(title)}</h2><span class="sub">${sub}</span></div>`;

  /** Horizontal magnitude bars: one hue (sequential job), value text in ink. */
  const bars = (items, opts = {}) => {
    if (!items.length) return empty(opts.emptyText || '暂无数据');
    const max = opts.max ?? Math.max(...items.map((i) => i.value || 0), 1);
    return `<div class="bars">${items.map((i) => {
      const segs = i.segments
        ? i.segments.map((s) => `<span class="fill" style="width:${(s.value / max) * 100}%;background:${s.color}"${tip(`${s.name}: ${s.value}`)}></span>`).join('')
        : `<span class="fill" style="width:${((i.value || 0) / max) * 100}%;${i.color ? `background:${i.color}` : ''}"></span>`;
      return `<span class="lbl" title="${esc(i.label)}">${i.labelHtml || esc(i.label)}</span><span class="track">${segs}</span><span class="val">${i.valueText ?? n(i.value)}</span>`;
    }).join('')}</div>`;
  };
  const legend = (items) => `<div class="legend">${items.map((i) => `<span><i style="background:${i.color}"></i>${esc(i.name)}${i.value != null ? ` ${n(i.value)}` : ''}</span>`).join('')}</div>`;
  const stack = (segments) => {
    const total = segments.reduce((a, s) => a + (s.value || 0), 0) || 1;
    return `<div class="stack">${segments.filter((s) => s.value).map((s) => `<span style="width:${(s.value / total) * 100}%;background:${s.color}"${tip(`${s.name}: ${s.value} (${((s.value / total) * 100).toFixed(1)}%)`)}></span>`).join('')}</div>`;
  };
  const ratioBar = (v, tone = '') => `<span class="ratio ${tone}"><span style="width:${Math.max(0, Math.min(100, v || 0))}%"></span></span>`;
  const dayDate = (day) => new Date(`${day}T00:00:00Z`);
  const dayString = (value) => {
    const d = value instanceof Date ? value : dayDate(value);
    return d.toISOString().slice(0, 10);
  };
  const addDays = (day, count) => {
    const d = dayDate(day);
    d.setUTCDate(d.getUTCDate() + count);
    return dayString(d);
  };
  const weekStart = (day) => {
    const d = dayDate(day);
    const offset = (d.getUTCDay() + 6) % 7;
    return addDays(day, -offset);
  };
  const dayLabel = (day) => {
    const d = dayDate(day);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  };
  const historyRange = (historyDays, offset) => {
    const days = historyDays.filter(Boolean).sort();
    if (!days.length) return null;
    const latestDay = days[days.length - 1];
    const earliest = weekStart(days[0]);
    const firstHistoryWeek = addDays(weekStart(latestDay), -7);
    const maxOffset = dayDate(firstHistoryWeek) < dayDate(earliest)
      ? 0
      : Math.floor((dayDate(firstHistoryWeek) - dayDate(earliest)) / 604800000) + 1;
    const selectedOffset = Math.max(0, Math.min(offset, maxOffset));
    if (selectedOffset === 0) {
      return { start: addDays(latestDay, -6), end: latestDay, maxOffset, offset: selectedOffset, recent: true };
    }
    const start = addDays(firstHistoryWeek, -7 * (selectedOffset - 1));
    return { start, end: addDays(start, 6), maxOffset, offset: selectedOffset, recent: false };
  };
  const coverageRange = (languages) => {
    const days = Object.values(languages).flatMap((dataset) => (dataset.history || []).map((row) => row.day));
    const range = historyRange(days, STATE.coverageWeekOffset);
    if (range) STATE.coverageWeekOffset = range.offset;
    return range;
  };
  const coverageTrend = (history, selectedWeek) => {
    if (!selectedWeek) return '';
    const w = 800, h = 210, left = 58, right = 18, top = 12, bottom = 34;
    const plotW = w - left - right, plotH = h - top - bottom;
    const byDay = new Map(history.filter((row) => row.day).map((row) => [row.day, row]));
    const slots = Array.from({ length: 7 }, (_, index) => {
      const day = addDays(selectedWeek, index);
      return { day, row: byDay.get(day) || null };
    });
    const values = slots.filter((slot) => slot.row?.totals?.lines?.percentage != null)
      .map((slot) => Number(slot.row.totals.lines.percentage));
    if (!values.length) {
      return `<div class="coverage-week-empty">${slots.map((slot) => `<span>${dayLabel(slot.day)}</span>`).join('')}<strong>该周没有完整覆盖率结果</strong></div>`;
    }
    const rawMin = Math.min(...values), rawMax = Math.max(...values);
    const margin = Math.max((rawMax - rawMin) * 0.18, 0.5);
    const paddedMin = Math.max(0, rawMin - margin), paddedMax = Math.min(100, rawMax + margin);
    const roughStep = Math.max((paddedMax - paddedMin) / 4, 0.1);
    const magnitude = 10 ** Math.floor(Math.log10(roughStep));
    const fraction = roughStep / magnitude;
    const tickStep = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * magnitude;
    const yMin = Math.max(0, Math.floor(paddedMin / tickStep) * tickStep);
    const yMax = Math.min(100, Math.ceil(paddedMax / tickStep) * tickStep);
    const yRange = yMax - yMin || 1;
    const pts = slots.map((slot, index) => {
      if (!slot.row) return null;
      const value = Number(slot.row.totals.lines.percentage);
      return {
        x: left + (index * plotW) / 6,
        y: top + ((yMax - value) / yRange) * plotH,
        value,
        row: slot.row,
        day: slot.day,
      };
    });
    const segments = [];
    for (const point of pts) {
      if (!point) {
        if (segments.length && segments[segments.length - 1].length) segments.push([]);
        continue;
      }
      if (!segments.length) segments.push([]);
      segments[segments.length - 1].push(point);
    }
    const populated = segments.filter((segment) => segment.length);
    const paths = populated.map((segment) => segment.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' '));
    const baseY = top + plotH;
    const areas = populated.filter((segment) => segment.length > 1).map((segment) => {
      const path = segment.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
      return `${path} L${segment[segment.length - 1].x.toFixed(1)},${baseY} L${segment[0].x.toFixed(1)},${baseY} Z`;
    });
    const ticks = Array.from({ length: Math.round((yMax - yMin) / tickStep) + 1 }, (_, index) => yMin + tickStep * index);
    const yAxis = ticks.map((value) => {
      const y = top + ((yMax - value) / yRange) * plotH;
      const label = tickStep < 1 ? value.toFixed(1) : value.toFixed(0);
      return `<line class="coverage-grid" x1="${left}" y1="${y.toFixed(1)}" x2="${w - right}" y2="${y.toFixed(1)}"></line><text class="coverage-y-label" x="${left - 9}" y="${(y + 4).toFixed(1)}" text-anchor="end">${label}%</text>`;
    }).join('');
    const xAxis = slots.map((slot, index) => {
      const x = left + (index * plotW) / 6;
      const anchor = index === 0 ? 'start' : index === 6 ? 'end' : 'middle';
      return `<text class="coverage-x-label" x="${x.toFixed(1)}" y="${h - 8}" text-anchor="${anchor}">${dayLabel(slot.day)}</text>`;
    }).join('');
    const dots = pts.filter(Boolean).map((point) => {
      const label = `${date(point.row.created_at)} · ${pct(point.value)}\n${point.row.kind === 'nightly' ? 'nightly' : '完整门禁'} · ${(point.row.sha || '').slice(0, 12)}\n${point.row.artifact || ''}`;
      return `<circle class="coverage-dot" cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="4"></circle><circle class="coverage-hit" cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="11"${tip(label)}></circle>`;
    }).join('');
    return `<svg class="coverage-trend" viewBox="0 0 ${w} ${h}" role="img" aria-label="完整行覆盖率历史趋势">${yAxis}<line class="coverage-axis" x1="${left}" y1="${top}" x2="${left}" y2="${baseY}"></line><line class="coverage-axis" x1="${left}" y1="${baseY}" x2="${w - right}" y2="${baseY}"></line>${areas.map((area) => `<path class="coverage-area" d="${area}"></path>`).join('')}${paths.map((path) => `<path class="coverage-line" d="${path}"></path>`).join('')}${dots}${xAxis}</svg>`;
  };
  // CI history lanes: one row per trigger lane, one column per day on a shared axis.
  // The collector buckets days and orders runs, so a column simply stacks them top-down.
  const LANE_SOURCE = { pr: 'CI · pull_request', main: 'CI · 默认分支 push / 手动', merge_queue: 'merge_group · 合并队列', daily: 'Nightly · 定时 / 手动', release: 'Release · 版本运行' };
  const laneSource = (L, key) => (key === 'main' && L.branch ? `CI · ${L.branch} push / 手动` : LANE_SOURCE[key] || '');
  const LANE_OUTCOMES = [['success', '成功'], ['failure', '失败/超时'], ['cancelled', '取消'], ['running', '运行中'], ['other', '其他（待批准等）']];
  const LANE_EVENT = { schedule: 'schedule · 定时', workflow_dispatch: 'workflow_dispatch · 手动' };
  const LANE_STACK = 10; // runs visible per day before that column scrolls
  const laneDay = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${m}/${d}`; };
  // Run time short enough to print inside a day cell: 45s, 18m, 1h05.
  const laneTime = (s) => (s == null ? '' : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`);
  const laneRun = (lane, day, r, zone) => {
    const pr = r.pr ? ` · PR #${r.pr}${r.pr_linked ? '' : '（按分支推断）'}` : '';
    const text = [
      `${r.workflow} · ${LANE_EVENT[r.event] || r.event || '未知事件'}${pr}`,
      `${CONCLUSION_NAME[r.conclusion] || CONCLUSION_NAME[r.status] || r.conclusion || r.status || '未知'}${r.duration_s != null ? ` · 耗时 ${dur(r.duration_s)}` : ''}${r.attempt > 1 ? ` · 第 ${r.attempt} 次尝试` : ''}`,
      `${laneDay(day)} ${r.time}（${zone}）`,
      `${lane === 'release' ? '标签' : '分支'} ${r.branch || '—'}${r.sha ? ` · ${r.sha}` : ''}`,
      r.title,
    ].filter(Boolean).join('\n');
    const href = /^https:\/\//.test(r.url || '') ? r.url : '#';
    return `<a class="ci-run ${esc(r.outcome)}" href="${esc(href)}" target="_blank" rel="noopener" aria-label="${esc(text)}"${tip(text)}>${esc(laneTime(r.duration_s))}</a>`;
  };
  const ciLanes = (L, { notes: withNotes = true } = {}) => {
    if (!L) return empty('分层历史会在下一次采集后出现');
    const zone = L.zone || 'UTC+8';
    const uncollected = (day) => L.collected_since && day < L.collected_since;
    const outcomes = (runs) => LANE_OUTCOMES.map(([key, name]) => [name, runs.filter((r) => r.outcome === key).length]).filter(([, count]) => count).map(([name, count]) => `${name} ${count}`).join(' · ');
    const rows = Object.keys(LANE_SOURCE).map((key) => L.lanes.find((lane) => lane.key === key)).filter(Boolean).map((lane) => {
      const s = lane.summary;
      const counts = [['成功', s.success], ['失败', s.failure], ['取消', s.cancelled], ['运行中', s.running], ...(s.other ? [['其他', s.other]] : [])];
      const head = `<div class="ci-lane-head" role="rowheader"><b>${esc(lane.label).replace(/\//g, '/<wbr>')}</b><span class="ci-lane-src">${esc(laneSource(L, lane.key))}</span>`
        + `<span class="ci-lane-rate">成功率 ${pct(s.success_rate)}</span>`
        + (s.median_duration_s != null ? `<span class="ci-lane-time">中位耗时 ${dur(s.median_duration_s)}</span>` : '')
        + `<span class="ci-lane-sum">${s.total ? counts.map(([name, count]) => `<span>${name} ${count}</span>`).join(' · ') : '窗口内没有 run'}</span></div>`;
      const days = lane.days.map((runs, i) => {
        const day = L.days[i];
        if (uncollected(day)) return `<div class="ci-lane-day uncollected" role="cell"${tip(`${laneDay(day)} 未采集`)}></div>`;
        const total = Array.isArray(lane.day_totals) && lane.day_totals[i] != null ? lane.day_totals[i] : runs.length;
        const more = total > LANE_STACK ? `<span class="ci-day-more">${total}</span>` : '';
        const note = total ? tip(`${laneDay(day)} · ${lane.label} ${total} 次${total > runs.length ? `（展示 ${runs.length}）` : ''}\n${outcomes(runs)}`) : '';
        return `<div class="ci-lane-day${more ? ' dense' : ''}" role="cell"${note}><div class="ci-day-stack">${runs.map((r) => laneRun(lane.key, day, r, zone)).join('')}</div>${more}</div>`;
      }).join('');
      return `<div class="ci-lane-row" role="row" data-lane="${esc(lane.key)}">${head}${days}</div>`;
    }).join('');
    const axis = L.days.map((day, i) => `<div class="ci-axis-day" role="columnheader">${i === 0 || day.endsWith('-01') ? laneDay(day) : Number(day.slice(8))}</div>`).join('');
    const notes = [
      '成功率 = 成功 ÷（成功 + 失败/超时），取消、运行中与其他不计入；重跑按最后一次尝试着色，仍放在 run 创建的那天。',
      '耗时为最后一次尝试从开始到结束的时间；中位耗时只统计成功与失败的运行，运行中的没有耗时。',
      '按 run ID 展示 PR、分支门禁、合并队列、Daily、版本五层；merge_group 优先归入合并队列。',
      L.collected_since ? `${laneDay(L.collected_since)} 之前的日期尚未采集（斜纹），不代表没有运行。` : '',
    ].filter(Boolean);
    const legendItems = LANE_OUTCOMES.map(([key, name]) => `<span><i class="ci-run ${key}"></i>${esc(name)}</span>`).join('') + (L.collected_since ? '<span><i class="ci-lane-day uncollected"></i>未采集</span>' : '');
    return `<div class="ci-lanes-scroll"><div class="ci-lanes" role="table" aria-label="CI 分层历史" style="--days:${L.days.length}">${rows}<div class="ci-lane-row ci-axis" role="row"><div class="ci-lane-head" role="rowheader"></div>${axis}</div></div></div>`
      + `<div class="legend ci-legend">${legendItems}</div>${withNotes ? `<ul class="notes ci-lane-notes">${notes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
  };
  // Narrow screens scroll the day axis. Stay on the newest day unless the reader scrolled away.
  const pinLanes = (keep = {}) => document.querySelectorAll('.ci-lanes-scroll').forEach((el) => {
    if (!el.clientWidth) return;
    const saved = keep[el.closest('.tab')?.id];
    if (saved != null) { el.scrollLeft = saved; el.dataset.away = '1'; } else if (!el.dataset.away) el.scrollLeft = el.scrollWidth;
  });
  // Charts the reader scrolled away from the newest day, by tab, so a refresh keeps their place.
  const lanePositions = () => Object.fromEntries([...document.querySelectorAll('.ci-lanes-scroll')].filter((el) => el.dataset.away).map((el) => [el.closest('.tab')?.id, el.scrollLeft]));
  // The Issue / PR list in board form renders through board.js into the page's mount point.
  const mountBoard = () => {
    const scope = { issues: 'issue', prs: 'pr' }[STATE.tab];
    if (scope && STATE.views[STATE.tab] === 'board') { try { window.GSBBoard?.mount(scope); } catch (err) { console.error(err); } }
  };
  // Branch lines: CI, E2E and Coverage show one long-lived branch at a time. PR runs
  // belong to the branch they target; sections hold the default line.
  const visibleLines = (snap) => (snap?.lines || []).filter((line) => {
    if (line.always_visible) return true;
    const ci = (line.default ? snap.sections : snap.line_sections?.[line.key])?.ci?.data;
    return ci?.lanes?.lanes?.some((lane) => Object.hasOwn(LANE_SOURCE, lane.key) && lane.days.some((day) => day.length));
  });
  const currentLine = (snap) => { const lines = visibleLines(snap); return lines.find((l) => l.key === STATE.line) || lines[0] || { key: '', ref: snap?.repository?.default_branch, default: true }; };
  const lineSection = (snap, name) => { const line = currentLine(snap); return line.default ? snap.sections[name] : snap.line_sections?.[line.key]?.[name]; };
  const lineBar = (snap) => {
    const lines = visibleLines(snap), line = currentLine(snap);
    if (!lines.length) return '';
    return `<div class="line-bar"><div class="seg line-switch" role="group" aria-label="分支线"><span class="seg-label">分支线</span>${lines.map((l) => `<button type="button" class="${l.key === line.key ? 'on' : ''}" data-line="${esc(l.key)}" aria-pressed="${l.key === line.key}">${esc(l.ref)}</button>`).join('')}</div>`
      + `<span class="muted">当前 <code>${esc(line.ref)}</code>：按运行分支及 PR 目标分支归类，按 PR、分支门禁、合并队列、Daily 与版本展示；各分支线的数据互不混合。</span></div>`;
  };
  // The word for a line's own branch runs: 主干 on the default branch, the full branch name elsewhere.
  const trunkName = (line) => (line.default ? '主干' : ` ${line.ref} 分支`);
  const labelChips = (labels) => labels.map((l) => `<span class="label-chip"><span class="sw" style="background:#${esc(l.color || '999')}"></span>${esc(l.name)}</span>`).join('');

  /** Sortable table. cols: [{key,label,num,render,sort}] ; rows: objects. Sorting is client-side by id. */
  const table = (id, cols, rows, opts = {}) => {
    const sort = STATE.sort[id] || opts.defaultSort || null;
    let data = rows.slice();
    if (sort) {
      const col = cols.find((c) => c.key === sort.key);
      const getter = col?.sort || ((r) => r[sort.key]);
      data.sort((a, b) => {
        const va = getter(a), vb = getter(b);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (va > vb ? 1 : va < vb ? -1 : 0) * (sort.dir === 'desc' ? -1 : 1);
      });
    }
    if (opts.limit) data = data.slice(0, opts.limit);
    if (!data.length) return empty(opts.emptyText || '暂无数据');
    const head = cols.map((c) => `<th class="${c.num ? 'num' : ''} ${c.sortable === false ? '' : 'sortable'}" data-table="${id}" data-key="${c.key}">${esc(c.label)}${sort && sort.key === c.key ? (sort.dir === 'desc' ? ' ▼' : ' ▲') : ''}</th>`).join('');
    const body = data.map((r) => `<tr>${cols.map((c) => `<td class="${c.num ? 'num' : ''}">${c.render ? c.render(r) : esc(r[c.key])}</td>`).join('')}</tr>`).join('');
    return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>${opts.limit && rows.length > opts.limit ? `<div class="muted" style="margin-top:6px">仅显示前 ${opts.limit} / ${rows.length} 条</div>` : ''}`;
  };

  const KIND_TEXT = { unauthorized: '未授权', forbidden: '权限不足', rate_limited: 'API 限流', not_found: '不存在或无权限', network: '网络错误', server: 'GitHub 服务端错误', internal: '看板内部错误', error: '错误' };
  const errorBanner = (err, what = '') => {
    if (!err) return '';
    const reset = err.reset_at ? `（重置于 ${date(new Date(err.reset_at * 1000).toISOString())}）` : '';
    const hint = err.hint ? `<div class="hint">${esc(err.hint).replace(/`([^`]+)`/g, '<code>$1</code>')}</div>` : '';
    return `<div class="banner error"><span class="icon">⛔</span><div><div class="title">${esc(what)}${KIND_TEXT[err.kind] || err.kind}${err.status ? ` · HTTP ${err.status}` : ''}${reset}</div><div>${esc(err.message)}</div>${hint}${err.trace ? `<details><summary>堆栈</summary><pre class="mono">${esc(err.trace)}</pre></details>` : ''}</div><div class="banner-actions"><button class="btn small" data-action="refresh">重试</button></div></div>`;
  };
  const notesList = (notes) => (notes && notes.length ? `<ul class="notes">${notes.map((x) => `<li><b>${esc(x.what || x.key)}</b>：${esc(x.message)}${x.hint ? ` <span class="muted">${esc(x.hint)}</span>` : ''}</li>`).join('')}</ul>` : '');
  const sectionState = (sec, name) => {
    if (!sec) return `<div class="banner warn"><span class="icon">⏳</span><div><div class="title">${esc(name)} 尚未采集</div><div>当前已发布快照没有这部分数据。</div></div></div>`;
    if (sec.status === 'error') return errorBanner(sec.error, `${name}：`);
    return notesList(sec.notes);
  };

  // ------------------------------------------------------------ renderers
  // Issue and PR lists switch between the table and the local board; the choice stays in this browser.
  const viewSwitch = (tab) => `<div class="seg view-switch" data-work-view="${tab}" role="group" aria-label="列表形式">${[['table', '表格'], ['board', '看板']].map(([v, l]) => `<button type="button" class="${STATE.views[tab] === v ? 'on' : ''}" data-val="${v}" aria-pressed="${STATE.views[tab] === v}">${l}</button>`).join('')}</div>`;
  const listHead = (tab, title, sub) => `<div class="section-head list-head"><h2>${esc(title)}</h2><span class="sub">${sub}</span><span class="grow"></span>${viewSwitch(tab)}</div>`;
  const boardMount = (scope) => `<div class="work-board" data-scope="${scope}"><div class="skeleton"><span class="spinner"></span>装配看板…</div></div>`;

  // Open-age pie above each open list: same bucket boundaries as the collector's aging
  // summary ([0,7), [7,30), [30,90), [90,∞)), computed from the items the list shows.
  const AGE_BUCKETS = [['<7d', 0, 7], ['7-30d', 7, 30], ['30-90d', 30, 90], ['>90d', 90, null]];
  const AGE_BUCKET_COLOR = ['s2', 's4', 's7', 's3'];
  const ageBucketOf = (age) => {
    if (age == null || Number.isNaN(Number(age))) return -1;
    return AGE_BUCKETS.findIndex(([, lo, hi]) => age >= lo && (hi == null || age < hi));
  };
  const ageBucketCounts = (items) => {
    const counts = AGE_BUCKETS.map(() => 0);
    items.forEach((i) => { const k = ageBucketOf(i.age_days); if (k >= 0) counts[k] += 1; });
    return counts;
  };
  // Donut chart: every drawn sector is a focusable button; zero-count buckets only appear
  // in the legend as plain text. Clicking a sector or legend entry filters the list below.
  const agePie = (tab, items, unit) => {
    const counts = ageBucketCounts(items), total = counts.reduce((a, b) => a + b, 0);
    if (!total) return empty(`开放${unit}都没有年龄数据`);
    const sel = STATE.ageFilter[tab];
    const cx = 90, cy = 90, rO = 82, rI = 46;
    const point = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    const sectors = [];
    let angle = -Math.PI / 2;
    counts.forEach((count, k) => {
      if (!count) return;
      const span = (count / total) * Math.PI * 2, a0 = angle, a1 = angle + span;
      angle = a1;
      const on = sel === k, share = (count / total) * 100;
      const [x0, y0] = point(rO, a0), [u0, v0] = point(rI, a0);
      let d;
      if (span >= Math.PI * 2 - 1e-9) {
        // A lone sector is a full ring: two half arcs each way, since a 360° arc collapses.
        const [x1, y1] = point(rO, a0 + Math.PI), [u1, v1] = point(rI, a0 + Math.PI);
        d = `M${x0.toFixed(2)},${y0.toFixed(2)} A${rO},${rO} 0 1 1 ${x1.toFixed(2)},${y1.toFixed(2)} A${rO},${rO} 0 1 1 ${x0.toFixed(2)},${y0.toFixed(2)} L${u0.toFixed(2)},${v0.toFixed(2)} A${rI},${rI} 0 1 0 ${u1.toFixed(2)},${v1.toFixed(2)} A${rI},${rI} 0 1 0 ${u0.toFixed(2)},${v0.toFixed(2)} Z`;
      } else {
        const [x1, y1] = point(rO, a1), [u1, v1] = point(rI, a1), large = span > Math.PI ? 1 : 0;
        d = `M${x0.toFixed(2)},${y0.toFixed(2)} A${rO},${rO} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)} L${u1.toFixed(2)},${v1.toFixed(2)} A${rI},${rI} 0 ${large} 0 ${u0.toFixed(2)},${v0.toFixed(2)} Z`;
      }
      sectors.push(`<path class="age-sector${on ? ' on' : ''}" d="${d}" fill="var(--${AGE_BUCKET_COLOR[k]})" role="button" tabindex="0" data-age-tab="${tab}" data-age-filter="${k}" aria-pressed="${on}" aria-label="筛选开启时长 ${esc(AGE_BUCKETS[k][0])} 的${unit}：${n(count)} 个，占 ${share.toFixed(1)}%"${tip(`${AGE_BUCKETS[k][0]}：${n(count)} 个（${share.toFixed(1)}%）`)}></path>`);
    });
    const center = `<text class="age-total" x="${cx}" y="${cy + 1}" text-anchor="middle">${n(total)}</text><text class="age-total-sub" x="${cx}" y="${cy + 18}" text-anchor="middle">开放${unit}</text>`;
    const legend = AGE_BUCKETS.map(([label], k) => {
      const share = ((counts[k] / total) * 100).toFixed(1), sw = `<i style="background:var(--${AGE_BUCKET_COLOR[k]})"></i>`, text = `<span class="age-name">${esc(label)}</span><b>${n(counts[k])}</b><span class="muted">${share}%</span>`;
      if (!counts[k]) return `<li><span class="age-key zero">${sw}${text}</span></li>`;
      const on = sel === k;
      return `<li><button type="button" class="age-key${on ? ' on' : ''}" data-age-tab="${tab}" data-age-filter="${k}" aria-pressed="${on}"${tip(on ? '取消这个时长筛选' : `筛选开启时长 ${label} 的${unit}`)}>${sw}${text}</button></li>`;
    }).join('');
    return `<div class="age-pie" data-age-pie="${tab}"><svg class="age-pie-svg" viewBox="0 0 180 180" role="img" aria-label="开放${unit}开启时长分布">${sectors.join('')}${center}</svg><ul class="age-legend">${legend}</ul></div>`;
  };
  const ageChip = (tab) => {
    const sel = STATE.ageFilter[tab];
    return sel == null ? '' : `<span class="chip">开启时长：${esc(AGE_BUCKETS[sel][0])} <button type="button" data-age-tab="${tab}" data-age-clear aria-label="清除开启时长筛选">×</button></span>`;
  };
  const openListHeader = (tab, items, unit, sub, filters = '') => `<div class="card open-list-header">
    <div class="age-overview"><h3>开启时长</h3><p class="sub">点击扇区或图例筛选，再次点击取消</p>${agePie(tab, items, unit)}</div>
    <div class="open-list-controls">${listHead(tab, `开放 ${unit}`, sub)}
      ${STATE.views[tab] === 'board' ? '<div class="open-board-controls"></div>' : filters}
      <div class="age-filter-slot">${ageChip(tab)}</div>
    </div>
  </div>`;
  function setAgeFilter(tab, value, focusBucket) {
    const { scrollX, scrollY } = window, panel = $(`#tab-${tab}`);
    // Shorter results must still leave enough document height to restore this viewport.
    const top = panel.getBoundingClientRect().top + scrollY;
    panel.style.minHeight = `${Math.max(0, scrollY + window.innerHeight - top)}px`;
    STATE.ageFilter[tab] = value;
    renderTabs();
    if (focusBucket != null) document.querySelector(`.age-key[data-age-tab="${tab}"][data-age-filter="${focusBucket}"]`)?.focus({ preventScroll: true });
    window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
  }
  // Totals across test reports, or null when any report has no readable counts.
  const sumCounts = (reports) => (!reports.length || reports.some((r) => !r.counts) ? null
    : Object.fromEntries(['tests', 'passed', 'failed', 'skipped', 'flaky'].map((k) => [k, reports.reduce((sum, r) => sum + (r.counts[k] || 0), 0)])));
  // Latest run of one CI lane, from the lane chart the collector already built.
  const latestInLane = (lane) => {
    for (let i = (lane?.days || []).length - 1; i >= 0; i--) if (lane.days[i].length) return lane.days[i][lane.days[i].length - 1];
    return null;
  };
  const OUTCOME_TEXT = { success: ['成功', 'good'], failure: ['失败', 'bad'], cancelled: ['已取消', ''], running: ['运行中', 'warn'], other: ['待处理', 'warn'] };
  // The newest `count` days of the lane chart, with each lane's summary recomputed for that window.
  const recentLanes = (L, count) => L && ({ ...L, days: L.days.slice(-count), collected_since: L.collected_since && L.collected_since > L.days[L.days.length - count] ? L.collected_since : null,
    lanes: L.lanes.map((lane) => {
      const days = lane.days.slice(-count), runs = days.flat(), by = (o) => runs.filter((r) => r.outcome === o).length;
      const success = by('success'), failure = by('failure');
      const times = runs.filter((r) => (r.outcome === 'success' || r.outcome === 'failure') && r.duration_s != null).map((r) => r.duration_s).sort((a, b) => a - b);
      const median = times.length ? Math.floor(times.length % 2 ? times[(times.length - 1) / 2] : (times[times.length / 2 - 1] + times[times.length / 2]) / 2) : null;
      return { ...lane, days, summary: { total: runs.length, success, failure, cancelled: by('cancelled'), running: by('running'), other: by('other'), success_rate: success + failure ? Math.round((success * 1000) / (success + failure)) / 10 : null, median_duration_s: median } };
    }) });

  function renderOverview(snap) {
    const S = snap.sections;
    const iss = S.issues?.data, prs = S.prs?.data, ci = S.ci?.data, tests = S.tests?.data, ops = S.ops?.data;
    const L = ci?.lanes, lanes = Object.fromEntries((L?.lanes || []).map((lane) => [lane.key, lane]));
    const tagged = tests?.tagged, gate = tagged?.profiles?.find((p) => p.name === 'pr');
    const cov = tests?.coverage, lines = cov?.current?.totals?.lines?.percentage ?? cov?.value?.lines_pct;
    const releases = snap.releases || [], runsById = new Map((snap.quality?.runs || []).map((r) => [r.id, r]));
    const validation = (release) => (release.validation_run_ids || []).map((id) => runsById.get(id)).filter(Boolean)[0] || null;
    const hoursSince = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 3600000 : Infinity);

    // Problems first, most severe first: what a maintainer has to act on today.
    const items = [];
    const main = latestInLane(lanes.main), daily = latestInLane(lanes.daily), prGate = latestInLane(lanes.pr);
    const runLink = (r) => (r ? ` ${link(r.url, '查看运行')}` : '');
    // Unreadable data is unknown, never healthy.
    [[ci, 'CI', '#ci'], [prs, 'PR', '#prs'], [iss, 'Issue', '#issues']].forEach(([value, name, href]) => { if (!value) items.push(['warn', `${name} 数据暂不可读取，状态未知`, href]); });
    if (ci?.red_streak_main) items.push(['critical', `主干 CI 连续失败 ${ci.red_streak_main} 次；失败 job：${esc((ci.latest_main?.jobs || []).filter((j) => j.conclusion === 'failure').map((j) => j.name).join('、') || '—')}`, '#ci']);
    else if (main?.outcome === 'failure') items.push(['critical', `主干最近一次 CI 失败（${esc(main.time)}，<code>${esc(main.sha)}</code>）${runLink(main)}`, '#ci']);
    if (daily?.outcome === 'failure') items.push(['critical', `每日构建最近一次失败（${shortDate(daily.created_at)} ${esc(daily.time)}）${runLink(daily)}`, '#ci']);
    else if (lanes.daily && hoursSince(daily?.created_at) > 36) items.push(['warn', daily ? `每日构建已 ${Math.floor(hoursSince(daily.created_at))} 小时没有运行` : '近 30 天没有每日构建运行', '#ci']);
    const releaseURL = `${snap.repo_url}/releases`, latestRelease = releases[0], releaseRun = latestRelease && validation(latestRelease);
    if (latestRelease && !releaseRun) items.push(['warn', `版本 ${esc(latestRelease.tag)} 没有找到提交一致的版本验证运行`, latestRelease.url || releaseURL]);
    else if (releaseRun && releaseRun.status === 'completed' && releaseRun.conclusion !== 'success') items.push(['critical', `版本 ${esc(latestRelease.tag)} 的验证运行${esc(CONCLUSION_NAME[releaseRun.conclusion] || releaseRun.conclusion)}${runLink(releaseRun)}`, releaseRun.url || latestRelease.url || releaseURL]);
    if (prs?.ci_states?.failure) items.push(['warn', `${prs.ci_states.failure} 个开放 PR 的检查失败：${prs.items.filter((p) => p.ci?.state === 'failure').map((p) => link(p.url, `#${p.number}`)).join(' ')}`, '#prs']);
    if (prs?.waiting_review_count) items.push(['warn', `${prs.waiting_review_count} 个 PR 超过 ${prs.review_sla_days} 天无人评审：${prs.items.filter((p) => p.waiting_review).map((p) => link(p.url, `#${p.number}`)).join(' ')}`, '#prs']);
    if (prs?.items?.some((p) => p.mergeable === 'CONFLICTING')) items.push(['warn', `存在冲突的 PR：${prs.items.filter((p) => p.mergeable === 'CONFLICTING').map((p) => link(p.url, `#${p.number}`)).join(' ')}`, '#prs']);
    (snap.lines || []).slice(1).forEach((l) => {
      const other = snap.line_sections?.[l.key]?.ci?.data?.lanes?.lanes?.find((lane) => lane.key === 'main'), last = latestInLane(other);
      if (last?.outcome === 'failure') items.push(['warn', `<code>${esc(l.ref)}</code> 分支最近一次运行失败（${shortDate(last.created_at)} ${esc(last.time)}）${runLink(last)}`, '#ci']);
    });
    const hints = [];
    if (tagged?.uncovered?.cases) hints.push(['info', `${n(tagged.uncovered.cases)} 个标签化用例不会被任何流水线组合选中`, '#tests']);
    if (iss?.no_response_count) hints.push(['info', `${iss.no_response_count} 个开放 Issue 还没有评论，${iss.unassigned_count} 个无人认领`, '#issues']);
    if (iss?.stale_count) hints.push(['info', `${iss.stale_count} 个 Issue 超过 ${iss.stale_days_threshold} 天没有更新`, '#issues']);
    if (ops?.releases?.unreleased?.commits > 50) hints.push(['info', `自 ${esc(ops.releases.latest?.tag)} 以来已有 ${n(ops.releases.unreleased.commits)} 个提交未发布`, releaseURL]);
    if (ops?.branches?.protection && !ops.branches.protection.enabled) hints.push(['info', `默认分支 ${esc(ops.branches.default)} 未启用分支保护`, `${snap.repo_url}/branches`]);
    const line = ([sev, text, href]) => `<li><span class="sev ${sev}"></span><span>${text} ${href.startsWith("https://") ? link(href, "详情") : `<a href="${esc(href)}">详情</a>`}</span></li>`;
    const serious = items.filter(([sev]) => sev === 'critical').length;
    let html = `<div class="card health ${serious ? 'health-bad' : items.length ? 'health-warn' : 'health-good'}"><h3>${serious ? `${serious} 个流水线问题需要处理` : items.length ? `${items.length} 项需要关注` : '流水线与交付状态正常'}<span class="sub">数据截至 ${date(snap.generated_at)}（${ago(snap.generated_at)}）</span></h3>
      ${items.length ? `<ul class="attention">${items.map(line).join('')}</ul>` : '<div class="muted">主干、每日构建和最新版本都没有失败；开放 PR 没有失败检查或超期评审。</div>'}
      ${hints.length ? `<details class="hints"><summary>其他提示（${hints.length}）</summary><ul class="attention">${hints.map(line).join('')}</ul></details>` : ''}</div>`;

    // Pipelines: the latest run of each lane and its recent completion rate.
    const laneTile = (key, label, href) => {
      const lane = lanes[key], run = latestInLane(lane), [text, tone] = run ? OUTCOME_TEXT[run.outcome] || ['未知', ''] : ['暂无运行', ''];
      const rate = lane?.summary?.success_rate;
      return { label, value: text, tone, href, sub: run ? `${shortDate(run.created_at)} ${esc(run.time)} · ${esc(run.workflow)}${run.pr ? ` · PR #${run.pr}` : ''}${run.duration_s != null ? ` · 耗时 ${dur(run.duration_s)}` : ''}<br>近 ${L.window_days} 天成功率 ${pct(rate)}（${n(lane.summary.total)} 次）` : lane ? `近 ${L.window_days} 天没有运行` : '分层历史尚未生成' };
    };
    html += sectionHead('流水线', L ? `最近一次运行的结论；成功率 = 成功 ÷（成功 + 失败）${(snap.lines || []).length > 1 ? `；此处为 ${esc(snap.lines[0].ref)} 分支线，其他分支线在 CI 页切换` : ''}` : '');
    html += tiles([laneTile('pr', 'PR 门禁', '#ci'), laneTile('main', '主干', '#ci'), laneTile('daily', '每日构建', '#ci'), laneTile('release', '版本构建', '#ci')]);
    if (L) html += `<div class="grid one" style="margin-top:12px">${card('近 14 天', ciLanes(recentLanes(L, Math.min(14, L.days.length)), { notes: false }), { sub: `每格一次运行，颜色为结论；<a href="#ci">完整 ${L.window_days} 天与 job 明细</a>` })}</div>`;

    // Delivery and quality at a glance.
    const layers = gate?.results ? Object.entries(gate.results).filter(([, r]) => r) : [];
    const planned = layers.reduce((sum, [, r]) => sum + (r.planned || 0), 0), passed = layers.reduce((sum, [, r]) => sum + (r.passed || 0), 0);
    // The published release list is canonical; the ops block adds the unreleased commit count.
    const rel = releases[0] ? { tag: releases[0].tag, age_days: (Date.now() - new Date(releases[0].published_at).getTime()) / 86400000 } : ops?.releases?.latest;
    html += sectionHead('交付与质量', '');
    html += tiles([
      { label: '开放 PR', value: n(prs?.open_count), href: '#prs', tone: prs?.ci_states?.failure || prs?.waiting_review_count ? 'warn' : '', sub: prs ? `待评审超期 ${n(prs.waiting_review_count)} · 检查失败 ${n(prs.ci_states.failure || 0)} · 30 天合并 ${n(prs.merged_30d)}` : '—' },
      { label: '开放 Issue', value: n(iss?.open_count), href: '#issues', sub: iss ? `7 天 +${n(iss.counts.opened_7d)} / −${n(iss.counts.closed_7d)} · 陈旧 ${n(iss.stale_count)}` : '—' },
      { label: '主干门禁用例', value: layers.length ? `${n(passed)}<small>/ ${n(planned)}</small>` : '—', href: '#tests', tone: layers.length ? (passed === planned ? 'good' : 'bad') : '', sub: layers.length ? layers.map(([s, r]) => `${s.toUpperCase()} ${n(r.passed)}/${n(r.planned)}`).join(' · ') : '尚未读取到门禁计划' },
      { label: '整仓行覆盖率', value: lines != null ? pct(lines) : '—', href: '#coverage', sub: cov?.current?.kind === 'authoritative' ? '主干完整结果' : cov?.current?.kind === 'incremental' ? '基线 + 主干增量' : cov?.source ? '部分结果' : '暂无覆盖率' },
      { label: '最新版本', value: rel ? esc(rel.tag) : '—', href: latestRelease?.url || releaseURL, sub: rel ? `${days(rel.age_days)}前${ops?.releases?.unreleased ? ` · 之后 ${n(ops.releases.unreleased.commits)} 个提交未发布` : ''}` : '尚无 release' },
    ]);

    const releaseRows = releases.slice(0, 3).map((release) => {
      const run = validation(release), e2eCounts = run && sumCounts((run.tests || []).filter((t) => t.layer === 'e2e'));
      return `<li>${link(release.url, esc(release.tag))} <span class="muted">${ago(release.published_at)}</span> ${run ? `${conclusionBadge(run.status === 'completed' ? run.conclusion : run.status)} ${link(run.url, '验证运行')}${e2eCounts ? ` <span class="muted">E2E ${n(e2eCounts.passed)}/${n(e2eCounts.tests)}</span>` : ''}` : badge('无验证运行', 'warn')}</li>`;
    }).join('');
    const merged = (prs?.recent_merged || []).slice(0, 5).map((p) => `<li>${badge('合并', 'good')} ${link(p.url, `#${p.number} ${esc(p.title)}`)} <span class="muted">${ago(p.merged_at)}</span></li>`);
    const opened = (iss?.items || []).slice().sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')).slice(0, 5).map((i) => `<li>${badge('新建', 'info')} ${link(i.url, `#${i.number} ${esc(i.title)}`)} <span class="muted">${ago(i.created_at)}</span></li>`);
    html += `<div class="grid wide" style="margin-top:12px">
      ${card('版本质量', releaseRows ? `<ul class="checks">${releaseRows}</ul>` : empty('仓库尚无 release'), { sub: `版本提交的验证运行结论；${link(releaseURL, '在 GitHub 查看全部版本 ↗')}` })}
      ${card('最近动态', merged.length || opened.length ? `<ul class="checks">${[...merged, ...opened].join('')}</ul>` : empty('最近没有合并或新建'), { sub: '最近合并的 PR 与新建的 Issue' })}
    </div>`;
    const status = Object.entries(S).filter(([, s]) => s.status !== 'ok').map(([k, s]) => badge(`${k} ${s.status}`, s.status === 'partial' ? 'warn' : 'bad'));
    html += `<p class="muted small" style="margin-top:12px">数据来源 ${link(snap.repo_url, esc(snap.repo))} · 视图每 60 秒读取已发布快照${status.length ? ` · 部分区块不完整：${status.join(' ')}` : ''}</p>`;
    return html;
  }

  // Issue / PR daily flow. Daily counts and the number still open differ in scale, so they get
  // two charts on one shared time axis rather than two y-axes. The series come precomputed in the
  // snapshot; the charts are drawn after the tab is in the page so they can use its real width.
  const TREND_SERIES = {
    issues: [{ key: 'opened', label: '新增', color: 's1' }, { key: 'closed', label: '关闭', color: 's2' }, { key: 'open', label: '存量', color: 's4' }],
    prs: [{ key: 'opened', label: '新增', color: 's1' }, { key: 'merged', label: '合入', color: 's3' }, { key: 'closed', label: '关闭未合入', color: 's2' }, { key: 'open', label: '存量', color: 's4' }],
  };
  const TREND_RANGES = [[7, '近 7 天'], [30, '近 30 天'], [90, '近 90 天'], ['all', '全部']];
  // Range and hidden series live in memory per tab: a reload starts again at the last 30 days.
  STATE.trend = { issues: { range: 30, from: '', to: '', hidden: new Set() }, prs: { range: 30, from: '', to: '', hidden: new Set() } };
  const trendData = (kind) => STATE.snap?.sections?.[kind]?.data?.trend || null;
  const trendSection = (kind) => `<section class="card trend-card" data-trend-card="${kind}"><div class="trend-head"><h3>${kind === 'prs' ? 'PR' : 'Issue'} 每日趋势</h3></div><div class="trend-body" data-trend-body="${kind}"></div></section>`;
  // Inclusive index window [lo, hi] into the trend's days for the current range.
  function trendWindow(trend, view) {
    const last = trend.open.length - 1;
    const at = (day) => Math.max(0, Math.min(last, Math.round((dayDate(day) - dayDate(trend.start)) / 86400000)));
    if (view.range === 'custom' && view.from && view.to) {
      const [lo, hi] = [at(view.from), at(view.to)].sort((a, b) => a - b);
      return [lo, hi];
    }
    return view.range === 'all' ? [0, last] : [Math.max(0, last - view.range + 1), last];
  }
  // Whole-number axis for counts: a 1/2/5 × 10ⁿ tick step with at most four steps above zero.
  const countScale = (value) => {
    if (value <= 4) return { max: Math.max(1, Math.ceil(value)), step: 1 };
    const power = 10 ** Math.floor(Math.log10(value / 4)), step = [1, 2, 5, 10].map((unit) => unit * power).find((size) => value / size <= 4);
    return { max: Math.ceil(value / step) * step, step };
  };
  // One chart: lines for `series` over days lo..hi, sharing `geom` so both charts line up.
  function trendSvg(trend, series, lo, hi, geom, height, title) {
    const { width, left, right } = geom, top = 10, bottom = 24, count = hi - lo + 1;
    const { max, step: tick } = countScale(Math.max(0, ...series.flatMap((item) => trend[item.key].slice(lo, hi + 1))));
    const step = count > 1 ? (width - left - right) / (count - 1) : 0;
    const xAt = (index) => count > 1 ? left + (index - lo) * step : (left + width - right) / 2;
    const yAt = (value) => top + (1 - value / max) * (height - top - bottom);
    const grid = Array.from({ length: max / tick + 1 }, (_, index) => index * tick).map((value) => `<line class="trend-grid" x1="${left}" x2="${width - right}" y1="${yAt(value).toFixed(1)}" y2="${yAt(value).toFixed(1)}"></line><text class="trend-tick" x="${left - 6}" y="${(yAt(value) + 4).toFixed(1)}" text-anchor="end">${n(value)}</text>`).join('');
    // About one date label per 56 px, always ending on the last day of the range.
    const every = Math.max(1, Math.ceil(count * 56 / Math.max(1, width - left - right)));
    const ticks = [];
    for (let index = hi; index >= lo; index -= every) ticks.push(index);
    const axis = ticks.map((index) => `<text class="trend-tick" x="${xAt(index).toFixed(1)}" y="${height - 6}" text-anchor="middle">${dayLabel(addDays(trend.start, index))}</text>`).join('');
    const lines = series.map((item) => {
      const points = trend[item.key].slice(lo, hi + 1).map((value, offset) => `${xAt(lo + offset).toFixed(1)},${yAt(value).toFixed(1)}`);
      const dots = step >= 12 || count === 1 ? points.map((point) => { const [x, y] = point.split(','); return `<circle class="trend-dot" cx="${x}" cy="${y}" r="3" style="--c: var(--${item.color})"></circle>`; }).join('') : '';
      return `<polyline class="trend-line" points="${points.join(' ')}" style="--c: var(--${item.color})"></polyline>${dots}`;
    }).join('');
    const marks = series.map((item) => `<circle class="trend-focus" r="4.5" style="--c: var(--${item.color})" data-trend-mark="${item.key}"></circle>`).join('');
    return `<svg class="trend-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">${grid}${axis}${lines}<line class="trend-cross" y1="${top}" y2="${height - bottom}"></line>${marks}<rect class="trend-hit" x="${left}" y="0" width="${Math.max(1, width - left - right)}" height="${height}" tabindex="0" data-trend-hit aria-label="${esc(title)}：用左右方向键逐日查看"></rect></svg>`;
  }
  function drawTrend(kind) {
    const body = document.querySelector(`[data-trend-body="${kind}"]`);
    if (!body) return;
    const trend = trendData(kind), view = STATE.trend[kind];
    if (!trend || !trend.open?.length) { body.innerHTML = empty('还没有可用的历史数据：需要看板仓的增量采集先记录 Issue／PR。'); return; }
    const [lo, hi] = trendWindow(trend, view), day = (index) => addDays(trend.start, index);
    const all = TREND_SERIES[kind], shown = all.filter((item) => !view.hidden.has(item.key));
    const flow = shown.filter((item) => item.key !== 'open'), stock = shown.filter((item) => item.key === 'open');
    const controls = `<div class="trend-controls" data-trend-kind="${kind}"><div class="seg" role="group" aria-label="时间范围">${TREND_RANGES.map(([range, label]) => `<button type="button" class="${view.range === range ? 'on' : ''}" data-trend-range="${range}" aria-pressed="${view.range === range}">${label}</button>`).join('')}</div>
      <label class="trend-dates">从 <input type="date" data-trend-from value="${day(lo)}" min="${trend.start}" max="${trend.end}" aria-label="开始日期"></label><label class="trend-dates">到 <input type="date" data-trend-to value="${day(hi)}" min="${trend.start}" max="${trend.end}" aria-label="结束日期"></label></div>
      <div class="trend-legend" data-trend-kind="${kind}" role="group" aria-label="显示的数据">${all.map((item) => `<button type="button" class="trend-toggle" data-trend-series="${item.key}" aria-pressed="${!view.hidden.has(item.key)}"><span class="trend-key" style="--c: var(--${item.color})"></span>${item.label}</button>`).join('')}</div>`;
    const width = Math.max(280, Math.floor(body.clientWidth || 760));
    // Shared left margin for the longest tick label of either chart, so the days line up.
    const labelWidth = (series) => series.length ? String(n(countScale(Math.max(0, ...series.flatMap((item) => trend[item.key].slice(lo, hi + 1)))).max)).length : 1;
    const geom = { width, left: Math.max(labelWidth(flow), labelWidth(stock)) * 7 + 14, right: 14 };
    const chart = (series, height, title) => `<figure class="trend-chart"><figcaption>${title}</figcaption>${trendSvg(trend, series, lo, hi, geom, height, title)}</figure>`;
    const charts = (flow.length ? chart(flow, 180, '每日数量') : '') + (stock.length ? chart(stock, 140, '存量（当天结束时仍开放）') : '')
      || `<div class="muted trend-none">所有数据都已关闭显示，点上方的按钮重新打开。</div>`;
    const rows = Array.from({ length: hi - lo + 1 }, (_, offset) => hi - offset).map((index) => `<tr><td>${day(index)}</td>${all.map((item) => `<td class="num">${n(trend[item.key][index])}</td>`).join('')}</tr>`).join('');
    const note = `按 UTC 日期统计。存量按每个 ${kind === 'prs' ? 'PR' : 'Issue'} 当前的创建和关闭时间回推，关闭后又重开的从创建起都算开放${kind === 'prs' ? '；合入的 PR 不计入“关闭未合入”' : ''}。${trend.complete ? '' : ' 历史仍在回填，较早日期的数量可能偏少。'}`;
    body.innerHTML = `${controls}${charts}<p class="muted trend-note">${note}</p><details class="trend-table"><summary>按日数据（${n(hi - lo + 1)} 天）</summary><div class="table-wrap"><table><thead><tr><th>日期（UTC）</th>${all.map((item) => `<th class="num">${item.label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
    // Hover or arrow keys pick a day; every chart shows the crosshair and the tooltip lists the shown series.
    const pick = (index, hit) => {
      index = Math.max(lo, Math.min(hi, index));
      body.dataset.trendIndex = index;
      const count = hi - lo + 1, x = count > 1 ? geom.left + (index - lo) * (width - geom.left - geom.right) / (count - 1) : (geom.left + width - geom.right) / 2;
      body.querySelectorAll('.trend-svg').forEach((svg) => {
        const cross = svg.querySelector('.trend-cross');
        cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.classList.add('on');
        svg.querySelectorAll('[data-trend-mark]').forEach((mark) => {
          const line = [...svg.querySelectorAll('.trend-line')][[...svg.querySelectorAll('[data-trend-mark]')].indexOf(mark)];
          const point = line.getAttribute('points').split(' ')[index - lo].split(',');
          mark.setAttribute('cx', point[0]); mark.setAttribute('cy', point[1]); mark.classList.add('on');
        });
      });
      hit.dataset.tip = [`${day(index)}（UTC）`, ...shown.map((item) => `${n(trend[item.key][index])}  ${item.label}`)].join('\n');
    };
    // SVG ignores the hidden attribute, so visibility is a class.
    const clear = () => body.querySelectorAll('.trend-cross, [data-trend-mark]').forEach((el) => el.classList.remove('on'));
    body.querySelectorAll('[data-trend-hit]').forEach((hit) => {
      hit.addEventListener('mousemove', (ev) => {
        const box = hit.getBoundingClientRect(), count = hi - lo + 1;
        pick(lo + Math.round((ev.clientX - box.left) / Math.max(1, box.width) * Math.max(0, count - 1)), hit);
      });
      hit.addEventListener('mouseleave', clear);
      hit.addEventListener('focus', () => { pick(Number(body.dataset.trendIndex ?? hi), hit); showTip(hit); });
      hit.addEventListener('blur', clear);
      hit.addEventListener('keydown', (ev) => {
        const move = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[ev.key];
        if (move == null) return;
        ev.preventDefault();
        const current = Number(body.dataset.trendIndex ?? hi);
        pick(Number.isFinite(move) ? current + move : move < 0 ? lo : hi, hit);
        showTip(hit);
      });
    });
  }
  const drawTrends = () => ['issues', 'prs'].forEach(drawTrend);

  const LEGACY_PRIORITY_LABELS = { 'bug/p0': 'P0', 'bug/p1': 'P1', 'priority/major': 'P1', 'bug/p2': 'P2', 'bug/p3': 'P3' };
  const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const PRIORITY_TONE = { P0: 'bad', P1: 'warn', P2: 'warn', P3: 'none' };
  function issuePriority(labels) {
    const found = new Set();
    for (const l of labels || []) {
      const low = String(typeof l === 'string' ? l : l?.name || '').toLowerCase();
      if (/^priority:p[0-3]$/.test(low)) found.add('P' + low.slice(-1));
      else if (LEGACY_PRIORITY_LABELS[low]) found.add(LEGACY_PRIORITY_LABELS[low]);
    }
    for (const p of ['P0', 'P1', 'P2', 'P3']) if (found.has(p)) return p;
    return '';
  }
  function issueDimValues(labels, prefix) {
    const out = new Set();
    for (const l of labels || []) {
      const name = String(typeof l === 'string' ? l : l?.name || '');
      const low = name.toLowerCase();
      if (low.startsWith(prefix)) {
        if (prefix === 'source:' && low === 'source:in-app') out.add('source:user-feedback');
        else out.add(name);
      } else if (prefix === 'source:' && low === 'user_feedback') {
        out.add('source:user-feedback');
      } else if (prefix === 'channel:' && low === 'source:in-app') {
        out.add('channel:in-app');
      }
    }
    return [...out].sort();
  }

  const ISSUE_TYPES_SET = new Set(['bug', 'feature', 'rfc', 'documentation', 'performance', 'regression', 'question', 'dependencies']);
  function issueTypes(labels) {
    const out = new Set();
    for (const l of labels || []) {
      const low = String(typeof l === 'string' ? l : l?.name || '').toLowerCase();
      if (low === 'enhancement') out.add('feature');
      else if (ISSUE_TYPES_SET.has(low)) out.add(low);
    }
    return [...out].sort();
  }
  function hasAnyLabel(labels, targets) {
    for (const l of labels || []) {
      const low = String(typeof l === 'string' ? l : l?.name || '').toLowerCase();
      if (targets.has(low)) return true;
    }
    return false;
  }

  function renderIssues(sec) {
    const d = sec?.data;
    let html = sectionState(sec, 'Issue');
    if (!d) return html;
    const needsTriageCount = d.items.filter((i) => hasAnyLabel(i.labels, new Set(['needs-triage', 'needs triage']))).length;
    const needsHumanCount = d.items.filter((i) => hasAnyLabel(i.labels, new Set(['bot-needs-human', 'need-human']))).length;
    html += tiles([
      { label: '开放', value: n(d.open_count), sub: d.truncated ? '列表已截断（只取前 500）' : '' },
      { label: '已关闭（累计）', value: n(d.counts.closed_total) },
      { label: '30 天新增', value: n(d.counts.opened_30d), sub: `7 天 ${n(d.counts.opened_7d)}` },
      { label: '30 天关闭', value: n(d.counts.closed_30d), sub: `7 天 ${n(d.counts.closed_7d)}` },
      { label: '待分诊', value: n(needsTriageCount), tone: needsTriageCount ? 'warn' : '', sub: 'needs-triage' },
      { label: '需人工决策', value: n(needsHumanCount), tone: needsHumanCount ? 'bad' : '', sub: 'bot-needs-human' },
      { label: `陈旧（≥${d.stale_days_threshold} 天无更新）`, value: n(d.stale_count), tone: d.stale_count ? 'warn' : '' },
      { label: '无人认领', value: n(d.unassigned_count), tone: d.unassigned_count ? 'warn' : '' },
      { label: '无标签', value: n(d.unlabeled_count) },
      { label: '零回复', value: n(d.no_response_count) },
      { label: '中位年龄', value: days(d.median_age_days), sub: `最老 ${days(d.oldest_age_days)}` },
    ]);
    html += trendSection('issues');
    const prioCounts = { P0: 0, P1: 0, P2: 0, P3: 0, '': 0 };
    const areaCounts = new Map();
    const sourceChannelCounts = new Map();
    for (const item of d.items) {
      prioCounts[issuePriority(item.labels)] += 1;
      for (const a of issueDimValues(item.labels, 'area:')) areaCounts.set(a, (areaCounts.get(a) || 0) + 1);
      for (const s of issueDimValues(item.labels, 'source:')) sourceChannelCounts.set(s, (sourceChannelCounts.get(s) || 0) + 1);
      for (const c of issueDimValues(item.labels, 'channel:')) sourceChannelCounts.set(c, (sourceChannelCounts.get(c) || 0) + 1);
    }
    const prioBars = [
      { key: 'P0', color: 'b60205', label: 'priority:P0' },
      { key: 'P1', color: 'd93f0b', label: 'priority:P1' },
      { key: 'P2', color: 'fbca04', label: 'priority:P2' },
      { key: 'P3', color: 'e99695', label: 'priority:P3' },
      { key: '', color: '999', label: '未定级' },
    ].filter((x) => prioCounts[x.key] > 0).map((x) => ({
      label: x.label,
      labelHtml: `<span class="label-chip"><span class="sw" style="background:#${x.color}"></span>${esc(x.label)}</span>`,
      value: prioCounts[x.key],
    }));
    const areaBars = [...areaCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({
      label: name,
      labelHtml: `<span class="label-chip"><span class="sw" style="background:#1d76db"></span>${esc(name)}</span>`,
      value: count,
    }));
    const sourceChannelBars = [...sourceChannelCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({
      label: name,
      labelHtml: `<span class="label-chip"><span class="sw" style="background:#${name.startsWith('source:') ? '5319e7' : '0075ca'}"></span>${esc(name)}</span>`,
      value: count,
    }));
    html += `<div class="grid">
      ${card('优先级分布', bars(prioBars, { emptyText: '暂无开放 Issue' }), { sub: 'priority:P0..P3（兼容旧 bug/P*）' })}
      ${card('区域分布', bars(areaBars, { emptyText: '开放 Issue 尚未打 area:* 标签' }), { sub: '按 area:* 模块维度' })}
      ${card('来源与渠道', bars(sourceChannelBars, { emptyText: '开放 Issue 尚未打 source:*/channel:* 标签' }), { sub: 'source:* × channel:*（兼容旧标签）' })}
      ${card('标签分布', bars(d.labels.map((l) => ({ label: l.name, labelHtml: `<span class="label-chip"><span class="sw" style="background:#${esc(l.color || '999')}"></span>${esc(l.name)}</span>`, value: l.count })), { emptyText: '开放 Issue 都没有标签' }) + (d.unused_labels.length ? `<div class="muted" style="margin-top:8px">仓库另有 ${d.unused_labels.length} 个标签未用于任何开放 Issue：${esc(d.unused_labels.join('、'))}</div>` : ''), { sub: '按开放 Issue 计数' })}
      ${card('认领负载', bars(d.assignee_load.map((a) => ({ label: a.login, value: a.count })), { emptyText: '所有开放 Issue 均无人认领' }), { sub: '按 assignee' })}
      ${card('里程碑', bars(d.milestones.map((m) => ({ label: m.name, value: m.count }))))}
    </div>`;
    // Drill-down list with filters.
    const f = STATE.filters;
    const labels = [...new Set(d.items.flatMap((i) => i.labels.map((l) => l.name)))].sort();
    const areas = [...new Set(d.items.flatMap((i) => issueDimValues(i.labels, 'area:')))].sort();
    const sources = [...new Set(d.items.flatMap((i) => issueDimValues(i.labels, 'source:')))].sort();
    const channels = [...new Set(d.items.flatMap((i) => issueDimValues(i.labels, 'channel:')))].sort();
    const types = [...new Set(d.items.flatMap((i) => issueTypes(i.labels)))].sort();
    const assignees = [...new Set(d.items.flatMap((i) => i.assignees))].sort();
    let rows = d.items;
    if (f.issueQ) rows = rows.filter((i) => `${i.number} ${i.title} ${i.author}`.toLowerCase().includes(f.issueQ.toLowerCase()));
    if (f.issuePriority === '__none__') rows = rows.filter((i) => !issuePriority(i.labels));
    else if (f.issuePriority) rows = rows.filter((i) => issuePriority(i.labels) === f.issuePriority);
    if (f.issueArea === '__none__') rows = rows.filter((i) => !issueDimValues(i.labels, 'area:').length);
    else if (f.issueArea) rows = rows.filter((i) => issueDimValues(i.labels, 'area:').includes(f.issueArea));
    if (f.issueSource === '__none__') rows = rows.filter((i) => !issueDimValues(i.labels, 'source:').length);
    else if (f.issueSource) rows = rows.filter((i) => issueDimValues(i.labels, 'source:').includes(f.issueSource));
    if (f.issueChannel === '__none__') rows = rows.filter((i) => !issueDimValues(i.labels, 'channel:').length);
    else if (f.issueChannel) rows = rows.filter((i) => issueDimValues(i.labels, 'channel:').includes(f.issueChannel));
    if (f.issueType === '__none__') rows = rows.filter((i) => !issueTypes(i.labels).length);
    else if (f.issueType) rows = rows.filter((i) => issueTypes(i.labels).includes(f.issueType));
    if (f.issueLabel === '__none__') rows = rows.filter((i) => !i.labels.length);
    else if (f.issueLabel) rows = rows.filter((i) => i.labels.some((l) => l.name === f.issueLabel));
    if (f.issueAssignee === '__none__') rows = rows.filter((i) => !i.assignees.length);
    else if (f.issueAssignee) rows = rows.filter((i) => i.assignees.includes(f.issueAssignee));
    if (STATE.ageFilter.issues != null) rows = rows.filter((i) => ageBucketOf(i.age_days) === STATE.ageFilter.issues);
    const preview = d.preview_total > d.items.length ? ` · 列表显示最近更新的 ${d.items.length} / ${d.preview_total} 个` : '';
    const filters = `<div class="filters">
      <input type="text" data-filter="issueQ" placeholder="搜索编号 / 标题 / 作者" value="${esc(f.issueQ)}">
      <select data-filter="issuePriority"><option value="">全部优先级</option><option value="__none__" ${f.issuePriority === '__none__' ? 'selected' : ''}>未定级</option>${['P0', 'P1', 'P2', 'P3'].map((p) => `<option value="${p}" ${f.issuePriority === p ? 'selected' : ''}>priority:${p}</option>`).join('')}</select>
      <select data-filter="issueArea"><option value="">全部区域</option><option value="__none__" ${f.issueArea === '__none__' ? 'selected' : ''}>无区域</option>${areas.map((a) => `<option ${f.issueArea === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>
      <select data-filter="issueSource"><option value="">全部来源</option><option value="__none__" ${f.issueSource === '__none__' ? 'selected' : ''}>无来源</option>${sources.map((s) => `<option ${f.issueSource === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
      <select data-filter="issueChannel"><option value="">全部渠道</option><option value="__none__" ${f.issueChannel === '__none__' ? 'selected' : ''}>无渠道</option>${channels.map((c) => `<option ${f.issueChannel === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select data-filter="issueType"><option value="">全部类型</option><option value="__none__" ${f.issueType === '__none__' ? 'selected' : ''}>无类型</option>${types.map((t) => `<option ${f.issueType === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <select data-filter="issueLabel"><option value="">全部标签</option><option value="__none__" ${f.issueLabel === '__none__' ? 'selected' : ''}>无标签</option>${labels.map((l) => `<option ${f.issueLabel === l ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <select data-filter="issueAssignee"><option value="">全部认领人</option><option value="__none__" ${f.issueAssignee === '__none__' ? 'selected' : ''}>无人认领</option>${assignees.map((a) => `<option ${f.issueAssignee === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>
    </div>`;
    html += openListHeader('issues', d.items, 'Issue', STATE.views.issues === 'board' ? `看板含最近关闭的 Issue${preview}` : `${rows.length} / ${d.items.length}${preview}`, filters);
    if (STATE.views.issues === 'board') return html + boardMount('issue');
    html += `<div class="card work-table">${table('iss-all', [
      { key: 'number', label: '#', num: true, render: (i) => link(i.url, `#${i.number}`) },
      { key: 'priority', label: '优先级', render: (i) => { const p = issuePriority(i.labels); return p ? badge(p, PRIORITY_TONE[p] ?? '') : '<span class="muted">—</span>'; }, sort: (i) => { const p = issuePriority(i.labels); return p ? PRIORITY_RANK[p] : 9; } },
      { key: 'area', label: '区域', render: (i) => { const as = issueDimValues(i.labels, 'area:'); return as.length ? as.map((a) => badge(a.slice(5), 'info')).join(' ') : '<span class="muted">—</span>'; }, sort: (i) => issueDimValues(i.labels, 'area:').join(',') },
      { key: 'title', label: '标题', render: (i) => `${link(i.url, esc(i.title))}<div class="sub">${labelChips(i.labels)}${i.milestone ? ` · ${esc(i.milestone)}` : ''}</div>` },
      { key: 'author', label: '作者' },
      { key: 'assignees', label: '认领', render: (i) => (i.assignees.length ? esc(i.assignees.join(', ')) : '<span class="muted">—</span>'), sort: (i) => i.assignees.join(',') },
      { key: 'comments', label: '评论', num: true },
      { key: 'created_at', label: '创建', render: (i) => ago(i.created_at) },
      { key: 'updated_at', label: '更新', render: (i) => ago(i.updated_at) },
    ], rows, { defaultSort: { key: 'updated_at', dir: 'desc' }, emptyText: '没有符合筛选条件的开放 Issue' })}</div>`;
    return html;
  }

  function renderPRs(sec) {
    const d = sec?.data;
    let html = sectionState(sec, 'PR');
    if (!d) return html;
    html += tiles([
      { label: '开放 PR', value: n(d.open_count) },
      { label: '草稿', value: n(d.draft_count) },
      { label: `等待评审 > ${d.review_sla_days} 天`, value: n(d.waiting_review_count), tone: d.waiting_review_count ? 'warn' : 'good' },
      { label: 'CI 失败', value: n(d.ci_states.failure || 0), tone: d.ci_states.failure ? 'bad' : 'good', sub: `成功 ${d.ci_states.success || 0} · 进行中 ${d.ci_states.pending || 0}` },
      { label: '30 天合并', value: n(d.merged_30d), sub: `关闭未合并 ${n(d.closed_unmerged_30d)}` },
      { label: '合并时长中位（全部）', value: hours(d.median_time_to_merge_h), sub: `P90 ${hours(d.p90_time_to_merge_h)} · 含 bot 同步 PR` },
      { label: '合并时长中位（人工 PR）', value: hours(d.median_time_to_merge_h_human), sub: d.merged_human_count ? `样本 ${d.merged_human_count} 个非 bot PR` : '暂无非 bot PR 样本' },
    ]);
    html += trendSection('prs');
    const DECISION = { APPROVED: ['已批准', 'good'], CHANGES_REQUESTED: ['需修改', 'bad'], REVIEW_REQUIRED: ['待评审', 'warn'], NONE: ['无评审', ''] };
    const MERGEABLE = { MERGEABLE: ['可合并', 'good'], CONFLICTING: ['有冲突', 'bad'], UNKNOWN: ['计算中', ''] };
    const ciCell = (p) => {
      const ci = p.ci || {};
      const checks = ci.checks || [];
      const ok = checks.filter((c) => c.conclusion === 'success').length;
      const bad = checks.filter((c) => ['failure', 'timed_out', 'error', 'cancelled', 'startup_failure'].includes(c.conclusion)).length;
      const state = ci.state ? conclusionBadge(ci.state) : badge('无检查', 'none');
      const list = checks.length ? `<details><summary>${ok}/${checks.length} 通过${bad ? `，${bad} 失败` : ''}</summary><ul class="checks">${checks.map((c) => `<li>${conclusionBadge(c.conclusion)} ${c.url ? link(c.url, esc(c.name)) : esc(c.name)}</li>`).join('')}</ul></details>` : '';
      return `${state}${list}`;
    };
    html += `<div class="grid">
      ${card('评审负载', bars(d.reviewer_load.map((r) => ({ label: r.login, value: r.count })), { emptyText: '开放 PR 没有被指定或提交过评审' }), { sub: '被请求评审 + 已提交评审（开放 PR）' })}
      ${card('PR 作者', bars(d.authors.map((a) => ({ label: a.login, value: a.count }))), { sub: '开放 + 最近关闭' })}
      ${card('评审决定', bars(Object.entries(d.review_decisions).map(([k, v]) => ({ label: (DECISION[k] || [k])[0], value: v }))))}
      ${card('CI 状态', bars(Object.entries(d.ci_states).map(([k, v]) => ({ label: CONCLUSION_NAME[k] || k, value: v }))))}
    </div>`;
    let rows = d.items;
    if (STATE.ageFilter.prs != null) rows = rows.filter((p) => ageBucketOf(p.age_days) === STATE.ageFilter.prs);
    html += openListHeader('prs', d.items, 'PR', STATE.views.prs === 'board' ? '看板含最近关闭与合并的 PR' : `${rows.length} / ${d.items.length} 个`);
    if (STATE.views.prs === 'board') html += boardMount('pr');
    else html += `<div class="card work-table">${table('pr-open', [
      { key: 'number', label: '#', num: true, render: (p) => link(p.url, `#${p.number}`) },
      { key: 'title', label: '标题', render: (p) => `${link(p.url, esc(p.title))}<div class="sub">${esc(p.author)} · <code>${esc(p.head)}</code> → <code>${esc(p.base)}</code>${p.labels.length ? ' · ' + labelChips(p.labels) : ''}</div>` },
      { key: 'age_days', label: '年龄', num: true, render: (p) => days(p.age_days) },
      { key: 'review_decision', label: '状态', render: (p) => [p.draft ? badge('草稿', 'none') : '', badge(...(DECISION[p.review_decision] || [p.review_decision, ''])), p.mergeable ? badge(...(MERGEABLE[p.mergeable] || [p.mergeable, ''])) : '', p.waiting_review ? badge(`等待评审 ${days(p.age_days)}`, 'warn') : ''].filter(Boolean).join(' ') },
      { key: 'ci', label: 'CI', render: ciCell, sort: (p) => p.ci?.state || '' },
      { key: 'requested_reviewers', label: '评审人', render: (p) => { const reqs = p.requested_reviewers || [], revs = p.reviews || []; return reqs.length ? esc(reqs.join(', ')) : revs.length ? esc([...new Set(revs.map((r) => r.author))].join(', ')) : '<span class="muted">未指定</span>'; }, sort: (p) => (p.requested_reviewers || []).length },
      { key: 'updated_at', label: '更新', render: (p) => ago(p.updated_at) },
    ], rows, { emptyText: STATE.ageFilter.prs != null ? '没有符合筛选条件的开放 PR' : '当前没有开放 PR' })}</div>`;
    html += sectionHead('最近合并', '按合并时间');
    html += `<div class="card">${table('pr-merged', [
      { key: 'number', label: '#', num: true, render: (p) => link(p.url, `#${p.number}`) },
      { key: 'title', label: '标题', render: (p) => `${link(p.url, esc(p.title))}<div class="sub">${esc(p.author)}</div>` },
      { key: 'merged_at', label: '合并', render: (p) => ago(p.merged_at) },
      { key: 'time_to_merge_h', label: '开到合并', num: true, render: (p) => hours(p.time_to_merge_h) },
    ], d.recent_merged, { limit: 15 })}</div>`;
    return html;
  }

  function renderCI(sec, line) {
    const d = sec?.data, trunk = trunkName(line);
    let html = sectionState(sec, 'CI');
    if (!d) return html;
    const rateTone = (r) => (r == null ? '' : r >= 80 ? 'good' : r >= 50 ? 'warn' : 'bad');
    html += tiles([
      { label: line.default ? `主干 (${d.default_branch}) 成功率` : `${trunk}成功率`, value: pct(d.main.success_rate), tone: rateTone(d.main.success_rate), sub: `${d.main.success} 成功 / ${d.main.failure} 失败 / ${d.main.cancelled} 取消` },
      { label: 'PR 触发成功率', value: pct(d.pull_request.success_rate), tone: rateTone(d.pull_request.success_rate), sub: `${d.pull_request.success} 成功 / ${d.pull_request.failure} 失败` },
      { label: `${trunk}连续失败`, value: n(d.red_streak_main), tone: d.red_streak_main ? 'bad' : 'good', unit: '次' },
      { label: '7 天失败', value: n(d.failures_7d), tone: d.failures_7d ? 'warn' : '' },
      { label: `${trunk}中位耗时`, value: dur(d.main.median_duration_s) },
      { label: '采样 run', value: n(d.runs_sampled), sub: `job 明细取最近 ${d.job_history_runs} 次${trunk} run` },
    ]);
    const L = d.lanes;
    const range = L ? `近 ${L.window_days} 天（${laneDay(L.days[0])}–${laneDay(L.days[L.days.length - 1])}，${esc(L.zone)}）` : '';
    html += `<div class="grid one" style="margin-top:12px">
      ${card('CI 分层历史', ciLanes(L), { sub: `${range} · 各层共用日期轴，每格一次 run，同一天自上而下按时间排列（上早下晚）· 点击打开 run` })}
    </div>`;
    html += `<div class="grid wide" style="margin-top:12px">
      ${card(`最近一次${trunk} run`, d.latest_main ? `${kv([
        ['Run', `${link(d.latest_main.run.url, esc(d.latest_main.run.title))} ${conclusionBadge(d.latest_main.run.conclusion)}`],
        ['时间', `${date(d.latest_main.run.created_at)} · ${dur(d.latest_main.run.duration_s)} · ${esc(d.latest_main.run.actor)}`],
      ])}<ul class="checks" style="margin-top:8px">${d.latest_main.jobs.map((j) => `<li>${conclusionBadge(j.conclusion)} ${link(j.url, esc(j.name))} <span class="muted">${dur(j.duration_s)}</span>${j.failed_steps.length ? ` <span class="bad">失败步骤：${esc(j.failed_steps.join('、'))}</span>` : ''}</li>`).join('')}</ul>` : empty(line.default ? '没有主干 run' : `近期没有 ${d.default_branch} 上的 push / 手动运行`))}
    </div>`;
    html += sectionHead('Workflow 健康');
    html += `<div class="card">${table('ci-wf', [
      { key: 'name', label: 'Workflow', render: (w) => `${link(w.url, esc(w.name))}<div class="sub"><code>${esc(w.path)}</code> · ${esc(w.state)}</div>` },
      { key: 'all', label: '总体成功率', num: true, render: (w) => `${ratioBar(w.all.success_rate, rateTone(w.all.success_rate))}${pct(w.all.success_rate)} <span class="muted">(${w.all.total})</span>`, sort: (w) => w.all.success_rate },
      { key: 'main', label: trunk.trim(), num: true, render: (w) => `${pct(w.main.success_rate)} <span class="muted">(${w.main.total})</span>`, sort: (w) => w.main.success_rate },
      { key: 'pull_request', label: 'PR', num: true, render: (w) => `${pct(w.pull_request.success_rate)} <span class="muted">(${w.pull_request.total})</span>`, sort: (w) => w.pull_request.success_rate },
      { key: 'failures_7d', label: '7 天失败', num: true },
      { key: 'median', label: '中位耗时', num: true, render: (w) => dur(w.all.median_duration_s), sort: (w) => w.all.median_duration_s },
      { key: 'last', label: '最近 run', render: (w) => (w.last_run ? `${conclusionBadge(w.last_run.conclusion || w.last_run.status)} ${link(w.last_run.url, esc(w.last_run.branch))} <span class="muted">${ago(w.last_run.created_at)}</span>` : '—'), sortable: false },
    ], d.workflows)}</div>`;
    html += sectionHead('Job 健康', `最近 ${d.job_history_runs} 次${trunk} run 的 job 级统计`);
    html += `<div class="card">${table('ci-jobs', [
      { key: 'name', label: 'Job' },
      { key: 'success_rate', label: '成功率', num: true, render: (j) => `${ratioBar(j.success_rate, rateTone(j.success_rate))}${pct(j.success_rate)}` },
      { key: 'runs', label: '次数', num: true, render: (j) => `${j.runs} <span class="muted">(${j.success}✓ ${j.failure}✗ ${j.cancelled}取消)</span>` },
      { key: 'median_duration_s', label: '中位耗时', num: true, render: (j) => dur(j.median_duration_s) },
      { key: 'last', label: '最近', render: (j) => (j.last ? `${conclusionBadge(j.last.conclusion)} ${link(j.last.url, ago(j.last.created_at))}` : '—'), sortable: false },
      { key: 'steps', label: '常失败步骤', render: (j) => (j.top_failed_steps.length ? j.top_failed_steps.map((s) => `${esc(s.step)} ×${s.count}`).join('，') : '<span class="muted">—</span>'), sortable: false },
    ], d.job_health, { emptyText: '没有可统计的 job' })}</div>`;
    // Keep the run table within the displayed lanes, without a fallback list for hidden categories.
    const visibleIds = new Set((L?.lanes || []).filter((lane) => Object.hasOwn(LANE_SOURCE, lane.key)).flatMap((lane) => lane.days.flatMap((runs) => runs.map((r) => r.id))));
    const recent = d.recent_runs.filter((r) => r._live || visibleIds.has(r.id));
    const branches = [...new Set(recent.map((r) => r.branch))];
    const f = STATE.filters;
    const runs = f.runBranch ? recent.filter((r) => r.branch === f.runBranch) : recent;
    html += sectionHead('最近 run', `${runs.length} 条`);
    html += `<div class="card"><div class="filters"><select data-filter="runBranch"><option value="">全部分支</option>${branches.map((b) => `<option ${f.runBranch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>${table('ci-runs', [
      { key: 'conclusion', label: '结论', render: (r) => conclusionBadge(r.conclusion || r.status) },
      { key: 'title', label: '标题', render: (r) => `${link(r.url, esc(r.title))}<div class="sub">${esc(r.name)} · <code>${esc(r.sha)}</code> · ${esc(r.actor)}</div>` },
      { key: 'branch', label: '分支', render: (r) => `<code>${esc(r.branch)}</code>` },
      { key: 'event', label: '事件' },
      { key: 'duration_s', label: '耗时', num: true, render: (r) => dur(r.duration_s) },
      { key: 'created_at', label: '时间', render: (r) => ago(r.created_at) },
    ], runs, { limit: 30 })}</div>`;
    return html;
  }

  // Source-tagged tests: the collector evaluates every CI profile on the latest
  // default-branch catalog; this only lays the answer out.
  const PROFILE_NAME = { pr: 'PR', daily: 'Daily', release: 'Release' };
  const SLICE_NAME = { ut: 'UT', st: 'ST', e2e: 'E2E' };
  const TAKE = { yes: ['✓', '选取'], any: ['不限', '不限制该维度'], no: ['✗', '不选'] };
  const tagChip = (tag, muted) => `<span class="tag-chip${muted ? ' muted' : ''}">${esc(tag)}</span>`;
  function taggedSection(t, line) {
    const where = line.default ? '默认分支' : ` ${line.ref} `;
    if (t && !line.default) t = { ...t, profiles: t.profiles.filter((p) => p.run) };
    let html = sectionHead('标签化测试', t ? `${where}最新 CI 冻结的用例目录 · ${n(t.cases)} 个用例 · ${t.dimensions.length} 个标签维度 · ${n(t.signatures)} 种标签组合` : '');
    if (!t) return html + `<div class="banner warn"><span class="icon">▲</span><div><div class="title">尚未读取到标签化测试目录</div><div>需要源仓 CI 在 ut / st / e2e-results 产物中上传各层的 <code>tagged/catalog.json</code> 与 <code>plan.json</code>；读取到${esc(where)}的一次运行后，这里显示各维度标签、组合与覆盖情况。${line.default ? '' : `请在 <code>${esc(line.ref)}</code> 上通过 push 或手动运行一次上传上述产物的 CI；目标为它的 PR 可能修改规则，不作为依据。`}</div></div></div>`;
    const share = (x) => (t.cases ? `${((x / t.cases) * 100).toFixed(1)}%` : '—');
    const runText = (p) => {
      if (!p.run) return '暂无该组合的运行';
      const parts = Object.entries(p.results || {}).filter(([, r]) => r).map(([s, r]) => `${SLICE_NAME[s] || s} ${n(r.passed)}/${n(r.planned)}`);
      return `最近运行 ${shortDate(p.run.created_at)}${parts.length ? ` · 通过 ${parts.join(' · ')}` : ''}`;
    };
    const catalogRun = t.catalog.run;
    const notes = [];
    if (t.catalog.missing.length) notes.push(`目录缺少 ${t.catalog.missing.map((s) => SLICE_NAME[s] || s).join('、')} 层（该层产物未读取到），这些用例不在统计内。`);
    if (!t.schema.known) notes.push('未读取到标签词表：未声明的维度没有补默认值，词表外的标签值也无法列出。');
    const drift = t.checks.filter((c) => c.computed !== c.planned);
    if (drift.length) notes.push(`看板按规则计算的选中数与 CI 冻结计划不一致（${drift.map((c) => `${SLICE_NAME[c.slice] || c.slice}：计划 ${n(c.planned)}，计算 ${c.computed == null ? '无法解析' : n(c.computed)}`).join('；')}），覆盖数字仅供参考。`);
    t.profiles.filter((p) => p.run && p.revisions?.length && t.catalog.revision.length && p.revisions.join() !== t.catalog.revision.join()).forEach((p) => notes.push(`${PROFILE_NAME[p.name]} 的规则取自修订 ${p.revisions.map((r) => r.slice(0, 7)).join('/')}，目录为 ${t.catalog.revision.map((r) => r.slice(0, 7)).join('/')}；覆盖按同一目录计算。`));
    html += `<div class="muted" style="margin:-4px 0 8px">目录来自 ${link(catalogRun.url, `run ${esc(catalogRun.id)}`)}（${esc(catalogRun.branch)} · ${esc(catalogRun.event)} · ${ago(catalogRun.created_at)} · 修订 <code>${esc(t.catalog.revision.map((r) => r.slice(0, 7)).join('/'))}</code>）；各组合的规则取自其最近一次${line.default ? '默认分支 / 版本' : esc(where)}运行的冻结计划。</div>`;
    html += tiles([
      { label: '目录用例', value: n(t.cases), sub: `${t.catalog.slices.map((s) => SLICE_NAME[s] || s).join(' + ')} 三层合并去重` },
      ...t.profiles.map((p) => ({ label: `${PROFILE_NAME[p.name]} 选中`, value: p.covered == null ? '—' : n(p.covered), sub: p.covered == null ? (p.error ? '规则无法解析' : '暂无运行，无法读取组合') : `${share(p.covered)} · ${esc(runText(p))}` })),
      { label: '任一组合覆盖', value: share(t.covered), sub: `${n(t.covered)} / ${n(t.cases)} 个用例`, tone: 'good' },
      { label: '从未覆盖', value: n(t.uncovered.cases), sub: '当前任何组合都不会选中', tone: t.uncovered.cases ? 'warn' : 'good' },
    ]);
    if (notes.length) html += `<ul class="notes">${notes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;

    // Dimension × profile matrix: reading down a profile column gives its combination.
    const profiles = t.profiles;
    const head = profiles.map((p) => `<th class="take-col"><div>${esc(PROFILE_NAME[p.name])}</div><div class="sub">${p.same_as ? `与 ${esc(PROFILE_NAME[p.same_as])} 相同` : p.run ? (p.rules ? `${p.rules.length} 条规则` : '含 not，见选择器') : '暂无运行'}</div></th>`).join('');
    const body = t.dimensions.map((dim) => {
      const meta = [dim.multiple ? '可多选' : '单选', dim.vocabulary != null ? `词表 ${dim.vocabulary} 个` : '', `使用 ${dim.used} 个`, dim.default ? `默认 ${dim.default}` : ''].filter(Boolean).join(' · ');
      const group = `<tr class="dim-row"><th colspan="${2 + profiles.length}"><b>${esc(dim.group)}</b> <span class="sub">${esc(meta)}</span></th></tr>`;
      return group + dim.values.map((v) => {
        const miss = v.cases - v.covered;
        const bar = `<span class="tag-bar"${tip(`${dim.group}:${v.value}\n${n(v.cases)} 个用例 · 被任一组合选中 ${n(v.covered)} · 从未覆盖 ${n(miss)}`)}>${v.covered ? `<span class="hit" style="width:${(v.covered / t.cases) * 100}%"></span>` : ''}${miss ? `<span class="miss" style="width:${(miss / t.cases) * 100}%"></span>` : ''}</span>`;
        const takes = profiles.map((p) => {
          const state = v.profiles[p.name];
          if (!p.run) return '<td class="take-col"></td>';
          const [mark, text] = TAKE[state] || ['?', '规则无法展开'];
          return `<td class="take-col"><span class="take ${esc(state || 'unknown')}"${tip(`${PROFILE_NAME[p.name]} ${text} ${dim.group}:${v.value}`)} aria-label="${esc(`${PROFILE_NAME[p.name]} ${text} ${dim.group}:${v.value}`)}">${mark}</span></td>`;
        }).join('');
        return `<tr class="${v.cases ? '' : 'unused'}" data-tag="${esc(`${dim.group}:${v.value}`)}"><td>${tagChip(v.value, !v.cases)}</td><td class="tag-count">${bar}<span class="num">${n(v.cases)}</span>${miss ? ` <span class="miss-text">未覆盖 ${n(miss)}</span>` : ''}</td>${takes}</tr>`;
      }).join('');
    }).join('');
    const ruleText = (p) => {
      if (!p.run) return `${PROFILE_NAME[p.name]}：暂无运行，无法读取组合`;
      if (p.same_as) return `${PROFILE_NAME[p.name]}：与 ${PROFILE_NAME[p.same_as]} 规则相同`;
      if (!p.rules) return `${PROFILE_NAME[p.name]}：${Object.values(p.selectors).join(' ｜ ')}`;
      return `${PROFILE_NAME[p.name]}：${p.rules.map((row) => row.map(([g, vs]) => vs.length > 1 ? `${g} ∈ {${vs.join(', ')}}` : `${g} = ${vs[0]}`).join(' 且 ')).join('；或 ')}（目标 ${p.targets.join('、')}）`;
    };
    html += `<div class="grid one" style="margin-top:12px">${card('每个维度的标签与组合', `<ul class="rule-list">${profiles.map((p) => `<li>${esc(ruleText(p))}</li>`).join('')}</ul>
      <div class="table-wrap"><table class="tag-matrix"><thead><tr><th>标签</th><th>用例数</th>${head}</tr></thead><tbody>${body}</tbody></table></div>
      <div class="legend"><span><i style="background:var(--s1)"></i>被任一组合选中</span><span><i style="background:var(--warning)"></i>从未覆盖</span><span>✓ 组合选取该标签 · 不限 = 组合不约束该维度 · ✗ 不选</span></div>
      <div class="muted" style="margin-top:6px">读法：同一维度内多个 ✓ 是“或”，不同维度之间是“且”。可多选维度（os、arch）上一个用例可带多个值，各值计数之和会大于用例总数；多平台用例只要有一个平台实例被选中即算覆盖。</div>`, { sub: `标签值计数按${esc(where)}目录；组合列来自冻结计划` })}</div>`;

    // Never covered: why, then which cases.
    const reasons = t.uncovered.reasons;
    const items = t.uncovered.items;
    html += `<div class="grid wide" style="margin-top:12px">${card('从未覆盖的用例', reasons.length ? `${bars(reasons.map((r) => ({ label: r.reason, value: r.cases, color: 'var(--warning)' })))}
      <details style="margin-top:8px"><summary>查看用例（${n(t.uncovered.cases)}${items.length < t.uncovered.cases ? `，列出前 ${items.length} 个` : ''}）</summary>${table('tag-uncovered', [
        { key: 'reason', label: '被排除的标签', render: (r) => `<span class="nowrap">${esc(r.reason)}</span>` },
        { key: 'id', label: '用例', render: (r) => `<span class="mono case-id" title="${esc(r.id)}">${esc(r.id)}</span>` },
      ], items)}</details>` : empty('所有用例都至少被一个组合选中'), { sub: '按挡住它的标签归类：该标签值不在任何组合里' })}
      ${card('标签组合', table('tag-combos', [
        { key: 'cases', label: '用例', num: true },
        { key: 'tags', label: '标签（灰色为默认值）', sortable: false, render: (c) => c.tags.map((tag) => { const [g, v] = tag.split(':'); const dim = t.dimensions.find((x) => x.group === g); return tagChip(tag, dim?.default === v); }).join(' ') },
        ...profiles.map((p) => ({ key: p.name, label: PROFILE_NAME[p.name], sortable: false, render: (c) => c.profiles[p.name] == null ? '<span class="muted">—</span>' : c.profiles[p.name] ? '<span class="take yes">✓</span>' : '<span class="take no">✗</span>' })),
      ], t.combinations, { limit: 40 }), { sub: '标签完全相同的用例被组合选中的方式也相同' })}</div>`;
    return html;
  }

  const REAL_FAMILY_NAME = {
    deepresearchbench: 'DeepResearchBench', biomnibench: 'BiomniBench',
    'research-team': 'Research Team', 'evolve-compression': 'PUCT Compression',
  };
  const scoreText = (metric) => {
    if (metric.value == null) return `不可用${metric.status ? `（${metric.status}）` : ''}`;
    const value = Number(metric.value);
    if (metric.unit === 'percent') return `${value.toFixed(1)}%`;
    if (metric.unit === 'score100') return `${value.toFixed(2)} / 100`;
    if (metric.unit === 'ratio') return value.toFixed(4);
    return n(value);
  };
  const scoreSource = (metric) => metric.source === 'carried' ? '（沿用上次实测）'
    : metric.source === 'baseline' ? '（无历史，按 0 展示）' : '';
  const realCaseHref = (caseName) => `./real-e2e.html?line=${encodeURIComponent(currentLine(STATE.snap).key)}&case=${encodeURIComponent(caseName)}`;
  const scoreTick = (value, unit) => unit === 'percent' ? `${value.toFixed(1)}%`
    : unit === 'score100' ? value.toFixed(1) : unit === 'ratio' ? value.toFixed(3)
      : unit === 'duration_ms' ? dur(value / 1000) : n(value);
  const scoreDay = (iso) => {
    const timestamp = Date.parse(iso);
    return Number.isFinite(timestamp) ? new Date(timestamp + 8 * 3600000).toISOString().slice(0, 10) : null;
  };
  const metricKey = (metric) => `${metric.label}\u0000${metric.unit}`;
  const deliveryBadge = (value) => badge(value === 'passed' ? '通过' : value === 'failed' ? '失败' : value || '未知', value === 'passed' ? 'good' : value === 'failed' ? 'bad' : 'warn');
  const qualityName = (value) => ['error', 'failed'].includes(value) ? '评分异常'
    : ['scored', 'completed', 'passed'].includes(value) ? '已评分' : ['not_run', 'not_scored'].includes(value) ? '未评分' : value || '未知';

  // Real E2E uses the E2E run-record layout: category → case → one mark per recorded run, with the
  // delivery result as the status. Every metric and the run time are drawn inline under the case.
  const REAL_STATUS = { passed: '交付通过', failed: '交付失败', unknown: '交付未知' };
  const REAL_MARK = { passed: '✓', failed: '×', unknown: '?' };
  const realStatus = (delivery) => delivery === 'passed' || delivery === 'failed' ? delivery : 'unknown';
  // One small chart per metric, points evenly spaced in run order like the marks above it.
  // Show missing results only after the first measured score. Keep their marks at the previous
  // recorded score, including across date boundaries; the mark is not a new measurement.
  function realTrendChart(points, metric) {
    const w = 320, h = 116, right = 10, top = 10, bottom = 22;
    const duration = metric.unit === 'duration_ms', key = metricKey(metric);
    const entry = (point) => duration ? null : (point.metrics || []).find((item) => metricKey(item) === key);
    const values = points.map((point) => {
      const raw = duration ? point.duration_ms : entry(point)?.value;
      return raw != null && Number.isFinite(Number(raw)) ? Number(raw) : null;
    });
    const valid = values.filter((value) => value != null);
    if (!valid.length) return '';
    const low = Math.min(...valid), high = Math.max(...valid);
    const pad = Math.max((high - low) * .18, metric.unit === 'ratio' ? .005 : duration ? 60000 : 1);
    const floor = ['ratio', 'percent', 'score100', 'duration_ms'].includes(metric.unit) ? 0 : -Infinity;
    const ceiling = metric.unit === 'ratio' ? 1 : ['percent', 'score100'].includes(metric.unit) ? 100 : Infinity;
    const yMin = Math.min(low, Math.max(floor, low - pad));
    const yMax = low === 0 && high === 0 && Number.isFinite(ceiling) ? ceiling : Math.max(high, Math.min(ceiling, high + pad));
    const ticks = [yMax, (yMin + yMax) / 2, yMin];
    // Room for the longest tick label (about 6.5 px per character at 11 px), so "53m 12s" is not clipped.
    const left = Math.max(40, Math.ceil(Math.max(...ticks.map((value) => scoreTick(value, metric.unit).length)) * 6.5) + 10);
    const range = yMax - yMin || 1, step = (w - left - right) / points.length;
    const xAt = (index) => left + (index + .5) * step;
    const yAt = (value) => top + (yMax - value) / range * (h - top - bottom);
    const grid = ticks.map((value) => {
      const y = yAt(value).toFixed(1);
      return `<line class="score-grid" x1="${left}" x2="${w - right}" y1="${y}" y2="${y}"></line><text x="${left - 6}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end">${esc(scoreTick(value, metric.unit))}</text>`;
    }).join('');
    const reused = (index) => ['carried', 'baseline'].includes(entry(points[index])?.source);
    const firstSuccess = values.findIndex((value, index) => value != null && (duration || (!reused(index) && points[index].delivery === 'passed')));
    const measured = values.map((value, index) => value == null || firstSuccess < 0 || index < firstSuccess ? null : index).filter((index) => index != null);
    const previousAt = (index) => measured.findLast((at) => at < index);
    const lines = measured.slice(1).map((index, position) => {
      const previous = measured[position], gap = index > previous + 1;
      const start = `M${xAt(previous).toFixed(1)},${yAt(values[previous]).toFixed(1)}`;
      const missing = gap ? Array.from({ length: index - previous - 1 }, (_, offset) => ` L${xAt(previous + offset + 1).toFixed(1)},${yAt(values[previous]).toFixed(1)}`).join('') : '';
      return `<path class="score-line${gap ? ' gap' : reused(previous) || reused(index) ? ' carried' : ''}" d="${start}${missing} L${xAt(index).toFixed(1)},${yAt(values[index]).toFixed(1)}"></path>`;
    }).join('') + (measured.length && measured.at(-1) < points.length - 1
      ? `<path class="score-line gap" d="M${xAt(measured.at(-1)).toFixed(1)},${yAt(values[measured.at(-1)]).toFixed(1)}${Array.from({ length: points.length - measured.at(-1) - 1 }, (_, offset) => ` L${xAt(measured.at(-1) + offset + 1).toFixed(1)},${yAt(values[measured.at(-1)]).toFixed(1)}`).join('')}"></path>`
      : '');
    const cross = (index, y, label) => `<g class="score-x" transform="translate(${xAt(index).toFixed(1)},${y.toFixed(1)})"${tip(label)}><path d="M-4,-4 L4,4 M4,-4 L-4,4"></path><title>${esc(label)}</title></g>`;
    const dots = values.map((value, index) => {
      const point = points[index], source = entry(point)?.source;
      if (index < firstSuccess || firstSuccess < 0) return '';
      if (value == null) {
        const status = entry(point)?.status;
        const reason = duration ? '耗时未记录' : `评分缺失${status ? `（${status}）` : ''}`;
        const previous = previousAt(index);
        return cross(index, yAt(values[previous]), `${date(point.created_at)} · ${metric.label} ${reason} · run ${point.run_id}；× 与上次有分数的运行平齐，不是本次测量值`);
      }
      const label = `${date(point.created_at)} · ${metric.label} ${scoreTick(value, metric.unit)}${source === 'carried' ? '（交付失败，沿用上次实测）' : source === 'baseline' ? '（交付失败，无历史按 0）' : ''} · run ${point.run_id}`;
      if (!duration && point.delivery === 'failed') return cross(index, yAt(value), label);
      return `<circle class="score-dot${reused(index) ? ' carried' : ''}" cx="${xAt(index).toFixed(1)}" cy="${yAt(value).toFixed(1)}" r="3.5"${tip(label)}><title>${esc(label)}</title></circle>`;
    }).join('');
    const day = (index) => { const value = scoreDay(points[index].created_at); return value ? dayLabel(value) : ''; };
    const axis = points.length > 1
      ? `<text x="${xAt(0).toFixed(1)}" y="${h - 6}" text-anchor="start">${esc(day(0))}</text><text x="${xAt(points.length - 1).toFixed(1)}" y="${h - 6}" text-anchor="end">${esc(day(points.length - 1))}</text>`
      : `<text x="${xAt(0).toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(day(0))}</text>`;
    return `<svg class="score-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(metric.label)}历史曲线">${grid}${lines}${dots}${axis}</svg>`;
  }
  function realCaseGroups(report, history) {
    const latestRows = new Map((report?.scores || []).map((row) => [row.case, row]));
    const cases = new Map(Object.entries(history || {}).filter(([, points]) => Array.isArray(points) && points.length).map(([name, points]) => [name, [...points]]));
    // A case seen only in the latest report, with no history yet, still shows that one run.
    for (const [name, row] of latestRows) if (!cases.has(name)) cases.set(name, [{ ...row, run_id: report.run_id, attempt: report.attempt, created_at: report.created_at, url: report.url }]);
    const groups = new Map();
    for (const [name, points] of cases) {
      points.sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) || Number(a.run_id) - Number(b.run_id));
      const family = latestRows.get(name)?.family || points.findLast((point) => point.family)?.family || 'other';
      const spec = points.findLast((point) => point.journey?.spec)?.journey.spec || latestRows.get(name)?.journey?.spec || '';
      if (!groups.has(family)) groups.set(family, []);
      groups.get(family).push({ name, points, spec });
    }
    const order = Object.keys(REAL_FAMILY_NAME), rank = (family) => order.includes(family) ? order.indexOf(family) : order.length;
    return [...groups].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
      .map(([family, items]) => ({ family, items: items.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })) }));
  }
  function realCaseItem(item) {
    const latest = item.points.at(-1);
    const marks = item.points.map((point) => {
      const state = realStatus(point.delivery);
      const scores = (point.metrics || []).map((metric) => `${metric.label} ${scoreText(metric)}${scoreSource(metric)}`).join(' · ');
      const description = `${date(point.created_at)} · ${REAL_STATUS[state]} · ${qualityName(point.quality_status)}${scores ? ` · ${scores}` : ''} · 耗时 ${msText(point.duration_ms)} · run ${point.run_id}${point.attempt > 1 ? ` 第 ${point.attempt} 次` : ''}`;
      const content = `<span class="e2e-status-mark ${state}" aria-hidden="true">${REAL_MARK[state]}</span>`;
      return `<li class="e2e-history-point ${state}" data-real-run="${esc(point.run_id)}">${/^https:\/\//.test(point.url || '')
        ? `<a class="e2e-point" href="${esc(point.url)}" target="_blank" rel="noopener"${tip(description)} aria-label="${esc(description)}">${content}</a>`
        : `<span class="e2e-point" tabindex="0" role="img"${tip(description)} aria-label="${esc(description)}">${content}</span>`}</li>`;
    }).join('');
    const metrics = new Map();
    for (const point of item.points) for (const metric of point.metrics || []) if (!metrics.has(metricKey(metric))) metrics.set(metricKey(metric), { label: metric.label, unit: metric.unit });
    const trends = [...metrics.values(), { label: '运行耗时', unit: 'duration_ms' }].map((metric) => {
      const duration = metric.unit === 'duration_ms';
      const current = duration ? null : (latest.metrics || []).find((item) => metricKey(item) === metricKey(metric));
      const now = duration ? msText(latest.duration_ms) : current ? `${scoreText(current)}${scoreSource(current)}` : '本次无此指标';
      const chart = realTrendChart(item.points, metric);
      return `<figure class="real-trend${duration ? ' duration' : ''}"><figcaption><span>${esc(metric.label)}</span> <span class="num">${esc(now)}</span> <span class="muted">最新</span></figcaption>${chart || '<div class="muted real-trend-empty">还没有可画的数值</div>'}</figure>`;
    }).join('');
    const anomaly = ['error', 'failed'].includes(latest.quality_status) ? ` ${badge('评分异常', 'warn')}` : '';
    return `<article class="e2e-case real-case" data-real-item="${esc(item.name)}"><header class="e2e-case-head"><h4 class="e2e-case-title"><a class="real-case-link" data-real-case="${esc(item.name)}" href="${esc(realCaseHref(item.name))}" aria-label="查看 ${esc(item.name)} 的 Real E2E 详情"><code>${esc(item.name)}</code></a></h4><span class="sub">${n(item.points.length)} 次执行 · 最新 ${deliveryBadge(latest.delivery)}${anomaly}</span></header>
      ${item.spec ? `<div class="sub e2e-case-file"><code>${esc(item.spec)}</code></div>` : ''}
      <ol class="e2e-timeline" aria-label="${esc(item.name)}的执行历史">${marks}</ol>
      <div class="real-trends">${trends}</div></article>`;
  }
  // --- Nightly 门禁全景健康墙（方案 6+：7/14天时光轴 + 健康色块墙 + 底部智能检查器）---
  function recentCalendarDays(endDay, count) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(endDay || ''));
    if (!m) return [];
    const end = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const out = [];
    for (let i = count - 1; i >= 0; i--) {
      out.push(new Date(end - i * 86400000).toISOString().slice(0, 10));
    }
    return out;
  }
  function renderRowHistStrip(entries, activeDay = '') {
    if (!entries.length) return '';
    const cells = entries.map((e) => `<i class="row-hist-cell ${e.status}${activeDay && e.day === activeDay ? ' cur' : ''}" title="${esc(e.tip)}"></i>`).join('');
    const ran = entries.filter((e) => e.status !== 'empty').length;
    const passed = entries.filter((e) => e.status === 'good').length;
    const countText = ran ? `${passed}/${ran}` : '—';
    return `<span class="row-hist-wrap" title="近 ${entries.length} 个有数据日期的执行情况（旧 → 新）"><span class="row-hist-strip">${cells}</span><span class="row-hist-num">${countText}</span></span>`;
  }
  function nightlyJobBucket(name) {
    const raw = String(name || '');
    const low = raw.toLowerCase();
    const realShard = raw.match(/real e2e\s*\(([^)]+)\)/i);
    if (realShard) {
      const tag = realShard[1].trim();
      return { group: 'L4 Real E2E 分片', short: tag.replace(/^research-/i, 'R') };
    }
    if (/l4\/l5 real e2e|real e2e|account for real|freeze real|select ci policy|stamp the build|check for a successful|freeze mocked/.test(low)) return null;
    if (/\bl1\b|static check/.test(low)) return { group: '基础门禁', short: 'L1' };
    if (/\but\b/.test(low)) return { group: '基础门禁', short: 'UT' };
    if (/\bst\b/.test(low) && !/desktop|ui-st/.test(low)) return { group: '基础门禁', short: 'ST' };
    if (/coverage/.test(low)) return { group: '基础门禁', short: 'COV' };
    if (/desktop.*mocked|ui-st/.test(low)) return { group: 'L2 Mocked', short: 'Desk' };
    if (/standard-journeys/.test(low)) return { group: 'L2 Mocked', short: 'Jrn' };
    if (/standard-config/.test(low)) return { group: 'L2 Mocked', short: 'Cfg' };
    if (/literature/.test(low)) return { group: 'L2 Mocked', short: 'Lit' };
    if (/mocked.*research/.test(low)) return { group: 'L2 Mocked', short: 'Res' };
    if (/governed/.test(low)) return { group: 'L2 Mocked', short: 'Gov' };
    if (/x86_64/.test(low)) return { group: '多端产物', short: 'x64' };
    if (/aarch64/.test(low)) return { group: '多端产物', short: 'arm64' };
    if (/docker/.test(low)) return { group: '多端产物', short: 'Docker' };
    if (/macos/.test(low)) return { group: '多端产物', short: 'macOS' };
    if (/windows/.test(low)) return { group: '多端产物', short: 'Win' };
    if (/merge-gate|report the outcome/.test(low)) return { group: '多端产物', short: /merge-gate/.test(low) ? 'Gate' : 'Report' };
    return null;
  }
  function loadNightlyRunJobs(runId, attempt = 1) {
    if (!runId || !/^\d+$/.test(String(runId))) return;
    const key = `${runId}-${attempt || 1}`;
    if (STATE.nightlyRunJobs[key] !== undefined || STATE.nightlyRunLoading.has(key)) return;
    STATE.nightlyRunLoading.add(key);
    const shard = String(Math.floor(Number(runId) / 1e6)).padStart(12, '0');
    fetchJson(`./data/history/records/runs/${shard}.json`).then((doc) => {
      const exact = doc?.[key];
      const rec = (Array.isArray(exact?.jobs) && exact.jobs.length) ? exact
        : Object.entries(doc || {}).find(([k, v]) => k.startsWith(`${runId}-`) && Array.isArray(v?.jobs) && v.jobs.length)?.[1]
        || exact
        || Object.entries(doc || {}).find(([k]) => k.startsWith(`${runId}-`))?.[1]
        || null;
      STATE.nightlyRunJobs[key] = Array.isArray(rec?.jobs) ? rec.jobs : [];
    }).catch(() => {
      STATE.nightlyRunJobs[key] = [];
    }).finally(() => {
      STATE.nightlyRunLoading.delete(key);
      rerenderNightlyWall();
      rerenderUiE2e();
    });
  }
  function rerenderNightlyWall() {
    const box = document.getElementById('legacy-real-e2e');
    if (!box || !STATE.snap) return;
    const d = lineSection(STATE.snap, 'tests')?.data;
    if (!d) return;
    box.innerHTML = realScoresSection(d.executed, d.score_history, d.score_runs, d.mock_real_e2e, d.local_artifact_preview, d.score_report);
  }
  function realScoresSection(executed, history = {}, scoreRuns = [], mockPreview = false, localArtifactPreview = false, scoreReport = null) {
    const report = scoreReport || (executed || []).find((entry) => entry.artifact?.startsWith('real-e2e-results') && entry.scores?.length);
    const groups = realCaseGroups(report, history);
    const view = STATE.nightlyView;
    const range = view.range === 7 ? 7 : 14;

    // Collect Real E2E case items indexed by Beijing day first so we know which runs produced real data
    const lineRef = currentLine(STATE.snap)?.ref || '';
    const ownBranch = (r) => !lineRef || !r?.branch || r.branch === lineRef;
    const realCases = [];
    const scoreRunIds = new Set();
    const daySet = new Set();
    for (const g of groups) {
      const familyLabel = REAL_FAMILY_NAME[g.family] || (g.family === 'other' ? '其他 Real E2E' : g.family);
      for (const item of g.items) {
        const byDay = new Map();
        const byRunId = new Map();
        for (const pt of item.points) {
          const dy = scoreDay(pt.created_at);
          if (!dy) continue;
          daySet.add(dy);
          byDay.set(dy, pt);
          if (pt.run_id) {
            byRunId.set(String(pt.run_id), pt);
            scoreRunIds.add(String(pt.run_id));
          }
        }
        realCases.push({ id: `case:${item.name}`, short: item.name, name: item.name, group: familyLabel, family: g.family, spec: item.spec, points: item.points, byDay, byRunId });
      }
    }

    // Collect daily Nightly runs from CI daily lane + scoreRuns, preferring runs that actually produced
    // E2E / Real E2E data over later startup_failure / empty manual dispatches.
    const releaseIds = lineReleaseRunIds();
    const isNightlyE2eRec = (er) => er?.status === 'ready' && er.reports?.length
      && ownBranch(er) && er.event !== 'pull_request' && er.event !== 'merge_group'
      && !releaseIds.has(String(er.run_id)) && !/^release$/i.test(String(er.title || '').trim());
    const e2eReadyRunIds = new Set((STATE.e2e?.records || []).filter(isNightlyE2eRec).map((er) => String(er.run_id)));
    const runRank = (r) => {
      if (!r) return -1;
      const rid = String(r.run_id || r.id || '');
      const hasE2e = rid && e2eReadyRunIds.has(rid) ? 1 : 0;
      const hasScore = rid && scoreRunIds.has(rid) ? 1 : 0;
      const ran = r.conclusion && r.conclusion !== 'startup_failure' ? 1 : 0;
      const avail = r.artifact_status === 'available' ? 1 : 0;
      return (hasE2e * 8) + (hasScore * 4) + (ran * 2) + avail;
    };
    const isBetterRun = (prev, cand) => {
      if (!prev) return true;
      const rp = runRank(prev), rc = runRank(cand);
      if (rc !== rp) return rc > rp;
      return (Date.parse(cand.created_at) || 0) >= (Date.parse(prev.created_at) || 0);
    };
    const canonicalRuns = new Map();
    const runByDay = new Map();
    const runsByDay = new Map();
    const addDayRun = (dy, cand) => {
      if (!dy || !cand) return;
      const list = runsByDay.get(dy) || [];
      const rid = cand.run_id ? String(cand.run_id) : '';
      const idx = rid ? list.findIndex((x) => String(x.run_id || '') === rid) : -1;
      if (idx >= 0) {
        const prev = list[idx];
        list[idx] = {
          ...prev,
          ...cand,
          run_id: prev.run_id || cand.run_id,
          created_at: prev.created_at || cand.created_at,
          conclusion: prev.conclusion || cand.conclusion || '',
          duration_s: prev.duration_s ?? cand.duration_s ?? null,
          event: prev.event || cand.event || '',
          branch: prev.branch || cand.branch || '',
          url: prev.url || cand.url || '',
        };
      } else {
        list.push(cand);
      }
      runsByDay.set(dy, list);
    };
    const ciDaily = (lineSection(STATE.snap, 'ci')?.data?.lanes?.lanes || []).find((l) => l.key === 'daily');
    for (const dayRuns of ciDaily?.days || []) {
      for (const r of dayRuns || []) {
        if (!ownBranch(r)) continue;
        const dy = scoreDay(r.created_at);
        if (!dy) continue;
        daySet.add(dy);
        const cand = { run_id: r.id, attempt: r.attempt || 1, created_at: r.created_at, conclusion: r.conclusion, duration_s: r.duration_s, event: r.event, branch: r.branch, url: r.url, artifact_status: '' };
        const previous = canonicalRuns.get(String(r.id));
        if (!previous || (cand.attempt || 1) >= (previous.attempt || 1)) canonicalRuns.set(String(r.id), cand);
        addDayRun(dy, cand);
        if (isBetterRun(runByDay.get(dy), cand)) runByDay.set(dy, cand);
      }
    }
    for (const raw of scoreRuns || []) {
      const r = { ...raw, ...canonicalRuns.get(String(raw.run_id)) };
      if (!ownBranch(r)) continue;
      const dy = scoreDay(r.created_at);
      if (!dy) continue;
      daySet.add(dy);
      addDayRun(dy, r);
      const prev = runByDay.get(dy);
      if (prev && r.run_id && String(prev.run_id) === String(r.run_id)) {
        runByDay.set(dy, { ...prev, ...r, run_id: prev.run_id });
      } else if (isBetterRun(prev, r)) {
        runByDay.set(dy, { ...r, run_id: r.run_id || prev?.run_id });
      }
    }
    for (const er of (STATE.e2e?.records || []).filter(isNightlyE2eRec)) {
      const known = canonicalRuns.get(String(er.run_id));
      const created = known?.created_at || er.run_created_at;
      if (!created) continue; // Artifact upload time is never a run start time.
      const dy = scoreDay(created);
      if (!dy || !er.run_id) continue;
      daySet.add(dy);
      addDayRun(dy, known || { run_id: er.run_id, attempt: er.attempt || 1, created_at: created, conclusion: er.conclusion || '', event: er.event || '', branch: er.branch || '', url: er.run_url || '' });
    }
    for (const [dy, list] of runsByDay.entries()) {
      list.sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
      runsByDay.set(dy, list);
    }

    let html = sectionHead('Nightly 门禁全景看板', localArtifactPreview ? '本地导入的真实历史产物 · 点击日期回看快照，点击色块查看详情与趋势' : mockPreview ? '本地模拟评分与耗时（预览模式）' : '全景健康墙 + 7/14 天历史回溯 + 底部检查器（点击色块看根因与趋势）');
    const findDayE2eRec = (dy) => {
      const r = runByDay.get(dy);
      const recs = (STATE.e2e?.records || []).filter((er) => er?.status === 'ready' && er.reports?.length);
      if (r?.run_id) {
        const matching = recs.filter((er) => String(er.run_id) === String(r.run_id)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
        if (!matching.length) return null;
        const latest = matching.at(-1);
        const reports = new Map();
        for (const record of matching) for (const report of record.reports || []) {
          const prior = reports.get(report.slice);
          if (!prior) { reports.set(report.slice, report); continue; }
          if (!prior.outcomes || !report.outcomes) {
            // Never infer recovered cases from job counts or aggregate totals.
            reports.set(report.slice, { ...report, rerun_unknown: true });
            continue;
          }
          const outcomes = { ...prior.outcomes };
          for (const [key, status] of Object.entries(report.outcomes)) {
            outcomes[key] = status === 'passed' && ['failed', 'flaky'].includes(outcomes[key]) ? 'flaky' : status;
          }
          const totals = { tests: 0, passed: 0, failed: 0, flaky: 0, skipped: 0 };
          for (const status of Object.values(outcomes)) { totals.tests++; if (status in totals) totals[status]++; }
          reports.set(report.slice, { ...report, outcomes, totals, rerun_unknown: prior.rerun_unknown || false });
        }
        return { ...latest, reports: [...reports.values()] };
      }
      return recs.find((er) => isNightlyE2eRec(er) && scoreDay(er.created_at) === dy) || null;
    };
    const dayHasE2eData = (dy) => {
      if (realCases.some((c) => c.byDay.has(dy))) return true;
      const e2eRec = findDayE2eRec(dy);
      if (!e2eRec) return false;
      return (e2eRec.reports || []).some((rep) => {
        const t = rep.totals || {};
        return (Number(t.passed) || 0) + (Number(t.flaky) || 0) + (Number(t.failed) || 0) > 0;
      });
    };
    // A Nightly run remains visible even when it failed before publishing E2E artifacts.
    const allDays = [...daySet].filter((dy) => runsByDay.has(dy) || dayHasE2eData(dy)).sort();
    if (!allDays.length && !realCases.length) {
      return html + `<div class="banner warn"><span class="icon">▲</span><div><div class="title">尚未读取到 Nightly / Real E2E 记录</div><div>需要可解析的 <code>real-e2e-results</code> 或 Nightly 运行记录。</div></div></div>`;
    }

    const visibleDays = allDays.slice(-range);
    if (!visibleDays.includes(view.day)) { view.day = visibleDays.at(-1) || ''; view.runId = ''; }
    const activeDay = view.day;
    const activeDayRuns = (runsByDay.get(activeDay) || []).filter((r) => r.run_id);
    const pickedRun = view.runId ? activeDayRuns.find((r) => String(r.run_id) === String(view.runId)) : null;
    const activeRun = pickedRun || runByDay.get(activeDay) || activeDayRuns[0] || null;
    if (activeDay && activeRun) runByDay.set(activeDay, activeRun);
    if (activeRun?.run_id) loadNightlyRunJobs(activeRun.run_id, activeRun.attempt || 1);

    const casePointForDay = (c, dy) => {
      const r = runByDay.get(dy);
      if (r?.run_id) {
        const exact = c.byRunId?.get(String(r.run_id));
        if (exact) return exact;
        const pt = c.byDay.get(dy);
        if (pt && pt.run_id && String(pt.run_id) !== String(r.run_id)) return null;
        return pt || null;
      }
      return c.byDay.get(dy) || null;
    };

    const caseDayStatus = (c, dy) => {
      const pt = casePointForDay(c, dy);
      if (!pt) return 'empty';
      if (pt.delivery === 'failed') return 'bad';
      if (['error', 'failed'].includes(pt.quality_status)) return 'warn';
      if (pt.delivery === 'passed') return 'good';
      return 'empty';
    };

    // Overall day status for top calendar strip
    const dayStatus = (dy) => {
      const r = runByDay.get(dy);
      const anyBad = realCases.some((c) => caseDayStatus(c, dy) === 'bad');
      const anyWarn = realCases.some((c) => caseDayStatus(c, dy) === 'warn');
      if (anyBad || (r && ['failure', 'timed_out'].includes(r.conclusion))) return 'bad';
      if (anyWarn || (r && r.conclusion === 'cancelled')) return 'warn';
      if (r?.conclusion === 'success' || realCases.some((c) => caseDayStatus(c, dy) === 'good')) return 'good';
      return 'empty';
    };

    // Build pipeline job tiles for the selected day (with template fallback + e2e-results L2 Mocked overlay)
    const jobKey = activeRun?.run_id ? `${activeRun.run_id}-${activeRun.attempt || 1}` : '';
    const rawJobs = jobKey ? (STATE.nightlyRunJobs[jobKey] || []) : [];
    let templateJobs = [];
    if (!rawJobs.length) {
      for (const dy of [...visibleDays].reverse()) {
        if (dy === activeDay) continue;
        const r = runByDay.get(dy);
        if (!r?.run_id) continue;
        const k = `${r.run_id}-${r.attempt || 1}`;
        if (STATE.nightlyRunJobs[k]?.length) { templateJobs = STATE.nightlyRunJobs[k]; break; }
        if (STATE.nightlyRunJobs[k] === undefined) { loadNightlyRunJobs(r.run_id, r.attempt || 1); break; }
      }
    }
    const e2eSliceBucket = (slice) => {
      const s = String(slice || '').toLowerCase();
      if (/desktop/.test(s)) return { short: 'Desk', name: 'L2 Mocked · Desktop & UI-ST' };
      if (/standard-journeys/.test(s)) return { short: 'Jrn', name: 'L2 Mocked · standard-journeys' };
      if (/standard-config/.test(s)) return { short: 'Cfg', name: 'L2 Mocked · standard-config' };
      if (/literature/.test(s)) return { short: 'Lit', name: 'L2 Mocked · literature' };
      if (/research/.test(s)) return { short: 'Res', name: 'L2 Mocked · research' };
      if (/governed/.test(s)) return { short: 'Gov', name: 'L2 Mocked · governed' };
      return null;
    };
    const reconcileRetryReports = (reports) => {
      const list = (reports || []).map((rep) => ({
        slice: rep.slice,
        totals: {
          tests: Number(rep.totals?.tests) || 0,
          passed: Number(rep.totals?.passed) || 0,
          failed: Number(rep.totals?.failed) || 0,
          flaky: Number(rep.totals?.flaky) || 0,
          skipped: Number(rep.totals?.skipped) || 0,
        },
      }));
      const bySlice = new Map(list.map((r) => [r.slice, r]));
      const merged = [];
      for (const r of list) {
        if (typeof r.slice === 'string' && r.slice.endsWith('-retry')) {
          const base = bySlice.get(r.slice.slice(0, -6));
          if (base) {
            const recovered = Math.min(base.totals.failed, r.totals.passed + r.totals.flaky);
            base.totals.failed -= recovered;
            base.totals.flaky += recovered;
            continue;
          }
        }
        merged.push(r);
      }
      return merged;
    };
    const dayE2eRec = findDayE2eRec(activeDay);
    const e2eL2Map = new Map();
    for (const rep of reconcileRetryReports(dayE2eRec?.reports)) {
      const b = e2eSliceBucket(rep.slice);
      if (!b) continue;
      const cur = e2eL2Map.get(b.short) || { short: b.short, name: b.name, tests: 0, passed: 0, failed: 0, flaky: 0, skipped: 0, slices: [] };
      const t = rep.totals || {};
      cur.tests += t.tests;
      cur.passed += t.passed;
      cur.failed += t.failed;
      cur.flaky += t.flaky;
      cur.skipped += t.skipped;
      cur.slices.push({ slice: rep.slice, totals: t });
      e2eL2Map.set(b.short, cur);
    }
    const jobGroups = new Map();
    const jobTiles = [];
    const srcJobs = rawJobs.length ? rawJobs : templateJobs;
    const isTemplate = !rawJobs.length && templateJobs.length > 0;
    const seenJobTile = new Set();
    for (const j of srcJobs) {
      const bucket = nightlyJobBucket(j.name);
      if (!bucket) continue;
      const tid = `job:${bucket.group}:${bucket.short}`;
      if (seenJobTile.has(tid)) continue;
      seenJobTile.add(tid);
      const e2eSum = bucket.group === 'L2 Mocked' ? e2eL2Map.get(bucket.short) || null : null;
      let st = isTemplate
        ? 'empty'
        : j.conclusion === 'success' ? 'good' : j.conclusion === 'skipped' ? 'empty' : ['failure', 'timed_out'].includes(j.conclusion) ? 'bad' : 'warn';
      if (e2eSum && (isTemplate || st === 'empty')) {
        st = e2eSum.failed > 0 ? 'bad' : e2eSum.flaky > 0 ? 'warn' : e2eSum.passed > 0 ? 'good' : 'empty';
      }
      const failedSteps = isTemplate ? [] : (j.steps || []).filter((s) => s.conclusion && !['success', 'skipped'].includes(s.conclusion)).map((s) => s.name);
      const tile = { id: `job:${j.name}`, short: bucket.short, name: j.name, group: bucket.group, kind: 'job', status: st, job: isTemplate ? null : j, pendingSync: isTemplate, e2eSummary: e2eSum, e2eRecord: dayE2eRec, failedSteps };
      jobTiles.push(tile);
      if (!jobGroups.has(bucket.group)) jobGroups.set(bucket.group, []);
      jobGroups.get(bucket.group).push(tile);
    }
    for (const [short, e2eSum] of e2eL2Map) {
      const tid = `job:L2 Mocked:${short}`;
      if (seenJobTile.has(tid)) continue;
      seenJobTile.add(tid);
      const st = e2eSum.failed > 0 ? 'bad' : e2eSum.flaky > 0 ? 'warn' : e2eSum.passed > 0 ? 'good' : 'empty';
      const tile = { id: tid, short, name: e2eSum.name, group: 'L2 Mocked', kind: 'job', status: st, job: null, pendingSync: false, e2eSummary: e2eSum, e2eRecord: dayE2eRec, failedSteps: [] };
      jobTiles.push(tile);
      if (!jobGroups.has('L2 Mocked')) jobGroups.set('L2 Mocked', []);
      jobGroups.get('L2 Mocked').push(tile);
    }
    if (jobGroups.has('L4 Real E2E 分片')) {
      jobGroups.get('L4 Real E2E 分片').sort((a, b) => {
        if (a.short === 'basic') return -1;
        if (b.short === 'basic') return 1;
        const na = Number(a.short.replace(/^R/i, '')), nb = Number(b.short.replace(/^R/i, ''));
        return (Number.isFinite(na) && Number.isFinite(nb)) ? na - nb : a.short.localeCompare(b.short);
      });
    }

    // Compact clickable summary cards for pipeline groups (clicking lists each item in the inspector below)
    const PIPE_ORDER = ['基础门禁', 'L2 Mocked', '多端产物', 'L4 Real E2E 分片'];
    const STATUS_RANK = { bad: 0, warn: 1, good: 2, empty: 3 };
    const pipeGroupTiles = PIPE_ORDER.filter((k) => jobGroups.has(k)).map((k) => {
      const items = [...jobGroups.get(k)].sort((a, b) => (STATUS_RANK[a.status] ?? 4) - (STATUS_RANK[b.status] ?? 4));
      const bad = items.filter((t) => t.status === 'bad').length;
      const warn = items.filter((t) => t.status === 'warn').length;
      const good = items.filter((t) => t.status === 'good').length;
      const status = bad ? 'bad' : warn ? 'warn' : good ? 'good' : 'empty';
      return { id: `jobgroup:${k}`, short: k, name: k, group: k, kind: 'jobgroup', status, bad, warn, good, total: items.length, items };
    });

    // Group Real E2E tiles by family
    const caseGroups = new Map();
    for (const c of realCases) {
      if (!caseGroups.has(c.group)) caseGroups.set(c.group, []);
      caseGroups.get(c.group).push({ ...c, kind: 'case', status: caseDayStatus(c, activeDay) });
    }

    const allTiles = [...pipeGroupTiles, ...[...caseGroups.values()].flat()];
    if (!allTiles.some((t) => t.id === view.tileId)) {
      const firstBad = allTiles.find((t) => t.status === 'bad') || allTiles.find((t) => t.status === 'warn') || allTiles.find((t) => t.kind === 'case' && t.status !== 'empty') || allTiles[0];
      view.tileId = firstBad?.id || '';
    }
    const selected = allTiles.find((t) => t.id === view.tileId) || allTiles[0] || null;

    // 1) Top Calendar Bar
    const dayStripHtml = visibleDays.map((dy) => {
      const st = dayStatus(dy), on = dy === activeDay;
      const mk = st === 'bad' ? '✕' : st === 'warn' ? '▲' : st === 'good' ? '✓' : '−';
      const r = runByDay.get(dy);
      const desc = `${dy}${r ? ` · Run #${r.run_id} · ${CONCLUSION_NAME[r.conclusion] || r.conclusion || '未知'}${r.duration_s ? ` · ${dur(r.duration_s)}` : ''}` : ''}`;
      return `<button type="button" class="ngw-day ${st}${on ? ' on' : ''}" data-ngw-day="${esc(dy)}" aria-pressed="${on}"${tip(desc)}><span class="ngw-day-mk">${mk}</span><span class="ngw-day-dt">${esc(dy.slice(5, 10))}</span></button>`;
    }).join('');

    const runMeta = activeRun
      ? `${activeDay} · ${/^https:\/\//.test(activeRun.url || '') ? link(activeRun.url, `Run #${esc(activeRun.run_id)}`) : `Run #${esc(activeRun.run_id)}`} · <code>${esc(activeRun.branch || '—')}</code> · ${esc(CONCLUSION_NAME[activeRun.conclusion] || activeRun.conclusion || '排队 / 运行中')}${activeRun.duration_s ? ` · 耗时 ${dur(activeRun.duration_s)}` : ''}`
      : `${activeDay || '—'} · 来自已保存的 Real E2E 历史`;

    // 2) Panoramic Tile Wall
    const badCnt = allTiles.filter((t) => t.status === 'bad').length;
    const warnCnt = allTiles.filter((t) => t.status === 'warn').length;
    const goodCnt = allTiles.filter((t) => t.status === 'good').length;
    const wallSummaryBadge = badCnt ? badge(`${n(badCnt)} 失败${warnCnt ? ` · ${n(warnCnt)} 异常` : ''} · ${n(goodCnt)} 通过`, 'bad')
      : warnCnt ? badge(`${n(warnCnt)} 评分异常 · ${n(goodCnt)} 通过`, 'warn')
      : goodCnt ? badge(`${n(goodCnt)} / ${n(allTiles.length)} 全部健康`, 'good')
      : badge('当日暂无实测数据', '');

    const renderGroupBox = (title, list) => {
      const gBad = list.filter((t) => t.status === 'bad').length;
      const gWarn = list.filter((t) => t.status === 'warn').length;
      const gGood = list.filter((t) => t.status === 'good').length;
      const countCls = gBad ? 'bad-text' : gWarn ? 'ue2e-flaky-text' : 'good-text';
      const tilesHtml = list.map((t) => {
        const on = selected && t.id === selected.id;
        let barHtml = '';
        if (t.kind === 'case') {
          const caseDays = visibleDays.filter((dy) => t.byDay.has(dy));
          const segs = caseDays.map((dy) => `<i class="ngw-seg ${caseDayStatus(t, dy)}${dy === activeDay ? ' cur' : ''}"></i>`).join('');
          barHtml = segs ? `<span class="ngw-sparkbar" aria-hidden="true">${segs}</span>` : '';
        }
        return `<button type="button" class="ngw-tile ${t.status}${on ? ' on' : ''}" data-ngw-tile="${esc(t.id)}" aria-pressed="${on}" title="${esc(t.name)}"><span class="ngw-tile-lbl">${esc(t.short)}</span>${barHtml}</button>`;
      }).join('');
      return `<div class="ngw-group"><div class="ngw-group-head"><span>${esc(title)}</span><strong class="${countCls}">${n(gGood)}/${n(list.length)}</strong></div><div class="ngw-tiles">${tilesHtml}</div></div>`;
    };

    const pipeCardsHtml = pipeGroupTiles.length ? `<div class="ngw-pipe-cards" role="group" aria-label="Nightly 门禁分组">${pipeGroupTiles.map((g) => {
      const on = selected && selected.id === g.id;
      const cntCls = g.bad ? 'bad-text' : g.warn ? 'ue2e-flaky-text' : g.good ? 'good-text' : 'muted';
      const sub = g.bad ? `${n(g.bad)} 失败${g.warn ? ` · ${n(g.warn)} 重试` : ''} · ${n(g.good)} 通过`
        : g.warn ? `${n(g.warn)} 重试/异常 · ${n(g.good)} 通过`
        : g.good === g.total ? '全部通过'
        : g.good ? `${n(g.good)} 通过 · ${n(g.total - g.good)} 未运行`
        : 'Job 明细待同步';
      return `<button type="button" class="ngw-pipe-card ${g.status}${on ? ' on' : ''}" data-ngw-tile="${esc(g.id)}" aria-pressed="${on}">
        <div class="ngw-pipe-top"><span class="ngw-pipe-name"><span class="e2eg-dot ${g.status}" aria-hidden="true"></span>${esc(g.name)}</span><strong class="${cntCls}">${n(g.good)}/${n(g.total)}</strong></div>
        <div class="ngw-pipe-sub"><span>${esc(sub)}</span><span class="ngw-pipe-act">${on ? '查看中 ›' : '明细 ›'}</span></div>
      </button>`;
    }).join('')}</div>` : '';

    const wallGroupsHtml = [...caseGroups].map(([k, list]) => renderGroupBox(k, list)).join('');

    // 3) Bottom Smart Inspector
    let inspectorHtml = `<div class="muted">${empty('点击上方任意方块查看详情')}</div>`;
    if (selected && selected.kind === 'case') {
      const pt = casePointForDay(selected, activeDay) || null;
      const latestPt = pt || selected.points.at(-1) || null;
      const st = selected.status;
      const stBadge = st === 'bad' ? badge('✕ 交付失败', 'bad') : st === 'warn' ? badge('▲ 评分异常', 'warn') : st === 'good' ? badge('✓ 交付通过', 'good') : badge('当日未运行', '');
      const runDays = visibleDays.filter((dy) => selected.byDay.has(dy));
      const passDays = runDays.filter((dy) => caseDayStatus(selected, dy) === 'good').length;

      // Diagnosis banner for failure / quality anomaly
      let diagHtml = '';
      if (pt && (st === 'bad' || st === 'warn')) {
        const missing = (pt.metrics || []).filter((m) => m.value == null).map((m) => `${m.label}${m.status ? ` (${m.status})` : ''}`);
        const msg = st === 'bad'
          ? `交付失败（run #${pt.run_id}）：用例流程未完成交付${missing.length ? `；缺失指标：${missing.join('、')}` : ''}。`
          : `交付已通过，但质量评分状态为「${qualityName(pt.quality_status)}」${missing.length ? `；异常/缺失指标：${missing.join('、')}` : ''}。`;
        diagHtml = `<div class="ngw-diag ${st}"><strong>${esc(activeDay)} 异常诊断：</strong>${esc(msg)}</div>`;
      }

      // Dated status strip (only dates with recorded data for this case)
      const datedDots = runDays.map((dy) => {
        const dst = caseDayStatus(selected, dy), cur = dy === activeDay;
        const p = casePointForDay(selected, dy);
        const mk = dst === 'bad' ? '✕' : dst === 'warn' ? '▲' : dst === 'good' ? '✓' : '−';
        const scoresTxt = (p?.metrics || []).map((m) => `${m.label} ${scoreText(m)}`).join(' · ');
        const desc = `${dy} · ${REAL_STATUS[realStatus(p.delivery)]} · ${qualityName(p.quality_status)}${scoresTxt ? ` · ${scoresTxt}` : ''} · 耗时 ${msText(p.duration_ms)} · run #${p.run_id}`;
        return `<button type="button" class="ngw-hist-item${cur ? ' on' : ''}" data-ngw-day="${esc(dy)}"${tip(desc)}><span class="ngw-hist-mk ${dst}">${mk}</span><span class="ngw-hist-dt">${esc(dy.slice(5, 10))}</span></button>`;
      }).join('');

      // Metrics KPIs + Single-metric trend switcher
      const metricMap = new Map();
      for (const p of selected.points) for (const m of p.metrics || []) if (!metricMap.has(metricKey(m))) metricMap.set(metricKey(m), { id: `${m.label}||${m.unit}`, key: metricKey(m), label: m.label, unit: m.unit });
      const realMetrics = [...metricMap.values(), { id: 'duration_ms', key: 'duration_ms', label: '运行耗时', unit: 'duration_ms' }];
      if (!realMetrics.some((m) => m.id === view.metric)) view.metric = realMetrics[0].id;
      const activeMetric = realMetrics.find((m) => m.id === view.metric) || realMetrics[0];

      const kpiCards = realMetrics.map((m) => {
        const isDur = m.unit === 'duration_ms';
        const found = !isDur && latestPt ? (latestPt.metrics || []).find((x) => metricKey(x) === m.key) : null;
        const val = isDur ? msText(latestPt?.duration_ms) : found ? `${scoreText(found)}${scoreSource(found)}` : '—';
        return `<div class="e2eg-kpi"><span>${esc(m.label)}</span><strong>${esc(val)}</strong></div>`;
      }).join('');

      const chartPts = selected.points.slice(-range);
      const isDur = activeMetric.unit === 'duration_ms';
      const activeFound = !isDur && latestPt ? (latestPt.metrics || []).find((x) => metricKey(x) === activeMetric.key) : null;
      const activeNow = isDur ? msText(latestPt?.duration_ms) : activeFound ? `${scoreText(activeFound)}${scoreSource(activeFound)}` : '—';
      const trendSvg = realTrendChart(chartPts, activeMetric);

      const runHref = pt?.url || latestPt?.url || activeRun?.url || '';
      inspectorHtml = `<div class="ngw-insp-head">
          <div class="ngw-insp-title">
            <span class="stabs-tag">${esc(selected.group)}</span>${stBadge}
            <h4>${esc(selected.name)}</h4>
            <span class="muted">近 ${n(range)} 天通过 ${n(passDays)}/${n(runDays.length)}</span>
          </div>
          <div class="e2eg-actions">
            <a class="btn primary" href="${esc(realCaseHref(selected.name))}">打开旅程报告 (real-e2e.html) ↗</a>
            ${/^https:\/\//.test(runHref) ? link(runHref, `GitHub Run${pt?.run_id ? ` #${esc(pt.run_id)}` : ''} ↗`, ' class="btn"') : ''}
          </div>
        </div>
        ${selected.spec ? `<div class="e2eg-drawer-sub"><code>${esc(selected.spec)}</code>${latestPt && !pt ? ` · 当前日期无记录，下方指标展示最近一次（${esc(scoreDay(latestPt.created_at) || '—')}）` : ''}</div>` : ''}
        ${diagHtml}
        <div class="ngw-hist-wrap">
          <div class="e2eg-drawer-label"><span>${esc(selected.name)} 有效执行记录（${n(runDays.length)} 天${runDays.length ? ` · ${esc(runDays[0].slice(5, 10))}${runDays.length > 1 ? ` ～ ${esc(runDays.at(-1).slice(5, 10))}` : ''}` : ''}）</span><span class="muted">点击日期切快照 · 旧 → 新</span></div>
          <div class="ngw-hist-strip">${datedDots}</div>
        </div>
        <div class="ngw-insp-grid">
          <div class="e2eg-kpis">${kpiCards}</div>
          <div class="e2eg-drawer-trend">
            <div class="e2eg-drawer-trend-head"><span>近 ${n(chartPts.length)} 次实测趋势 · ${pt ? activeDay : '最新'} ${esc(activeNow)}</span></div>
            <div class="e2eg-metric-tabs" role="group" aria-label="切换质量指标">${realMetrics.map((m) => `<button type="button" class="e2eg-metric-btn${m.id === activeMetric.id ? ' on' : ''}" data-ngw-metric="${esc(m.id)}">${esc(m.label)}</button>`).join('')}</div>
            ${trendSvg || '<div class="muted real-trend-empty">还没有可画的数值</div>'}
          </div>
        </div>`;
    } else if (selected && selected.kind === 'jobgroup') {
      const g = selected;
      // Preload jobs for visibleDays so each item's 7/14-day history strip populates automatically.
      for (const dy of visibleDays) {
        const r = runByDay.get(dy);
        if (r?.run_id) loadNightlyRunJobs(r.run_id, r.attempt || 1);
      }
      const stBadge = g.bad ? badge(`${n(g.bad)} 失败 · ${n(g.good)}/${n(g.total)} 通过`, 'bad')
        : g.warn ? badge(`${n(g.warn)} 重试/异常 · ${n(g.good)}/${n(g.total)} 通过`, 'warn')
        : g.good ? badge(`${n(g.good)}/${n(g.total)} 通过`, 'good')
        : badge('Job 明细待同步', '');
      const runHref = activeRun?.url || dayE2eRec?.run_url || '';
      const rowsHtml = g.items.map((item) => {
        const j = item.job, e2eSum = item.e2eSummary;
        const rowBadge = item.status === 'bad' ? badge('失败', 'bad')
          : item.status === 'warn' ? badge(e2eSum?.flaky ? '重试' : '异常', 'warn')
          : item.status === 'good' ? badge('通过', 'good')
          : badge(j?.conclusion === 'skipped' ? '跳过' : '待同步', '');
        const sub = item.failedSteps.length ? `失败步骤：${item.failedSteps.join(' → ')}`
          : e2eSum ? e2eSum.slices.map((s) => `${s.slice} (${s.totals?.passed ?? 0}/${s.totals?.tests ?? 0})`).join(' · ')
          : j ? (CONCLUSION_NAME[j.conclusion] || j.conclusion || '—')
          : `Run #${activeRun?.run_id || '—'} 待同步`;
        const metric = e2eSum ? `${n(e2eSum.passed)} / ${n(e2eSum.tests)}${e2eSum.failed ? ` · ${n(e2eSum.failed)} 失败` : e2eSum.flaky ? ` · ${n(e2eSum.flaky)} 重试` : ''}`
          : j?.duration_s != null ? dur(j.duration_s) : '—';
        const href = j?.url || item.e2eRecord?.run_url || activeRun?.url || '';
        const stripEntries = visibleDays.map((dy) => {
          const r = runByDay.get(dy);
          const dk = r?.run_id ? `${r.run_id}-${r.attempt || 1}` : '';
          const dJobs = dk ? (STATE.nightlyRunJobs[dk] || []) : [];
          const match = dJobs.find((dj) => {
            const b = nightlyJobBucket(dj.name);
            return b && b.group === item.group && b.short === item.short;
          });
          let st = 'empty', lbl = '未运行 / 待同步';
          if (match) {
            st = match.conclusion === 'success' ? 'good' : match.conclusion === 'skipped' ? 'empty' : ['failure', 'timed_out'].includes(match.conclusion) ? 'bad' : 'warn';
            lbl = CONCLUSION_NAME[match.conclusion] || match.conclusion || '未知';
          } else if (item.group === 'L2 Mocked') {
            const rec = (STATE.e2e?.records || []).find((er) => er?.status === 'ready' && er.reports?.length && (
              (r?.run_id && String(er.run_id) === String(r.run_id))
              || (!r?.run_id && ownBranch(er) && er.event !== 'pull_request' && er.event !== 'merge_group' && scoreDay(er.created_at) === dy)
            ));
            if (rec) {
              let f = 0, fl = 0, p = 0;
              for (const rep of reconcileRetryReports(rec.reports)) {
                const b = e2eSliceBucket(rep.slice);
                if (b && b.short === item.short) { f += rep.totals.failed; fl += rep.totals.flaky; p += rep.totals.passed; }
              }
              if (f + fl + p > 0) {
                st = f > 0 ? 'bad' : fl > 0 ? 'warn' : 'good';
                lbl = f > 0 ? `失败 ${f}` : fl > 0 ? `重试 ${fl}` : `通过 ${p}`;
              }
            }
          }
          return { day: dy, status: st, tip: `${dy.slice(5, 10)} · ${lbl}${r?.run_id ? ` · Run #${r.run_id}` : ''}` };
        });
        const stripHtml = renderRowHistStrip(stripEntries.filter((e) => e.status !== 'empty'), activeDay);
        return `<div class="e2eg-row ${item.status === 'bad' ? 'failed' : item.status === 'warn' ? 'flaky' : item.status === 'good' ? 'passed' : 'skipped'} ngw-job-row">
          <div class="e2eg-row-main">
            <div class="e2eg-row-top">${rowBadge}<span class="stabs-tag">${esc(item.short)}</span><span class="e2eg-row-title" title="${esc(item.name)}">${esc(item.name)}</span></div>
            <div class="e2eg-row-sub"><code>${esc(sub)}</code></div>
          </div>
          <div class="e2eg-row-right">
            ${stripHtml}
            <span class="e2eg-row-metric">${esc(metric)}</span>
            ${/^https:\/\//.test(href) ? link(href, '日志 ↗', ' class="e2eg-row-action"') : ''}
          </div>
        </div>`;
      }).join('');
      const pendingNote = g.items.every((i) => i.pendingSync && !i.e2eSummary)
        ? `<div class="ngw-diag warn"><strong>该日 Run #${esc(activeRun?.run_id || '—')} 的 Job 明细尚在同步队列中：</strong>可点击上方前一日查看完整历史，或直接点击右侧查看 GitHub Run。</div>` : '';
      inspectorHtml = `<div class="ngw-insp-head">
          <div class="ngw-insp-title"><span class="stabs-tag">Nightly 分组</span>${stBadge}<h4>${esc(g.name)}</h4></div>
          <div class="e2eg-actions">
            ${/^https:\/\//.test(runHref) ? link(runHref, `GitHub Run #${esc(activeRun?.run_id || dayE2eRec?.run_id || '')} ↗`, ' class="btn primary"') : ''}
          </div>
        </div>
        ${pendingNote}
        <div class="ngw-job-list">${rowsHtml}</div>`;
    }

    // 1.5) Nightly strict pass rate + AI composite score KPIs & trend charts across visibleDays
    const nightlyCaseScore10 = (pt) => {
      const ms = pt?.metrics || [];
      const pick = ms.find((m) => m.value != null && /race|held-out|judge total|rubric/i.test(m.label || ''))
        || ms.find((m) => m.value != null && (m.unit === 'ratio' || m.unit === 'score100'));
      if (!pick) return null;
      const v = Number(pick.value);
      if (!Number.isFinite(v) || v < 0) return null;
      return pick.unit === 'ratio' ? Math.min(10, v * 10) : Math.min(10, v / 10);
    };
    for (const dy of visibleDays) {
      const r = runByDay.get(dy);
      if (r?.run_id) loadNightlyRunJobs(r.run_id, r.attempt || 1);
    }
    const nightlyTrendPts = visibleDays.map((dy) => {
      const r = runByDay.get(dy);
      const e2eRec = findDayE2eRec(dy);
      let mPassed = 0, mFlaky = 0, mFailed = 0, mSkipped = 0;
      for (const rep of reconcileRetryReports(e2eRec?.reports)) {
        mPassed += rep.totals.passed;
        mFlaky += rep.totals.flaky;
        mFailed += rep.totals.failed;
        mSkipped += rep.totals.skipped;
      }
      let rPassed = 0, rDeliveryPassed = 0, rFailed = 0, rSkipped = 0, aiAnom = 0, realFromJobs = false;
      const aiVals = [];
      for (const c of realCases) {
        const pt = casePointForDay(c, dy);
        if (!pt) continue;
        const qualBad = ['error', 'failed'].includes(pt.quality_status);
        if (pt.delivery === 'passed') rDeliveryPassed += 1;
        if (pt.delivery === 'passed' && !qualBad) rPassed += 1;
        else if (pt.delivery === 'failed' || qualBad) rFailed += 1;
        else rSkipped += 1;
        if (pt.delivery === 'failed' || qualBad) aiAnom += 1;
        const sc = nightlyCaseScore10(pt);
        if (sc != null) aiVals.push(sc);
      }
      if (rPassed + rFailed === 0 && r?.run_id) {
        const dJobs = STATE.nightlyRunJobs[`${r.run_id}-${r.attempt || 1}`] || [];
        const l4Jobs = dJobs.filter((j) => nightlyJobBucket(j.name)?.group === 'L4 Real E2E 分片');
        for (const j of l4Jobs) {
          if (j.conclusion === 'success') { rPassed += 1; rDeliveryPassed += 1; }
          else if (['failure', 'timed_out'].includes(j.conclusion)) { rFailed += 1; aiAnom += 1; }
          else if (['skipped', 'cancelled'].includes(j.conclusion)) { rSkipped += 1; }
        }
        if (rPassed + rFailed > 0) realFromJobs = true;
      }
      // Job shards describe delivery health, not case-level statistics.
      const caseRealPassed = realFromJobs ? 0 : rPassed;
      const caseRealFailed = realFromJobs ? 0 : rFailed;
      const passed = mPassed + caseRealPassed, flaky = mFlaky, failed = mFailed + caseRealFailed, skipped = mSkipped + rSkipped;
      const executed = passed + flaky + failed;
      const realExec = caseRealPassed + caseRealFailed;
      return {
        day: dy, run_id: r?.run_id || e2eRec?.run_id || '',
        passed, flaky, failed, skipped, executed,
        mockedTotal: mPassed + mFlaky + mFailed, mockedPassed: mPassed,
        realTotal: realExec, realPassed: caseRealPassed, realFromJobs, partial: realExec === 0,
        passRate: e2eRec && !e2eRec.reports.some((rep) => rep.rerun_unknown) && realExec > 0 && !realFromJobs && executed > 0 ? (passed / executed) * 100 : null,
        aiAvg: aiVals.length ? aiVals.reduce((a, b) => a + b, 0) / aiVals.length : null,
        aiScored: aiVals.length, aiTotal: realExec + rSkipped, aiAnom,
        realDeliveryRate: realExec > 0 ? (rDeliveryPassed / realExec) * 100 : null,
      };
    });
    const activePt = nightlyTrendPts.find((p) => p.day === activeDay && p.passRate != null) || null;
    const activeIdx = activePt ? nightlyTrendPts.findIndex((p) => p.day === activePt.day) : -1;
    const prevPt = activeIdx > 0 ? [...nightlyTrendPts.slice(0, activeIdx)].reverse().find((p) => p.passRate != null && !p.partial) || null : null;
    const activeAiPt = nightlyTrendPts.find((p) => p.day === activeDay && p.aiAvg != null) || [...nightlyTrendPts].reverse().find((p) => p.aiAvg != null) || null;
    const activeAiIdx = activeAiPt ? nightlyTrendPts.findIndex((p) => p.day === activeAiPt.day) : -1;
    const prevAiPt = activeAiIdx > 0 ? [...nightlyTrendPts.slice(0, activeAiIdx)].reverse().find((p) => p.aiAvg != null) || null : null;
    const passPts = nightlyTrendPts.filter((p) => p.passRate != null && p.executed > 0);
    const aiTrendPts = nightlyTrendPts.filter((p) => p.aiAvg != null || p.realDeliveryRate != null);
    let nightlyTrendHtml = '';
    if (passPts.length || aiTrendPts.length) {
      const W = 640, H = 196, L = 44, R = 16, T = 18, B = 32;
      const plotW = W - L - R, plotH = H - T - B, cnt = passPts.length;
      const step = plotW / Math.max(cnt, 1), barW = Math.max(8, Math.min(26, step * 0.56));
      const xs = passPts.map((_, i) => L + step * (i + 0.5));
      const yPct = (v) => T + ((100 - Math.max(0, Math.min(100, v))) / 100) * plotH;
      const maxCases = Math.max(...passPts.map((p) => p.executed), 1);
      const grid = [0, 50, 100].map((v) => {
        const y = yPct(v).toFixed(1);
        return `<line class="ue2e-grid" x1="${L}" y1="${y}" x2="${W - R}" y2="${y}"/><text class="ue2e-axis-txt" x="${L - 7}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end">${v}%</text>`;
      }).join('');
      const bars = passPts.map((p, i) => {
        const x0 = (xs[i] - barW / 2).toFixed(1);
        const hi = p.day === activeDay ? `<rect class="ue2e-slot-active" x="${(xs[i] - step / 2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${plotH}" rx="4"/>` : '';
        let passH = (p.passed / maxCases) * plotH;
        const flakyH = p.flaky > 0 ? Math.max(4, (p.flaky / maxCases) * plotH) : 0;
        const failH = p.failed > 0 ? Math.max(4, (p.failed / maxCases) * plotH) : 0;
        const totalH = (p.executed / maxCases) * plotH;
        if (passH > 0) passH = Math.max(2, totalH - flakyH - failH);
        let curY = T + plotH;
        const segs = [['ue2e-bar-pass', passH], ['ue2e-bar-flaky', flakyH], ['ue2e-bar-fail', failH]].map(([cls, h]) => {
          if (h <= 0) return '';
          curY -= h;
          return `<rect class="${cls}" x="${x0}" y="${curY.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="1"/>`;
        }).join('');
        return hi + segs;
      }).join('');
      let lineD = '', started = false, lastRate = null;
      const dots = [], hits = [], xLabels = [];
      const labelEvery = cnt > 10 ? 2 : 1;
      passPts.forEach((p, i) => {
        const cx = xs[i], rate = p.passRate;
        const dropped = !p.partial && rate != null && lastRate != null && (lastRate - rate) >= 5;
        const tipTxt = [
          `${p.day}${p.run_id ? ` · Run #${p.run_id}` : ''}`,
          `严格通过率${p.partial ? "（仅 Mocked，Real 用例数据缺失）" : ""}：${rate === 100 ? '100%' : `${rate.toFixed(1)}%`}（首次通过 ${p.passed}/${p.executed}）`,
          `PASS ${p.passed} · FLAKY ${p.flaky} · FAIL ${p.failed}${p.mockedTotal && p.realTotal ? `（Mocked ${p.mockedPassed}/${p.mockedTotal} · Real ${p.realPassed}/${p.realTotal}）` : ''}`,
          '点击切换到该日快照',
        ].filter(Boolean).join('\n');
        const cy = yPct(rate);
        lineD += `${started ? 'L' : 'M'}${cx.toFixed(1)},${cy.toFixed(1)} `;
        started = true;
        if (dropped) dots.push(`<circle class="ue2e-dot-reg-halo" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7.5"/>`);
        dots.push(`<circle class="ue2e-dot-rate${dropped ? ' regressed' : ''}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.8"/>`);
        if (i === cnt - 1 || p.day === activeDay || dropped || cnt <= 7) {
          const lbl = (rate === 100 ? '100%' : `${rate.toFixed(1)}%`) + (p.partial ? '*' : '');
          dots.push(`<text class="ue2e-val-lbl${dropped ? ' regressed' : ''}" x="${cx.toFixed(1)}" y="${Math.max(T + 10, cy - 8).toFixed(1)}" text-anchor="middle">${lbl}</text>`);
        }
        lastRate = p.partial ? null : rate;
        if (i % labelEvery === 0 || i === cnt - 1) {
          xLabels.push(`<text class="ue2e-axis-txt" x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle">${esc(p.day.slice(5, 10))}</text>`);
        }
        hits.push(`<rect class="ue2e-hit" data-ngw-day="${esc(p.day)}" x="${(cx - step / 2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${plotH}"${tip(tipTxt)}><title>${esc(tipTxt)}</title></rect>`);
      });

      // Right chart: Nightly AI composite score (0-10) & Real E2E delivery pass rate (0-100%)
      const R2 = 42, plotW2 = W - L - R2, cnt2 = aiTrendPts.length, step2 = plotW2 / Math.max(cnt2, 1);
      const labelEvery2 = cnt2 > 10 ? 2 : 1;
      const xs2 = aiTrendPts.map((_, i) => L + step2 * (i + 0.5));
      const ySc = (v) => T + ((10 - Math.max(0, Math.min(10, v))) / 10) * plotH;
      const aiGrid = [0, 5, 10].map((v, idx) => {
        const y = ySc(v).toFixed(1);
        return `<line class="ue2e-grid" x1="${L}" y1="${y}" x2="${W - R2}" y2="${y}"/><text class="ue2e-axis-txt ue2e-y-left" x="${L - 7}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end">${v}</text><text class="ue2e-axis-txt ue2e-y-right" x="${W - R2 + 7}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="start">${idx * 50}%</text>`;
      }).join('');
      let aiLine = '', dlLine = '', dlStarted = false, lastAi = null;
      const aiPts = [], aiDots = [], aiHits = [], aiXLabels = [], aiBg = [];
      aiTrendPts.forEach((p, i) => {
        const cx = xs2[i], ai = p.aiAvg, dl = p.realDeliveryRate;
        if (p.day === activeDay) aiBg.push(`<rect class="ue2e-slot-active" x="${(cx - step2 / 2).toFixed(1)}" y="${T}" width="${step2.toFixed(1)}" height="${plotH}" rx="4"/>`);
        const aiDrop = ai != null && lastAi != null && (lastAi - ai) >= 0.5;
        const tipTxt = [
          `${p.day}${p.run_id ? ` · Run #${p.run_id}` : ''}`,
          ai != null ? `Nightly AI 综合均分：${ai.toFixed(2)} / 10（已评分 ${p.aiScored}/${p.aiTotal} 场景 · 异常 ${p.aiAnom}）` : '当日无 AI 评分数据',
          dl != null ? `Real E2E 交付通过率：${dl === 100 ? '100%' : `${dl.toFixed(1)}%`}（${p.realPassed}/${p.realTotal}）` : '',
          '点击切换到该日快照',
        ].filter(Boolean).join('\n');
        if (dl != null) {
          const cy = yPct(dl);
          dlLine += `${dlStarted ? 'L' : 'M'}${cx.toFixed(1)},${cy.toFixed(1)} `;
          dlStarted = true;
          aiDots.push(`<circle class="ue2e-dot-cp" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.2"/>`);
        } else dlStarted = false;
        if (ai != null) {
          const cy = ySc(ai);
          aiLine += `${aiPts.length ? 'L' : 'M'}${cx.toFixed(1)},${cy.toFixed(1)} `;
          aiPts.push([cx, cy]);
          if (aiDrop) aiDots.push(`<circle class="ue2e-dot-reg-halo" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7.5"/>`);
          aiDots.push(`<circle class="ue2e-dot-ai${aiDrop ? ' regressed' : ''}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.8"/>`);
          if (i === cnt2 - 1 || p.day === activeDay || aiDrop || cnt2 <= 7) {
            aiDots.push(`<text class="ue2e-val-lbl${aiDrop ? ' regressed' : ''}" x="${cx.toFixed(1)}" y="${Math.max(T + 10, cy - 8).toFixed(1)}" text-anchor="middle">${ai.toFixed(2)}</text>`);
          }
          lastAi = ai;
        }
        if (i % labelEvery2 === 0 || i === cnt2 - 1) {
          aiXLabels.push(`<text class="ue2e-axis-txt" x="${cx.toFixed(1)}" y="${H - 10}" text-anchor="middle">${esc(p.day.slice(5, 10))}</text>`);
        }
        aiHits.push(`<rect class="ue2e-hit" data-ngw-day="${esc(p.day)}" x="${(cx - step2 / 2).toFixed(1)}" y="${T}" width="${step2.toFixed(1)}" height="${plotH}"${tip(tipTxt)}><title>${esc(tipTxt)}</title></rect>`);
      });
      const baseY2 = (T + plotH).toFixed(1);
      const aiArea = aiPts.length > 1 ? `${aiPts.map(([x, y], idx) => `${idx ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} L${aiPts[aiPts.length - 1][0].toFixed(1)},${baseY2} L${aiPts[0][0].toFixed(1)},${baseY2} Z` : '';

      const tone = !activePt ? '' : activePt.partial ? 'warn' : activePt.passRate === 100 ? 'good' : activePt.failed ? 'bad' : 'warn';
      const kpiSub = !activePt ? '该日用例统计数据不完整，暂不计算严格通过率'
        : `首次通过 ${n(activePt.passed)} / ${n(activePt.executed)} · ${n(activePt.failed)} FAIL · ${n(activePt.flaky)} FLAKY`
          + (activePt.mockedTotal && activePt.realTotal
            ? `（Mocked ${n(activePt.mockedPassed)}/${n(activePt.mockedTotal)} · ${activePt.realFromJobs ? 'Real 分片' : 'Real'} ${n(activePt.realPassed)}/${n(activePt.realTotal)}）`
            : activePt.mockedTotal && !activePt.realTotal
              ? `（仅 Mocked ${n(activePt.mockedPassed)}/${n(activePt.mockedTotal)} · Real 用例数据缺失，非完整通过率）`
              : '');
      const aiTone = !activeAiPt ? '' : activeAiPt.aiAvg >= 8 ? 'good' : activeAiPt.aiAvg >= 6 ? 'warn' : 'bad';
      const aiSub = !activeAiPt ? '所选窗口内暂无 Real E2E AI 评分'
        : `${activeAiPt.day}${activeAiPt.run_id ? ` · #${activeAiPt.run_id}` : ''} · 已评分 ${n(activeAiPt.aiScored)} 场景 · 异常 ${n(activeAiPt.aiAnom)}（DRB / TC / PUCT）`;
      nightlyTrendHtml = `<div class="ngw-kpis">
        <div class="card ngw-rate-kpi">
          <div class="label"><span>Nightly 严格通过率</span>${activePt?.partial ? badge('仅 Mocked', 'warn') : ue2eDelta(activePt?.passRate ?? null, prevPt?.passRate ?? null, { suffix: '%' })}</div>
          <div class="value ${tone ? `${tone}-text` : ''}">${activePt?.passRate != null ? pct(activePt.passRate) : '—'}</div>
          <div class="foot">${esc(activePt?.day || activeDay || '—')}${activePt?.run_id ? ` · #${esc(activePt.run_id)}` : ''} · ${esc(kpiSub)}</div>
        </div>
        <div class="card ngw-rate-kpi">
          <div class="label"><span>Nightly AI 综合均分</span>${ue2eDelta(activeAiPt?.aiAvg ?? null, prevAiPt?.aiAvg ?? null, { digits: 2 })}</div>
          <div class="value ${aiTone ? `${aiTone}-text` : ''}">${activeAiPt?.aiAvg != null ? `${activeAiPt.aiAvg.toFixed(2)}<small> / 10</small>` : '—'}</div>
          <div class="foot">${esc(aiSub)}</div>
        </div>
      </div>
      <div class="ue2e-charts-grid">
        <div class="card ngw-trend-card">
          <div class="ngw-trend-head"><strong>Nightly 严格通过率趋势（近 ${n(range)} 天）</strong><span class="muted">点击柱子切换日期快照 · * 仅 Mocked</span></div>
          <div class="ue2e-chart-wrap"><svg class="ue2e-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Nightly 严格通过率趋势">${grid}<line class="ue2e-axis" x1="${L}" y1="${T + plotH}" x2="${W - R}" y2="${T + plotH}"/>${bars}${lineD ? `<path class="ue2e-line-rate" d="${lineD}"/>` : ''}${dots.join('')}${xLabels.join('')}${hits.join('')}</svg></div>
          <div class="legend ue2e-legend"><span><i style="background:var(--good)"></i>PASS 首次通过</span><span><i style="background:var(--warning)"></i>FLAKY 重试通过</span><span><i style="background:var(--critical)"></i>FAIL 失败</span><span><i style="background:var(--s1)"></i>严格通过率 %</span></div>
        </div>
        <div class="card ngw-trend-card">
          <div class="ngw-trend-head"><strong>Nightly AI 综合均分趋势（近 ${n(range)} 天）</strong><span class="muted">左轴 AI 均分（0–10）· 右轴 交付通过率</span></div>
          ${aiPts.length ? `<div class="ue2e-chart-wrap"><svg class="ue2e-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Nightly AI 综合均分趋势">${aiGrid}${aiBg.join('')}<line class="ue2e-axis" x1="${L}" y1="${T + plotH}" x2="${W - R2}" y2="${T + plotH}"/>${aiArea ? `<path class="ue2e-area-ai" d="${aiArea}"/>` : ''}${dlLine ? `<path class="ue2e-line-cp" d="${dlLine}"/>` : ''}${aiLine ? `<path class="ue2e-line-ai" d="${aiLine}"/>` : ''}${aiDots.join('')}${aiXLabels.join('')}${aiHits.join('')}</svg></div>
          <div class="legend ue2e-legend"><span><i style="background:var(--s1)"></i>AI 综合均分（左轴 0–10）</span><span><i style="background:var(--s3)"></i>Real E2E 交付通过率（右轴 0–100%）</span></div>` : '<div class="empty">所选窗口内暂无 Nightly AI 评分数据</div>'}
        </div>
      </div>`;
    }

    // 1.8) Nightly current issues & skipped/unrun focus panel (placed above panoramic wall)
    const ngwFailed = [], ngwFlaky = [], ngwSkipped = [];
    for (const c of realCases) {
      const pt = casePointForDay(c, activeDay);
      if (!pt) {
        ngwSkipped.push({
          badgeText: '未运行', tone: 'warn', cardCls: 'flaky',
          title: c.name, sub: c.spec || c.group, tag: `Real E2E · ${c.group}`,
          detail: `${activeDay} 当日未执行该 Real E2E 用例`,
          href: realCaseHref(c.name), linkLabel: '旅程报告 ↗', durText: '',
        });
        continue;
      }
      const qualBad = ['error', 'failed'].includes(pt.quality_status);
      if (pt.delivery === 'failed' || qualBad) {
        const missing = (pt.metrics || []).filter((m) => m.value == null).map((m) => `${m.label}${m.status ? ` (${m.status})` : ''}`);
        ngwFailed.push({
          badgeText: pt.delivery === 'failed' ? 'FAIL' : '评分异常',
          tone: pt.delivery === 'failed' ? 'bad' : 'warn',
          cardCls: pt.delivery === 'failed' ? 'fail' : 'flaky',
          title: c.name, sub: c.spec || c.group, tag: `Real E2E · ${c.group}`,
          detail: pt.delivery === 'failed'
            ? `交付失败（run #${pt.run_id}）${missing.length ? `；缺失指标：${missing.join('、')}` : ''}`
            : `交付通过但评分状态为「${qualityName(pt.quality_status)}」${missing.length ? `；异常/缺失指标：${missing.join('、')}` : ''}`,
          href: realCaseHref(c.name), linkLabel: '旅程报告 ↗', durText: msText(pt.duration_ms),
        });
      } else if (pt.delivery !== 'passed') {
        ngwSkipped.push({
          badgeText: '未运行', tone: 'warn', cardCls: 'flaky',
          title: c.name, sub: c.spec || c.group, tag: `Real E2E · ${c.group}`,
          detail: `状态：${pt.delivery || '未知'}`,
          href: realCaseHref(c.name), linkLabel: '旅程报告 ↗', durText: msText(pt.duration_ms),
        });
      }
    }
    const dayStepsDoc = dayE2eRec ? STATE.e2eSteps[e2eDataKey(dayE2eRec)] : null;
    const stepSliceNames = new Set((dayStepsDoc?.slices || []).map((sl) => sl?.slice).filter((s) => typeof s === 'string'));
    const retriedPassedKeys = new Set();
    for (const sl of dayStepsDoc?.slices || []) {
      if (typeof sl?.slice !== 'string' || !sl.slice.endsWith('-retry') || !Array.isArray(sl.cases)) continue;
      const baseSlice = sl.slice.slice(0, -6);
      if (!stepSliceNames.has(baseSlice)) continue;
      for (const c of sl.cases) {
        if (!c || typeof c.title !== 'string') continue;
        if (c.status === 'passed' || c.status === 'flaky') {
          const file = typeof c.file === 'string' ? c.file : '';
          retriedPassedKeys.add(`${baseSlice}||${file}||${c.title}`);
        }
      }
    }
    for (const sl of dayStepsDoc?.slices || []) {
      if (typeof sl?.slice !== 'string' || !Array.isArray(sl.cases)) continue;
      if (sl.slice.endsWith('-retry') && stepSliceNames.has(sl.slice.slice(0, -6))) continue;
      for (const c of sl.cases) {
        if (!c || typeof c.title !== 'string') continue;
        const file = typeof c.file === 'string' ? c.file : '';
        const key = JSON.stringify([sl.slice, file, c.title]);
        const viewer = e2eCaseViewer(dayE2eRec, sl.slice, key, c.html);
        if (c.status === 'failed' && retriedPassedKeys.has(`${sl.slice}||${file}||${c.title}`)) {
          ngwFlaky.push({
            badgeText: 'FLAKY', tone: 'warn', cardCls: 'flaky',
            title: c.title, sub: file, tag: sl.slice,
            detail: '首次执行失败，-retry 重试后通过',
            href: viewer, linkLabel: '执行记录 ↗', durText: msText(c.duration_ms),
          });
        } else if (c.status === 'failed') {
          ngwFailed.push({
            badgeText: 'FAIL', tone: 'bad', cardCls: 'fail',
            title: c.title, sub: file, tag: sl.slice,
            detail: c.error || 'Mocked E2E 用例执行失败，详见执行记录',
            href: viewer, linkLabel: '执行记录 ↗', durText: msText(c.duration_ms),
          });
        } else if (c.status === 'flaky') {
          ngwFlaky.push({
            badgeText: 'FLAKY', tone: 'warn', cardCls: 'flaky',
            title: c.title, sub: file, tag: sl.slice,
            detail: c.error || '首次执行失败，重试后通过',
            href: viewer, linkLabel: '执行记录 ↗', durText: msText(c.duration_ms),
          });
        } else if (c.status === 'skipped') {
          ngwSkipped.push({
            badgeText: 'SKIPPED', tone: 'warn', cardCls: 'flaky',
            title: c.title, sub: file, tag: sl.slice,
            detail: 'Mocked E2E 用例在本次运行中被跳过',
            href: viewer, linkLabel: '执行记录 ↗', durText: '',
          });
        }
      }
    }
    for (const jt of jobTiles) {
      if (jt.pendingSync) continue;
      const href = jt.job?.url || activeRun?.url || '';
      if (jt.status === 'bad') {
        ngwFailed.push({
          badgeText: 'JOB 失败', tone: 'bad', cardCls: 'fail',
          title: jt.name, sub: jt.short, tag: jt.group,
          detail: jt.failedSteps.length ? `失败步骤：${jt.failedSteps.join(' → ')}` : `Job 结论：${CONCLUSION_NAME[jt.job?.conclusion] || jt.job?.conclusion || '失败'}`,
          href: /^https:\/\//.test(href) ? href : '', linkLabel: '日志 ↗', durText: jt.job?.duration_s != null ? dur(jt.job.duration_s) : '',
        });
      } else if (jt.job && ['skipped', 'cancelled'].includes(jt.job.conclusion)) {
        ngwSkipped.push({
          badgeText: jt.job.conclusion === 'cancelled' ? '已取消' : '跳过', tone: 'warn', cardCls: 'flaky',
          title: jt.name, sub: jt.short, tag: jt.group,
          detail: `Job 结论：${CONCLUSION_NAME[jt.job.conclusion] || jt.job.conclusion}`,
          href: /^https:\/\//.test(href) ? href : '', linkLabel: '日志 ↗', durText: jt.job?.duration_s != null ? dur(jt.job.duration_s) : '',
        });
      }
    }
    const NGW_ISSUE_PREVIEW = 4;
    const renderNgwIssueCards = (list) => `<div class="ue2e-issue-list">${list.map((item) => `<article class="ue2e-issue-card ${item.cardCls}">
      <div class="ue2e-issue-top">
        <div class="ue2e-issue-title">${badge(item.badgeText, item.tone)}<strong>${esc(item.title)}</strong>${item.sub ? `<code>${esc(item.sub)}</code>` : ''}</div>
        <div class="ue2e-issue-meta"><span class="ue2e-tag">${esc(item.tag)}</span>${item.durText ? `<span>${esc(item.durText)}</span>` : ''}${item.href ? `<a class="btn small" href="${esc(item.href)}" target="_blank" rel="noopener">${esc(item.linkLabel)}</a>` : ''}</div>
      </div>${item.detail ? `<p class="ue2e-issue-detail">${esc(item.detail)}</p>` : ''}</article>`).join('')}</div>`;
    const renderNgwIssueGroup = (heading, subText, list) => {
      if (!list.length) return '';
      const headItems = list.slice(0, NGW_ISSUE_PREVIEW);
      const restItems = list.slice(NGW_ISSUE_PREVIEW);
      const moreHtml = restItems.length
        ? `<details class="ue2e-hotspots" style="margin-top:8px"><summary>展开其余 ${n(restItems.length)} 项（共 ${n(list.length)} 项）</summary>${renderNgwIssueCards(restItems)}</details>`
        : '';
      return `<div class="ue2e-issue-group"><h4>${heading} <span class="sub">${esc(subText)}</span></h4>${renderNgwIssueCards(headItems)}${moreHtml}</div>`;
    };
    let nightlyIssuesBody = '';
    if (!ngwFailed.length && !ngwFlaky.length && !ngwSkipped.length) {
      nightlyIssuesBody = `<div class="ue2e-all-pass"><strong>✓ ${esc(activeDay || '当日')} Nightly 全部通过</strong><span>失败/异常 0 · 重试 0 · 未执行/跳过 0</span></div>`;
    } else {
      nightlyIssuesBody = renderNgwIssueGroup('失败 / 异常用例 · FAIL', `${n(ngwFailed.length)} 项（含交付失败、评分异常与失败 Job）`, ngwFailed)
        + renderNgwIssueGroup('重试后通过 · FLAKY', `${n(ngwFlaky.length)} 项（首次失败、重试通过）`, ngwFlaky)
        + renderNgwIssueGroup('未执行或跳过的用例 · NOT_RUN / SKIPPED', `${n(ngwSkipped.length)} 项（当日未执行、跳过或取消，与失败分开展示）`, ngwSkipped);
    }
    const nightlyIssuesHtml = `<div class="card ue2e-issues-card ngw-issues-card"><h3>当前问题与回退聚焦 <span class="sub">${esc(activeDay || '最新')} Nightly · 失败 / 异常与未执行 / 跳过分列展示</span></h3>${nightlyIssuesBody}</div>`;

    const sameDayRunsHtml = activeDayRuns.length > 1
      ? `<div class="ngw-run-picker" role="group" aria-label="当日多次运行切换"><span class="muted small">${esc(activeDay)} 共 ${n(activeDayRuns.length)} 次运行：</span>${activeDayRuns.map((r) => {
          const isOn = activeRun && String(r.run_id) === String(activeRun.run_id);
          const timeStr = r.created_at ? new Date(Date.parse(r.created_at) + 8 * 3600000).toISOString().slice(11, 16) : '';
          const evLbl = r.event === 'workflow_dispatch' ? '手动' : r.event === 'schedule' ? '定时' : (r.event || '');
          const resLbl = CONCLUSION_NAME[r.conclusion] || r.conclusion || '状态未知';
          return `<button type="button" class="btn small${isOn ? ' primary' : ''}" data-ngw-run="${esc(r.run_id)}">${esc(timeStr)} ${esc(evLbl)} · ${esc(resLbl)} (#${esc(r.run_id)})</button>`;
        }).join('')}</div>`
      : '';

    return `${html}<div class="ngw-board">
      <div class="card ngw-cal">
        <div class="ngw-cal-top">
          <div class="ngw-cal-left"><strong>近 ${n(range)} 天 Nightly 门禁日历</strong><span class="muted">${runMeta}</span></div>
          <div class="seg" role="group" aria-label="切换时间窗口">${[7, 14].map((r) => `<button type="button" class="${range === r ? 'on' : ''}" data-ngw-range="${r}">近 ${r} 天</button>`).join('')}</div>
        </div>
        <div class="ngw-day-strip">${dayStripHtml}</div>
        ${sameDayRunsHtml}
      </div>
      ${!dayHasE2eData(activeDay) ? `<div class="banner warn"><div><strong>${esc(activeDay)} 尚未读取到 E2E 用例数据</strong><div>该日 Nightly 运行已列出；可能尚未产出或尚未采集到 E2E 报告。严格通过率：—，请查看所选运行状态与 Job 日志。</div></div></div>` : ''}
      ${nightlyTrendHtml}
      ${nightlyIssuesHtml}
      <div class="card ngw-wall">
        <div class="ngw-wall-head">
          <div class="ngw-wall-title"><h3>${esc(activeDay || '最新')} 全景健康墙</h3>${wallSummaryBadge}</div>
          <div class="ngw-legend"><span><i class="ngw-lg good"></i>通过</span><span><i class="ngw-lg bad"></i>失败</span><span><i class="ngw-lg warn"></i>评分异常</span><span><i class="ngw-lg empty"></i>未运行</span><span class="muted">· 色块底条 = 近 ${n(range)} 天轨迹</span></div>
        </div>
        ${pipeCardsHtml}
        <div class="ngw-groups">${wallGroupsHtml}</div>
      </div>
      <div class="card ngw-inspector" aria-label="选中项详情检查器">${inspectorHtml}</div>
    </div>`;
  }

  // E2E run records: each unexpired e2e-results on the board lists its Playwright
  // cases and execution history; HTML stays only as long as the Actions artifact.
  const E2E_NAME = { failed: '失败', flaky: '重试通过', skipped: '跳过', passed: '通过' };
  const E2E_TONE = { failed: 'bad', flaky: 'warn', skipped: '', passed: 'good' };
  const E2E_ORDER = ['failed', 'flaky', 'skipped', 'passed'];
  const E2E_MARK = { failed: '×', flaky: '↻', skipped: '−', passed: '✓' };
  const msText = (v) => (v == null ? '—' : v < 1000 ? `${Math.round(v)}ms` : v < 60000 ? `${(v / 1000).toFixed(1)}s` : dur(v / 1000));
  const hostedSlice = (r, slice) => r.reports?.some((rep) => rep.slice === slice && rep.html === `e2e/${r.artifact_id}/${slice}/index.html`);
  function caseHTMLPath(c, r, slice) {
    const path = typeof c.html === 'string' ? c.html : '';
    // The index is authoritative after Pages attaches bundles. A cached steps file
    // must not link to a report which this deployment could not host.
    if (!hostedSlice(r, slice) || !/^\d+$/.test(String(r.artifact_id)) || !/^[A-Za-z0-9_@+=-][A-Za-z0-9._@+=-]{0,127}$/.test(slice)
        || !path.startsWith('data/') || !path.endsWith('.html')
        || !path.split('/').every(p => p && [...p].length <= 128 && p !== '.' && p !== '..' && !/[\\\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(p))) return '';
    const href = `./e2e/${r.artifact_id}/${encodeURIComponent(slice)}/${path.split('/').map(encodeURIComponent).join('/')}`;
    return href;
  }
  const e2eDataKey = (r) => `${r.artifact_id}:${r.version}:${r.bundle || ''}`;
  function lineRunIds() {
    const d = lineSection(STATE.snap, 'ci')?.data, ids = new Set();
    for (const lane of d?.lanes?.lanes || []) for (const day of lane.days || []) for (const cell of day || []) ids.add(cell.id);
    for (const run of d?.recent_runs || []) ids.add(run.id);
    return ids;
  }
  function e2eRecords() {
    const ids = lineRunIds();
    return (STATE.e2e?.records || []).filter(r => ids.has(r.run_id) && /^data\/e2e\/\d+\.json$/.test(r.steps || ''));
  }
  const E2E_HISTORY_HIDDEN_SLICES = new Set(['desktop-evidence-desktop-runs-mocked']);
  function e2eCaseGroups() {
    const groups = new Map();
    // Slices shown in the case matrix above are not listed again in the execution history.
    const shown = e2eBoardSlices();
    for (const record of e2eRecords()) {
      const doc = STATE.e2eSteps[e2eDataKey(record)];
      for (const slice of doc?.slices || []) {
        if (typeof slice?.slice !== 'string' || !Array.isArray(slice.cases) || shown.has(slice.slice) || E2E_HISTORY_HIDDEN_SLICES.has(slice.slice)) continue;
        for (const [position, c] of slice.cases.entries()) {
          if (!c || typeof c.title !== 'string' || !E2E_ORDER.includes(c.status)) continue;
          const file = typeof c.file === 'string' ? c.file : '';
          // Lines move as specs are edited. Only slice + file + title identify a case.
          const key = JSON.stringify([slice.slice, file, c.title]);
          if (!groups.has(slice.slice)) groups.set(slice.slice, new Map());
          const cases = groups.get(slice.slice);
          if (!cases.has(key)) cases.set(key, { key, slice: slice.slice, file, title: c.title, history: [] });
          cases.get(key).history.push({ record, c, position });
        }
      }
    }
    const time = r => Date.parse(r.created_at) || 0;
    return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([slice, cases]) => ({
      slice, cases: [...cases.values()].map(c => {
        c.history.sort((a, b) => time(a.record) - time(b.record) || Number(a.record.artifact_id) - Number(b.record.artifact_id) || a.position - b.position);
        return c;
      }).sort((a, b) => a.title.localeCompare(b.title, 'zh-CN') || a.file.localeCompare(b.file)),
    }));
  }
  function e2eHistoryCase(item) {
    const latest = item.history.at(-1).c;
    const points = item.history.map(({record, c}) => {
      const href = caseHTMLPath(c, record, item.slice);
      const viewer = e2eCaseViewer(record, item.slice, item.key, c.html);
      const description = `${date(record.created_at)} · ${E2E_NAME[c.status]} · 耗时 ${msText(c.duration_ms)} · ${record.title || 'run'} ${record.run_id}${c.project ? ` · ${c.project}` : ''}${href ? ' · 打开执行记录 HTML' : ''}`;
      const content = `<span class="e2e-status-mark ${esc(c.status)}" aria-hidden="true">${E2E_MARK[c.status]}</span>`;
      return `<li class="e2e-history-point ${esc(c.status)}" data-e2e-artifact="${esc(record.artifact_id)}">${href
        ? `<a class="e2e-point e2e-case-html" href="${esc(viewer)}" target="_blank" rel="noopener"${tip(description)} aria-label="${esc(description)}">${content}</a>`
        : `<span class="e2e-point" tabindex="0" role="img"${tip(description)} aria-label="${esc(description)}">${content}</span>`}</li>`;
    }).join('');
    return `<article class="e2e-case" data-e2e-case="${esc(item.key)}"><header class="e2e-case-head"><h4 class="e2e-case-title">${esc(item.title)}</h4><span class="sub">${n(item.history.length)} 次执行 · 最新 ${badge(E2E_NAME[latest.status], E2E_TONE[latest.status])}</span></header>
      <div class="sub e2e-case-file"><code>${esc(item.file)}</code></div>
      <ol class="e2e-timeline" aria-label="${esc(item.title)}的执行历史">${points}</ol></article>`;
  }
  // --- Release 门禁执行记录（方案 A：仅展示对应分支的 Release（L5）门禁 + 右侧详情抽屉）---
  const E2E_GATE_TIERS = [
    { key: 'release', label: 'Release 门禁（L5）', short: 'L5' },
  ];
  function e2eGateSuite(row) {
    const raw = row.name.raw || '';
    if (/^da-/i.test(raw)) return { key: 'BiomniBench-DA', tag: 'DA' };
    if (/^DRB-/i.test(raw)) return { key: 'DeepResearchBench', tag: 'DRB' };
    if (/^TC-/i.test(raw)) return { key: 'TC & PUCT', tag: 'TC' };
    if (/^PUCT/i.test(raw)) return { key: 'TC & PUCT', tag: 'PUCT' };
    if (raw.includes('::')) return { key: 'Playwright Real', tag: row.name.tag || 'Playwright' };
    return { key: row.name.group || '基准用例', tag: row.name.tag || 'CASE' };
  }
  function e2eGateRowSummary(row, extra) {
    const parts = [];
    if (row.values[0] != null) parts.push(`${SUMMARY_METRICS[0].format(row.values[0])} 分`);
    if (row.values[3] != null) parts.push(`${SUMMARY_METRICS[3].format(row.values[3])} GB`);
    if (row.values[2] != null) parts.push(`${SUMMARY_METRICS[2].format(row.values[2])} min`);
    if (row.values[1] != null) parts.push(SUMMARY_METRICS[1].format(row.values[1]));
    if (!parts.length && extra.toolCalls) parts.push(`${extra.toolCalls} calls`);
    return parts.slice(0, 3).join(' · ') || '—';
  }
  function e2eGateRealPoints(d, rawCase) {
    const raw = String(rawCase || '');
    const hist = Array.isArray(d?.score_history?.[raw]) ? d.score_history[raw].slice() : [];
    const report = d?.score_report || (d?.executed || []).find((entry) => entry.artifact?.startsWith('real-e2e-results') && entry.scores?.length);
    const latestRow = (report?.scores || []).find((row) => row.case === raw);
    if (!hist.length && latestRow) {
      hist.push({ ...latestRow, run_id: report.run_id, attempt: report.attempt, created_at: report.created_at, url: report.url });
    }
    return hist.sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) || Number(a.run_id) - Number(b.run_id));
  }
  function e2eGateHistoryDots(report, history, table, rawCase, realPoints) {
    const items = [];
    const seen = new Set();
    const sources = [...(Array.isArray(history) ? history : []), report]
      .filter((item) => item && item.artifact === report.artifact && item.table?.title === table.title && item.table?.group?.key === table.group?.key)
      .sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) || Number(a.run_id) - Number(b.run_id));
    for (const item of sources) {
      const id = `${item.run_id}:${item.attempt ?? ''}:${item.created_at || ''}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const caseKey = summaryColumn(item.table, 'case', 'case');
      const statusKey = summaryColumn(item.table, 'status', 'status');
      const found = (item.table.rows || []).find((r) => String(r[caseKey] || '') === rawCase);
      if (found) items.push({ status: String(found[statusKey] || '').toLowerCase(), created_at: item.created_at, run_id: item.run_id, url: item.run_url || item.url });
    }
    if (realPoints.length > items.length) {
      return realPoints.slice(-14).map((p) => ({
        status: p.delivery === 'passed' ? 'passed' : p.delivery === 'failed' ? 'failed' : 'skipped',
        created_at: p.created_at || '',
        run_id: p.run_id || '',
        url: p.url || '',
      }));
    }
    return items.slice(-14);
  }
  function e2eGateSection() {
    const d = lineSection(STATE.snap, 'tests')?.data;
    if (!d) return '';
    const lineRef = currentLine(STATE.snap)?.ref || '';
    const ownBranch = (r) => !lineRef || !r?.branch || r.branch === lineRef;
    const reports = (d.summary_tables ?? d.executed ?? []).filter((r) => r?.table && ownBranch(r));
    const history = (Array.isArray(d.summary_table_history) ? d.summary_table_history : []).filter(ownBranch);
    // Latest Release workflow run strictly on this branch line's own ref.
    const latestLaneRun = (laneKey) => {
      const lane = (lineSection(STATE.snap, 'ci')?.data?.lanes?.lanes || []).find((l) => l.key === laneKey);
      let best = null;
      for (const dayRuns of lane?.days || []) {
        for (const r of dayRuns || []) {
          if (!ownBranch(r)) continue;
          if (!best || (Date.parse(r.created_at) || 0) > (Date.parse(best.created_at) || 0)) best = r;
        }
      }
      return best;
    };
    const latestRunByTier = { release: latestLaneRun('release') };
    const hasRealE2e = Boolean(d.score_runs?.length || Object.keys(d.score_history || {}).length || d.score_report);
    const hasFailedWorkflow = hasRealE2e && ['failure', 'timed_out'].includes(latestRunByTier.release?.conclusion);
    if (!reports.length && !hasFailedWorkflow) return '';
    const view = STATE.e2eGateView;
    const groupOf = (r) => r.table?.group?.key || '(ungrouped)';
    const latestByTier = new Map();
    for (const r of reports) {
      const key = groupOf(r);
      if (key === 'merge' || key === 'daily') continue; // Merge belongs on CI; Nightly has its own panoramic board.
      if (!latestByTier.has(key) || (Date.parse(r.created_at) || 0) > (Date.parse(latestByTier.get(key).created_at) || 0)) {
        latestByTier.set(key, r);
      }
    }
    const knownKeys = new Set(E2E_GATE_TIERS.map((t) => t.key));
    const customTiers = [...latestByTier.entries()]
      .filter(([k]) => !knownKeys.has(k) && k !== '(ungrouped)')
      .map(([k, r]) => ({ key: k, label: r.table?.group?.label || k, short: k, report: r, latestRun: null }));
    const hasKnown = E2E_GATE_TIERS.some((t) => latestByTier.has(t.key));
    const tiers = customTiers.length && !hasKnown
      ? customTiers
      : !hasKnown && latestByTier.has('(ungrouped)')
        ? [{ key: '(ungrouped)', label: '用例执行记录', short: 'E2E', report: latestByTier.get('(ungrouped)'), latestRun: null }]
        : [...E2E_GATE_TIERS.map((t) => ({ ...t, report: latestByTier.get(t.key) || null, latestRun: latestRunByTier[t.key] || null })), ...customTiers];
    const isNewerFailed = (t) => {
      const lr = t.latestRun;
      if (!lr || !['failure', 'timed_out'].includes(lr.conclusion)) return false;
      if (!t.report) return true;
      return (Date.parse(lr.created_at) || 0) > (Date.parse(t.report.created_at) || 0);
    };
    const selectableTiers = tiers.filter((t) => t.report || t.latestRun);
    if (!selectableTiers.length) return '';
    const withReport = selectableTiers.filter((t) => t.report);
    const activeLineKey = currentLine(STATE.snap)?.key || '';
    if (view.lineKey !== activeLineKey) {
      view.lineKey = activeLineKey;
      view.tier = '';
      view.suite = 'ALL';
      view.caseRaw = '';
    }
    if (!selectableTiers.some((t) => t.key === view.tier)) {
      const troubled = withReport.find((t) => (t.report.totals?.failed || 0) > 0 || isNewerFailed(t));
      const release = withReport.find((t) => t.key === 'release');
      view.tier = (troubled || release || withReport[0] || selectableTiers[0]).key;
      view.suite = 'ALL';
      view.caseRaw = '';
    }
    const activeTier = tiers.find((t) => t.key === view.tier) || selectableTiers[0];
    const report = activeTier.report, table = report?.table || null;
    const toolKey = table ? summaryColumn(table, 'tool calls', 'tool_calls') : 'tool_calls';
    const genTokKey = table ? summaryColumn(table, 'generated tokens', 'generated_tokens') : 'generated_tokens';
    const judgeTokKey = table ? summaryColumn(table, 'judge tokens', 'judge_tokens') : 'judge_tokens';
    const caseKey = table ? summaryColumn(table, 'case', 'case') : 'case';
    const rawMap = new Map((table?.rows || []).map((r) => [String(r[caseKey] || ''), r]));
    const cleanVal = (v) => (v == null || /^(?:n\/a|na|null|none|[-—]|)$/i.test(String(v).trim()) ? '' : String(v).trim());
    const rows = table ? summaryRows(table).map((row) => {
      const rawRow = rawMap.get(row.name.raw) || {};
      const suite = e2eGateSuite(row);
      const extra = {
        toolCalls: cleanVal(rawRow[toolKey]),
        genTokens: cleanVal(rawRow[genTokKey]),
        judgeTokens: cleanVal(rawRow[judgeTokKey]),
      };
      return { ...row, suite: suite.key, suiteTag: suite.tag, extra, summaryMetric: e2eGateRowSummary(row, extra) };
    }).sort((a, b) => (SUMMARY_ORDER[a.status] ?? 4) - (SUMMARY_ORDER[b.status] ?? 4) || a.name.title.localeCompare(b.name.title, 'zh-CN')) : [];

    // Gate Cards (Release + Nightly of this branch only)
    const gateCards = tiers.map((t) => {
      const r = t.report, cnt = r?.totals || {}, newerFail = isNewerFailed(t), lr = t.latestRun;
      const executed = (cnt.tests || 0) - (cnt.skipped || 0);
      const rate = executed > 0 ? (cnt.passed / executed) * 100 : null;
      const isSelected = t.key === activeTier.key;
      const tone = newerFail ? 'bad' : !r ? (lr?.conclusion === 'success' ? 'good' : 'empty') : cnt.failed ? 'bad' : cnt.flaky ? 'warn' : cnt.tests ? 'good' : 'empty';
      const statusBadge = newerFail ? badge('最新运行失败', 'bad')
        : !r ? (lr ? conclusionBadge(lr.conclusion) : badge('暂无数据', ''))
        : cnt.failed ? badge(`阻断 · ${n(cnt.failed)} 失败`, 'bad')
        : cnt.flaky ? badge(`抖动 · ${n(cnt.flaky)} 重试`, 'warn')
        : badge('全部通过', 'good');
      const mainNum = newerFail ? '失败' : r ? `${n(cnt.passed ?? 0)}<small> / ${n(cnt.tests ?? 0)}</small>` : '—';
      const subText = newerFail
        ? `Run #${lr.id || lr.run_id} 未产出汇总 · ${shortDateTime(lr.created_at)}`
        : r ? `${rate != null ? `通过率 ${pct(rate)}` : '无有效用例'} · ${shortDateTime(r.created_at)}`
        : lr ? `Run #${lr.id || lr.run_id} · ${shortDateTime(lr.created_at)}` : '当前分支暂无该工作流记录';
      const inner = `<div class="e2eg-card-top"><span class="e2eg-card-title"><span class="e2eg-dot ${tone}" aria-hidden="true"></span>${esc(t.label)}</span>${statusBadge}</div>
        <div class="e2eg-card-body"><div class="e2eg-card-num">${mainNum}</div>
        <div class="e2eg-card-sub">${esc(subText)}</div></div>`;
      return (r || lr)
        ? `<button type="button" class="e2eg-card ${tone}${isSelected ? ' on' : ''}" data-e2eg-tier="${esc(t.key)}" aria-pressed="${isSelected}">${inner}</button>`
        : `<div class="e2eg-card empty" aria-disabled="true">${inner}</div>`;
    }).join('');

    const newerFailBanner = isNewerFailed(activeTier) ? (() => {
      const lr = activeTier.latestRun;
      const href = lr.url || '';
      return `<div class="ngw-diag bad"><strong>最新 ${esc(activeTier.label)} 运行失败（未产出用例汇总）：</strong>分支 <code>${esc(lr.branch || lineRef || '—')}</code> · ${/^https:\/\//.test(href) ? link(href, `Run #${esc(lr.id || lr.run_id)} ↗`) : `Run #${esc(lr.id || lr.run_id)}`} · ${esc(shortDateTime(lr.created_at))}${report ? `（下方仍可参考上一次已产出汇总的 Run #${esc(report.run_id)}）` : '。'}</div>`;
    })() : '';

    // Suite breakdown
    const suiteStats = new Map();
    for (const row of rows) {
      const s = suiteStats.get(row.suite) || { key: row.suite, total: 0, passed: 0, failed: 0, flaky: 0, unrun: 0, scores: [], durations: [] };
      s.total++;
      if (row.status === 'passed') s.passed++;
      else if (row.status === 'failed' || row.status === 'error') s.failed++;
      else if (row.status === 'flaky') s.flaky++;
      else if (row.status === 'not_run' || row.status === 'unrun' || row.status === 'skipped') s.unrun++;
      if (row.values[0] != null) s.scores.push(row.values[0]);
      if (row.values[2] != null) s.durations.push(row.values[2]);
      suiteStats.set(row.suite, s);
    }
    const suites = [...suiteStats.values()].sort((a, b) => (b.failed - a.failed) || (b.total - a.total));
    if (view.suite !== 'ALL' && !suiteStats.has(view.suite)) view.suite = 'ALL';

    const suiteBar = suites.length > 1 ? `<div class="e2eg-suite-bar">
      <div class="e2eg-suite-pills" role="tablist" aria-label="按套组筛选">
        <button type="button" class="e2eg-pill${view.suite === 'ALL' ? ' on' : ''}" data-e2eg-suite="ALL">全部 (${n(rows.length)})</button>
        ${suites.map((s) => `<button type="button" class="e2eg-pill${view.suite === s.key ? ' on' : ''}" data-e2eg-suite="${esc(s.key)}">${esc(s.key)} (${n(s.total)})${s.failed ? ' <span class="e2eg-pill-bad" aria-label="存在失败">●</span>' : ''}</button>`).join('')}
      </div>
      <div class="e2eg-suite-strip">${suites.map((s) => {
        const extra = s.scores.length ? ` · 均分 ${(s.scores.reduce((a, b) => a + b, 0) / s.scores.length).toFixed(1)}`
          : s.durations.length ? ` · 均耗时 ${(s.durations.reduce((a, b) => a + b, 0) / s.durations.length).toFixed(0)}m` : '';
        const toneCls = s.failed ? 'bad-text' : (s.flaky || s.unrun) ? 'ue2e-flaky-text' : 'good-text';
        return `<div class="e2eg-suite-tile"><span>${esc(s.key)}</span><strong class="${toneCls}">${n(s.passed)}/${n(s.total)}${s.failed ? ` · ${n(s.failed)} 失败` : s.unrun ? ` · ${n(s.unrun)} 未运行` : esc(extra)}</strong></div>`;
      }).join('')}</div>
    </div>` : '';

    // Filter rows
    const q = view.q.trim().toLowerCase(), stFilter = view.status;
    const countOf = (st) => rows.filter((r) => (view.suite === 'ALL' || r.suite === view.suite) && (!st || r.status === st)).length;
    const filtered = rows.filter((r) => (view.suite === 'ALL' || r.suite === view.suite)
      && (!stFilter || r.status === stFilter)
      && (!q || `${r.name.title} ${r.name.file} ${r.name.describe} ${r.name.raw} ${r.suite}`.toLowerCase().includes(q)));

    if (!filtered.some((r) => r.name.raw === view.caseRaw)) {
      view.caseRaw = filtered[0]?.name.raw || '';
    }
    const selected = filtered.find((r) => r.name.raw === view.caseRaw) || filtered[0] || null;

    // Left list (with per-case history strip showing only dates with recorded data)
    const gateRange = view.range === 14 ? 14 : 7;
    const listHtml = filtered.length ? filtered.map((row) => {
      const isSel = selected && row.name.raw === selected.name.raw;
      const st = SUMMARY_STATUS[row.status] || [row.status || '—', ''];
      const sub = row.name.file ? `${row.name.file}${row.name.describe ? ` · ${row.name.describe}` : ''}` : row.suite;
      let stripHtml = '';
      const rowRealPts = e2eGateRealPoints(d, row.name.raw);
      const rowDots = e2eGateHistoryDots(report, history, table, row.name.raw, rowRealPts);
      const byDay = new Map();
      for (const pt of rowDots) {
        const dy = beijingParts(pt.created_at).day;
        if (dy) byDay.set(dy, pt);
      }
      const recordedDays = [...byDay.keys()].sort().slice(-gateRange);
      if (recordedDays.length) {
        const entries = recordedDays.map((dy) => {
          const pt = byDay.get(dy);
          const cls = pt.status === 'failed' ? 'bad' : pt.status === 'flaky' ? 'warn' : pt.status === 'passed' ? 'good' : 'empty';
          const lbl = SUMMARY_STATUS[pt.status]?.[0] || pt.status;
          return { day: dy, status: cls, tip: `${dy.slice(5, 10)} · ${lbl}${pt.run_id ? ` · run #${pt.run_id}` : ''}` };
        });
        stripHtml = renderRowHistStrip(entries);
      }
      return `<button type="button" class="e2eg-row ${esc(row.status)}${isSel ? ' on' : ''}" data-e2eg-case="${esc(row.name.raw)}" aria-pressed="${isSel}">
        <div class="e2eg-row-main">
          <div class="e2eg-row-top">${badge(st[0], st[1])}<span class="stabs-tag">${esc(row.suiteTag)}</span><span class="e2eg-row-title" title="${esc(row.name.title)}">${esc(row.name.title)}</span></div>
          <div class="e2eg-row-sub"><code>${esc(sub)}</code></div>
        </div>
        <div class="e2eg-row-right">${stripHtml}<span class="e2eg-row-metric">${esc(row.summaryMetric)}</span><span class="e2eg-row-action">${isSel ? '查看中 ›' : '详情 ›'}</span></div>
      </button>`;
    }).join('') : empty(rows.length ? '没有符合条件的用例' : '该层级暂无用例数据');

    // Right detail drawer
    let drawerHtml = `<div class="e2eg-drawer-empty">${empty('点击左侧任意用例查看详情')}</div>`;
    if (selected) {
      const st = SUMMARY_STATUS[selected.status] || [selected.status || '—', ''];
      const realPoints = e2eGateRealPoints(d, selected.name.raw);
      const dots = e2eGateHistoryDots(report, history, table, selected.name.raw, realPoints);
      const dotHtml = dots.map((pt) => {
        const cls = pt.status === 'failed' ? 'bad' : pt.status === 'flaky' ? 'warn' : pt.status === 'passed' ? 'good' : 'skipped';
        const mk = pt.status === 'failed' ? '✕' : pt.status === 'flaky' ? '↻' : pt.status === 'passed' ? '✓' : '−';
        const bp = beijingParts(pt.created_at);
        const shortDay = bp.day ? bp.day.slice(5, 10) : '—';
        const desc = `${date(pt.created_at)} · ${SUMMARY_STATUS[pt.status]?.[0] || pt.status}${pt.run_id ? ` · run #${pt.run_id}` : ''}`;
        const markEl = /^https:\/\//.test(pt.url || '')
          ? `<a class="e2eg-dot-cell ${cls}" href="${esc(pt.url)}" target="_blank" rel="noopener"${tip(desc)} aria-label="${esc(desc)}">${mk}</a>`
          : `<span class="e2eg-dot-cell ${cls}"${tip(desc)} aria-label="${esc(desc)}">${mk}</span>`;
        return `<div class="e2eg-dot-item">${markEl}<span class="e2eg-dot-date">${esc(shortDay)}</span></div>`;
      }).join('');
      const firstDay = dots.length ? beijingParts(dots[0].created_at).day.slice(5, 10) : '';
      const lastDay = dots.length ? beijingParts(dots.at(-1).created_at).day.slice(5, 10) : '';
      const spanText = firstDay && lastDay ? (firstDay === lastDay ? firstDay : `${firstDay} ～ ${lastDay}`) : '';

      // Single-metric trend chart with clickable metric switcher:
      // Prefer the exact metrics from Real E2E quality scores (e.g. Held-out test, Baseline gate,
      // Best gate, LLM judge, RACE, Judge total, 运行耗时); fall back to summary_tables metrics.
      let trendHtml = '';
      if (realPoints.length) {
        const latestReal = realPoints.at(-1);
        const metricMap = new Map();
        for (const pt of realPoints) for (const m of pt.metrics || []) if (!metricMap.has(metricKey(m))) metricMap.set(metricKey(m), { id: `${m.label}||${m.unit}`, key: metricKey(m), label: m.label, unit: m.unit });
        const realMetrics = [...metricMap.values(), { id: 'duration_ms', key: 'duration_ms', label: '运行耗时', unit: 'duration_ms' }];
        if (!realMetrics.some((m) => m.id === view.metric)) view.metric = realMetrics[0].id;
        const activeMetric = realMetrics.find((m) => m.id === view.metric) || realMetrics[0];
        const isDur = activeMetric.unit === 'duration_ms';
        const current = isDur ? null : (latestReal.metrics || []).find((m) => metricKey(m) === activeMetric.key);
        const now = isDur ? msText(latestReal.duration_ms) : current ? `${scoreText(current)}${scoreSource(current)}` : '本次无此指标';
        const chart = realTrendChart(realPoints, activeMetric);
        trendHtml = `<div class="e2eg-drawer-trend">
          <div class="e2eg-drawer-trend-head"><span>历史指标趋势（近 ${n(realPoints.length)} 次 · 最新 ${esc(now)}）</span></div>
          <div class="e2eg-metric-tabs" role="group" aria-label="切换指标">${realMetrics.map((m) => `<button type="button" class="e2eg-metric-btn${m.id === activeMetric.id ? ' on' : ''}" data-e2eg-metric="${esc(m.id)}">${esc(m.label)}</button>`).join('')}</div>
          ${chart || '<div class="muted real-trend-empty">还没有可画的数值</div>'}
        </div>`;
      } else {
        const obs = summaryObservations(report, history, table).get(selected.name.raw) || [];
        const availMetrics = SUMMARY_METRICS.filter((m, idx) => obs.some((p) => p.values[idx] != null));
        if (availMetrics.length) {
          if (!availMetrics.some((m) => m.key === view.metric)) view.metric = availMetrics[0].key;
          const activeMetric = availMetrics.find((m) => m.key === view.metric) || availMetrics[0];
          const mIdx = SUMMARY_METRICS.indexOf(activeMetric);
          const pts = obs.map((p, index) => ({ index, value: p.values[mIdx], created_at: p.created_at, run_id: p.run_id, url: p.url }));
          const latestVal = selected.values[mIdx];
          trendHtml = `<div class="e2eg-drawer-trend">
            <div class="e2eg-drawer-trend-head"><span>历史指标趋势（近 ${n(pts.length)} 次${latestVal != null ? ` · 最新 ${esc(activeMetric.format(latestVal))}` : ''}）</span></div>
            <div class="e2eg-metric-tabs" role="group" aria-label="切换指标">${availMetrics.map((m) => `<button type="button" class="e2eg-metric-btn${m.key === activeMetric.key ? ' on' : ''}" data-e2eg-metric="${esc(m.key)}">${esc(m.label.split(' ')[0])}</button>`).join('')}</div>
            ${summaryTrendChart(pts, activeMetric)}
          </div>`;
        }
      }

      const kpiCards = [
        { label: '评分', value: selected.values[0] != null ? SUMMARY_METRICS[0].format(selected.values[0]) : '—' },
        { label: '耗时', value: selected.values[2] != null ? `${SUMMARY_METRICS[2].format(selected.values[2])} min` : '—' },
        { label: 'Total Tokens', value: selected.values[1] != null ? SUMMARY_METRICS[1].format(selected.values[1]) : '—' },
        selected.values[3] != null
          ? { label: '峰值内存', value: `${SUMMARY_METRICS[3].format(selected.values[3])} GB` }
          : { label: 'Tool Calls', value: selected.extra.toolCalls || '—' },
      ];
      const extraChips = [
        selected.extra.genTokens ? `生成 Tokens: ${selected.extra.genTokens}` : '',
        selected.extra.judgeTokens ? `评分 Tokens: ${selected.extra.judgeTokens}` : '',
        selected.values[3] != null && selected.extra.toolCalls ? `Tool Calls: ${selected.extra.toolCalls}` : '',
      ].filter(Boolean);

      const hasRealReport = Boolean(realPoints.length || /^(?:da-|DRB-|TC-|PUCT)/i.test(selected.name.raw));
      const runHref = report.run_url || report.url || '';
      const actions = [
        hasRealReport ? `<a class="btn primary" href="${esc(realCaseHref(selected.name.raw))}">打开旅程报告 (real-e2e.html) ↗</a>` : '',
        /^https:\/\//.test(runHref) ? link(runHref, `GitHub Run #${esc(report.run_id)} ↗`, ' class="btn"') : '',
        /^https:\/\//.test(report.url || '') && report.url !== runHref ? link(report.url, `${esc(report.artifact)} ↗`, ' class="btn"') : '',
      ].filter(Boolean).join('');

      drawerHtml = `<div class="e2eg-drawer-head">
          <div class="e2eg-drawer-tags"><span class="stabs-tag">${esc(activeTier.short)} · ${esc(selected.suite)}</span>${badge(st[0], st[1])}</div>
          <h4 class="e2eg-drawer-title">${esc(selected.name.title)}</h4>
          <div class="e2eg-drawer-sub"><code>${esc(selected.name.file || selected.name.raw)}</code>${selected.name.describe ? ` · ${esc(selected.name.describe)}` : ''}</div>
          <div class="e2eg-drawer-meta muted">Run #${esc(report.run_id)} · ${esc(shortDateTime(report.created_at))} · <code>${esc(report.branch || '—')}</code></div>
        </div>
        ${dots.length ? `<div class="e2eg-drawer-hist"><div class="e2eg-drawer-label"><span>最近 ${n(dots.length)} 次执行状态${spanText ? `（${esc(spanText)}）` : ''}</span><span class="muted">最多近 14 次 · 旧 → 新</span></div><div class="e2eg-dots">${dotHtml}</div></div>` : ''}
        <div class="e2eg-kpis">${kpiCards.map((k) => `<div class="e2eg-kpi"><span>${esc(k.label)}</span><strong>${esc(k.value)}</strong></div>`).join('')}</div>
        ${extraChips.length ? `<div class="e2eg-extra">${extraChips.map((c) => `<span>${esc(c)}</span>`).join('')}</div>` : ''}
        ${trendHtml}
        ${actions ? `<div class="e2eg-actions">${actions}</div>` : ''}`;
    }

    const filters = `<div class="filters e2eg-filters"><div class="seg" role="group" aria-label="按结果筛选">${[['', '全部'], ['failed', '失败'], ['flaky', '重试'], ['passed', '通过']].map(([k, lbl]) => `<button type="button" class="${stFilter === k ? 'on' : ''}" data-e2eg-status="${k}">${lbl} <span class="num">${n(countOf(k))}</span></button>`).join('')}</div><div class="seg" role="group" aria-label="切换近 7/14 天状态条">${[7, 14].map((r) => `<button type="button" class="${gateRange === r ? 'on' : ''}" data-e2eg-range="${r}">近 ${r} 天</button>`).join('')}</div><input type="search" data-e2eg-q value="${esc(view.q)}" placeholder="搜索用例、spec 文件" aria-label="搜索 L3/L4/L5 用例"></div>`;

    return `<div class="e2eg-board">
      <div class="e2eg-cards" role="tablist" aria-label="Release 门禁">${gateCards}</div>
      <div class="card e2eg-panel">
        ${newerFailBanner}
        ${report ? `${suiteBar}${filters}<div class="e2eg-split">
          <div class="e2eg-list-wrap">
            <div class="e2eg-list-head"><span>${esc(activeTier.label)} 用例（失败优先）</span><span class="num">${n(filtered.length)} / ${n(rows.length)}</span></div>
            <div class="e2eg-list">${listHtml}</div>
          </div>
          <aside class="e2eg-drawer" aria-label="用例详情">${drawerHtml}</aside>
        </div>` : empty('当前分支该工作流暂无可展示的用例明细表')}
      </div>
    </div>`;
  }

  function e2eHistoryContent() {
    const gateHtml = e2eGateSection();
    if (!gateHtml) return '';
    return sectionHead('Release 执行记录', '仅展示当前分支自身的 Release（L5）门禁执行记录') + gateHtml;
  }
  function renderE2EHistory() {
    const box = $('#e2e-records');
    if (!box) return;
    // Step documents feed both the timeline below and the quality board above it.
    rerenderUiE2e();
    rerenderNightlyWall();
    const focus = document.activeElement, key = focus?.dataset?.e2eFilter, isGateQ = focus?.matches?.('[data-e2eg-q]'), pos = focus?.selectionStart;
    const content = e2eHistoryContent();
    box.innerHTML = content;
    document.querySelector('[data-ue2e-jump="e2e-records"]')?.toggleAttribute('hidden', !content);
    if (returnFocus.e2ePending && STATE.tab === 'tests') {
      const target = [...box.querySelectorAll('[data-e2e-case]')]
        .find((item) => item.dataset.e2eCase === returnFocus.e2eKey);
      if (target) {
        returnFocus.e2ePending = false;
        requestAnimationFrame(() => {
          target.scrollIntoView({ block: 'center' });
          const url = new URL(location.href);
          url.searchParams.delete('returnLine');
          url.searchParams.delete('returnE2E');
          history.replaceState(history.state, '', url);
        });
      }
    }
    if (isGateQ) {
      const el = box.querySelector('[data-e2eg-q]');
      el?.focus({ preventScroll: true });
      if (el && pos != null) try { el.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
    } else if (key) {
      const el = $(`[data-e2e-filter="${key}"]`, box);
      el?.focus({preventScroll: true});
      if (el?.type === 'search' && pos != null) el.setSelectionRange(pos, pos);
    }
  }
  async function loadE2EHistory() {
    if (STATE.tab !== 'tests' || !STATE.snap) return;
    const queue = e2eRecords().filter(r => {
      const key = e2eDataKey(r);
      return !STATE.e2eSteps[key] && !STATE.e2eLoading.has(key) && !STATE.e2eErrors.has(key);
    });
    if (!queue.length) return;
    queue.forEach(r => STATE.e2eLoading.add(e2eDataKey(r)));
    renderE2EHistory();
    // Read only published JSON, with four concurrent requests. One unavailable
    // file must not block the other cases, and line changes never merge histories.
    await Promise.all(Array.from({length: Math.min(4, queue.length)}, async () => {
      while (queue.length) {
        const record = queue.shift(), key = e2eDataKey(record);
        try {
          const doc = await fetchJson(`./${record.steps}`);
          if (!Array.isArray(doc?.slices)) throw new Error('invalid steps');
          STATE.e2eSteps[key] = doc;
        } catch (err) {
          STATE.e2eErrors.add(key);
        } finally {
          STATE.e2eLoading.delete(key);
          renderE2EHistory();
          rerenderNightlyWall();
        }
      }
    }));
  }

  function summaryScoreValue(value) {
    if (value == null || String(value).trim() === '') return null;
    const text = String(value).trim().replace(/,/g, '');
    if (!text || /^(?:n\/a|na|null|none|[-—])$/i.test(text)) return null;
    const number = Number(text.replace(/%$/, ''));
    return Number.isFinite(number) ? number : null;
  }

  function summaryTokensValue(value) {
    if (value == null || String(value).trim() === '') return null;
    const text = String(value).trim().replace(/,/g, '');
    if (!text || /^(?:n\/a|na|null|none|[-—])$/i.test(text)) return null;
    const match = text.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*([kKmMgGbB])?$/);
    if (!match) return null;
    const number = Number(match[1]);
    const multiplier = { k: 1e3, m: 1e6, g: 1e9, b: 1e9 }[(match[2] || '').toLowerCase()] || 1;
    const result = number * multiplier;
    return Number.isFinite(result) ? result : null;
  }

  // --- 用例执行表 -------------------------------------------------------------------
  // One tab per table group (L5 release / L4 daily / L3 merge / legacy). Every tab keeps a
  // trend on top and the case table below. BiomniBench-DA tabs chart one metric of one DA
  // case at a time (the metrics have different units, so they never share an axis); other
  // tabs chart the strict pass rate. Rows are grouped by spec file with failures first, and
  // columns without any value are hidden.
  const SUMMARY_STATUS = { passed: ['通过', 'good'], failed: ['失败', 'bad'], error: ['报错', 'bad'], flaky: ['重试通过', 'warn'], not_run: ['未运行', 'warn'], unrun: ['未运行', 'warn'], skipped: ['跳过', 'warn'] };
  const SUMMARY_ORDER = { failed: 0, error: 0, flaky: 1, not_run: 2, unrun: 2, skipped: 2, passed: 3 };
  const summaryTokensText = (v) => {
    const abs = Math.abs(v), text = (x) => Number(x.toFixed(1)).toString();
    return abs >= 1e9 ? `${text(v / 1e9)}B` : abs >= 1e6 ? `${text(v / 1e6)}M` : abs >= 1e3 ? `${text(v / 1e3)}K` : text(v);
  };
  const SUMMARY_METRICS = [
    { key: 'score', label: '评分', column: 'score', parse: summaryScoreValue, format: (v) => v.toFixed(2) },
    { key: 'tokens', label: 'Tokens', column: 'total tokens', parse: summaryTokensValue, format: summaryTokensText },
    { key: 'duration', label: '耗时 (min)', column: 'duration min', parse: summaryScoreValue, format: (v) => String(Number(v.toFixed(1))) },
    { key: 'memory', label: '内存 (GB)', column: 'peak memory GB', parse: summaryScoreValue, format: (v) => String(Number(v.toFixed(2))) },
  ];
  // Producer column keys are opaque; resolve by label with the key as fallback.
  function summaryColumn(table, label, fallback) {
    const columns = table?.columns || [];
    return columns.find((column) => String(column.label || '').trim().toLowerCase() === label.toLowerCase())?.key
      || columns.find((column) => column.key === fallback)?.key || fallback;
  }
  // Playwright test ids look like "playwright:test/<file>.spec.ts::real/<file>.spec.ts/L3-<title>";
  // keep the file, the describe path and the decoded title, and never lose the raw id.
  function summaryCaseName(raw) {
    const text = String(raw || '');
    const decode = (value) => { try { return decodeURIComponent(value); } catch (e) { return value; } };
    if (!text.includes('::')) {
      const source = /^da-/i.test(text) ? 'BiomniBench-DA' : /^DRB-/i.test(text) ? 'DeepResearchBench' : /^PUCT/i.test(text) ? 'PUCT' : /^TC-/i.test(text) ? 'TC' : '';
      return { raw: text, title: text, file: '', describe: '', group: '基准用例', tag: source };
    }
    const [path = '', rest = ''] = text.split('::');
    const file = path.split('/').pop().trim();
    const segments = rest.split('/').slice(1).filter((segment, index) => !(index === 0 && segment === file));
    const last = decode(segments.pop() || '');
    const tag = /^(L\d)-/.exec(last)?.[1]?.toUpperCase() || '';
    const stem = file.replace(/\.spec\.ts$/i, '');
    const describe = segments.map(decode).filter((segment) => segment && segment !== stem && segment !== file).join(' › ');
    return { raw: text, title: last.replace(/^L\d-\s*/, ''), file, describe, group: file || '未识别文件', tag };
  }
  function summaryRows(table) {
    const caseKey = summaryColumn(table, 'case', 'case'), statusKey = summaryColumn(table, 'status', 'status');
    return (table.rows || []).map((row) => {
      const status = String(row[statusKey] || '').toLowerCase();
      return { name: summaryCaseName(row[caseKey]), status, values: SUMMARY_METRICS.map((metric) => metric.parse(row[summaryColumn(table, metric.column, metric.column)])) };
    });
  }
  // Metric observations per case across the runs of the same table group.
  function summaryObservations(report, history, table) {
    const caseKey = summaryColumn(table, 'case', 'case');
    const points = new Map((table.rows || []).map((row) => [String(row[caseKey] || ''), []]));
    for (const item of Array.isArray(history) && history.length ? history : [report]) {
      const itemTable = item.table || {};
      if (item.artifact !== report.artifact || itemTable.title !== table.title || itemTable.group?.key !== table.group?.key) continue;
      const itemCase = summaryColumn(itemTable, 'case', 'case');
      const keys = SUMMARY_METRICS.map((metric) => summaryColumn(itemTable, metric.column, metric.column));
      for (const row of itemTable.rows || []) {
        const list = points.get(String(row[itemCase] || ''));
        if (list) list.push({ values: keys.map((key, index) => SUMMARY_METRICS[index].parse(row[key])), created_at: item.created_at, run_id: item.run_id, url: item.run_url || item.url });
      }
    }
    for (const list of points.values()) list.sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) || Number(a.run_id) - Number(b.run_id));
    return points;
  }
  function summaryTrendChart(points, metric) {
    const measured = points.map((point, index) => ({ ...point, index: point.index ?? index })).filter((point) => point.value != null);
    if (!measured.length) return `<div class="muted stabs-chart-empty">没有可用的 ${esc(metric.label)}数值</div>`;
    const w = 640, h = 200, left = 56, right = 16, top = 14, bottom = 30;
    const low = Math.min(...measured.map((point) => point.value)), high = Math.max(...measured.map((point) => point.value));
    const span = high - low || Math.max(Math.abs(high), 1) * .2 || 1;
    const yMin = low - span * .15, yMax = high + span * .15, range = yMax - yMin;
    const xAt = (index) => points.length === 1 ? (left + w - right) / 2 : left + index * (w - left - right) / (points.length - 1);
    const yAt = (value) => top + (yMax - value) / range * (h - top - bottom);
    const grid = [yMax, yMin + range / 2, yMin].map((value) => `<line class="stabs-grid" x1="${left}" x2="${w - right}" y1="${yAt(value).toFixed(1)}" y2="${yAt(value).toFixed(1)}"></line><text class="stabs-tick" x="${left - 8}" y="${(yAt(value) + 4).toFixed(1)}" text-anchor="end">${esc(metric.format(value))}</text>`).join('');
    const line = measured.length > 1 ? `<polyline class="stabs-line" points="${measured.map((point) => `${xAt(point.index).toFixed(1)},${yAt(point.value).toFixed(1)}`).join(' ')}"></polyline>` : '';
    const dots = measured.map((point) => {
      const label = `${date(point.created_at)} · ${metric.label} ${metric.format(point.value)} · run ${point.run_id}`;
      const dot = `<circle class="stabs-dot" cx="${xAt(point.index).toFixed(1)}" cy="${yAt(point.value).toFixed(1)}" r="4"${tip(label)}><title>${esc(label)}</title></circle>`;
      return /^https:\/\//.test(point.url || '') ? link(point.url, dot, ` aria-label="${esc(label)}"`) : dot;
    }).join('');
    const every = Math.max(1, Math.ceil(points.length / 8));
    const labels = points.map((point, index) => index % every === 0 ? `<text class="stabs-tick" x="${xAt(index).toFixed(1)}" y="${h - 8}" text-anchor="middle">${esc(String(point.created_at || '').slice(5, 10))}</text>` : '').join('');
    return `<svg class="stabs-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(metric.label)}趋势">${grid}${line}${dots}${labels}</svg>`;
  }
  function summaryTables(reports, history = []) {
    const available = reports.filter((report) => report.table);
    if (!available.length) return '';
    const view = STATE.summaryView, groupOf = (report) => report.table.group?.key || '(ungrouped)';
    const rank = { release: 0, daily: 1, merge: 2 };
    // One tab per group: the latest run that still carries a table, highest level first.
    const latest = new Map();
    for (const report of available) {
      const key = groupOf(report);
      if (!latest.has(key) || (Date.parse(report.created_at) || 0) > (Date.parse(latest.get(key).created_at) || 0)) latest.set(key, report);
    }
    const tabs = [...latest.values()].sort((a, b) => (rank[groupOf(a)] ?? 3) - (rank[groupOf(b)] ?? 3));
    if (!tabs.some((item) => groupOf(item) === view.tab)) view.tab = groupOf(tabs[0]);
    const report = tabs.find((item) => groupOf(item) === view.tab), table = report.table, totals = report.totals || {};
    const rows = summaryRows(table), bad = (totals.failed || 0) + (totals.flaky || 0);
    const tabHtml = tabs.map((item) => {
      const key = groupOf(item), count = item.totals || {}, on = key === view.tab;
      return `<button type="button" class="stabs-tab${on ? ' on' : ''}" data-stabs-tab="${esc(key)}" aria-pressed="${on}"><span>${esc(item.table.group?.label || '未分组（旧报告）')}</span><span class="num">${n(count.passed ?? 0)}<small>/ ${n(count.tests)}</small></span>${(count.failed || 0) + (count.flaky || 0) ? badge(`失败 ${n(count.failed || 0)}`, 'bad') : badge('全部通过', 'good')}</button>`;
    }).join('');
    const sum = (index) => rows.reduce((acc, row) => acc + (row.values[index] || 0), 0), hasSum = (index) => rows.some((row) => row.values[index] != null);
    const kpis = tiles([
      { label: '用例', value: n(totals.tests), sub: `通过 ${n(totals.passed)} · 失败 ${n(totals.failed)} · 重试 ${n(totals.flaky)}${totals.skipped ? ` · 跳过 ${n(totals.skipped)}` : ''}`, tone: totals.failed ? 'bad' : totals.flaky ? 'warn' : totals.tests ? 'good' : '' },
      { label: 'Tokens 合计', value: hasSum(1) ? summaryTokensText(sum(1)) : '—', sub: '本层用例求和' },
      { label: '耗时合计', value: hasSum(2) ? dur(sum(2) * 60) : '—', sub: '本层用例求和' },
      { label: '最近运行', value: `#${esc(report.run_id)}`, sub: `${shortDateTime(report.created_at)} · ${esc(report.branch || '—')}` },
    ]);
    const source = `<p class="muted stabs-source">${link(report.run_url || report.url, `run #${esc(report.run_id)} / attempt ${esc(report.attempt ?? '—')}`)} · ${date(report.created_at)} · <code title="${esc(report.sha)}">${esc(report.sha?.slice(0, 12) || '—')}</code> · ${link(report.url, esc(report.artifact))}</p>`;
    const caseKey = summaryColumn(table, 'case', 'case');
    const daNames = (table.rows || []).map((row) => String(row[caseKey] || '')).filter((name) => /^da-/i.test(name));
    let trend;
    if (daNames.length) {
      if (!daNames.includes(view.case)) view.case = daNames[0];
      if (!SUMMARY_METRICS.some((metric) => metric.key === view.metric)) view.metric = SUMMARY_METRICS[0].key;
      const metric = SUMMARY_METRICS.find((item) => item.key === view.metric);
      const points = (summaryObservations(report, history, table).get(view.case) || []).map((point) => ({ value: point.values[SUMMARY_METRICS.indexOf(metric)], created_at: point.created_at, run_id: point.run_id, url: point.url }));
      trend = card('BiomniBench-DA 趋势', `<div class="stabs-toolbar"><div class="stabs-chips" role="group" aria-label="DA 用例">${daNames.map((name) => `<button type="button" class="stabs-chip${name === view.case ? ' on' : ''}" data-stabs-case="${esc(name)}" aria-pressed="${name === view.case}"><code>${esc(name)}</code></button>`).join('')}</div><div class="seg" role="group" aria-label="趋势指标">${SUMMARY_METRICS.map((item) => `<button type="button" class="${item.key === view.metric ? 'on' : ''}" data-stabs-metric="${item.key}">${esc(item.label)}</button>`).join('')}</div></div>${summaryTrendChart(points, metric)}`, { sub: `${esc(view.case)} · 每个指标单独坐标轴 · 近 ${n(points.length)} 次运行` });
    } else {
      const rate = (item) => { const count = item.totals || {}, executed = (count.tests || 0) - (count.skipped || 0); return executed > 0 ? (count.passed / executed) * 100 : null; };
      // The current run is always a point, so a level without history still shows its result.
      const items = (Array.isArray(history) ? history : []).filter((item) => item.artifact === report.artifact && item.table?.title === table.title && item.table?.group?.key === table.group?.key && String(item.run_id) !== String(report.run_id));
      const points = [...items, report]
        .map((item) => ({ value: rate(item), created_at: item.created_at, run_id: item.run_id, url: item.run_url || item.url }))
        .sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0) || Number(a.run_id) - Number(b.run_id));
      trend = card('严格通过率趋势', points.some((point) => point.value != null) ? summaryTrendChart(points, { label: '严格通过率', format: (value) => `${value.toFixed(1)}%` }) : empty('该层级暂无历史运行，无法绘制趋势'), { sub: `近 ${n(points.length)} 次运行 · 失败与重试不计入通过` });
    }
    const q = view.q.trim().toLowerCase(), filter = view.status;
    const matches = (row) => (!filter || row.status === filter) && (!q || `${row.name.title} ${row.name.file} ${row.name.raw}`.toLowerCase().includes(q));
    const groups = new Map();
    for (const row of rows) {
      if (!matches(row)) continue;
      if (!groups.has(row.name.group)) groups.set(row.name.group, []);
      groups.get(row.name.group).push(row);
    }
    const groupList = [...groups].map(([name, list]) => ({ name, list: list.sort((a, b) => (SUMMARY_ORDER[a.status] ?? 4) - (SUMMARY_ORDER[b.status] ?? 4) || a.name.title.localeCompare(b.name.title, 'zh-CN')) }));
    const troubled = (list) => list.some((row) => row.status === 'failed' || row.status === 'flaky');
    groupList.sort((a, b) => Number(troubled(b.list)) - Number(troubled(a.list)) || a.name.localeCompare(b.name, 'zh-CN'));
    const count = (status) => rows.filter((row) => row.status === status).length;
    const visible = SUMMARY_METRICS.map((metric) => rows.some((row) => row.values[SUMMARY_METRICS.indexOf(metric)] != null));
    const maxScore = Math.max(1, ...rows.map((row) => row.values[0] || 0));
    const cell = (row, index) => {
      const metric = SUMMARY_METRICS[index], value = row.values[index];
      if (value == null) return '<td class="num muted">—</td>';
      if (metric.key === 'score') return `<td class="num"><span class="stabs-score"><span class="stabs-score-bar" aria-hidden="true"><i style="width:${Math.min(100, value / maxScore * 100).toFixed(0)}%"></i></span><span>${metric.format(value)}</span></span></td>`;
      return `<td class="num">${metric.format(value)}</td>`;
    };
    const tableHtml = groupList.map(({ name, list }) => {
      const failed = list.filter((row) => row.status === 'failed').length, flaky = list.filter((row) => row.status === 'flaky').length;
      const open = Boolean(q || filter) || Boolean(failed || flaky);
      return `<details class="stabs-group"${open ? ' open' : ''}><summary><code>${esc(name)}</code><span class="sub">${n(list.length)} 个用例${failed ? ` · <span class="bad-text">${n(failed)} 失败</span>` : ''}${flaky ? ` · ${n(flaky)} 重试通过` : ''}</span></summary>
        <div class="table-wrap" tabindex="0" role="region" aria-label="${esc(name)}"><table><thead><tr><th>用例</th><th>结果</th>${SUMMARY_METRICS.map((metric, index) => visible[index] ? `<th class="num">${esc(metric.label)}</th>` : '').join('')}</tr></thead>
        <tbody>${list.map((row) => `<tr class="stabs-row ${esc(row.status)}"><td><div class="stabs-title">${row.name.tag ? `<span class="stabs-tag">${esc(row.name.tag)}</span>` : ''}<span class="stabs-name" title="${esc(row.name.title)}">${esc(row.name.title)}</span></div><div class="stabs-file"><code>${esc(row.name.file || row.name.raw)}</code>${row.name.describe ? ` · ${esc(row.name.describe)}` : ''}</div></td><td>${badge(SUMMARY_STATUS[row.status]?.[0] || row.status || '—', SUMMARY_STATUS[row.status]?.[1] || '')}</td>${SUMMARY_METRICS.map((metric, index) => visible[index] ? cell(row, index) : '').join('')}</tr>`).join('')}</tbody></table></div></details>`;
    }).join('');
    const filters = `<div class="filters stabs-filters"><div class="seg" role="group" aria-label="按结果筛选">${[['', '全部'], ['failed', '失败'], ['flaky', '重试通过'], ['passed', '通过']].map(([key, label]) => `<button type="button" class="${filter === key ? 'on' : ''}" data-stabs-filter="${key}">${label} <span class="num">${n(key ? count(key) : rows.length)}</span></button>`).join('')}</div><input type="search" data-stabs-q value="${esc(view.q)}" placeholder="搜索用例、spec 文件" aria-label="搜索用例"></div>`;
    return `<div class="stabs">${sectionHead('用例执行表', '按层级分 Tab · 上半区趋势 · 下半区按 spec 文件分组，失败优先')}<div class="stabs-tabs" role="tablist" aria-label="用例执行表层级">${tabHtml}</div>${kpis}${source}${trend}${filters}${tableHtml || empty(rows.length ? '没有符合条件的用例' : '该层级没有用例')}</div>`;
  }
  function rerenderSummary() {
    const box = document.getElementById('legacy-summary');
    if (!box) return;
    const d = lineSection(STATE.snap, 'tests')?.data;
    const focus = document.activeElement, isSearch = focus?.matches?.('[data-stabs-q]');
    const pos = isSearch ? focus.selectionStart : null;
    box.innerHTML = summaryTables(d?.summary_tables ?? d?.executed, d?.summary_table_history);
    if (isSearch) {
      const again = box.querySelector('[data-stabs-q]');
      again?.focus({ preventScroll: true });
      if (again && pos != null) try { again.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
    }
  }

  // --- E2E quality board ------------------------------------------------------
  // Same layout as the agent-CI-Infra dashboard E2E tab: a run selector with KPI tiles
  // and a per-run trend, a failure panel, a case × run matrix and a run table. Runs are
  // the e2e-results records of the current branch line; totals come from the record
  // index, case outcomes from the lazily loaded step documents.
  const UE2E_OUTCOME = { passed: 'pass', flaky: 'flaky', failed: 'fail', skipped: 'skipped' };
  const UE2E_NAME = { pass: '通过', flaky: '重试通过', fail: '失败', skipped: '跳过' };
  const UE2E_MARK = { pass: '✓', flaky: '↻', fail: '✕', skipped: '−' };
  const UE2E_TONE = { pass: 'good', flaky: 'warn', fail: 'bad', skipped: 'skipped' };
  const UE2E_RANK = { fail: 0, flaky: 1, skipped: 2, pass: 3 };
  const UE2E_EVENT = { pull_request: 'PR', merge_group: '合并队列', schedule: '定时', workflow_dispatch: '手动', push: 'push' };
  const ue2eNonPass = (outcome) => outcome === 'fail' || outcome === 'flaky';
  const ue2eIsCurrent = (run, current) => String(run.record.artifact_id) === String(current.record.artifact_id);
  const beijingParts = (iso) => {
    const ts = Date.parse(iso || '');
    if (!Number.isFinite(ts)) return { day: '', time: '' };
    const shifted = new Date(ts + 8 * 3600000).toISOString();
    return { day: shifted.slice(0, 10), time: shifted.slice(11, 16) };
  };
  const ue2eDelta = (curr, prev, { suffix = '', digits = 1 } = {}) => {
    if (curr == null || prev == null || !Number.isFinite(Number(curr)) || !Number.isFinite(Number(prev))) return '';
    const diff = Number(curr) - Number(prev);
    if (Math.abs(diff) < (digits >= 2 ? 0.005 : 0.05)) return '<span class="ue2e-delta flat">较上次持平</span>';
    const up = diff > 0;
    return `<span class="ue2e-delta ${up ? 'good' : 'bad'}">${up ? '▲' : '▼'} ${up ? '+' : ''}${diff.toFixed(digits)}${esc(suffix)}</span>`;
  };
  function lineRunInfo() {
    const data = lineSection(STATE.snap, 'ci')?.data, info = new Map();
    const add = (run) => { if (run?.id != null) info.set(String(run.id), run); };
    for (const lane of data?.lanes?.lanes || []) for (const day of lane.days || []) for (const run of day || []) add(run);
    for (const run of data?.recent_runs || []) add(run);
    return info;
  }
  function lineReleaseRunIds() {
    const data = lineSection(STATE.snap, 'ci')?.data, ids = new Set();
    const lane = (data?.lanes?.lanes || []).find((l) => l.key === 'release');
    for (const day of lane?.days || []) for (const run of day || []) if (run?.id != null) ids.add(String(run.id));
    return ids;
  }
  function realE2eTotalsByRun() {
    const td = lineSection(STATE.snap, 'tests')?.data;
    const byRun = new Map();
    if (!td) return byRun;
    const releaseIds = lineReleaseRunIds();
    const tables = [...(td.summary_table_history || []), ...(td.summary_tables || [])].filter((r) => r?.run_id && r?.table && (r.table?.group?.key || '') === 'release');
    for (const item of tables) {
      const rid = String(item.run_id);
      if (byRun.has(rid)) continue;
      const t = item.totals;
      if (t && Number(t.tests) > 0) {
        byRun.set(rid, { tests: Number(t.tests) || 0, passed: Number(t.passed) || 0, failed: Number(t.failed) || 0, flaky: Number(t.flaky) || 0, skipped: Number(t.skipped) || 0 });
      } else {
        const statusKey = summaryColumn(item.table, 'status', 'status');
        const c = { tests: 0, passed: 0, failed: 0, flaky: 0, skipped: 0 };
        for (const row of item.table.rows || []) {
          const st = String(row[statusKey] || '').toLowerCase();
          c.tests += 1;
          if (st === 'passed') c.passed += 1;
          else if (st === 'flaky') c.flaky += 1;
          else if (st === 'skipped' || st === 'not_run' || st === 'unrun' || !st) c.skipped += 1;
          else c.failed += 1;
        }
        if (c.tests > 0) byRun.set(rid, c);
      }
    }
    const shByRun = new Map();
    for (const pts of Object.values(td.score_history || {})) {
      for (const pt of pts || []) {
        const rid = String(pt.run_id || '');
        if (!rid || byRun.has(rid) || !releaseIds.has(rid)) continue;
        const c = shByRun.get(rid) || { tests: 0, passed: 0, failed: 0, flaky: 0, skipped: 0 };
        c.tests += 1;
        if (pt.delivery === 'passed') c.passed += 1;
        else if (pt.delivery === 'failed') c.failed += 1;
        else c.skipped += 1;
        shByRun.set(rid, c);
      }
    }
    for (const [rid, c] of shByRun) byRun.set(rid, c);
    return byRun;
  }
  function e2eRuns() {
    const info = lineRunInfo();
    const releaseIds = lineReleaseRunIds();
    const realByRun = realE2eTotalsByRun();
    // Summary records remain valid even when their step files have retired.
    // Branch and Release identity are checked by e2eBoardModel below.
    return (STATE.e2e?.records || []).filter((r) => r.status === 'ready' && r.reports?.length && r.totals?.tests > 0).map((record) => {
      const mockedTotals = { tests: 0, passed: 0, failed: 0, flaky: 0, skipped: 0 };
      for (const report of record.reports || []) for (const key of Object.keys(mockedTotals)) mockedTotals[key] += Number(report.totals?.[key]) || 0;
      const realTotals = realByRun.get(String(record.run_id)) || null;
      const totals = { ...mockedTotals };
      if (realTotals) for (const key of Object.keys(totals)) totals[key] += realTotals[key] || 0;
      const executed = totals.tests - totals.skipped, run = info.get(String(record.run_id));
      // quality.json in the artifact: AI judge scores and checkpoints, absent until a run publishes them.
      const quality = record.quality && typeof record.quality === 'object' ? record.quality : null;
      const checkpoints = quality?.checkpoints || {};
      const isRelease = releaseIds.has(String(record.run_id)) || /^release$/i.test(String(record.title || run?.workflow || '').trim());
      return { record, totals, mockedTotals, realTotals, executed, quality, isRelease, createdAt: run?.created_at || record.created_at, passRate: executed > 0 ? (totals.passed / executed) * 100 : null, ...beijingParts(run?.created_at || record.created_at),
        aiAvg: typeof quality?.ai?.avg === 'number' ? quality.ai.avg : null,
        cpRate: Number(checkpoints.total) > 0 ? (Number(checkpoints.passed) / Number(checkpoints.total)) * 100 : null,
        branch: record.branch || run?.branch || '', sha: record.sha || run?.sha || '', event: record.event || run?.event || '',
        url: record.run_url || run?.url || '', durationS: run?.duration_s ?? null };
    }).sort((a, b) => (Date.parse(b.record.created_at || '') - Date.parse(a.record.created_at || '')) || Number(b.record.artifact_id) - Number(a.record.artifact_id));
  }
  const e2eHasData = (r) => r && r.totals.tests > 0;
  // Runs of the quality board: strictly this branch line's own Release CI gate runs
  // (excluding Nightly/daily runs, PR head branches and merge-queue runs like gh-readonly-queue/*).
  function e2eBoardModel() {
    const view = STATE.uiE2eView, line = currentLine(STATE.snap), every = e2eRuns();
    const isReleaseGate = (r) => r.isRelease && r.event !== 'pull_request' && r.event !== 'merge_group' && !String(r.branch || '').startsWith('gh-readonly-queue/');
    const all = (line?.ref ? every.filter((r) => r.branch === line.ref && isReleaseGate(r)) : every.filter(isReleaseGate)).filter(e2eHasData);
    const branches = [...new Set(all.map((r) => r.branch).filter(Boolean))];
    const branchCounts = new Map();
    for (const r of all) if (r.branch) branchCounts.set(r.branch, (branchCounts.get(r.branch) || 0) + 1);
    view.branches = Array.isArray(view.branches) ? view.branches.filter((b) => branches.includes(b)) : [];
    const selected = new Set(view.branches);
    const branchRuns = selected.size ? all.filter((r) => selected.has(r.branch)) : all;
    const days = [...new Set(branchRuns.map((r) => r.day))];
    const range = Number(view.range) || 0;
    const allowed = range > 0 ? new Set(days.slice(0, range)) : null;
    const withCases = (run) => ({ ...run, cases: run && STATE.e2eSteps[e2eDataKey(run.record)] ? e2eRunCases(run.record) : null,
      qualityCases: new Map((run?.quality?.cases || []).map((q) => [`${q.title}|${q.file || ''}`, q])) });
    const desc = branchRuns.filter((r) => !allowed || allowed.has(r.day)).map(withCases);
    if (view.runId && !branchRuns.some((r) => String(r.record.artifact_id) === String(view.runId))) view.runId = '';
    const picked = view.runId ? branchRuns.find((r) => String(r.record.artifact_id) === String(view.runId)) : null;
    const current = withCases(picked || desc.find(e2eHasData) || branchRuns.find(e2eHasData) || desc[0] || branchRuns[0]);
    const idx = desc.findIndex((r) => ue2eIsCurrent(r, current));
    const prev = (idx >= 0 ? desc.slice(idx + 1) : []).find(e2eHasData) || null;
    const diff = e2eAnalyze(current, prev, desc);
    diff.prev = prev;
    return { line, every, all, branches, branchCounts, branchRuns, days, desc, current, prev, diff,
      loading: desc.filter((r) => STATE.e2eLoading.has(e2eDataKey(r.record))).length,
      unreadable: desc.filter((r) => STATE.e2eErrors.has(e2eDataKey(r.record))).length };
  }
  // Slice names drawn as columns of the case matrix.
  function e2eBoardSlices() {
    const names = new Set();
    for (const run of e2eBoardModel().desc.slice(0, 14)) {
      for (const slice of STATE.e2eSteps[e2eDataKey(run.record)]?.slices || []) if (typeof slice?.slice === 'string') names.add(slice.slice);
    }
    return names;
  }
  function e2eRunCases(record) {
    const cases = new Map();
    for (const slice of STATE.e2eSteps[e2eDataKey(record)]?.slices || []) {
      if (typeof slice?.slice !== 'string' || !Array.isArray(slice.cases)) continue;
      for (const c of slice.cases) {
        if (!c || typeof c.title !== 'string' || !E2E_ORDER.includes(c.status)) continue;
        const outcome = UE2E_OUTCOME[c.status], file = typeof c.file === 'string' ? c.file : '';
        // Lines move as specs are edited: slice + file + title identify a case, as in the timeline.
        const key = JSON.stringify([slice.slice, file, c.title]);
        // A case may run under several projects; its worst outcome stands for the run.
        if (cases.has(key) && UE2E_RANK[outcome] >= UE2E_RANK[cases.get(key).outcome]) continue;
        cases.set(key, { key, slice: slice.slice, file, title: c.title, outcome, durationMs: c.duration_ms, attempts: c.attempts, project: c.project || '',
          error: c.error || '', steps: Array.isArray(c.steps) ? c.steps : [], html: c.html, record });
      }
    }
    // Gate jobs belong to the attempt that uploaded this artifact. Never borrow
    // another attempt's jobs: a rerun would show the failures of the attempt before it.
    const runJobs = STATE.nightlyRunJobs[`${record.run_id}-${Number(record.attempt) || 1}`] || [];
    const seenGateJob = new Set();
    for (const j of runJobs) {
      const bucket = nightlyJobBucket(j?.name);
      if (!bucket || (bucket.group !== '基础门禁' && bucket.group !== '多端产物')) continue;
      const dedupeKey = `${bucket.group}:${bucket.short}`;
      if (seenGateJob.has(dedupeKey)) continue;
      seenGateJob.add(dedupeKey);
      const conc = String(j.conclusion || '').toLowerCase();
      const outcome = conc === 'success' ? 'pass' : conc === 'skipped' ? 'skipped' : ['failure', 'timed_out', 'cancelled', 'action_required'].includes(conc) ? 'fail' : 'flaky';
      const failedSteps = (j.steps || []).filter((s) => s.conclusion && !['success', 'skipped'].includes(s.conclusion)).map((s) => s.name);
      const error = failedSteps.length ? `失败步骤：${failedSteps.join(' → ')}`
        : outcome === 'fail' ? `Job 结论：${CONCLUSION_NAME[conc] || conc || '失败'}` : '';
      const key = JSON.stringify([bucket.group, bucket.short, j.name]);
      cases.set(key, {
        key, slice: bucket.group, file: bucket.short, title: j.name, outcome,
        durationMs: j.duration_s != null ? Number(j.duration_s) * 1000 : null,
        attempts: 1, project: '', error,
        steps: failedSteps.map((s) => ({ title: s, status: 'failed' })),
        html: '', externalUrl: j.url || '', isJob: true, record,
      });
    }
    const td = lineSection(STATE.snap, 'tests')?.data;
    const relTableItem = [...(td?.summary_tables || []), ...(td?.summary_table_history || [])].find(
      (item) => item?.table && String(item.run_id) === String(record.run_id) && (item.table?.group?.key || '') === 'release',
    );
    if (relTableItem?.table) {
      const relRunUrl = relTableItem.run_url || relTableItem.url || '';
      for (const row of summaryRows(relTableItem.table)) {
        const st = String(row.status || '').toLowerCase();
        const outcome = st === 'passed' ? 'pass' : st === 'flaky' ? 'flaky' : (st === 'skipped' || st === 'not_run' || st === 'unrun' || !st) ? 'skipped' : 'fail';
        const suite = e2eGateSuite(row);
        const file = row.name.file || suite.key;
        const key = JSON.stringify(['L5 Real E2E', row.name.raw]);
        const hasRealReport = Boolean(e2eGateRealPoints(td, row.name.raw).length || /^(?:da-|DRB-|TC-|PUCT)/i.test(row.name.raw));
        const href = hasRealReport ? realCaseHref(row.name.raw) : relRunUrl;
        const scorePart = row.values[0] != null ? `评分 ${SUMMARY_METRICS[0].format(row.values[0])}` : '';
        cases.set(key, {
          key, slice: 'L5 Real E2E', file, title: row.name.title, outcome, rawStatus: st,
          durationMs: row.values[2] != null ? Number(row.values[2]) * 60000 : null,
          attempts: 1, project: suite.tag || '',
          error: outcome === 'fail' ? `L5 Real E2E 失败${scorePart ? `（${scorePart}）` : ''}` : '',
          steps: [], html: '', externalUrl: href, isJob: true, record,
        });
      }
    }
    return [...cases.values()].sort((a, b) => a.slice.localeCompare(b.slice) || a.file.localeCompare(b.file) || a.title.localeCompare(b.title, 'zh-CN'));
  }
  function e2eCaseViewer(record, slice, key, html) {
    const href = caseHTMLPath({ html }, record, slice);
    return href ? `./e2e-report.html?${new URLSearchParams({ src: href.slice(2), line: currentLine(STATE.snap).key, case: key })}` : '';
  }
  function e2eStepStats(steps) {
    const failed = [];
    const walk = (rows, depth) => { for (const s of rows || []) { if (s?.status === 'failed') failed.push(s.title || '未命名步骤'); else if (depth < 2) walk(s?.steps, depth + 1); } };
    walk(steps, 0);
    const list = Array.isArray(steps) ? steps : [];
    return { total: list.length, passed: list.filter((s) => s?.status !== 'failed').length, failed };
  }
  function e2eAnalyze(current, prev, runsDesc) {
    const prevMap = new Map((prev?.cases || []).map((c) => [c.key, c.outcome]));
    const regressed = [], recovered = [], persistent = [];
    for (const c of current?.cases || []) {
      if (!prevMap.has(c.key)) continue;
      const before = prevMap.get(c.key);
      if (before === 'pass' && ue2eNonPass(c.outcome)) regressed.push(c);
      else if (ue2eNonPass(before) && c.outcome === 'pass') recovered.push(c);
      else if (ue2eNonPass(before) && ue2eNonPass(c.outcome)) persistent.push(c);
    }
    const streaks = new Map(), hotspots = new Map(), settled = new Set();
    const currentKeys = new Set((current?.cases || []).map((c) => c.key));
    const start = Math.max(0, runsDesc.findIndex((r) => current && ue2eIsCurrent(r, current)));
    for (const run of runsDesc.slice(start)) {
      for (const c of run.cases || []) {
        const item = hotspots.get(c.key) || { ...c, runs: 0, pass: 0, fail: 0, flaky: 0, lastReason: '' };
        item.runs += 1;
        if (c.outcome === 'pass') item.pass += 1;
        else if (c.outcome === 'flaky') item.flaky += 1;
        else if (c.outcome === 'fail') item.fail += 1;
        if (!item.lastReason && ue2eNonPass(c.outcome)) item.lastReason = c.error || e2eStepStats(c.steps).failed.join('；');
        hotspots.set(c.key, item);
        if (!currentKeys.has(c.key) || settled.has(c.key)) continue;
        if (ue2eNonPass(c.outcome)) streaks.set(c.key, (streaks.get(c.key) || 0) + 1);
        else settled.add(c.key);
      }
    }
    const ranked = [...hotspots.values()].filter((h) => ue2eNonPass(h.outcome) || h.fail + h.flaky > 0)
      .map((h) => ({ ...h, nonPass: h.fail + h.flaky, nonPassRate: h.runs ? ((h.fail + h.flaky) / h.runs) * 100 : 0 }))
      .sort((a, b) => b.nonPass - a.nonPass || b.nonPassRate - a.nonPassRate || a.title.localeCompare(b.title));
    return { regressed, recovered, persistent, streaks, ranked, regressedIds: new Set(regressed.map((c) => c.key)), recoveredIds: new Set(recovered.map((c) => c.key)) };
  }
  function ue2eClusterLayout(runsAsc, L, plotW) {
    // Group consecutive runs by Beijing day so same-day runs cluster inside one day band.
    const groups = [];
    runsAsc.forEach((r, idx) => {
      const day = r.day || `run-${idx}`, last = groups[groups.length - 1];
      if (last && last.day === day) last.indices.push(idx); else groups.push({ day, indices: [idx] });
    });
    const numDays = Math.max(groups.length, 1), totalRuns = runsAsc.length;
    const intraSteps = Math.max(0, totalRuns - numDays), interGaps = Math.max(0, numDays - 1);
    const rawUnit = plotW / Math.max(1, intraSteps + interGaps * 3.2 + 2.4);
    const intraStep = Math.max(12, Math.min(34, rawUnit));
    const barW = Math.min(24, Math.max(7, intraStep * 0.68));
    const padHalf = Math.max(barW * 0.65, intraStep * 0.55);
    const groupWidths = groups.map((g) => (g.indices.length - 1) * intraStep + padHalf * 2);
    const sumGroupW = groupWidths.reduce((s, w) => s + w, 0);
    const availInter = Math.max(0, plotW - sumGroupW);
    const outerMargin = numDays === 1 ? availInter / 2 : Math.min(Math.max(18, availInter / (numDays * 2)), availInter * 0.34);
    const interGap = interGaps > 0 ? Math.max(6, (availInter - outerMargin * 2) / interGaps) : 0;
    const rawTotal = sumGroupW + outerMargin * 2 + interGap * interGaps;
    const scale = rawTotal > plotW && rawTotal > 0 ? plotW / rawTotal : 1;
    const xs = new Array(totalRuns).fill(L + plotW / 2), hitRanges = new Array(totalRuns), dayBands = [];
    let cursor = L + outerMargin * scale;
    groups.forEach((g) => {
      const gw = ((g.indices.length - 1) * intraStep + padHalf * 2) * scale;
      const xStart = cursor, xEnd = cursor + gw, stepPx = intraStep * scale, firstX = xStart + padHalf * scale;
      g.indices.forEach((idx, j) => {
        const cx = firstX + j * stepPx;
        xs[idx] = cx;
        const leftEdge = j === 0 ? xStart : cx - stepPx / 2;
        const rightEdge = j === g.indices.length - 1 ? xEnd : cx + stepPx / 2;
        hitRanges[idx] = [leftEdge, Math.max(4, rightEdge - leftEdge)];
      });
      dayBands.push({ day: g.day, indices: g.indices, xStart, xEnd, xCenter: (xStart + xEnd) / 2, width: gw, count: g.indices.length });
      cursor = xEnd + interGap * scale;
    });
    return { xs, hitRanges, dayBands, barW: barW * scale, intraStep: intraStep * scale };
  }
  function ue2eXAxis(dayBands, H) {
    const labelStep = dayBands.length > 10 ? Math.ceil(dayBands.length / 7) : 1;
    return dayBands.map((band, idx) => {
      if (idx !== 0 && idx !== dayBands.length - 1 && idx % labelStep !== 0) return '';
      const md = band.day ? band.day.slice(5).replace('-', '/') : '', x = band.xCenter.toFixed(1);
      return band.count > 1
        ? `<text class="ue2e-axis-txt" x="${x}" y="${H - 21}" text-anchor="middle">${esc(md)}<tspan class="ue2e-axis-sub" x="${x}" dy="12">${band.count}次</tspan></text>`
        : `<text class="ue2e-axis-txt" x="${x}" y="${H - 16}" text-anchor="middle">${esc(md)}</text>`;
    }).join('');
  }
  const ue2eDayBandsSvg = (dayBands, T, plotH) => dayBands.filter((b) => b.count > 1)
    .map((b) => `<rect class="ue2e-day-band" x="${b.xStart.toFixed(1)}" y="${T}" width="${b.width.toFixed(1)}" height="${plotH}" rx="6"/><line class="ue2e-day-bracket" x1="${(b.xStart + 3).toFixed(1)}" y1="${T + plotH + 4}" x2="${(b.xEnd - 3).toFixed(1)}" y2="${T + plotH + 4}"/>`)
    .join('');
  const ue2eActiveSlot = (runsAsc, current, hitRanges, T, plotH) => (current ? runsAsc.map((r, i) => {
    if (!ue2eIsCurrent(r, current)) return '';
    const [hx, hw] = hitRanges[i];
    return `<rect class="ue2e-slot-active" x="${hx.toFixed(1)}" y="${T}" width="${hw.toFixed(1)}" height="${plotH}" rx="4"/>`;
  }).join('') : '');
  function ue2ePassTrendChart(runsAsc, current) {
    if (!runsAsc.length) return empty('还没有运行趋势数据');
    const W = 640, H = 246, L = 44, R = 16, T = 18, B = 42;
    const plotW = W - L - R, plotH = H - T - B, count = runsAsc.length;
    const { xs, hitRanges, dayBands, barW, intraStep } = ue2eClusterLayout(runsAsc, L, plotW);
    const yPct = (v) => T + ((100 - Math.max(0, Math.min(100, v))) / 100) * plotH;
    const maxCases = Math.max(...runsAsc.map((r) => Math.max(r.totals.tests, r.executed)), 1);
    const grid = [0, 25, 50, 75, 100].map((v) => {
      const y = yPct(v).toFixed(1);
      return `<line class="ue2e-grid" x1="${L}" y1="${y}" x2="${W - R}" y2="${y}"/><text class="ue2e-axis-txt" x="${L - 7}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end">${v}%</text>`;
    }).join('');
    const bands = ue2eDayBandsSvg(dayBands, T, plotH);
    const activeSlot = ue2eActiveSlot(runsAsc, current, hitRanges, T, plotH);
    const bars = runsAsc.map((r, i) => {
      const x0 = (xs[i] - barW / 2).toFixed(1);
      const pass = r.totals.passed, flaky = r.totals.flaky, fail = r.totals.failed;
      if (!pass && !flaky && !fail) return `<rect class="ue2e-bar-empty" x="${x0}" y="${(T + plotH - 8).toFixed(1)}" width="${barW.toFixed(1)}" height="8" rx="2"/>`;
      let passH = (pass / maxCases) * plotH;
      const flakyH = flaky > 0 ? Math.max(4, (flaky / maxCases) * plotH) : 0;
      const failH = fail > 0 ? Math.max(4, (fail / maxCases) * plotH) : 0;
      const totalH = (pass + flaky + fail) / maxCases * plotH;
      if (passH > 0) passH = Math.max(2, totalH - flakyH - failH);
      let cursor = T + plotH;
      return [['ue2e-bar-pass', passH], ['ue2e-bar-flaky', flakyH], ['ue2e-bar-fail', failH]].map(([cls, h]) => {
        if (h <= 0) return '';
        cursor -= h;
        return `<rect class="${cls}" x="${x0}" y="${cursor.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="1"/>`;
      }).join('');
    }).join('');
    let line = '', started = false, prevRate = null;
    const dots = [], hits = [];
    runsAsc.forEach((r, i) => {
      const cx = xs[i], [hx, hw] = hitRanges[i], rate = r.passRate;
      const sameDay = dayBands.find((b) => b.indices.includes(i));
      const delta = rate != null && prevRate != null ? `（较上次 ${rate - prevRate >= 0 ? '+' : ''}${(rate - prevRate).toFixed(1)}%）` : '';
      const dropped = rate != null && prevRate != null && (prevRate - rate) >= 5;
      const tipText = [
        `${r.day}${r.time ? ` ${r.time}` : ''}${r.branch ? ` · ${r.branch}` : ''}`,
        rate != null ? `严格通过率：${rate.toFixed(1)}%${delta}` : '无有效用例执行数据',
        `PASS ${r.totals.passed} · FLAKY ${r.totals.flaky} · FAIL ${r.totals.failed}（共 ${r.executed}/${r.totals.tests}，跳过 ${r.totals.skipped}${r.realTotals ? ` · 含 Real E2E ${r.realTotals.passed}/${r.realTotals.tests}` : ''}）`,
        `run #${r.record.run_id}${sameDay && sameDay.count > 1 ? `（当日第 ${sameDay.indices.indexOf(i) + 1}/${sameDay.count} 次）` : ''} · 点击切换查看该次`,
      ].join('\n');
      if (rate != null) {
        const cy = yPct(rate);
        line += `${started ? 'L' : 'M'}${cx.toFixed(1)},${cy.toFixed(1)} `;
        started = true;
        if (dropped) dots.push(`<circle class="ue2e-dot-reg-halo" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="8"/>`);
        dots.push(`<circle class="ue2e-dot-rate${dropped ? ' regressed' : ''}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.2"/>`);
        if ((intraStep >= 26 && count <= 12) || i === count - 1 || dropped) {
          const rateTxt = rate === 100 ? '100%' : `${rate.toFixed(1)}%`;
          dots.push(`<text class="ue2e-val-lbl${dropped ? ' regressed' : ''}" x="${cx.toFixed(1)}" y="${Math.max(T + 10, cy - 9).toFixed(1)}" text-anchor="middle">${rateTxt}</text>`);
        }
        prevRate = rate;
      } else started = false;
      hits.push(`<rect class="ue2e-hit" data-ue2e-pick-run="${esc(r.record.artifact_id)}" x="${hx.toFixed(1)}" y="${T}" width="${hw.toFixed(1)}" height="${plotH}"${tip(tipText)}><title>${esc(tipText)}</title></rect>`);
    });
    const axis = ue2eXAxis(dayBands, H);
    const singleNote = count === 1 ? `<text class="ue2e-single-note" x="${W / 2}" y="${H - 30}" text-anchor="middle">首个运行记录，累计多次后将连成趋势曲线</text>` : '';
    return `<div class="ue2e-chart-wrap"><svg class="ue2e-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="按次 E2E 严格通过率与结果分布趋势">${grid}${bands}${activeSlot}<line class="ue2e-axis" x1="${L}" y1="${T + plotH}" x2="${W - R}" y2="${T + plotH}"/>${bars}${line ? `<path class="ue2e-line-rate" d="${line}"/>` : ''}${dots.join('')}${axis}${singleNote}${hits.join('')}</svg></div>
      <div class="legend ue2e-legend"><span><i style="background:var(--good)"></i>PASS 首次通过</span><span><i style="background:var(--warning)"></i>FLAKY 重试后通过</span><span><i style="background:var(--critical)"></i>FAIL 失败 / 超时</span><span><i style="background:var(--s1)"></i>严格通过率 %（红圈 = 单次较上次退化 ≥ 5%）</span></div>`;
  }
  // Build 0–10 composite AI quality trend from Real E2E (BiomniBench-DA, DeepResearchBench,
  // Research Team, PUCT Compression, Playwright Real) when e2e-results has no quality.json.
  function ue2eRealQualityRuns(d, lineRef, rangeDays) {
    if (!d) return [];
    const ownBranch = (r) => !lineRef || !r?.branch || r.branch === lineRef;
    const norm10 = (val, hint = '') => {
      const num = Number(val);
      if (!Number.isFinite(num) || num < 0) return null;
      if (hint === 'ratio') return Math.min(10, num * 10);
      if (hint === 'score100') return Math.min(10, num / 10);
      if (num <= 1) return num * 10;
      if (num <= 10) return num;
      return Math.min(10, num / 10);
    };
    const metricScore10 = (pt) => {
      const ms = pt?.metrics || [];
      const pick = ms.find((m) => m.value != null && /race|held-out|judge total|rubric/i.test(m.label || ''))
        || ms.find((m) => m.value != null && (m.unit === 'ratio' || m.unit === 'score100'));
      return pick ? norm10(pick.value, pick.unit) : null;
    };
    // Index score_history by run_id and by Beijing day for enrichment & Nightly points.
    const shByRun = new Map();
    const shByDay = new Map();
    const scoreRunBranch = new Map((d.score_runs || []).map((r) => [String(r.run_id), r.branch || '']));
    for (const [caseName, pts] of Object.entries(d.score_history || {})) {
      for (const pt of pts || []) {
        const rid = String(pt.run_id || '');
        const branch = scoreRunBranch.get(rid) || '';
        if (branch && lineRef && branch !== lineRef) continue;
        const bp = beijingParts(pt.created_at);
        if (!bp.day) continue;
        const item = { caseName, pt, score10: metricScore10(pt), day: bp.day, time: bp.time, created_at: pt.created_at, run_id: pt.run_id, branch: branch || lineRef };
        if (rid) {
          if (!shByRun.has(rid)) shByRun.set(rid, []);
          shByRun.get(rid).push(item);
        }
        if (!shByDay.has(bp.day)) shByDay.set(bp.day, []);
        shByDay.get(bp.day).push(item);
      }
    }
    const runs = [];
    const coveredRuns = new Set();
    const releaseIds = lineReleaseRunIds();
    const tables = [...(d.summary_table_history || []), ...(d.summary_tables || [])].filter((r) => r?.table && ownBranch(r) && (r.table?.group?.key || '') === 'release');
    for (const item of tables) {
      const rid = String(item.run_id || '');
      if (rid && coveredRuns.has(rid)) continue;
      if (rid) coveredRuns.add(rid);
      const bp = beijingParts(item.created_at);
      if (!bp.day) continue;
      const caseKey = summaryColumn(item.table, 'case', 'case');
      const statusKey = summaryColumn(item.table, 'status', 'status');
      const scoreKey = summaryColumn(item.table, 'score', 'score');
      const shMap = new Map((shByRun.get(rid) || shByDay.get(bp.day) || []).map((x) => [x.caseName, x]));
      const scores = [];
      let total = 0, passed = 0, anomalies = 0;
      for (const row of item.table.rows || []) {
        const rawCase = String(row[caseKey] || '').trim();
        const st = String(row[statusKey] || '').toLowerCase();
        total += 1;
        if (st === 'passed') passed += 1;
        else if (st && st !== 'skipped') anomalies += 1;
        let sc = null;
        const rawScore = String(row[scoreKey] || '').trim();
        if (rawScore && !/^(?:n\/a|na|null|none|[-—])$/i.test(rawScore)) {
          const m = rawScore.match(/-?\d+(?:\.\d+)?/);
          if (m) sc = norm10(Number(m[0]), /^PUCT|^DRB-/i.test(rawCase) ? 'ratio' : 'score100');
        }
        if (sc == null && shMap.has(rawCase)) {
          const shItem = shMap.get(rawCase);
          sc = shItem.score10;
          if (['error', 'failed'].includes(shItem.pt?.quality_status)) anomalies += 1;
        }
        if (sc != null) scores.push(sc);
      }
      if (!scores.length && !total) continue;
      const aiAvg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
      const cpRate = total ? (passed / total) * 100 : null;
      runs.push({
        day: bp.day, time: bp.time, branch: item.branch || lineRef || '', created_at: item.created_at,
        aiAvg, cpRate, anomalies, isRealQuality: true,
        quality: { ai: { avg: aiAvg, scored: scores.length, total }, checkpoints: { passed, total } },
        record: { artifact_id: `real-${rid || bp.day}`, run_id: item.run_id || bp.day, created_at: item.created_at },
      });
    }
    for (const [rid, items] of shByRun) {
      if (coveredRuns.has(rid) || !releaseIds.has(rid)) continue;
      const first = items[0];
      const scores = items.map((x) => x.score10).filter((v) => v != null);
      const total = items.length;
      const passed = items.filter((x) => x.pt?.delivery === 'passed').length;
      const anomalies = items.filter((x) => x.pt?.delivery === 'failed' || ['error', 'failed'].includes(x.pt?.quality_status)).length;
      if (!scores.length && !total) continue;
      const aiAvg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
      const cpRate = total ? (passed / total) * 100 : null;
      runs.push({
        day: first.day, time: first.time, branch: first.branch || lineRef || '', created_at: first.created_at,
        aiAvg, cpRate, anomalies, isRealQuality: true,
        quality: { ai: { avg: aiAvg, scored: scores.length, total }, checkpoints: { passed, total } },
        record: { artifact_id: `real-${rid}`, run_id: first.run_id, created_at: first.created_at },
      });
    }
    runs.sort((a, b) => (Date.parse(a.created_at || '') - Date.parse(b.created_at || '')) || String(a.record.run_id).localeCompare(String(b.record.run_id)));
    if (rangeDays > 0) {
      const daysDesc = [...new Set(runs.map((r) => r.day))].sort().reverse().slice(0, rangeDays);
      const allow = new Set(daysDesc);
      return runs.filter((r) => allow.has(r.day));
    }
    return runs;
  }
  function ue2eScoreTrendChart(runsAsc, current) {
    if (!runsAsc.some((r) => r.aiAvg != null || r.cpRate != null)) {
      return `<div class="empty">还没有 AI 评分或检查点数据。e2e-results 产物内附带 <code>quality.json</code>（逐用例 <code>cases[].score / checkpoints</code> 或运行级 <code>ai.avg / checkpoints</code>）后，采集会自动汇总并在本图绘制。</div>`;
    }
    const isReal = runsAsc.some((r) => r.isRealQuality);
    const cpName = isReal ? '交付通过率' : '检查点通过率';
    const W = 640, H = 246, L = 42, R = 44, T = 18, B = 42;
    const plotW = W - L - R, plotH = H - T - B, count = runsAsc.length;
    const { xs, hitRanges, dayBands, intraStep } = ue2eClusterLayout(runsAsc, L, plotW);
    const yScore = (v) => T + ((10 - Math.max(0, Math.min(10, v))) / 10) * plotH;
    const yCp = (v) => T + ((100 - Math.max(0, Math.min(100, v))) / 100) * plotH;
    const grid = [0, 2.5, 5, 7.5, 10].map((v, idx) => {
      const y = yScore(v).toFixed(1);
      return `<line class="ue2e-grid" x1="${L}" y1="${y}" x2="${W - R}" y2="${y}"/><text class="ue2e-axis-txt ue2e-y-left" x="${L - 7}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end">${v % 1 ? v.toFixed(1) : v}</text><text class="ue2e-axis-txt ue2e-y-right" x="${W - R + 7}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="start">${idx * 25}%</text>`;
    }).join('');
    let aiLine = '', cpLine = '', cpStarted = false, prevAi = null, prevCp = null;
    const aiPts = [], dots = [], hits = [];
    runsAsc.forEach((r, i) => {
      const cx = xs[i], [hx, hw] = hitRanges[i], ai = r.aiAvg, cp = r.cpRate;
      const sameDay = dayBands.find((b) => b.indices.includes(i));
      // A drop of half a point or more against the previous scored run is a regression.
      const aiDrop = ai != null && prevAi != null && (prevAi - ai) >= 0.5;
      const tipText = [
        `${r.day}${r.time ? ` ${r.time}` : ''}${r.branch ? ` · ${r.branch}` : ''}`,
        ai != null ? `AI 综合均分：${ai.toFixed(2)} / 10（${r.quality.ai.scored}/${r.quality.ai.total} 个用例有评分）${prevAi != null ? `（较上次 ${ai - prevAi >= 0 ? '+' : ''}${(ai - prevAi).toFixed(2)}）` : ''}` : 'AI 均分：—',
        cp != null ? `${cpName}：${cp.toFixed(1)}%（${r.quality.checkpoints.passed}/${r.quality.checkpoints.total}）${prevCp != null ? `（较上次 ${cp - prevCp >= 0 ? '+' : ''}${(cp - prevCp).toFixed(1)}%）` : ''}` : `${cpName}：—`,
        `run #${r.record.run_id}${sameDay && sameDay.count > 1 ? `（当日第 ${sameDay.indices.indexOf(i) + 1}/${sameDay.count} 次）` : ''}${r.isRealQuality ? '' : ' · 点击切换查看该次'}`,
      ].join('\n');
      if (cp != null) {
        const cy = yCp(cp);
        cpLine += `${cpStarted ? 'L' : 'M'}${cx.toFixed(1)},${cy.toFixed(1)} `;
        cpStarted = true;
        dots.push(`<circle class="ue2e-dot-cp" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.4"/>`);
        prevCp = cp;
      } else cpStarted = false;
      if (ai != null) {
        const cy = yScore(ai);
        aiLine += `${aiPts.length ? 'L' : 'M'}${cx.toFixed(1)},${cy.toFixed(1)} `;
        aiPts.push([cx, cy]);
        if (aiDrop) dots.push(`<circle class="ue2e-dot-reg-halo" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7.5"/>`);
        dots.push(`<circle class="ue2e-dot-ai${aiDrop ? ' regressed' : ''}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.2"/>`);
        if ((intraStep >= 26 && count <= 12) || i === count - 1 || aiDrop) dots.push(`<text class="ue2e-val-lbl${aiDrop ? ' regressed' : ''}" x="${cx.toFixed(1)}" y="${Math.max(T + 10, cy - 9).toFixed(1)}" text-anchor="middle">${ai.toFixed(1)}</text>`);
        prevAi = ai;
      }
      hits.push(`<rect class="ue2e-hit"${r.isRealQuality ? '' : ` data-ue2e-pick-run="${esc(r.record.artifact_id)}"`} x="${hx.toFixed(1)}" y="${T}" width="${hw.toFixed(1)}" height="${plotH}"${tip(tipText)}><title>${esc(tipText)}</title></rect>`);
    });
    const baseY = (T + plotH).toFixed(1);
    const area = aiPts.length > 1 ? `${aiPts.map(([x, y], idx) => `${idx ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} L${aiPts[aiPts.length - 1][0].toFixed(1)},${baseY} L${aiPts[0][0].toFixed(1)},${baseY} Z` : '';
    return `<div class="ue2e-chart-wrap"><svg class="ue2e-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="按次 AI 综合均分与${esc(cpName)}趋势">${grid}${ue2eDayBandsSvg(dayBands, T, plotH)}${isReal ? '' : ue2eActiveSlot(runsAsc, current, hitRanges, T, plotH)}<line class="ue2e-axis" x1="${L}" y1="${T + plotH}" x2="${W - R}" y2="${T + plotH}"/>${area ? `<path class="ue2e-area-ai" d="${area}"/>` : ''}${cpLine ? `<path class="ue2e-line-cp" d="${cpLine}"/>` : ''}${aiLine ? `<path class="ue2e-line-ai" d="${aiLine}"/>` : ''}${dots.join('')}${ue2eXAxis(dayBands, H)}${hits.join('')}</svg></div>
      <div class="legend ue2e-legend"><span><i style="background:var(--s1)"></i>AI 综合均分（左轴 0–10，红圈 = 单次较上次下降 ≥ 0.5）</span><span><i style="background:var(--s3)"></i>${esc(cpName)}（右轴 0–100%）</span></div>`;
  }
  function ue2eIssuesPanel(current, diff, loading) {
    const view = STATE.uiE2eView, cases = current?.cases;
    const slices = new Map();
    for (const c of cases || []) {
      const b = slices.get(c.slice) || { slice: c.slice, total: 0, pass: 0, fail: 0, flaky: 0, skipped: 0 };
      b.total += 1;
      if (c.outcome === 'pass') b.pass += 1; else if (c.outcome === 'fail') b.fail += 1; else if (c.outcome === 'flaky') b.flaky += 1; else if (c.outcome === 'skipped') b.skipped += 1;
      slices.set(c.slice, b);
    }
    const summary = [...slices.values()].sort((a, b) => (b.fail + b.flaky + b.skipped) - (a.fail + a.flaky + a.skipped) || a.slice.localeCompare(b.slice));
    const catBar = summary.length ? `<div class="ue2e-cat-strip" role="group" aria-label="按 Playwright slice 筛选">${summary.map((s) => {
      const active = view.category === s.slice, tone = s.fail ? 'bad' : (s.flaky || s.skipped) ? 'warn' : 'good';
      return `<button type="button" class="ue2e-cat-chip ${tone}${active ? ' active' : ''}" data-ue2e-cat-pick="${esc(s.slice)}" aria-pressed="${active}"><code>${esc(s.slice)}</code><strong>${s.pass}/${s.total}</strong></button>`;
    }).join('')}${view.category ? '<button type="button" class="btn small" data-ue2e-cat-pick="">清除 slice 筛选</button>' : ''}</div>` : '';
    const changeStrip = diff.prev ? `<div class="ue2e-changes">
        <span class="ue2e-change-pill ${diff.regressed.length ? 'bad' : 'muted'}">较上次新增退化 <b>${n(diff.regressed.length)}</b></span>
        <span class="ue2e-change-pill ${diff.persistent.length ? 'warn' : 'muted'}">持续异常 <b>${n(diff.persistent.length)}</b></span>
        <span class="ue2e-change-pill ${diff.recovered.length ? 'good' : 'muted'}">本次恢复 <b>${n(diff.recovered.length)}</b></span>
        ${diff.regressed.length ? `<span class="ue2e-change-names bad-text">退化：${diff.regressed.slice(0, 6).map((c) => esc(c.title)).join('、')}${diff.regressed.length > 6 ? ' 等' : ''}</span>` : ''}
        ${diff.recovered.length ? `<span class="ue2e-change-names good-text">恢复：${diff.recovered.slice(0, 6).map((c) => esc(c.title)).join('、')}${diff.recovered.length > 6 ? ' 等' : ''}</span>` : ''}
      </div>` : '';
    const renderList = (rows, kind) => {
      const flaky = kind === 'flaky', skipped = kind === 'skipped';
      return `<div class="ue2e-issue-list">${rows.map((c) => {
        const streak = diff.streaks.get(c.key) || 0, isReg = diff.regressedIds.has(c.key), steps = e2eStepStats(c.steps);
        const viewer = e2eCaseViewer(current.record, c.slice, c.key, c.html) || (/^(?:https:\/\/|\.\/real-e2e\.html\?)/.test(c.externalUrl || '') ? c.externalUrl : '');
        const q = current.qualityCases?.get(`${c.title}|${c.file}`);
        const failedNames = [...steps.failed, ...(q?.failed_checkpoints || [])];
        const chips = failedNames.length ? `<div class="ue2e-issue-cps">${failedNames.slice(0, 6).map((s) => `<span class="ue2e-cp-chip">${esc(s)}</span>`).join('')}</div>` : '';
        const isNotRun = c.rawStatus === 'not_run' || c.rawStatus === 'unrun';
        const kindBadge = skipped ? badge(isNotRun ? '未运行' : 'SKIPPED', 'warn') : badge(flaky ? 'FLAKY' : 'FAIL', flaky ? 'warn' : 'bad');
        const detail = c.error || (skipped ? (isNotRun ? '该用例在本次运行中未执行' : '该用例在本次运行中被跳过') : flaky ? '首次执行失败，重试后通过；详见执行记录' : (steps.failed.length ? '' : '用例执行失败，详见执行记录'));
        return `<article class="ue2e-issue-card ${flaky || skipped ? 'flaky' : 'fail'}">
          <div class="ue2e-issue-top">
            <div class="ue2e-issue-title">${kindBadge}${!skipped && isReg ? badge('本次新增退化', 'bad') : !skipped && streak >= 2 ? badge(`连续 ${streak} 次异常`, 'warn') : ''}<strong>${esc(c.title)}</strong><code>${esc(c.file)}</code></div>
            <div class="ue2e-issue-meta">${q?.score != null ? `<span class="ue2e-tag">AI ${q.score}${q.verdict ? ` · ${esc(q.verdict)}` : ''}</span>` : ''}<span class="ue2e-tag">${esc(c.slice)}</span>${!c.isJob ? `<span>步骤 ${steps.passed}/${steps.total}</span>` : ''}<span>${esc(msText(c.durationMs))}</span>${c.project ? `<code>${esc(c.project)}</code>` : ''}${viewer ? `<a class="btn small" href="${esc(viewer)}" target="_blank" rel="noopener">${c.isJob ? '日志 ↗' : '执行记录 ↗'}</a>` : ''}</div>
          </div>${chips}${detail ? `<p class="ue2e-issue-detail">${esc(detail)}</p>` : ''}</article>`;
      }).join('')}</div>`;
    };
    let body = catBar + changeStrip;
    const failed = (cases || []).filter((c) => c.outcome === 'fail'), flaky = (cases || []).filter((c) => c.outcome === 'flaky'), skipped = (cases || []).filter((c) => c.outcome === 'skipped');
    if (!cases) {
      body += `<div class="muted" role="status">${loading ? '正在读取本次运行的执行记录…' : '该次运行的执行记录暂不可读取，无法列出逐用例结果。'}</div>`;
    } else if (!failed.length && !flaky.length && !skipped.length) {
      body += cases.length
        ? `<div class="ue2e-all-pass"><strong>✓ 全部 ${n(cases.length)} 个用例通过</strong><span>失败 0 · 重试通过 0 · 跳过 0</span></div>`
        : empty('该次运行没有产生逐用例结果，请查看 GitHub Actions 日志。');
    } else {
      if (failed.length) body += `<div class="ue2e-issue-group"><h4>失败用例 · FAIL <span class="sub">${n(failed.length)} 个（优先排查产品或回归缺陷）</span></h4>${renderList(failed, 'fail')}</div>`;
      if (flaky.length) body += `<div class="ue2e-issue-group"><h4>重试后通过 · FLAKY <span class="sub">${n(flaky.length)} 个（首次失败、重试通过，与失败分开统计）</span></h4>${renderList(flaky, 'flaky')}</div>`;
      if (skipped.length) body += `<div class="ue2e-issue-group"><h4>未执行或跳过的用例 · NOT_RUN / SKIPPED <span class="sub">${n(skipped.length)} 个（本次未执行或被跳过，建议确认是否符合预期）</span></h4>${renderList(skipped, 'skipped')}</div>`;
    }
    if (diff.ranked.length) {
      body += `<details class="ue2e-hotspots"><summary>窗口内高频异常用例排行 <span class="sub">共 ${n(diff.ranked.length)} 个用例出现过失败或重试</span></summary>${table('t-ue2e-hotspots', [
        { key: 'title', label: '用例', render: (h) => `<strong>${esc(h.title)}</strong> <code class="muted">${esc(h.file)}</code>` },
        { key: 'slice', label: 'Slice', render: (h) => `<span class="ue2e-tag">${esc(h.slice)}</span>` },
        { key: 'nonPassRate', label: '异常率', num: true, render: (h) => `${ratioBar(h.nonPassRate, h.nonPassRate >= 50 ? 'bad' : 'warn')}${pct(h.nonPassRate)}` },
        { key: 'fail', label: 'FAIL 次数', num: true, render: (h) => (h.fail ? `<span class="bad-text">${n(h.fail)}</span>` : '0') },
        { key: 'flaky', label: 'FLAKY 次数', num: true },
        { key: 'runs', label: '窗口运行', num: true },
        { key: 'lastReason', label: '最近异常摘要', sortable: false, render: (h) => `<span class="muted">${esc(h.lastReason || '—')}</span>` },
      ], diff.ranked.slice(0, 15), { defaultSort: { key: 'nonPassRate', dir: 'desc' } })}</details>`;
    }
    return `<div id="ui-e2e-issues" class="card ue2e-issues-card"><h3>当前问题与回退聚焦 <span class="sub">按「失败」与「重试通过」分列 · 自动识别新增退化与连续失败</span></h3>${body}</div>`;
  }
  // A rerun uploads its own artifact, so one run can own several entries.
  function ue2eAttemptTag(record) {
    const attempt = Number(record?.attempt) || 1;
    return attempt > 1 ? ` · 第${attempt}次` : '';
  }
  function ue2eMatrix(current, columns, diff, loading) {
    const view = STATE.uiE2eView;
    const byRun = new Map(columns.map((run) => [run, new Map((run.cases || []).map((c) => [c.key, c]))]));
    const catalog = new Map();
    for (const run of columns) for (const c of run.cases || []) if (!catalog.has(c.key)) catalog.set(c.key, c);
    const curMap = byRun.get(columns.find((run) => ue2eIsCurrent(run, current))) || new Map();
    const items = [...catalog.values()];
    const count = (test) => items.filter((item) => test(curMap.get(item.key)?.outcome)).length;
    const failCnt = count((o) => o === 'fail'), flakyCnt = count((o) => o === 'flaky');
    const changedCnt = items.filter((item) => diff.regressedIds.has(item.key) || diff.recoveredIds.has(item.key)).length;
    const slices = [...new Set(items.map((c) => c.slice))].sort();
    const q = (view.q || '').trim().toLowerCase();
    const filtered = items.filter((item) => {
      const cur = curMap.get(item.key);
      if (view.filter === 'fail' && cur?.outcome !== 'fail') return false;
      if (view.filter === 'flaky' && cur?.outcome !== 'flaky') return false;
      if (view.filter === 'changed' && !diff.regressedIds.has(item.key) && !diff.recoveredIds.has(item.key)) return false;
      if (view.category && item.slice !== view.category) return false;
      if (q && !`${item.title} ${item.file} ${item.slice} ${cur?.error || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    // Current failures and retries first so problems never hide at the bottom.
    filtered.sort((a, b) => (UE2E_RANK[curMap.get(a.key)?.outcome] ?? 4) - (UE2E_RANK[curMap.get(b.key)?.outcome] ?? 4) || a.slice.localeCompare(b.slice) || a.file.localeCompare(b.file) || a.title.localeCompare(b.title, 'zh-CN'));
    const toolbar = `<div class="ue2e-matrix-bar">
      <div class="seg" role="group" aria-label="按当前结果筛选">
        <button type="button" class="${view.filter === 'all' ? 'on' : ''}" data-ue2e-filter="all">全部 (${n(items.length)})</button>
        <button type="button" class="${view.filter === 'fail' ? 'on' : ''}" data-ue2e-filter="fail">仅失败 FAIL (${n(failCnt)})</button>
        <button type="button" class="${view.filter === 'flaky' ? 'on' : ''}" data-ue2e-filter="flaky">仅重试 FLAKY (${n(flakyCnt)})</button>
        <button type="button" class="${view.filter === 'changed' ? 'on' : ''}" data-ue2e-filter="changed">有变化 (${n(changedCnt)})</button>
      </div>
      <select data-ue2e-category aria-label="按 Playwright slice 筛选"><option value="">全部 slice</option>${slices.map((slice) => `<option value="${esc(slice)}"${view.category === slice ? ' selected' : ''}>${esc(slice)}</option>`).join('')}</select>
      <input type="search" data-ue2e-q value="${esc(view.q || '')}" placeholder="搜索用例 / 文件 / slice / 错误" aria-label="搜索 E2E 用例">
    </div>`;
    const sub = `显示 ${n(filtered.length)} / ${n(items.length)} 用例 · 最近 ${n(columns.length)} 次（按次倒序）· 失败与重试置顶 · 单元格数字为 AI 评分，无评分时为耗时`;
    if (!filtered.length) {
      return `<div id="ui-e2e-matrix" class="card ue2e-matrix-card"><h3>用例 × 逐次运行状态矩阵 <span class="sub">${sub}</span></h3>${toolbar}${loading ? '<div class="muted" role="status">正在读取执行记录…</div>' : empty('当前筛选条件下没有匹配的用例')}</div>`;
    }
    const head = columns.map((run) => {
      const timeTag = run.time ? `<small class="ue2e-day-time">${esc(run.time)}</small>` : '';
      return `<th class="ue2e-day-col${ue2eIsCurrent(run, current) ? ' current' : ''}"><span>${esc((run.day || '').slice(5).replace('-', '/'))}${esc(ue2eAttemptTag(run.record))}</span>${timeTag}<small>${run.executed ? `${run.totals.passed}/${run.executed}` : run.cases ? '无数据' : '读取中'}</small></th>`;
    }).join('');
    const rows = filtered.map((item) => {
      const streak = diff.streaks.get(item.key) || 0, isReg = diff.regressedIds.has(item.key), isRec = diff.recoveredIds.has(item.key);
      let winPass = 0, winRun = 0;
      const cells = columns.map((run) => {
        const c = byRun.get(run).get(item.key);
        if (!c) return '<td class="ue2e-cell empty"><span class="muted">·</span></td>';
        winRun += 1;
        if (c.outcome === 'pass') winPass += 1;
        const steps = e2eStepStats(c.steps), href = e2eCaseViewer(run.record, c.slice, c.key, c.html) || (/^(?:https:\/\/|\.\/real-e2e\.html\?)/.test(c.externalUrl || '') ? c.externalUrl : '');
        const q = run.qualityCases?.get(`${c.title}|${c.file}`);
        const detail = [
          `${run.day}${run.time ? ` ${run.time}` : ''} · ${c.title} (${c.file})`,
          `结果：${UE2E_NAME[c.outcome]} · 耗时 ${msText(c.durationMs)}${c.attempts > 1 ? ` · ${c.attempts} 次尝试` : ''}${c.project ? ` · ${c.project}` : ''}`,
          q?.score != null ? `AI 评分：${q.score} / 10${q.verdict ? ` · ${q.verdict}` : ''}` : '',
          steps.total ? `步骤 ${steps.passed}/${steps.total}` : '',
          c.error ? `错误：${c.error}` : '',
          steps.failed.length ? `失败步骤：${steps.failed.join('；')}` : '',
          q?.failed_checkpoints?.length ? `未通过检查点：${q.failed_checkpoints.join('；')}` : '',
          href ? '点击打开执行记录' : '',
        ].filter(Boolean).join('\n');
        const inner = `<span class="ue2e-mark ${UE2E_TONE[c.outcome]}">${UE2E_MARK[c.outcome]}</span>${q?.score != null ? `<small class="ue2e-ai" title="AI 评分">${q.score}</small>` : (c.outcome !== 'skipped' && c.durationMs != null ? `<small>${esc(msText(c.durationMs))}</small>` : '')}`;
        return `<td class="ue2e-cell ${c.outcome}">${href
          ? `<a class="ue2e-cell-link" href="${esc(href)}" target="_blank" rel="noopener"${tip(detail)} aria-label="${esc(detail)}">${inner}</a>`
          : `<span class="ue2e-cell-link" tabindex="0"${tip(detail)} aria-label="${esc(detail)}">${inner}</span>`}</td>`;
      }).join('');
      const flags = `${isReg ? ` ${badge('退化', 'bad')}` : ''}${isRec ? ` ${badge('恢复', 'good')}` : ''}${!isReg && streak >= 2 ? ` ${badge(`连败${streak}次`, 'warn')}` : ''}`;
      return `<tr><th scope="row" class="ue2e-sc-col"><div class="ue2e-sc-name">${esc(item.title)}${flags}</div><div class="ue2e-sc-meta"><code>${esc(item.file)}</code> · <span class="ue2e-tag">${esc(item.slice)}</span>${winRun ? ` · <span class="muted">${Math.round((winPass / winRun) * 100)}% (${winPass}/${winRun})</span>` : ''}</div></th>${cells}</tr>`;
    }).join('');
    return `<div id="ui-e2e-matrix" class="card ue2e-matrix-card"><h3>用例 × 逐次运行状态矩阵 <span class="sub">${sub}</span></h3>${toolbar}<div class="table-wrap ue2e-matrix-wrap"><table class="ue2e-matrix-table"><thead><tr><th class="ue2e-sc-col">用例 / 文件 / slice / 窗口通过率</th>${head}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }
  function ue2eRunsTable(desc, current) {
    return `<div class="card" id="ui-e2e-runs"><h3>逐次运行概览 <span class="sub">Asia/Shanghai · 同日多次按时间倒序逐条展示，不按日平均</span></h3>${table('t-ue2e-runs', [
      { key: 'time', label: '时间', render: (r) => `<span class="nowrap">${esc(r.day)}${r.time ? ` <span class="muted">${esc(r.time)}</span>` : ''}${ue2eIsCurrent(r, current) ? ` ${badge('当前', 'info')}` : ''}</span>`, sort: (r) => Date.parse(r.record.created_at) || 0 },
      { key: 'branch', label: '分支 / 提交', render: (r) => `<span class="nowrap"><code>${esc(r.branch || '—')}</code>${r.sha ? ` <span class="muted">${esc(r.sha.slice(0, 7))}</span>` : ''}</span>` },
      { key: 'event', label: '触发', sortable: false, render: (r) => esc(UE2E_EVENT[r.event] || r.event || '—') },
      { key: 'run', label: '运行', sortable: false, render: (r) => `${r.url ? link(r.url, `#${esc(r.record.run_id)}`) : `#${esc(r.record.run_id)}`}${esc(ue2eAttemptTag(r.record))}` },
      { key: 'passRate', label: '严格通过率', num: true, render: (r) => (r.passRate == null ? '—' : `${ratioBar(r.passRate, r.passRate === 100 ? 'good' : r.passRate >= 80 ? 'warn' : 'bad')}${pct(r.passRate)}`), sort: (r) => r.passRate ?? -1 },
      { key: 'counts', label: 'PASS / FLAKY / FAIL', num: true, sortable: false, render: (r) => `<span class="nowrap"><span class="good-text">${n(r.totals.passed)}</span> / <span class="${r.totals.flaky ? 'ue2e-flaky-text' : 'muted'}">${n(r.totals.flaky)}</span> / <span class="${r.totals.failed ? 'bad-text' : 'muted'}">${n(r.totals.failed)}</span></span>` },
      { key: 'skipped', label: '跳过', num: true, render: (r) => n(r.totals.skipped), sort: (r) => r.totals.skipped },
      { key: 'tests', label: '用例', num: true, render: (r) => `${n(r.executed)}<small> / ${n(r.totals.tests)}</small>`, sort: (r) => r.executed },
      { key: 'durationS', label: '测试耗时', num: true, render: (r) => (r.durationS == null ? '—' : dur(r.durationS)), sort: (r) => r.durationS ?? Infinity },
    ], desc, { defaultSort: null })}</div>`;
  }
  // Counts-only tiles for boards that publish artifact totals but no per-case e2e records.
  function testsInventoryTiles(d) {
    const tree = d?.tree, inv = Array.isArray(d?.inventory) ? d.inventory : [];
    const ut = d?.executed?.find((e) => e.artifact.startsWith('ut') && e.totals?.tests != null)
      || d?.executed?.find((e) => e.artifact === 'ut-results')
      || d?.executed?.find((e) => e.artifact.startsWith('ut'));
    const st = d?.executed?.find((e) => e.artifact.startsWith('st') && e.totals?.tests != null)
      || d?.executed?.find((e) => e.artifact === 'st-results')
      || d?.executed?.find((e) => e.artifact.startsWith('st'));
    const utStHas = Boolean(ut?.totals || st?.totals);
    const utStTests = (Number(ut?.totals?.tests) || 0) + (Number(st?.totals?.tests) || 0);
    const utStPassed = (Number(ut?.totals?.passed) || 0) + (Number(st?.totals?.passed) || 0);
    const utStFailed = (Number(ut?.totals?.failed) || 0) + (Number(st?.totals?.failed) || 0);
    const utStSkipped = (Number(ut?.totals?.skipped) || 0) + (Number(st?.totals?.skipped) || 0);
    const utStParts = [
      ut?.totals ? `UT ${n(ut.totals.passed)}/${n(ut.totals.tests)}` : '',
      st?.totals ? `ST ${n(st.totals.passed)}/${n(st.totals.tests)}` : '',
    ].filter(Boolean);
    const e2e = d?.executed?.find((e) => e.layer === 'e2e' && !e.artifact.startsWith('real-e2e-results'));
    return tiles([
      { label: '测试文件（仓库树）', value: n(tree?.total), sub: tree ? `来源 ${esc(d.tree_source)}` : '文件树不可用' },
      { label: '有测试的包', value: tree && inv.length ? `${inv.filter((p) => p.tested).length}<small>/ ${inv.length}</small>` : '—', tone: inv.length ? (inv.some((p) => !p.tested) ? 'warn' : 'good') : '' },
      { label: 'CI 最近 UT & ST 用例', value: utStHas ? n(utStTests) : '—', sub: utStHas ? `${utStParts.join(' · ')} · ${n(utStPassed)} 通过 · ${n(utStFailed)} 失败 · ${n(utStSkipped)} 跳过` : (ut || st) ? '产物存在但没有解析出用例数' : '无产物', tone: utStFailed ? 'bad' : utStHas ? 'good' : '' },
      { label: 'CI 最近 E2E 用例', value: n(e2e?.totals?.tests), sub: e2e?.totals ? `${n(e2e.totals.passed)} 通过 · ${n(e2e.totals.failed)} 失败/超时 · ${n(e2e.totals.skipped)} 跳过 · ${n(e2e.totals.flaky)} 重试通过` : e2e ? '产物存在但没有解析出用例数' : '无产物', tone: e2e?.totals?.failed ? 'bad' : e2e?.totals ? 'good' : '' },
    ]);
  }
  function uiE2eSection(d) {
    const view = STATE.uiE2eView;
    const wrap = (body) => `<div id="ui-e2e" data-ui-e2e class="ue2e-section">${body}</div>`;
    const hasData = e2eHasData;
    const { line, every, all, branches, branchCounts, branchRuns, days, desc, current, prev, diff, loading, unreadable } = e2eBoardModel();
    for (const run of desc.slice(0, 14)) {
      if (run?.record?.run_id) loadNightlyRunJobs(run.record.run_id, Number(run.record.attempt) || 1);
    }
    if (!STATE.e2e || !all.length) {
      const others = every.length - all.length;
      const why = !STATE.snap ? '暂无数据' : !STATE.e2e ? '尚未读取到 E2E 执行记录'
        : others ? `${line?.ref || '当前分支线'} 分支自身在产物保留期内没有 Release CI 门禁的 e2e-results 执行记录（另有 ${n(others)} 次非 Release 或其他分支运行，不计入本看板）`
        : '当前分支线在产物保留期内没有 Release CI 门禁的 e2e-results 执行记录';
      return wrap(sectionHead('Release 质量看板', '按次展示 e2e-results 产物的严格通过率、失败 / 重试用例与逐用例矩阵') + `<div class="card ue2e-empty-card"><h3>等待 E2E 执行记录</h3><p class="muted">${esc(why)}。看板读取 <code>data/e2e/index.json</code>，支持逐次通过率趋势、新增退化识别、失败 / 重试通过分列和用例 × 运行矩阵；在此之前先展示产物用例计数。</p></div>` + testsInventoryTiles(d));
    }
    const selected = new Set(view.branches);
    const t = current.totals;
    const status = !t.tests ? badge('未产出用例数据', 'bad') : t.failed ? badge(`存在 ${n(t.failed)} 个失败用例`, 'bad') : t.flaky ? badge(`存在 ${n(t.flaky)} 个重试通过`, 'warn') : badge('全部通过', 'good');
    const branchBar = branches.length > 1 ? `<div class="ue2e-branch-bar" role="group" aria-label="分支筛选（可多选）">
        <span class="ue2e-branch-lbl">分支（可多选）</span>
        <button type="button" class="ue2e-branch-chip all${selected.size === 0 ? ' on' : ''}" data-ue2e-branch-all aria-pressed="${selected.size === 0}">全部 (${n(branches.length)})</button>
        ${branches.map((b) => `<button type="button" class="ue2e-branch-chip${selected.has(b) ? ' on' : ''}" data-ue2e-branch-toggle="${esc(b)}" aria-pressed="${selected.has(b)}"><span class="ue2e-chk" aria-hidden="true">${selected.has(b) ? '✓' : ''}</span><code>${esc(b)}</code><span class="muted">(${n(branchCounts.get(b) || 0)})</span></button>`).join('')}
      </div>` : '';
    const controls = `<div class="ue2e-controls">
      <div class="ue2e-controls-left">
        <div class="ue2e-meta-line">${status}<span>分支 <code>${esc(current.branch || '—')}</code></span><span>运行 ${current.url ? link(current.url, `#${esc(current.record.run_id)}`) : `#${esc(current.record.run_id)}`}${esc(ue2eAttemptTag(current.record))}</span><span>${esc(shortDateTime(current.createdAt || current.record.created_at))}</span>${/^https:\/\//.test(current.record.artifact_url || '') ? link(current.record.artifact_url, '产物 ↗', ' class="btn small"') : ''}</div>
        <div class="ue2e-meta-sub muted">${esc(UE2E_EVENT[current.event] || current.event || '运行')} · <code>${esc(current.sha ? current.sha.slice(0, 12) : '—')}</code> · ${n(current.record.reports?.length || 0)} 份 Playwright 报告 · 产物保留至 ${esc(date(current.record.expires_at))}</div>
      </div>
      <div class="ue2e-controls-right">
        <select data-ue2e-run aria-label="切换查看运行"><option value="">最新有效运行</option>${branchRuns.slice(0, 30).map((r) => `<option value="${esc(r.record.artifact_id)}"${String(view.runId) === String(r.record.artifact_id) ? ' selected' : ''}>${esc(`${r.day}${r.time ? ` ${r.time}` : ''} · ${r.branch || '—'} · #${r.record.run_id}${ue2eAttemptTag(r.record)} · ${hasData(r) ? `${pct(r.passRate)} (${r.totals.passed}/${r.executed})` : '无用例数据'}`)}</option>`).join('')}</select>
        <div class="seg" role="group" aria-label="趋势时间范围">${[[7, '7天'], [14, '14天'], [30, '30天'], [0, '全部']].map(([value, label]) => `<button type="button" class="${Number(view.range) === value ? 'on' : ''}" data-ue2e-range="${value}">${label}</button>`).join('')}</div>
      </div>
    </div>${branchBar}`;
    const ut = d?.executed?.find((e) => e.artifact.startsWith('ut') && e.totals?.tests != null)
      || d?.executed?.find((e) => e.artifact === 'ut-results')
      || d?.executed?.find((e) => e.artifact.startsWith('ut'));
    const st = d?.executed?.find((e) => e.artifact.startsWith('st') && e.totals?.tests != null)
      || d?.executed?.find((e) => e.artifact === 'st-results')
      || d?.executed?.find((e) => e.artifact.startsWith('st'));
    const utStHas = Boolean(ut?.totals || st?.totals);
    const utStTests = (Number(ut?.totals?.tests) || 0) + (Number(st?.totals?.tests) || 0);
    const utStPassed = (Number(ut?.totals?.passed) || 0) + (Number(st?.totals?.passed) || 0);
    const utStFailed = (Number(ut?.totals?.failed) || 0) + (Number(st?.totals?.failed) || 0);
    const utStSkipped = (Number(ut?.totals?.skipped) || 0) + (Number(st?.totals?.skipped) || 0);
    const utStParts = [
      ut?.totals ? `UT ${n(ut.totals.passed)}/${n(ut.totals.tests)}` : '',
      st?.totals ? `ST ${n(st.totals.passed)}/${n(st.totals.tests)}` : '',
    ].filter(Boolean);
    const fmtPctClean = (v) => (v == null ? '—' : v === 0 ? '0%' : v === 100 ? '100%' : `${v.toFixed(1)}%`);
    const failRate = current.executed > 0 ? (t.failed / current.executed) * 100 : null;
    const retryPassRate = current.executed > 0 ? ((t.passed + t.flaky) / current.executed) * 100 : null;
    const kpiItems = [
      { label: '严格通过率', tag: ue2eDelta(current.passRate, prev?.passRate ?? null, { suffix: '%' }),
        value: current.passRate == null ? '—' : pct(current.passRate), sub: `首次通过 ${n(t.passed)} / ${n(current.executed)}${current.realTotals ? `（含 Real E2E ${n(current.realTotals.passed)}/${n(current.realTotals.tests)}）` : ''}${t.skipped ? ` · 跳过 ${n(t.skipped)}` : ''}`,
        tone: current.passRate === 100 ? 'good' : t.failed ? 'bad' : current.passRate != null ? 'warn' : '' },
      { label: '失败率 / 重试通过率', tag: diff.regressed.length ? badge(`+${diff.regressed.length} 退化`, 'bad') : diff.recovered.length ? badge(`${diff.recovered.length} 恢复`, 'good') : '',
        value: `<span class="${t.failed ? 'bad-text' : ''}">${fmtPctClean(failRate)}</span><small> 失败 · </small><span class="${retryPassRate === 100 ? 'good-text' : t.failed ? 'bad-text' : ''}">${fmtPctClean(retryPassRate)}</span><small> 重试后通过</small>`,
        sub: `${n(t.failed)} FAIL · ${n(t.flaky)} FLAKY · 重试后通过 ${n(t.passed + t.flaky)} / ${n(current.executed)}`,
        tone: t.failed ? 'bad' : t.flaky ? 'warn' : 'good' },
    ];
    // Quality tiles appear once any run of this line published AI scores or checkpoints,
    // or synthesized from Real E2E (BiomniBench-DA / DeepResearchBench / TC & PUCT / Playwright Real).
    const hasEmbeddedQuality = all.some((r) => r.quality);
    const realQualityRuns = hasEmbeddedQuality ? [] : ue2eRealQualityRuns(d, line?.ref || '', Number(view.range) || 0);
    if (hasEmbeddedQuality) {
      const cp = current.quality?.checkpoints || {};
      kpiItems.push(
        { label: 'AI 综合均分', tag: ue2eDelta(current.aiAvg, prev?.aiAvg ?? null, { digits: 2 }), value: current.aiAvg == null ? '—' : `${current.aiAvg.toFixed(2)}<small> / 10</small>`,
          sub: `${n(current.quality?.ai?.scored ?? 0)} / ${n(current.quality?.ai?.total ?? 0)} 个用例有评分 · 满分 10`, tone: current.aiAvg == null ? '' : current.aiAvg >= 8 ? 'good' : current.aiAvg >= 6 ? 'warn' : 'bad' },
        { label: '检查点通过率', tag: ue2eDelta(current.cpRate, prev?.cpRate ?? null, { suffix: '%' }), value: current.cpRate == null ? '—' : pct(current.cpRate),
          sub: `${n(cp.passed ?? 0)} / ${n(cp.total ?? 0)} 个检查点通过`, tone: current.cpRate == null ? '' : current.cpRate === 100 ? 'good' : current.cpRate >= 80 ? 'warn' : 'bad' },
      );
    } else if (realQualityRuns.length) {
      const scoredRuns = realQualityRuns.filter((r) => r.aiAvg != null);
      const latestQ = scoredRuns.at(-1) || realQualityRuns.at(-1);
      const prevQ = scoredRuns.length > 1 ? scoredRuns.at(-2) : null;
      kpiItems.push({
        label: 'AI 综合均分',
        tag: ue2eDelta(latestQ?.aiAvg ?? null, prevQ?.aiAvg ?? null, { digits: 2 }),
        value: latestQ?.aiAvg == null ? '—' : `${latestQ.aiAvg.toFixed(2)}<small> / 10</small>`,
        sub: `已评分 ${n(latestQ?.quality?.ai?.scored ?? 0)} 场景 · 异常 ${n(latestQ?.anomalies ?? 0)} · Real E2E 交付 ${n(latestQ?.quality?.checkpoints?.passed ?? 0)}/${n(latestQ?.quality?.checkpoints?.total ?? 0)}`,
        tone: latestQ?.aiAvg == null ? '' : latestQ.aiAvg >= 8 ? 'good' : latestQ.aiAvg >= 6 ? 'warn' : 'bad',
      });
    }
    kpiItems.push(
      { label: current.realTotals ? 'E2E 总用例（Mocked + Real）' : 'Mocked E2E / UI-ST', value: `${n(current.executed)}<small>/ ${n(t.tests)}</small>`, sub: `${current.realTotals ? `Mocked ${n(current.mockedTotals.tests)} + Real ${n(current.realTotals.tests)} · ` : ''}${n(current.record.reports?.length || 0)} 个 slice · 跳过 ${n(t.skipped)}${current.durationS != null ? ` · 运行耗时 ${dur(current.durationS)}` : ''}` },
      { label: 'UT & ST 测试用例', value: utStHas ? n(utStTests) : '—', sub: utStHas ? `${utStParts.join(' · ')} · ${n(utStPassed)} 通过 · ${n(utStFailed)} 失败 · ${n(utStSkipped)} 跳过` : (ut || st) ? '产物存在但没有解析出用例数' : '无产物', tone: utStFailed ? 'bad' : utStHas ? 'good' : '' },
    );
    const kpis = tiles(kpiItems);
    const notices = (current.record.summary_only ? '<div class="muted" role="status">该次运行的用例详情已退出保留窗口，现展示已保存的统计摘要；逐用例结果与矩阵不可用。</div>' : '') + (loading ? `<div class="muted" role="status">正在读取 ${n(loading)} 份执行记录…</div>` : '') + (unreadable ? `<div class="muted" role="status">${n(unreadable)} 份执行记录暂不可读取，已展示其余可用用例。</div>` : '');
    const shownDays = new Set(desc.map((r) => r.day)).size;
    const scoreChartRuns = hasEmbeddedQuality ? desc.slice().reverse() : realQualityRuns;
    const scoreChartSub = hasEmbeddedQuality
      ? `近 ${n(desc.length)} 次运行 · 左轴 AI 综合均分（0–10）· 右轴 检查点通过率 · 来源：产物 quality.json`
      : realQualityRuns.length
        ? `近 ${n(realQualityRuns.length)} 次 Real E2E 运行 · 左轴 AI 综合均分（0–10）· 右轴 交付通过率 · 综合 BiomniBench-DA / DRB / TC & PUCT / Playwright Real`
        : `近 ${n(desc.length)} 次运行 · 左轴 AI 综合均分（0–10）· 右轴 检查点通过率 · 来源：产物 quality.json`;
    return wrap(sectionHead('Release 质量看板', `已采集 ${n(all.length)} 次运行 · 覆盖 ${n(days.length)} 个执行日 · 按次展示 · 展示最近 ${n(desc.length)} 次 / ${n(shownDays)} 天`)
      + `<div class="card ue2e-hero-card">${controls}</div>${kpis}${notices}`
      + `<div class="ue2e-charts-grid">${card('E2E 通过率与结果分布趋势（按次）', ue2ePassTrendChart(desc.slice().reverse(), current), { sub: `近 ${n(desc.length)} 次运行 · 覆盖 ${n(shownDays)} 天 · 同日按时间顺序展示，不按日平均 · Asia/Shanghai` })}${card('关键质量分数趋势（AI 综合均分 & 交付/检查点）', ue2eScoreTrendChart(scoreChartRuns, current), { sub: scoreChartSub })}</div>`
      + ue2eIssuesPanel(current, diff, loading)
      + ue2eMatrix(current, desc.slice(0, 14), diff, loading)
      + ue2eRunsTable(desc, current));
  }
  function rerenderUiE2e() {
    const box = document.querySelector('[data-ui-e2e]');
    if (!box) return;
    const focus = document.activeElement, isSearch = focus?.matches?.('[data-ue2e-q]');
    const pos = isSearch ? focus.selectionStart : null;
    box.outerHTML = uiE2eSection(lineSection(STATE.snap, 'tests')?.data);
    if (isSearch) {
      const again = document.querySelector('[data-ue2e-q]');
      again?.focus({ preventScroll: true });
      if (again && pos != null) try { again.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
    }
  }

  // --- backend/hyperbot vs jiuwenswarm (main) 门禁决策对照台（方案 1）---
  function hbExtractBackendData(td, branchRef) {
    if (!td) return { hasReal: false, runId: '', createdAt: '', cases: new Map(), delivery: { passed: 0, total: 0 } };
    const own = (r) => !branchRef || !r?.branch || r.branch === branchRef;
    const norm100 = (val, hint = '') => {
      const num = Number(val);
      if (!Number.isFinite(num) || num < 0) return null;
      if (hint === 'ratio' || (hint !== 'score100' && num <= 1)) return Math.min(100, num * 100);
      return Math.min(100, num);
    };
    const suiteOf = (raw) => {
      if (/^da-/i.test(raw)) return { key: 'BiomniBench-DA', tag: 'DA' };
      if (/^DRB-/i.test(raw)) return { key: 'DeepResearchBench', tag: 'DRB' };
      if (/^TC-/i.test(raw)) return { key: 'Research Team', tag: 'Team' };
      if (/^PUCT/i.test(raw)) return { key: 'PUCT Compression', tag: 'PUCT' };
      return { key: 'Playwright Real', tag: 'Real' };
    };
    const parseNum = (v) => {
      const s = String(v ?? '').trim();
      if (!s || /^(?:n\/a|na|null|none|[-—])$/i.test(s)) return null;
      const m = s.match(/-?\d+(?:\.\d+)?/);
      if (!m) return null;
      let num = Number(m[0]);
      if (/k$/i.test(s)) num *= 1e3;
      else if (/m$/i.test(s)) num *= 1e6;
      return Number.isFinite(num) ? num : null;
    };
    const cases = new Map();
    const delivery = { passed: 0, total: 0 };
    let runId = '', createdAt = '';
    const tables = [...(td.summary_tables || []), ...(td.summary_table_history || [])]
      .filter((r) => r?.table && own(r) && (r.table?.group?.key || '') !== 'merge')
      .sort((a, b) => (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0));
    // Nightly and Release publish different suites. Keep the newest table
    // for each suite instead of letting the latest Nightly hide Release DA.
    const latestBySuite = new Map();
    for (const item of tables) {
      const key = summaryColumn(item.table, 'case', 'case');
      for (const row of item.table.rows || []) {
        const raw = String(row[key] || '').trim();
        if (!raw) continue;
        if (/^da-/i.test(raw) && item.table?.group?.key !== 'release') continue;
        const suite = suiteOf(raw).key;
        if (!latestBySuite.has(suite)) latestBySuite.set(suite, item);
      }
    }
    for (const latestTbl of new Set(latestBySuite.values())) {
      runId = String(latestTbl.run_id || '');
      createdAt = latestTbl.created_at || '';
      const caseKey = summaryColumn(latestTbl.table, 'case', 'case');
      const statusKey = summaryColumn(latestTbl.table, 'status', 'status');
      const scoreKey = summaryColumn(latestTbl.table, 'score', 'score');
      const durKey = summaryColumn(latestTbl.table, 'duration', 'duration_min');
      const tokKey = summaryColumn(latestTbl.table, 'total tokens', 'total_tokens');
      const memKey = summaryColumn(latestTbl.table, 'peak memory', 'peak_memory_gb');
      for (const row of latestTbl.table.rows || []) {
        const raw = String(row[caseKey] || '').trim();
        if (!raw) continue;
        const suite = suiteOf(raw);
        if (latestBySuite.get(suite.key) !== latestTbl) continue;
        const st = String(row[statusKey] || '').toLowerCase();
        delivery.total += 1;
        if (st === 'passed') delivery.passed += 1;
        const rawSc = parseNum(row[scoreKey]);
        const sc = rawSc != null ? norm100(rawSc, /^PUCT|^DRB-/i.test(raw) ? 'ratio' : 'score100') : null;
        cases.set(raw, {
          raw, suite: suite.key, tag: suite.tag, status: st,
          score: sc, durationMin: parseNum(row[durKey]), tokens: parseNum(row[tokKey]), memoryGb: parseNum(row[memKey]),
          run_id: latestTbl.run_id, created_at: latestTbl.created_at,
          points: [],
        });
      }
    }
    {
      // Build historical score points from summary_table_history (oldest -> newest)
      for (const item of [...tables].reverse()) {
        const cKey = summaryColumn(item.table, 'case', 'case');
        const sKey = summaryColumn(item.table, 'score', 'score');
        const dy = beijingParts(item.created_at).day || String(item.created_at || '').slice(0, 10);
        for (const row of item.table.rows || []) {
          const raw = String(row[cKey] || '').trim();
          const entry = cases.get(raw);
          if (!entry || (/^da-/i.test(raw) && item.table?.group?.key !== 'release')) continue;
          const v = parseNum(row[sKey]);
          if (v != null && !entry.points.some((p) => String(p.run_id) === String(item.run_id))) entry.points.push({ day: dy, score: norm100(v, /^PUCT|^DRB-/i.test(raw) ? 'ratio' : 'score100'), run_id: item.run_id });
        }
      }
    }
    // Enrich / add from score_history (DRB RACE, TC Judge total, PUCT Held-out)
    for (const [raw, pts] of Object.entries(td.score_history || {})) {
      if (!Array.isArray(pts) || !pts.length) continue;
      const suite = suiteOf(raw);
      const scoredPts = pts.map((pt) => {
        const ms = pt?.metrics || [];
        const pick = ms.find((m) => m.value != null && /race|held-out|judge total|rubric/i.test(m.label || ''))
          || ms.find((m) => m.value != null && (m.unit === 'ratio' || m.unit === 'score100'));
        const sc = pick ? norm100(pick.value, pick.unit) : null;
        return { day: scoreDay(pt.created_at) || String(pt.created_at || '').slice(0, 10), score: sc, run_id: pt.run_id, delivery: pt.delivery, durationMs: pt.duration_ms };
      }).filter((p) => p.score != null);
      if (!scoredPts.length) continue;
      const last = scoredPts.at(-1);
      if (!runId) { runId = String(last.run_id || ''); createdAt = pts.at(-1)?.created_at || ''; }
      const existing = cases.get(raw);
      if (existing) {
        if (existing.score == null) existing.score = last.score;
        if (!existing.points.length) existing.points = scoredPts.slice(-10);
      } else {
        delivery.total += 1;
        if (last.delivery === 'passed') delivery.passed += 1;
        cases.set(raw, {
          raw, suite: suite.key, tag: suite.tag, status: last.delivery || 'passed',
          score: last.score, durationMin: last.durationMs != null ? last.durationMs / 60000 : null, tokens: null, memoryGb: null,
          points: scoredPts.slice(-10),
        });
      }
    }
    const hasReal = [...cases.values()].some((c) => c.score != null);
    return { hasReal, runId, createdAt, cases, delivery };
  }
  function hbDemoOverlay(base) {
    const cases = new Map();
    let idx = 0, passed = 0, total = 0;
    const offsets = [-14, -9, -5.5, 4.5, 11, 2.5, -1.5, 3.0, 0.5, 6.0, -0.8, 1.2, 4.0, -3.2, 0.0];
    for (const [raw, b] of base.cases) {
      total += 1;
      passed += 1;
      const off = b.score != null ? offsets[idx % offsets.length] : null;
      idx += 1;
      const sc = b.score != null ? Math.max(0, Math.min(100, Number((b.score + off).toFixed(1)))) : null;
      const durScale = off != null && off < -5 ? 1.16 : 0.88;
      const tokScale = off != null && off < -5 ? 0.96 : 0.91;
      const pts = (b.points.length ? b.points.slice(-5) : [{ day: '2026-12-06', score: b.score }]).map((p, pi, arr) => ({
        day: p.day,
        score: p.score != null ? Math.max(0, Math.min(100, Number((p.score + (off || 0) * ((pi + 1) / arr.length)).toFixed(1)))) : null,
      }));
      cases.set(raw, {
        ...b, status: 'passed', score: sc,
        durationMin: b.durationMin != null ? Number((b.durationMin * durScale).toFixed(2)) : null,
        tokens: b.tokens != null ? Math.round(b.tokens * tokScale) : null,
        points: pts,
      });
    }
    return { hasReal: false, demo: true, runId: 'preview', createdAt: new Date().toISOString(), cases, delivery: { passed, total } };
  }
  function hbDualChartSvg(basePts, hyperPts, label) {
    const days = [...new Set([...basePts.map((p) => p.day), ...hyperPts.map((p) => p.day)])].filter(Boolean).sort().slice(-10);
    if (!days.length) return `<div class="muted real-trend-empty">暂无历史评分曲线</div>`;
    const bMap = new Map(basePts.map((p) => [p.day, p.score]));
    const hMap = new Map(hyperPts.map((p) => [p.day, p.score]));
    const allVals = [...bMap.values(), ...hMap.values()].filter((v) => v != null);
    if (!allVals.length) return `<div class="muted real-trend-empty">暂无可绘制的分数</div>`;
    const W = 440, H = 148, L = 38, R = 16, T = 16, B = 26;
    const minV = Math.max(0, Math.floor((Math.min(...allVals) - 8) / 5) * 5);
    const maxV = Math.min(100, Math.ceil((Math.max(...allVals) + 8) / 5) * 5);
    const span = Math.max(10, maxV - minV);
    const xAt = (i) => days.length === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (days.length - 1);
    const yAt = (v) => T + ((maxV - v) / span) * (H - T - B);
    const grid = [maxV, minV + span / 2, minV].map((v) => `<line class="stabs-grid" x1="${L}" x2="${W - R}" y1="${yAt(v).toFixed(1)}" y2="${yAt(v).toFixed(1)}"/><text class="stabs-tick" x="${L - 6}" y="${(yAt(v) + 3.5).toFixed(1)}" text-anchor="end">${v.toFixed(0)}</text>`).join('');
    const poly = (map, cls, dash) => {
      const pts = days.map((dy, i) => map.get(dy) != null ? `${xAt(i).toFixed(1)},${yAt(map.get(dy)).toFixed(1)}` : null).filter(Boolean);
      return pts.length > 1 ? `<polyline fill="none" class="${cls}"${dash ? ' stroke-dasharray="5 4"' : ''} points="${pts.join(' ')}"/>` : '';
    };
    const dots = days.map((dy, i) => {
      const bv = bMap.get(dy), hv = hMap.get(dy), cx = xAt(i).toFixed(1);
      let s = '';
      if (bv != null) s += `<circle class="hb-dot-base" cx="${cx}" cy="${yAt(bv).toFixed(1)}" r="3.5"><title>${esc(`${dy} · jiuwenswarm: ${bv.toFixed(1)}`)}</title></circle>`;
      if (hv != null) {
        const cls = bv != null && hv - bv <= -5 ? 'hb-dot-bad' : bv != null && hv - bv >= 2 ? 'hb-dot-good' : 'hb-dot-hyper';
        s += `<circle class="${cls}" cx="${cx}" cy="${yAt(hv).toFixed(1)}" r="4.2"><title>${esc(`${dy} · hyperbot: ${hv.toFixed(1)}`)}</title></circle>`;
      }
      return s;
    }).join('');
    const step = Math.max(1, Math.ceil(days.length / 6));
    const labels = days.map((dy, i) => (i % step === 0 || i === days.length - 1) ? `<text class="stabs-tick" x="${xAt(i).toFixed(1)}" y="${H - 7}" text-anchor="middle">${esc(dy.slice(5, 10))}</text>` : '').join('');
    return `<svg class="stabs-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)} 双后端评分趋势">${grid}${poly(bMap, 'hb-line-base', true)}${poly(hMap, 'hb-line-hyper', false)}${dots}${labels}</svg>
      <div class="legend ue2e-legend" style="margin-top:6px"><span><i style="background:var(--s1)"></i>backend/hyperbot 实测</span><span><i style="background:var(--muted)"></i>main (jiuwenswarm) 虚线基线</span></div>`;
  }
  function rerenderHyperbotCompare() {
    const box = document.getElementById('hyperbot-compare');
    if (!box || !STATE.snap) return;
    box.innerHTML = hyperbotCompareSection(lineSection(STATE.snap, 'tests')?.data, currentLine(STATE.snap));
  }
  function hyperbotCompareSection(d, line) {
    if (!line || (line.key !== 'hyperbot' && line.ref !== 'backend/hyperbot')) return '';
    const view = STATE.hyperbotView;
    const baseData = hbExtractBackendData(STATE.snap?.sections?.tests?.data, 'main');
    const realHyper = hbExtractBackendData(d, line.ref);
    const usingDemo = !realHyper.hasReal && view.demo && baseData.hasReal;
    const hyper = realHyper.hasReal ? realHyper : (usingDemo ? hbDemoOverlay(baseData) : realHyper);

    let html = sectionHead('Hyperbot vs JiuwenSwarm 后端替换评分对照台', '对齐 main (jiuwenswarm) 基准用例，对比 Nightly 的 DRB / Research Team / PUCT 与 Release 的 BiomniBench-DA 评分、退化及资源开销');
    if (!realHyper.hasReal) {
      html += `<div class="banner warn"><span class="icon">▲</span><div><div class="title">${usingDemo ? 'backend/hyperbot 尚未采集到 real-e2e-results 评分产物（当前展示基于 main 真实基线的示例预览）' : 'backend/hyperbot 尚未采集到 real-e2e-results 评分产物'}</div><div>待 <code>backend/hyperbot</code> 分支运行 Release / Nightly 门禁并上传 <code>real-e2e-results</code> 后，看板将自动切换为真实实测对比。<button type="button" class="btn small" style="margin-left:8px" data-hb-demo="${usingDemo ? '0' : '1'}">${usingDemo ? '关闭示例预览' : '载入示例预览'}</button></div></div></div>`;
      if (!usingDemo) return html;
    }

    const pairs = [];
    const allKeys = new Set([...baseData.cases.keys(), ...hyper.cases.keys()]);
    for (const raw of allKeys) {
      const b = baseData.cases.get(raw) || null, h = hyper.cases.get(raw) || null;
      if (b?.score == null && h?.score == null) continue;
      const delta = (h?.score != null && b?.score != null) ? Number((h.score - b.score).toFixed(1)) : null;
      const durPct = (h?.durationMin != null && b?.durationMin > 0) ? ((h.durationMin - b.durationMin) / b.durationMin) * 100 : null;
      const tokPct = (h?.tokens != null && b?.tokens > 0) ? ((h.tokens - b.tokens) / b.tokens) * 100 : null;
      const outcome = delta == null ? 'flat' : delta <= -2 ? 'lose' : delta >= 2 ? 'win' : 'flat';
      pairs.push({ raw, suite: (h || b).suite, tag: (h || b).tag, base: b, hyper: h, delta, durPct, tokPct, outcome, severe: delta != null && delta <= -5 });
    }
    pairs.sort((a, b) => (a.delta ?? 999) - (b.delta ?? 999) || a.raw.localeCompare(b.raw));

    const scoredPairs = pairs.filter((p) => p.base?.score != null && p.hyper?.score != null);
    const avg = (arr) => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null;
    const baseAvg10 = avg(scoredPairs.map((p) => p.base.score / 10));
    const hyperAvg10 = avg(scoredPairs.map((p) => p.hyper.score / 10));
    const avgDelta10 = (hyperAvg10 != null && baseAvg10 != null) ? hyperAvg10 - baseAvg10 : null;
    const wins = scoredPairs.filter((p) => p.outcome === 'win').length;
    const flats = scoredPairs.filter((p) => p.outcome === 'flat').length;
    const loses = scoredPairs.filter((p) => p.outcome === 'lose').length;
    const severeCnt = scoredPairs.filter((p) => p.severe).length;
    const baseDeliv = baseData.delivery.total ? (baseData.delivery.passed / baseData.delivery.total) * 100 : null;
    const hyperDeliv = hyper.delivery.total ? (hyper.delivery.passed / hyper.delivery.total) * 100 : null;
    const avgDurPct = avg(scoredPairs.map((p) => p.durPct).filter((v) => v != null));
    const avgTokPct = avg(scoredPairs.map((p) => p.tokPct).filter((v) => v != null));

    const verdictTone = severeCnt ? 'warn' : (avgDelta10 != null && avgDelta10 >= -0.05) ? 'good' : 'warn';
    const verdictHtml = `<div class="hb-verdict ${verdictTone}">
      <div class="hb-verdict-main">
        ${severeCnt ? badge(`▲ 存在 ${n(severeCnt)} 项显著退化（Δ ≤ -5 分）`, 'warn') : badge('✓ 达到替换基线（无显著退化）', 'good')}
        <strong>${severeCnt ? `后端替换评估：hyperbot 综合均分 ${avgDelta10 >= 0 ? '+' : ''}${(avgDelta10 || 0).toFixed(2)}，有 ${n(severeCnt)} 条用例退化超阈值需排查` : `后端替换评估：hyperbot 综合均分 ${avgDelta10 >= 0 ? '+' : ''}${(avgDelta10 || 0).toFixed(2)}，未发现显著退化`}</strong>
      </div>
      <span class="muted">基线：<code>main (jiuwenswarm)</code> ${baseData.runId ? `#${esc(baseData.runId)}` : ''} vs <code>backend/hyperbot</code> ${hyper.demo ? '示例预览' : `#${esc(hyper.runId)}`}</span>
    </div>`;

    const kpisHtml = tiles([
      { label: 'AI 综合均分（0–10）', tag: ue2eDelta(hyperAvg10, baseAvg10, { digits: 2 }),
        value: hyperAvg10 != null ? `${hyperAvg10.toFixed(2)}<small> / 10</small>` : '—',
        sub: `hyperbot vs jiuwenswarm ${baseAvg10 != null ? baseAvg10.toFixed(2) : '—'} · 共 ${n(scoredPairs.length)} 条对比用例`,
        tone: avgDelta10 == null ? '' : avgDelta10 >= 0 ? 'good' : avgDelta10 > -0.2 ? 'warn' : 'bad' },
      { label: '用例胜 / 平 / 负', tag: severeCnt ? badge(`${n(severeCnt)} 项显著退化`, 'bad') : badge('无显著退化', 'good'),
        value: `<span class="good-text">${n(wins)}</span><small> 胜 · </small>${n(flats)}<small> 平 · </small><span class="${loses ? 'bad-text' : ''}">${n(loses)}</span><small> 负</small>`,
        sub: '|Δ| < 2 分视为持平 · 退化用例已置顶排序', tone: severeCnt ? 'bad' : loses ? 'warn' : 'good' },
      { label: '交付通过率', tag: ue2eDelta(hyperDeliv, baseDeliv, { suffix: '%' }),
        value: hyperDeliv != null ? pct(hyperDeliv) : '—',
        sub: `hyperbot ${n(hyper.delivery.passed)}/${n(hyper.delivery.total)} vs jiuwenswarm ${n(baseData.delivery.passed)}/${n(baseData.delivery.total)}`,
        tone: hyperDeliv === 100 ? 'good' : hyperDeliv != null && hyperDeliv >= 95 ? 'warn' : 'bad' },
      { label: '资源开销变化', tag: avgDurPct != null ? badge(`耗时 ${avgDurPct >= 0 ? '+' : ''}${avgDurPct.toFixed(0)}%`, avgDurPct <= 5 ? 'good' : 'warn') : '',
        value: avgDurPct != null ? `${avgDurPct >= 0 ? '+' : ''}${avgDurPct.toFixed(0)}%<small> 耗时</small>` : '—',
        sub: `Tokens ${avgTokPct != null ? `${avgTokPct >= 0 ? '+' : ''}${avgTokPct.toFixed(1)}%` : '—'} · 相对 main 基线均值`,
        tone: avgDurPct == null ? '' : avgDurPct <= 5 ? 'good' : avgDurPct <= 20 ? 'warn' : 'bad' },
    ]);

    const SUITE_ORDER = ['BiomniBench-DA', 'DeepResearchBench', 'Research Team', 'PUCT Compression'];
    const suiteCardsHtml = SUITE_ORDER.map((sk) => {
      const list = pairs.filter((p) => p.suite === sk);
      if (!list.length) return '';
      const paired = list.filter((p) => p.base?.score != null && p.hyper?.score != null);
      const bA = avg(paired.map((p) => p.base.score)), hA = avg(paired.map((p) => p.hyper.score));
      const dA = bA != null && hA != null ? hA - bA : null, active = view.suite === sk;
      if (dA == null) return `<button type="button" class="hb-suite-card${active ? ' on' : ''}" data-hb-suite="${esc(active ? 'ALL' : sk)}" aria-pressed="${active}"><div class="hb-suite-head"><span>${esc(sk)} (${n(list.length)})</span>${badge('等待双方评分', 'warn')}</div><div class="muted">main 有分数 ${n(list.filter((p) => p.base?.score != null).length)} 条 · hyperbot 有分数 ${n(list.filter((p) => p.hyper?.score != null).length)} 条</div></button>`;
      return `<button type="button" class="hb-suite-card${active ? ' on' : ''}" data-hb-suite="${esc(active ? 'ALL' : sk)}" aria-pressed="${active}">
        <div class="hb-suite-head"><span>${esc(sk)} (${n(list.length)})</span>${badge(`${dA >= 0 ? '▲ +' : '▼ '}${dA.toFixed(1)}`, dA >= 0 ? 'good' : dA > -2 ? 'warn' : 'bad')}</div>
        <div class="hb-bar-row"><span>hyperbot</span><div class="hb-bar-track"><div class="hb-bar-fill ${dA < -2 ? 'bad' : 'hyper'}" style="width:${Math.min(100, hA).toFixed(1)}%"></div></div><strong>${hA.toFixed(1)}</strong></div>
        <div class="hb-bar-row"><span class="muted">jiuwenswarm</span><div class="hb-bar-track"><div class="hb-bar-fill base" style="width:${Math.min(100, bA).toFixed(1)}%"></div></div><span class="muted">${bA.toFixed(1)}</span></div>
      </button>`;
    }).filter(Boolean).join('');

    const q = view.q.trim().toLowerCase();
    const filtered = pairs.filter((p) => (view.suite === 'ALL' || p.suite === view.suite)
      && (view.filter === 'all' || p.outcome === view.filter)
      && (!q || `${p.raw} ${p.suite} ${p.tag}`.toLowerCase().includes(q)));
    if (!filtered.some((p) => p.raw === view.caseRaw)) view.caseRaw = filtered[0]?.raw || '';
    const sel = filtered.find((p) => p.raw === view.caseRaw) || filtered[0] || null;

    const rowsHtml = filtered.length ? filtered.map((p) => {
      const on = sel && sel.raw === p.raw;
      const dCls = p.delta == null ? 'muted' : p.delta <= -2 ? 'bad-text' : p.delta >= 2 ? 'good-text' : 'muted';
      const durTxt = p.durPct == null ? '—' : `${p.durPct >= 0 ? '+' : ''}${p.durPct.toFixed(0)}%`;
      return `<button type="button" class="e2eg-row ${p.outcome === 'lose' ? 'failed' : p.outcome === 'win' ? 'passed' : 'skipped'}${on ? ' on' : ''}" data-hb-case="${esc(p.raw)}" aria-pressed="${on}">
        <div class="e2eg-row-main">
          <div class="e2eg-row-top"><span class="stabs-tag">${esc(p.tag)}</span><span class="e2eg-row-title">${esc(p.raw)}</span></div>
          <div class="e2eg-row-sub"><code>jiuwenswarm ${p.base?.score != null ? p.base.score.toFixed(1) : '—'} → hyperbot ${p.hyper?.score != null ? p.hyper.score.toFixed(1) : '—'} · 耗时 ${esc(durTxt)}</code></div>
        </div>
        <div class="e2eg-row-right"><strong class="${dCls}">${p.delta != null ? `${p.delta >= 0 ? '+' : ''}${p.delta.toFixed(1)}` : '—'}</strong><span class="e2eg-row-action">${on ? '查看中 ›' : '对比 ›'}</span></div>
      </button>`;
    }).join('') : empty('当前筛选条件下没有对比用例');

    let drawerHtml = `<div class="e2eg-drawer-empty">${empty('点击左侧任意用例查看双后端对比详情')}</div>`;
    if (sel) {
      const dBadge = sel.delta == null ? badge('无对比分', '') : sel.delta <= -5 ? badge(`显著退化 ${sel.delta.toFixed(1)}`, 'bad') : sel.delta <= -2 ? badge(`轻度退化 ${sel.delta.toFixed(1)}`, 'warn') : sel.delta >= 2 ? badge(`提升 +${sel.delta.toFixed(1)}`, 'good') : badge(`持平 ${sel.delta >= 0 ? '+' : ''}${sel.delta.toFixed(1)}`, '');
      drawerHtml = `<div class="e2eg-drawer-head">
          <div class="e2eg-drawer-tags"><span class="stabs-tag">${esc(sel.suite)}</span>${dBadge}</div>
          <h4 class="e2eg-drawer-title">${esc(sel.raw)}</h4>
          <div class="e2eg-drawer-meta muted">backend/hyperbot vs main (jiuwenswarm) · 统一 0–100 分制</div>
        </div>
        <div class="e2eg-kpis">
          <div class="e2eg-kpi"><span>hyperbot 分数</span><strong>${sel.hyper?.score != null ? sel.hyper.score.toFixed(1) : '—'}</strong></div>
          <div class="e2eg-kpi"><span>jiuwenswarm 基线</span><strong>${sel.base?.score != null ? sel.base.score.toFixed(1) : '—'}</strong></div>
          <div class="e2eg-kpi"><span>耗时对比</span><strong>${sel.hyper?.durationMin != null ? `${sel.hyper.durationMin.toFixed(1)}m` : '—'}${sel.durPct != null ? ` (${sel.durPct >= 0 ? '+' : ''}${sel.durPct.toFixed(0)}%)` : ''}</strong></div>
          <div class="e2eg-kpi"><span>Tokens 变化</span><strong>${sel.tokPct != null ? `${sel.tokPct >= 0 ? '+' : ''}${sel.tokPct.toFixed(1)}%` : '—'}</strong></div>
        </div>
        <div class="e2eg-drawer-trend">
          <div class="e2eg-drawer-trend-head"><span>双后端历史评分曲线</span></div>
          ${hbDualChartSvg(sel.base?.points || [], sel.hyper?.points || [], sel.raw)}
        </div>`;
    }

    return `${html}<div class="hb-board">
      ${verdictHtml}
      ${kpisHtml}
      ${suiteCardsHtml ? `<div class="card"><div class="ngw-trend-head" style="margin-bottom:10px"><strong>四大评分套件分组对比（点击卡片筛选下方用例）</strong><span class="muted">统一折算 0–100 分制${view.suite !== 'ALL' ? ` · 当前筛选：${esc(view.suite)}` : ''}</span></div><div class="hb-suites">${suiteCardsHtml}</div></div>` : ''}
      <div class="card e2eg-panel">
        <div class="filters e2eg-filters">
          <div class="seg" role="group" aria-label="按对比结果筛选">${[['all', `全部 ${n(pairs.length)}`], ['lose', `退化 ${n(loses)}`], ['win', `提升 ${n(wins)}`], ['flat', `持平 ${n(flats)}`]].map(([k, lbl]) => `<button type="button" class="${view.filter === k ? 'on' : ''}" data-hb-filter="${k}">${lbl}</button>`).join('')}</div>
          ${view.suite !== 'ALL' ? `<button type="button" class="btn small" data-hb-suite="ALL">清除套件筛选 (${esc(view.suite)})</button>` : ''}
          <input type="search" data-hb-q value="${esc(view.q)}" placeholder="搜索用例名或套件" aria-label="搜索对比用例">
        </div>
        <div class="e2eg-split">
          <div class="e2eg-list-wrap">
            <div class="e2eg-list-head"><span>逐用例分数对比（退化优先）</span><span class="num">${n(filtered.length)} / ${n(pairs.length)}</span></div>
            <div class="e2eg-list">${rowsHtml}</div>
          </div>
          <aside class="e2eg-drawer" aria-label="双后端用例对比详情">${drawerHtml}</aside>
        </div>
      </div>
    </div>`;
  }

  function renderTests(sec, line) {
    const d = sec?.data;
    let html = sectionState(sec, 'E2E');
    const history = e2eHistoryContent();
    const isHyperbot = line?.key === 'hyperbot' || line?.ref === 'backend/hyperbot';
    html += `<nav class="ue2e-jump-nav" aria-label="E2E 页面分区导航">
      ${isHyperbot ? '<button type="button" data-ue2e-jump="hyperbot-compare">Hyperbot 评分对照</button>' : ''}
      <button type="button" data-ue2e-jump="legacy-real-e2e">Nightly 门禁墙</button>
      <button type="button" data-ue2e-jump="ui-e2e">E2E 趋势</button>
      <button type="button" data-ue2e-jump="ui-e2e-issues">问题与回退</button>
      <button type="button" data-ue2e-jump="ui-e2e-matrix">用例矩阵</button>
      <button type="button" data-ue2e-jump="ui-e2e-runs">逐次概览</button>
      <button type="button" data-ue2e-jump="e2e-records"${history ? '' : ' hidden'}>Release 执行记录</button>
    </nav>`;
    if (isHyperbot) html += `<div id="hyperbot-compare">${hyperbotCompareSection(d, line)}</div>`;
    if (d) html += `<div id="legacy-real-e2e">${realScoresSection(d.executed, d.score_history, d.score_runs, d.mock_real_e2e, d.local_artifact_preview, d.score_report)}</div>`;
    html += uiE2eSection(d);
    if (!d) return html;
    html += `<div id="e2e-records">${history}</div>`;
    return html;
  }

  // --- 性能六指标看板（方案 1：7/14 天门禁日历 + 六指标卡片 + 组件明细与同机位折线抽屉）---
  const PERF_METRICS = [
    { key: 'size', num: '①', name: '安装包大小', unit: 'MB', sub: 'installer / backend / envs / python / micromamba' },
    { key: 'install', num: '②', name: '安装时长', unit: 's', sub: 'ditto / NSIS 真实安装计时' },
    { key: 'first', num: '③', name: '首次初始化', unit: 'ms', sub: 'first session · shell 域组件' },
    { key: 'warm', num: '④', name: '热启动', unit: 'ms', sub: 'warm session · 热重启链路' },
    { key: 'chat', num: '⑤', name: '首对话 (9段)', unit: 'ms', sub: 'api 域 9 段配对（run-enqueue → first-chat-e2e）' },
    { key: 'uninstall', num: '⑥', name: '卸载残留', unit: '处', sub: '进程 / 端口 / 数据目录足迹扫描' },
  ];
  function perfDemoData() {
    const days = ['2026-11-21','2026-11-22','2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28','2026-11-29','2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04'];
    const mkRows = (defs, i) => defs.map(([component, metric, budget, vals, vers, note]) => ({
      component, metric, sessionKind: metric, durationMs: vals[i], budget, verdict: vers[i], note: note || '',
    })).filter((r) => r.verdict !== 'none' || r.durationMs != null || r.note);
    const macDefs = [
      ['installer', 'size', 830, [548,548.5,549,549.2,550,551,551.4,552.1,552.8,553.4,553.9,554.2,554.6,554.2], Array(14).fill('ok')],
      ['backend', 'size', 1430, [935,936,938,938.5,939,940,941.2,943.5,944.1,945.6,946.8,947.2,947.9,947.7], Array(14).fill('ok')],
      ['envs-template', 'size', 530, [348.2,348.5,349,349.4,349.6,349.8,350,350.1,350.2,350.3,350.4,350.4,350.5,350.4], Array(14).fill('ok')],
      ['python', 'size', 95, [61.8,61.8,61.9,61.9,62,62,62,62,62,62.1,62.1,62,62,62], Array(14).fill('ok')],
      ['micromamba', 'size', 25, [13.7,13.7,13.8,13.8,13.8,13.8,13.8,13.8,13.8,13.8,13.8,13.8,13.8,13.8], Array(14).fill('ok')],
      ['install-dit', 'install', 180000, [44200,43800,45000,44100,44600,43500,46200,44800,43900,45100,43600,44000,43100,42800], Array(14).fill('ok')],
      ['sidecar-boot', 'first', 3750, [3120,3080,3210,3150,3180,3190,3240,3310,3420,3510,3620,4180,4510,4820], ['ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','regression','regression','regression'], '连续超过基线×1.4（3750ms），构成 REG 连击'],
      ['electron-ready', 'first', 1500, [890,910,880,905,898,895,920,900,885,910,900,880,910,890], Array(14).fill('ok')],
      ['venv-probe', 'first', 1200, [650,640,660,655,648,645,670,660,650,680,660,655,650,640], Array(14).fill('ok')],
      ['db-migrate', 'first', 800, [315,310,322,318,312,308,325,319,314,321,310,316,312,309], Array(14).fill('ok')],
      ['warmup-done', 'warm', 5000, [1180,1210,1195,1220,1208,1205,1190,1240,1215,1200,1180,1190,5420,5680], ['ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','hang','hang'], '超过 5000ms 绝对红线触发 HANG (issue #1770-F1)'],
      ['window-show', 'warm', 1000, [405,412,418,408,411,410,415,420,412,418,405,415,412,410], Array(14).fill('ok')],
      ['api-ping', 'warm', 500, [122,126,124,128,125,125,130,128,124,130,120,128,126,125], Array(14).fill('ok')],
      ['skills-import', 'chat', 1120, [980,1010,1040,1025,1060,1080,1095,1050,1090,1110,1085,3520,3647,3891], ['ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','regression','regression','regression'], '连续超预算 3.4x，基线待按真机校准 (issue #1770-F2)'],
      ['agent-build', 'chat', 2100, [1680,1720,1750,1710,1790,1820,1860,1810,1890,1950,2020,4110,4290,4569], ['ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','regression','regression','regression'], '基线 1500ms×1.4=2100ms，连续超标构成两连击'],
      ['skills-list', 'chat', 1400, [295,302,310,308,315,318,322,312,320,328,316,305,313,385], Array(14).fill('ok')],
      ['first-byte', 'chat', 11200, [112,115,118,114,119,122,116,120,117,123,119,118,121,120], Array(14).fill('ok')],
      ['model-dispatch', 'chat', 4200, [98,102,104,101,106,109,105,107,103,110,106,108,105,113], Array(14).fill('ok')],
      ['run-enqueue', 'chat', 280, [15,18,17,16,19,21,18,20,17,22,18,19,17,26], Array(14).fill('ok')],
      ['run-schedule', 'chat', 280, [8,9,10,9,10,11,9,10,9,11,10,10,9,10], Array(14).fill('ok')],
      ['recording-done', 'chat', 700, [9,10,11,10,11,12,10,11,10,12,10,11,11,10], Array(14).fill('ok')],
      ['first-chat-e2e', 'chat', 180000, [14200,14500,14800,15100,14900,15300,15600,15800,16000,16200,16500,16800,17100,17400], Array(14).fill('ok')],
      ['residual-data-dir', 'uninstall', 0, [0,0,0,0,0,0,0,0,0,0,0,0,0,1], ['ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','hang'], '检出 ~/.sciencediscovery-cache 未随卸载清理'],
      ['residual-process', 'uninstall', 0, Array(14).fill(0), Array(14).fill('ok')],
      ['residual-port', 'uninstall', 0, Array(14).fill(0), Array(14).fill('ok')],
    ];
    const winDefs = [
      ['installer', 'size', 860, [612,612,614,614,615,615,616,616,618,618,619,619,620,620], Array(14).fill('ok')],
      ['install-nsis', 'install', 180000, [58000,59000,61000,60000,59000,62000,60000,59000,61000,60000,62000,61000,60000,59400], Array(14).fill('ok')],
      ['sidecar-boot', 'first', 4200, [3200,3250,3180,3290,3310,3220,3260,3300,3280,3340,3310,3290,3350,3320], Array(14).fill('ok')],
      ['warmup-done', 'warm', 5000, [1320,1310,1340,1305,1330,1325,1315,1340,1335,1320,1310,1325,1330,1318], Array(14).fill('ok')],
      ['agent-build', 'chat', 2200, [1820,1850,1890,1860,1910,1940,1920,1960,1990,2010,2050,2080,2150,2480], ['ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','ok','regression'], '首次超过预算（单次 REG 预警，尚未两连击）'],
      ['skills-import', 'chat', 1400, [980,1010,1025,1040,1055,1070,1060,1085,1095,1110,1105,1120,1150,1180], Array(14).fill('ok')],
      ['first-chat-e2e', 'chat', 180000, [14500,14800,15100,15400,15700,16000,16300,16600,16900,17200,17500,17800,18100,18400], Array(14).fill('ok')],
      ['residual-data-dir', 'uninstall', 0, Array(14).fill(0), Array(14).fill('ok')],
    ];
    const linuxDefs = [
      ['installer', 'size', 840, [526,527,528,528.5,529,529.6,530,530.4,531,531.5,532,532.4,533,532.8], Array(14).fill('ok')],
      ['backend', 'size', 1430, [912,913,914,915,916,916.5,917,918,919,920,921,921.8,922.4,922.1], Array(14).fill('ok')],
      ['envs-template', 'size', 530, [342,342.4,342.8,343,343.2,343.5,343.8,344,344.2,344.5,344.6,344.8,345,344.9], Array(14).fill('ok')],
      ['python', 'size', 95, [60.2,60.2,60.3,60.3,60.4,60.4,60.4,60.5,60.5,60.5,60.6,60.6,60.6,60.6], Array(14).fill('ok')],
      ['micromamba', 'size', 25, [13.2,13.2,13.2,13.3,13.3,13.3,13.3,13.3,13.3,13.3,13.3,13.3,13.3,13.3], Array(14).fill('ok')],
      ['install-deb', 'install', 180000, [36500,37000,36800,37200,36900,37400,36600,37100,36800,37300,36900,37000,36700,36400], Array(14).fill('ok')],
      ['sidecar-boot', 'first', 3750, [2890,2910,2870,2940,2920,2950,2930,2960,2980,2970,2990,3010,3040,3020], Array(14).fill('ok')],
      ['electron-ready', 'first', 1500, [820,830,815,840,825,835,828,832,824,838,830,826,834,828], Array(14).fill('ok')],
      ['venv-probe', 'first', 1200, [590,595,585,600,592,598,588,596,594,602,590,595,592,588], Array(14).fill('ok')],
      ['db-migrate', 'first', 800, [295,298,292,300,296,294,299,297,295,301,296,298,294,292], Array(14).fill('ok')],
      ['warmup-done', 'warm', 5000, [1090,1105,1095,1120,1110,1100,1115,1108,1122,1116,1104,1112,1108,1102], Array(14).fill('ok')],
      ['window-show', 'warm', 1000, [375,380,378,382,379,384,376,381,380,385,378,382,379,377], Array(14).fill('ok')],
      ['api-ping', 'warm', 500, [112,115,114,116,113,115,117,114,116,118,115,114,116,113], Array(14).fill('ok')],
      ['skills-import', 'chat', 1120, [890,905,912,908,920,918,925,930,922,935,928,940,936,942], Array(14).fill('ok')],
      ['agent-build', 'chat', 2100, [1580,1605,1595,1620,1610,1630,1625,1640,1635,1650,1645,1660,1655,1648], Array(14).fill('ok')],
      ['skills-list', 'chat', 1400, [275,280,278,284,282,286,280,285,283,288,281,284,282,279], Array(14).fill('ok')],
      ['first-byte', 'chat', 11200, [105,108,107,110,109,112,108,111,109,113,110,109,111,108], Array(14).fill('ok')],
      ['model-dispatch', 'chat', 4200, [92,94,95,93,96,97,95,98,96,99,97,96,98,95], Array(14).fill('ok')],
      ['run-enqueue', 'chat', 280, [14,15,14,16,15,16,15,16,15,17,15,16,15,15], Array(14).fill('ok')],
      ['run-schedule', 'chat', 280, [7,8,8,8,9,9,8,9,8,9,8,9,8,8], Array(14).fill('ok')],
      ['recording-done', 'chat', 700, [8,9,9,9,10,9,9,10,9,10,9,9,10,9], Array(14).fill('ok')],
      ['first-chat-e2e', 'chat', 180000, [5200,5250,5300,5350,5400,5450,5500,5550,5600,5650,5700,5750,5800,5850], Array(14).fill('ok')],
      ['residual-data-dir', 'uninstall', 0, Array(14).fill(0), Array(14).fill('ok')],
      ['residual-process', 'uninstall', 0, Array(14).fill(0), Array(14).fill('ok')],
      ['residual-port', 'uninstall', 0, Array(14).fill(0), Array(14).fill('ok')],
    ];
    const runs = [];
    days.forEach((day, i) => {
      runs.push({ run_id: 471000 + i, created_at: `${day}T02:28:00Z`, day, machine: 'mac-arm64', gate: i % 5 === 0 ? 'release' : 'nightly', branch: 'main', rows: mkRows(macDefs, i) });
      runs.push({ run_id: 472000 + i, created_at: `${day}T03:10:00Z`, day, machine: 'win-x64', gate: i % 5 === 0 ? 'release' : 'nightly', branch: 'main', rows: mkRows(winDefs, i) });
      runs.push({ run_id: 473000 + i, created_at: `${day}T03:45:00Z`, day, machine: 'linux-x64', gate: i % 5 === 0 ? 'release' : 'nightly', branch: 'main', rows: mkRows(linuxDefs, i) });
    });
    return { demo: true, runs };
  }
  function perfNormMetric(row) {
    const k = String(row.metric || row.sessionKind || '').toLowerCase();
    const c = String(row.component || '').toLowerCase();
    if (c === 'first-chat-e2e' || /^(?:run-enqueue|run-schedule|agent-build|skills-list|skills-import|model-dispatch|first-byte|recording-done)$/.test(c)) {
      if (!k || k === 'first' || k === 'warm' || k === 'chat') return 'chat';
    }
    if (k === 'size' || k === 'install' || k === 'first' || k === 'warm' || k === 'chat' || k === 'uninstall') return k;
    return 'first';
  }
  function perfBadge(st, text) {
    const lbl = text || (st === 'hang' ? 'HANG 超标' : st === 'reg2' ? 'REG 两连击' : st === 'reg1' || st === 'regression' ? 'REG 预警' : st === 'skipped' ? '跳过' : st === 'none' ? '未测量' : '通过');
    const tone = (st === 'hang' || st === 'reg2' || st === 'fail') ? 'bad' : (st === 'reg1' || st === 'regression' || st === 'warn') ? 'warn' : st === 'ok' ? 'good' : '';
    return badge(lbl, tone);
  }
  function perfFmtVal(v, unit, rawUnit) {
    const numbered = globalThis.PerfRules?.perfFmtNumber?.(v, unit, rawUnit);
    return numbered == null ? '未测量' : numbered;
  }
  function perfFmtRow(row, unit) {
    return globalThis.PerfRules?.perfFmtRow?.(row, unit) || (row ? perfFmtVal(row.durationMs, unit) : '未测量');
  }
  function preferPerfDayRow(existing, candidate) {
    return globalThis.PerfRules?.preferPerfDayRow?.(existing, candidate) || candidate || existing;
  }
  function perfStoredToDisplay(v, unit, rawUnit) {
    return globalThis.PerfRules?.perfStoredToDisplay?.(v, unit, rawUnit) ?? (v == null || !Number.isFinite(Number(v)) ? null : (rawUnit && rawUnit === unit ? Number(v) : rawUnit === 'ms' && unit === 's' ? Number(v) / 1000 : unit === 's' ? Number(v) / 1000 : Number(v)));
  }
  function perfSkipLabel(row) {
    return globalThis.PerfRules?.perfSkipLabel?.(row) || null;
  }
  function perfFmtBudget(budget, unit, rawUnit) {
    const num = perfStoredToDisplay(budget, unit, rawUnit);
    if (num == null) return null;
    return `${Number(num.toFixed(1)).toString()} ${unit}`;
  }
  function perfDisplayPoints(points, unit, rawUnit) {
    return points.map((p) => ({
      ...p,
      value: p.value == null ? null : perfStoredToDisplay(p.value, unit, rawUnit),
      budget: p.budget == null ? null : perfStoredToDisplay(p.budget, unit, rawUnit),
    }));
  }
  function perfTrendSvg(points, budget, unit, activeDay) {
    const measured = points.filter((p) => p.value != null && Number.isFinite(Number(p.value)));
    if (!measured.length) return `<div class="muted stabs-chart-empty">所选窗口内均未测量（豁免留空，绝不补 0）</div>`;
    const w = 540, h = 152, left = 48, right = 16, top = 16, bottom = 26;
    const maxV = Math.max(...measured.map((p) => Number(p.value)), Number(budget) || 0, 1) * 1.16;
    const xAt = (i) => points.length === 1 ? (left + w - right) / 2 : left + i * (w - left - right) / (points.length - 1);
    const yAt = (v) => top + (1 - v / maxV) * (h - top - bottom);
    const grid = [maxV, maxV / 2, 0].map((v) => `<line class="stabs-grid" x1="${left}" x2="${w - right}" y1="${yAt(v).toFixed(1)}" y2="${yAt(v).toFixed(1)}"></line><text class="stabs-tick" x="${left - 7}" y="${(yAt(v) + 4).toFixed(1)}" text-anchor="end">${esc(Number(v.toFixed(1)).toString())}</text>`).join('');
    const budgetLine = Number(budget) > 0
      ? `<line class="perf-budget-line" x1="${left}" x2="${w - right}" y1="${yAt(Number(budget)).toFixed(1)}" y2="${yAt(Number(budget)).toFixed(1)}"></line><text class="perf-budget-lbl" x="${w - right}" y="${(yAt(Number(budget)) - 4).toFixed(1)}" text-anchor="end">预算 ${esc(budget)} ${esc(unit)}</text>`
      : '';
    // Break polyline across null/unmeasured gaps (never fabricate 0 or connect across gaps).
    const segs = []; let cur = [];
    points.forEach((p, i) => {
      if (p.value != null && Number.isFinite(Number(p.value))) cur.push(`${xAt(i).toFixed(1)},${yAt(Number(p.value)).toFixed(1)}`);
      else if (cur.length) { segs.push(cur); cur = []; }
    });
    if (cur.length) segs.push(cur);
    const lines = segs.filter((s) => s.length > 1).map((s) => `<polyline class="stabs-line" points="${s.join(' ')}"></polyline>`).join('');
    const dots = points.map((p, i) => {
      const gapLbl = p.value != null ? `${p.value}${unit}` : (String(p.verdict || '').toLowerCase() === 'skipped' ? '跳过' : '未测量');
      const label = `${p.day} · ${gapLbl}${p.verdict ? ` · ${p.verdict}` : ''}${p.run_id ? ` · run #${p.run_id}` : ''}${p.note ? ` · ${p.note}` : ''}`;
      if (p.value == null || !Number.isFinite(Number(p.value))) {
        return p.verdict === 'hang'
          ? `<text class="perf-gap-x" x="${xAt(i).toFixed(1)}" y="${(top + 16).toFixed(1)}" text-anchor="middle"${tip(label)}>✕<title>${esc(label)}</title></text>`
          : `<text class="stabs-tick" x="${xAt(i).toFixed(1)}" y="${(h - bottom - 6).toFixed(1)}" text-anchor="middle"${tip(label)}>·<title>${esc(label)}</title></text>`;
      }
      const cls = p.verdict === 'hang' ? 'bad' : p.verdict === 'regression' ? 'warn' : 'good';
      const isCur = p.day === activeDay;
      return `<circle class="perf-dot ${cls}${isCur ? ' cur' : ''}" cx="${xAt(i).toFixed(1)}" cy="${yAt(Number(p.value)).toFixed(1)}" r="${isCur ? 5 : 3.8}"${tip(label)}><title>${esc(label)}</title></circle>`;
    }).join('');
    const every = Math.max(1, Math.ceil(points.length / 7));
    const labels = points.map((p, i) => (i % every === 0 || i === points.length - 1) ? `<text class="stabs-tick" x="${xAt(i).toFixed(1)}" y="${h - 7}" text-anchor="middle">${esc(p.day.slice(5, 10))}</text>` : '').join('');
    return `<svg class="stabs-chart perf-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="同机位性能趋势">${grid}${budgetLine}${lines}${dots}${labels}</svg>`;
  }
  function rerenderPerf() {
    const box = document.getElementById('tab-perf');
    if (!box || !STATE.snap) return;
    const line = currentLine(STATE.snap);
    box.innerHTML = lineBar(STATE.snap) + renderPerf(lineSection(STATE.snap, 'tests'), line);
  }
  function renderPerf(sec, line) {
    const d = sec?.data;
    const realPerf = d?.perf && Array.isArray(d.perf.runs) && d.perf.runs.length ? d.perf : null;
    const view = STATE.perfView;
    const usingDemo = !realPerf && view.demo;
    const source = realPerf || (usingDemo ? perfDemoData() : null);

    let html = sectionState(sec, '性能');
    html += sectionHead('性能六指标看板', '桌面端全生命周期看护（①安装包 · ②安装时长 · ③首次初始化 · ④热启动 · ⑤首对话 · ⑥卸载残留）· 同机位趋势严格隔离');

    if (!realPerf) {
      html += `<div class="banner warn"><span class="icon">▲</span><div><div class="title">${usingDemo ? '当前分支线尚未采集到 perf-metrics 产物（正在展示六指标契约示例预览）' : '尚未采集到 perf-metrics 产物'}</div><div>待 CI 上传 <code>perf-metrics</code> 或 <code>perf-metrics-&lt;平台&gt;-&lt;sha&gt;</code> 产物（如 <code>perf-metrics-macos-arm64-…</code> / <code>perf-metrics-windows-x64-…</code>，含 <code>perf-1-installer-size-*.json</code>、<code>perf-2-install-duration-*.json</code>、<code>perf-3-cold-start-*.json</code>、<code>perf-4-warm-start-*.json</code>、<code>perf-5-first-chat-*.json</code>、<code>perf-6-uninstall-residue-*.json</code>）后，将自动切换为真实实测数据。旧版 <code>size.json</code> / <code>sessions.json</code> 文件仍可读取。<button type="button" class="btn small" style="margin-left:8px" data-perf-demo="${usingDemo ? '0' : '1'}">${usingDemo ? '关闭示例预览' : '载入示例预览'}</button></div></div></div>`;
      if (!source) return html;
    }

    const allRuns = source.runs.map((r) => ({ ...r, day: r.day || scoreDay(r.created_at) || '', gate: String(r.gate || 'nightly').toLowerCase(), machine: String(r.machine || 'default') }));
    const dataMachines = [...new Set(allRuns.map((r) => r.machine))];
    const machines = [...dataMachines];
    if (!usingDemo) {
      if (!machines.some((m) => /win/i.test(m))) machines.push('windows-latest-x64');
      if (!machines.some((m) => /mac/i.test(m))) machines.push('macos-15-arm64');
      if (!machines.some((m) => /linux/i.test(m))) machines.push('linux-x64');
    }
    const machineOrder = (m) => (/win/i.test(m) ? 0 : /mac/i.test(m) ? 1 : /linux/i.test(m) ? 2 : 3);
    machines.sort((a, b) => machineOrder(a) - machineOrder(b) || a.localeCompare(b));
    if (!machines.includes(view.machine)) view.machine = dataMachines[0] || machines[0] || '';
    const gates = [...new Set(allRuns.filter((r) => r.machine === view.machine).map((r) => r.gate))];
    if (view.gate !== 'all' && !gates.includes(view.gate)) view.gate = 'all';

    const filteredRuns = allRuns.filter((r) => r.machine === view.machine && (view.gate === 'all' || r.gate === view.gate))
      .sort((a, b) => a.day.localeCompare(b.day) || (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0));

    // Build continuous day axis: the last 7 or 14 days ending today, so a day
    // without a run still gets its card and fills in once the gate reports.
    const range = view.range === 7 ? 7 : 14;
    const runByDay = new Map();
    for (const r of filteredRuns) if (r.day) runByDay.set(r.day, r);
    const sortedDays = [...runByDay.keys()].sort();
    const lastDay = sortedDays.at(-1) || '';
    const today = scoreDay(new Date().toISOString()) || '';
    const gapDays = lastDay && today
      ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastDay}T00:00:00Z`)) / 86400000)
      : 0;
    // End the axis on today while the latest run is still inside the window, so a
    // day the gate has not reported yet gets its card. Stale data keeps its own
    // window instead of sliding out of it.
    const endDay = today && gapDays <= range - 1 ? [lastDay, today].filter(Boolean).sort().at(-1) || '' : lastDay;
    const visibleDays = [];
    if (endDay) {
      const endTs = Date.parse(`${endDay}T00:00:00Z`);
      for (let i = range - 1; i >= 0; i--) {
        visibleDays.push(new Date(endTs - i * 86400000).toISOString().slice(0, 10));
      }
    }
    if (!visibleDays.includes(view.day)) view.day = lastDay || endDay;
    const activeDay = view.day;
    // A day the gate has not reported yet: every value reads as a placeholder.
    const noRun = !runByDay.has(activeDay);

    // Collect all components per metric across the visible runs of this machine
    const compIndex = new Map(); // metric -> Map(comp -> Map(day -> row))
    for (const m of PERF_METRICS) compIndex.set(m.key, new Map());
    for (const dy of visibleDays) {
      const r = runByDay.get(dy);
      for (const row of r?.rows || []) {
        const mk = perfNormMetric(row);
        const cmap = compIndex.get(mk);
        if (!cmap) continue;
        if (!cmap.has(row.component)) cmap.set(row.component, new Map());
        const dayMap = cmap.get(row.component);
        const next = { ...row, run_id: r.run_id, url: r.url || '' };
        dayMap.set(dy, preferPerfDayRow(dayMap.get(dy), next));
      }
    }

    const rowAt = (mk, comp, dy) => compIndex.get(mk)?.get(comp)?.get(dy) || null;
    const isReg2 = (mk, comp, dyIdx) => {
      const cur = rowAt(mk, comp, visibleDays[dyIdx]);
      if (!cur || cur.verdict !== 'regression') return false;
      for (let i = dyIdx - 1; i >= 0; i--) {
        const prev = rowAt(mk, comp, visibleDays[i]);
        if (prev && prev.verdict !== 'skipped') return prev.verdict === 'regression';
      }
      return false;
    };
    const compStatusAt = (mk, comp, dyIdx) => {
      const r = rowAt(mk, comp, visibleDays[dyIdx]);
      if (!r || r.verdict === 'skipped' || r.verdict === 'none') return 'none';
      if (r.verdict === 'hang') return 'hang';
      if (r.verdict === 'regression') return isReg2(mk, comp, dyIdx) ? 'reg2' : 'reg1';
      return 'ok';
    };
    const metricStatusAt = (mk, dyIdx) => {
      const comps = [...(compIndex.get(mk)?.keys() || [])];
      if (!comps.length) return 'none';
      const sts = comps.map((c) => compStatusAt(mk, c, dyIdx));
      if (sts.every((s) => s === 'none')) return 'none';
      if (sts.includes('hang')) return 'hang';
      if (sts.includes('reg2')) return 'reg2';
      if (sts.includes('reg1')) return 'reg1';
      return 'ok';
    };
    const dayOverallAt = (dyIdx) => {
      if (!runByDay.has(visibleDays[dyIdx])) return 'none';
      const sts = PERF_METRICS.map((m) => metricStatusAt(m.key, dyIdx));
      if (sts.includes('hang') || sts.includes('reg2')) return 'fail';
      if (sts.includes('reg1')) return 'warn';
      if (sts.includes('ok')) return 'ok';
      return 'none';
    };

    const activeIdx = Math.max(0, visibleDays.indexOf(activeDay));
    const activeRun = runByDay.get(activeDay) || null;
    const sparkHtml = (sts) => `<span class="ngw-sparkbar" aria-hidden="true">${sts.map((s, i) => `<i class="ngw-seg ${s === 'hang' || s === 'reg2' ? 'bad' : s === 'reg1' ? 'warn' : s === 'ok' ? 'good' : 'empty'}${i === activeIdx ? ' cur' : ''}"></i>`).join('')}</span>`;

    // Top Controls + 7/14-day Calendar Bar
    const dayStrip = visibleDays.map((dy, i) => {
      const st = dayOverallAt(i), on = dy === activeDay;
      const cls = st === 'fail' ? 'bad' : st === 'warn' ? 'warn' : st === 'ok' ? 'good' : 'empty';
      const mk = st === 'fail' ? '✕' : st === 'warn' ? '▲' : st === 'ok' ? '✓' : '−';
      const r = runByDay.get(dy);
      const desc = `${dy}${r ? ` · ${r.machine} · ${r.gate} · Run #${r.run_id}` : ' · 当日无该机位运行'}`;
      return `<button type="button" class="ngw-day ${cls}${on ? ' on' : ''}" data-perf-day="${esc(dy)}" aria-pressed="${on}"${tip(desc)}><span class="ngw-day-mk">${mk}</span><span class="ngw-day-dt">${esc(dy.slice(5, 10))}</span></button>`;
    }).join('');

    const controlsBar = `<div class="card ngw-cal">
      <div class="ngw-cal-top">
        <div class="ngw-cal-left">
          <strong>同机位近 ${n(range)} 天性能门禁日历</strong>
          <span class="muted">${activeRun ? `${activeDay} · Run #${esc(activeRun.run_id)} · ${esc(activeRun.gate)}` : `${activeDay || '—'} · 暂无该机位实测数据`}</span>
        </div>
        <div class="perf-ctrl-group">
          <div class="seg" role="group" aria-label="切换机位">${machines.map((m) => {
            const hasData = dataMachines.includes(m);
            return `<button type="button" class="${view.machine === m ? 'on' : ''}" data-perf-machine="${esc(m)}">${esc(m)}${hasData ? '' : ' (待采集)'}</button>`;
          }).join('')}</div>
          <div class="seg" role="group" aria-label="切换门禁">${[['all', '全部门禁'], ['nightly', 'Nightly'], ['release', 'Release']].map(([k, lbl]) => `<button type="button" class="${view.gate === k ? 'on' : ''}" data-perf-gate="${k}">${lbl}</button>`).join('')}</div>
          <div class="seg" role="group" aria-label="切换时间窗口">${[7, 14].map((r) => `<button type="button" class="${range === r ? 'on' : ''}" data-perf-range="${r}">近 ${r} 天</button>`).join('')}</div>
        </div>
      </div>
      <div class="ngw-day-strip">${dayStrip || '<span class="muted small">当前分支线尚未采集到该机位的 perf-metrics 产物</span>'}</div>
    </div>`;

    // 2x3 Six-Metric Cards
    if (!PERF_METRICS.some((m) => m.key === view.metric)) view.metric = 'chat';
    const cardsHtml = PERF_METRICS.map((m) => {
      const st = metricStatusAt(m.key, activeIdx);
      const on = m.key === view.metric;
      const comps = [...(compIndex.get(m.key)?.keys() || [])];
      const isMeasuredRow = (r) => r && ((r.durationMs != null && Number.isFinite(Number(r.durationMs))) || ['ok', 'hang', 'regression'].includes(String(r.verdict || '').toLowerCase()));
      const headlineCandidate = (m.key === 'chat' && comps.includes('first-chat-e2e')) ? rowAt(m.key, 'first-chat-e2e', activeDay) : null;
      const firstRow = (isMeasuredRow(headlineCandidate) ? headlineCandidate : null)
        || comps.map((c) => rowAt(m.key, c, activeDay)).find(isMeasuredRow)
        || (comps.length ? rowAt(m.key, comps[0], activeDay) : null);
      const hangCnt = comps.filter((c) => compStatusAt(m.key, c, activeIdx) === 'hang').length;
      const regCnt = comps.filter((c) => ['reg1', 'reg2'].includes(compStatusAt(m.key, c, activeIdx))).length;
      const dayRows = comps.map((c) => rowAt(m.key, c, activeDay));
      const measuredCnt = dayRows.filter((r) => r && ((r.durationMs != null && Number.isFinite(Number(r.durationMs))) || ['ok', 'hang', 'regression'].includes(String(r.verdict || '').toLowerCase()))).length;
      const skippedCnt = dayRows.filter((r) => r && String(r.verdict || '').toLowerCase() === 'skipped').length;
      const mainVal = hangCnt ? `${hangCnt} HANG` : regCnt ? `${regCnt} REG` : firstRow ? perfFmtRow(firstRow, m.unit) : noRun ? '—' : '未测量';
      const tone = st === 'hang' || st === 'reg2' ? 'bad' : st === 'reg1' ? 'warn' : st === 'ok' ? 'good' : 'empty';
      const daySts = visibleDays.map((_, i) => metricStatusAt(m.key, i));
      const budgetTxt = firstRow?.budget != null ? perfFmtBudget(firstRow.budget, m.unit, firstRow.raw_unit) : null;
      const subCount = m.key === 'chat'
        ? `${n(measuredCnt)}/${n(comps.length)} 段实测`
        : (skippedCnt ? `${n(measuredCnt)}/${n(comps.length)} 组件实测` : `${n(comps.length)} 组件`);
      return `<button type="button" class="e2eg-card ${tone}${on ? ' on' : ''}" data-perf-metric="${m.key}" aria-pressed="${on}">
        <div class="e2eg-card-top"><span class="e2eg-card-title"><span class="e2eg-dot ${tone}" aria-hidden="true"></span>${m.num} ${esc(m.name)}</span>${perfBadge(st)}</div>
        <div class="e2eg-card-body"><div class="e2eg-card-num">${esc(mainVal)}</div><div class="e2eg-card-sub">${esc(subCount)}${budgetTxt ? ` · 预算 ${esc(budgetTxt)}` : ''}</div></div>
        ${sparkHtml(daySts)}
      </button>`;
    }).join('');

    // Selected Metric: Left Component List + Right Same-Machine Trend Drawer
    const activeMetric = PERF_METRICS.find((m) => m.key === view.metric) || PERF_METRICS[0];
    const orderRank = { hang: 0, reg2: 1, reg1: 2, none: 3, ok: 4 };
    const comps = [...(compIndex.get(activeMetric.key)?.keys() || [])]
      .sort((a, b) => (orderRank[compStatusAt(activeMetric.key, a, activeIdx)] ?? 5) - (orderRank[compStatusAt(activeMetric.key, b, activeIdx)] ?? 5) || a.localeCompare(b));
    if (!comps.includes(view.comp)) view.comp = comps[0] || '';
    const activeComp = view.comp;

    const listHtml = comps.length ? comps.map((c) => {
      const r = rowAt(activeMetric.key, c, activeDay);
      const st = compStatusAt(activeMetric.key, c, activeIdx);
      const skipLbl = st === 'none' ? perfSkipLabel(r) : null;
      const badgeHtml = skipLbl ? badge(skipLbl, '') : perfBadge(st);
      const isSel = c === activeComp;
      const rowCls = st === 'hang' || st === 'reg2' ? 'failed' : st === 'reg1' ? 'flaky' : '';
      const daySts = visibleDays.map((_, i) => compStatusAt(activeMetric.key, c, i));
      const budgetTxt = r?.budget != null ? perfFmtBudget(r.budget, activeMetric.unit, r.raw_unit) : null;
      return `<button type="button" class="e2eg-row perf-row ${rowCls}${isSel ? ' on' : ''}" data-perf-comp="${esc(c)}" aria-pressed="${isSel}">
        <div class="e2eg-row-main">
          <div class="e2eg-row-top">${badgeHtml}<code class="e2eg-row-title">${esc(c)}</code></div>
          <div class="perf-row-spark">${sparkHtml(daySts)}</div>
        </div>
        <div class="e2eg-row-right"><span class="e2eg-row-metric">${esc(noRun ? '—' : perfFmtRow(r, activeMetric.unit))}</span><span class="e2eg-row-action">${budgetTxt ? `预算 ${esc(budgetTxt)}` : '详情 ›'}</span></div>
      </button>`;
    }).join('') : empty('该指标暂无组件数据');

    let drawerHtml = empty('点击左侧组件查看同机位历史趋势');
    if (activeComp) {
      const r = rowAt(activeMetric.key, activeComp, activeDay);
      const st = compStatusAt(activeMetric.key, activeComp, activeIdx);
      const pts = visibleDays.map((dy) => {
        const row = rowAt(activeMetric.key, activeComp, dy);
        return { day: dy, value: row?.durationMs ?? null, verdict: row?.verdict || '', budget: row?.budget ?? null, run_id: row?.run_id || '', note: row?.note || '', raw_unit: row?.raw_unit ?? null };
      });
      const budgetVal = r?.budget ?? pts.findLast((p) => p.budget != null)?.budget ?? null;
      const noteText = r?.note || pts.findLast((p) => p.note)?.note || '';
      const ratioText = (r?.durationMs != null && Number(budgetVal) > 0) ? `${((Number(r.durationMs) / Number(budgetVal)) * 100).toFixed(1)}%` : '—';
      const skipLbl = st === 'none' ? perfSkipLabel(r) : null;
      const statusLbl = noRun ? '—' : st === 'hang' ? 'HANG 阻断' : st === 'reg2' ? 'REG 两连击' : st === 'reg1' ? 'REG 首跑预警' : st === 'ok' ? '通过' : (skipLbl || '未测量');
      const badgeHtml = skipLbl ? badge(skipLbl, '') : perfBadge(st);
      const rawUnit = r?.raw_unit ?? pts.findLast((p) => p.value != null || p.budget != null)?.raw_unit ?? null;
      const displayPts = perfDisplayPoints(pts, activeMetric.unit, rawUnit);
      const displayBudget = perfStoredToDisplay(budgetVal, activeMetric.unit, rawUnit);
      const budgetTxt = budgetVal != null ? perfFmtBudget(budgetVal, activeMetric.unit, rawUnit) : null;
      drawerHtml = `<div class="e2eg-drawer-head">
          <div class="e2eg-drawer-tags"><span class="stabs-tag">${esc(view.machine)} · ${activeMetric.num} ${esc(activeMetric.name)}</span>${badgeHtml}</div>
          <h4 class="e2eg-drawer-title"><code>${esc(activeComp)}</code></h4>
          <div class="e2eg-drawer-meta muted">${activeDay} · 同机位独立趋势链 · 预算虚线 + 未测量留空</div>
        </div>
        ${noteText && st !== 'ok' ? `<div class="ngw-diag ${st === 'hang' || st === 'reg2' ? 'bad' : 'warn'}"><strong>异常说明：</strong>${esc(noteText)}</div>` : ''}
        <div class="e2eg-kpis">
          <div class="e2eg-kpi"><span>${esc(activeDay)} 实测</span><strong>${esc(noRun ? '—' : perfFmtRow(r, activeMetric.unit))}</strong></div>
          <div class="e2eg-kpi"><span>预算上限</span><strong>${budgetTxt ? esc(budgetTxt) : '—'}</strong></div>
          <div class="e2eg-kpi"><span>预算占用率</span><strong>${esc(ratioText)}</strong></div>
          <div class="e2eg-kpi"><span>判定状态</span><strong>${esc(statusLbl)}</strong></div>
        </div>
        <div class="e2eg-drawer-trend">
          <div class="e2eg-drawer-trend-head"><span>同机位（${esc(view.machine)}）近 ${n(range)} 天折线趋势</span><span class="muted">点色 = 当次判定</span></div>
          ${perfTrendSvg(displayPts, displayBudget, activeMetric.unit, activeDay)}
        </div>`;
    }

    const presentMetrics = new Set();
    for (const [mk, cmap] of compIndex) {
      for (const dayMap of cmap.values()) {
        if (dayMap.has(activeDay) || [...dayMap.values()].length) { presentMetrics.add(mk); break; }
      }
    }
    const missingLaunch = ['first', 'warm', 'chat'].filter((k) => !presentMetrics.has(k));
    const machineNotes = [];
    if (usingDemo) {
      machineNotes.push('当前为六指标契约示例预览（含 linux-x64 假数据），非 CI 实测；关闭示例预览后仅显示已采集机位。');
    } else if (!dataMachines.includes(view.machine)) {
      const platHint = /mac/i.test(view.machine) ? 'perf-metrics-macos-*' : /linux/i.test(view.machine) ? 'perf-metrics-linux-*' : 'perf-metrics-windows-*';
      machineNotes.push(`当前分支线（${line || 'main'}）尚未采集到 ${view.machine} 的 ${platHint} 产物（近期 CI 尚未成功上传该平台产物），待 CI 上传后将自动展示实测数据。`);
    } else {
      const missingPlats = [
        !dataMachines.some((m) => /mac/i.test(m)) ? 'macOS' : '',
        !dataMachines.some((m) => /linux/i.test(m)) ? 'Linux' : '',
        !dataMachines.some((m) => /win/i.test(m)) ? 'Windows' : '',
      ].filter(Boolean);
      if (missingPlats.length) {
        machineNotes.push(`${missingPlats.join(' / ')} 当前分支线暂无 perf-metrics 产物（CI 尚未成功上传），可在上方机位栏切换查看待采集状态。`);
      }
      if (/linux/i.test(view.machine) && missingLaunch.length) {
        machineNotes.push(`当前 Linux 机位缺 ${missingLaunch.map((k) => ({ first: '③首次初始化', warm: '④热启动', chat: '⑤首对话' }[k])).join(' / ')}：产品是单文件二进制（无 Electron 桌面安装包），CI 只上传 ①②⑤⑥ 中实际测得的指标文件。`);
      }
      if (/win/i.test(view.machine) && missingLaunch.length) {
        machineNotes.push(`当前 Windows 机位缺 ${missingLaunch.map((k) => ({ first: '③首次初始化', warm: '④热启动', chat: '⑤首对话' }[k])).join(' / ')}：对应的 perf-3/4/5 指标文件不存在，说明本次 smoke 未运行或未完成。`);
      }
    }
    const machineNoteHtml = machineNotes.length
      ? `<div class="banner info" style="margin:8px 0 0"><span class="icon">ℹ</span><div>${machineNotes.map((t) => `<div>${esc(t)}</div>`).join('')}</div></div>`
      : '';

    return `${html}<div class="e2eg-board">
      ${controlsBar}${machineNoteHtml}
      <div class="perf-cards" role="tablist" aria-label="性能六指标">${cardsHtml}</div>
      <div class="card e2eg-panel">
        <div class="e2eg-split">
          <div class="e2eg-list-wrap">
            <div class="e2eg-list-head"><span>${activeMetric.num} ${esc(activeMetric.name)} · ${esc(activeDay)} 组件明细（异常置顶）</span><span class="num">${n(comps.length)} 项</span></div>
            <div class="e2eg-list">${listHtml}</div>
          </div>
          <aside class="e2eg-drawer" aria-label="组件性能趋势">${drawerHtml}</aside>
        </div>
      </div>
    </div>`;
  }

  // Directory tree over per-file totals. Directories add up their files; a chain of
  // single directories collapses into one row, like compact folders in an editor.
  // Summaries without per-file totals pass their groups instead: each group is a
  // directory leaf carrying its own file count, so the tree stops at that level.
  const coverageTone = (v) => (v == null ? '' : v >= 80 ? 'good' : v >= 50 ? 'warn' : 'bad');
  function coverageTree(language, entries, query, { groups = false } = {}) {
    const metrics = language === 'node' ? ['lines', 'branches', 'functions'] : ['lines', 'branches'];
    const make = (name, path) => ({ name, path, dirs: new Map(), files: [], totals: {}, count: 0 });
    const add = (node, totals, files) => {
      node.count += files;
      for (const m of metrics) { const t = node.totals[m] ||= { covered: 0, total: 0 }; t.covered += totals?.[m]?.covered || 0; t.total += totals?.[m]?.total || 0; }
    };
    const root = make('', '');
    for (const entry of entries) {
      if (query && !entry.path.toLowerCase().includes(query)) continue;
      const parts = entry.path.split('/'), files = groups ? entry.files || 0 : 1;
      let node = root; add(root, entry.totals, files);
      parts.slice(0, -1).forEach((part, i) => {
        if (!node.dirs.has(part)) node.dirs.set(part, make(part, parts.slice(0, i + 1).join('/')));
        node = node.dirs.get(part); add(node, entry.totals, files);
      });
      node.files.push({ name: parts[parts.length - 1], path: entry.path, totals: entry.totals, files: groups ? files : null });
    }
    if (!root.count && !root.files.length) return empty(query ? '没有匹配的路径' : '没有路径');
    const compact = (node) => { while (node.dirs.size === 1 && !node.files.length) { const [only] = node.dirs.values(); node = { ...only, name: `${node.name}/${only.name}` }; } return node; };
    const percent = (t) => (t && t.total ? (t.covered * 100) / t.total : null);
    const describe = (path, totals) => [path, ...metrics.map((m) => `${COVERAGE_METRIC[m]} ${n(totals?.[m]?.covered)} / ${n(totals?.[m]?.total)}（${pct(percent(totals?.[m]))}）`)].join('\n');
    const cells = (totals, files) => metrics.map((m, i) => {
      const v = percent(totals?.[m]);
      return `<span class="cov-cell${i ? '' : ' main'}">${i ? '' : ratioBar(v ?? 0, coverageTone(v))}<span class="${coverageTone(v)}-text">${pct(v)}</span></span>`;
    }).join('') + `<span class="cov-count">${n(totals?.lines?.covered)} / ${n(totals?.lines?.total)}${files == null ? '' : ` · ${n(files)} 个文件`}</span>`;
    const row = (label, totals, files, path) => `<span class="cov-name"${tip(describe(path, totals))}>${label}</span>${cells(totals, files)}`;
    // Lowest line coverage first when asked; paths without lines go last, then by name.
    const lineRate = (item) => percent(item.totals?.lines) ?? Infinity;
    const order = STATE.covSort === 'lines' ? (a, b) => lineRate(a) - lineRate(b) || a.name.localeCompare(b.name) : (a, b) => a.name.localeCompare(b.name);
    const branch = (node, depth) => [...node.dirs.values()].map(compact).sort(order).map((dir) => {
      const key = `${language}:${dir.path}`, open = query || STATE.covOpen.has(key);
      return `<details class="cov-dir" data-cov-path="${esc(key)}"${open ? ' open' : ''} style="--depth:${depth}"><summary class="cov-row">${row(`<span class="cov-toggle" aria-hidden="true"></span>${esc(dir.name)}/`, dir.totals, dir.count, dir.path)}</summary>${branch(dir, depth + 1)}</details>`;
    }).join('') + node.files.slice().sort(order).map((file) => `<div class="cov-row cov-file${groups ? ' cov-group' : ''}" style="--depth:${depth}">${row(groups ? `${esc(file.name)}/` : esc(file.name), file.totals, file.files, file.path)}</div>`).join('');
    const head = `<div class="cov-row cov-head"><span class="cov-name">路径</span>${metrics.map((m) => `<span class="cov-cell">${COVERAGE_METRIC[m]}</span>`).join('')}<span class="cov-count">已覆盖 / 总行数</span></div>`;
    return `<div class="cov-tree" data-language="${language}" style="--metrics:${metrics.length}">${head}${branch(root, 0)}</div>`;
  }
  const COVERAGE_METRIC = { lines: '行', branches: '分支', functions: '函数' };

  function renderCoverage(sec, line) {
    const d = sec?.data;
    let html = sectionState(sec, 'Coverage');
    if (!d) return html;
    const cov = d.coverage || {};
    if (!cov.source) {
      const steps = `<ul class="steps">${(cov.attempts || []).map((a) => `<li><span class="mark ${a.ok ? 'ok' : 'no'}">${a.ok ? '✓' : '✗'}</span><span><b>${esc(a.step)}</b> <span class="muted">${esc(a.detail)}</span></span></li>`).join('')}</ul>`;
      return html + sectionHead('Coverage', '尚无可解析的覆盖率产物')
        + (line.default ? `<div class="banner warn"><span class="icon">▲</span><div><div class="title">等待 ScienceDiscovery 覆盖率工作流首次发布摘要</div><div>每日完整基线成功后，这里会显示整仓趋势和路径明细；PR 与 main 增量随后自动叠加。</div></div></div>`
          : `<div class="banner warn"><span class="icon">▲</span><div><div class="title"><code>${esc(line.ref)}</code> 还没有覆盖率摘要</div><div>该分支的 CI 由目标为它的 PR 和手动运行触发；PR 或手动运行上传覆盖率摘要后，这里显示该分支自己的结果，不借用主干数据。</div></div></div>`)
        + `<div class="card" style="margin-top:12px">${steps}</div>`;
    }
    const languages = cov.languages || {};
    const prs = STATE.snap.sections?.prs?.data || {};
    const prTargetByNumber = new Map(
      ['items', 'recent_merged', 'recent_closed_unmerged']
        .flatMap((key) => prs[key] || [])
        .map((row) => [Number(row.number), row.base]),
    );
    if (!Object.keys(languages).length) {
      const labels = { lines_pct: '行覆盖率', branches_pct: '分支覆盖率', functions_pct: '函数覆盖率', statements_pct: '语句覆盖率' };
      const rows = Object.entries(cov.value || {}).filter(([key, value]) => key !== 'format' && value != null)
        .map(([key, value]) => [labels[key] || key, typeof value === 'number' && key.endsWith('_pct') ? pct(value) : esc(String(value))]);
      return html + sectionHead('Coverage', `来源 ${esc(cov.source)}`) + `<div class="card">${kv(rows)}</div>`;
    }

    const overall = cov.current?.totals || {};
    const overallKind = cov.current?.kind === 'authoritative' ? '权威完整结果' : cov.current?.kind === 'incremental' ? '增量估算' : '部分结果';
    html += sectionHead('Coverage', `${overallKind} · Node.js 与 Python 分开采集，整仓行/分支按计数合并`);
    html += tiles([
      { label: '整仓行覆盖率', value: pct(overall.lines?.percentage), tone: 'good', sub: `${n(overall.lines?.covered)} / ${n(overall.lines?.total)}` },
      { label: '整仓分支覆盖率', value: pct(overall.branches?.percentage), sub: `${n(overall.branches?.covered)} / ${n(overall.branches?.total)}` },
      { label: '数据集', value: Object.keys(languages).length, tone: Object.keys(languages).length === 2 ? 'good' : 'warn', sub: Object.keys(languages).map((key) => key === 'node' ? 'Node.js' : 'Python').join(' + ') },
    ]);

    const selectedRange = coverageRange(languages);
    if (selectedRange) {
      html += `<div class="coverage-week-toolbar" aria-label="覆盖率趋势时间范围">
        <button class="btn small" data-coverage-week="older"${STATE.coverageWeekOffset >= selectedRange.maxOffset ? ' disabled' : ''}>‹ 上一周</button>
        <strong>${selectedRange.recent ? '最新 · ' : ''}${dayLabel(selectedRange.start)}–${dayLabel(selectedRange.end)}</strong>
        <button class="btn small" data-coverage-week="newer"${STATE.coverageWeekOffset === 0 ? ' disabled' : ''}>下一周 ›</button>
        <button class="btn small" data-coverage-week="latest"${STATE.coverageWeekOffset === 0 ? ' disabled' : ''}>最新</button>
      </div>`;
    }

    const query = (STATE.filters.coverageQ || '').trim().toLowerCase();
    const renderLanguage = (key, label) => {
      const dataset = languages[key];
      if (!dataset) return sectionHead(label, '没有可用摘要') + `<div class="card">${empty('尚未读取到该语言的覆盖率 artifact')}</div>`;
      const current = dataset.current || {};
      const baseline = dataset.baseline;
      const totals = current.totals || baseline?.totals || {};
      const kind = current.kind === 'authoritative' ? '权威完整结果' : current.kind === 'incremental' ? '增量估算' : '部分结果';
      const tone = current.kind === 'authoritative' ? 'good' : 'warn';
      const metricTiles = [
        { label: `${label} 行覆盖率`, value: pct(totals.lines?.percentage), tone: 'good', sub: `${n(totals.lines?.covered)} / ${n(totals.lines?.total)}` },
        { label: `${label} 分支覆盖率`, value: pct(totals.branches?.percentage), sub: `${n(totals.branches?.covered)} / ${n(totals.branches?.total)}` },
      ];
      if (key === 'node') metricTiles.push({ label: `${label} 函数覆盖率`, value: pct(totals.functions?.percentage), sub: `${n(totals.functions?.covered)} / ${n(totals.functions?.total)}` });
      let body = sectionHead(label, dataset.scope || dataset.source);
      if (current.kind !== 'authoritative') {
        body += `<div class="banner warn"><span class="icon">≈</span><div><div class="title">${esc(label)} 当前不是独立完整基线</div><div>${baseline ? `以 ${date(baseline.created_at)} 的完整结果为基线，叠加 ${(current.increments || []).length} 次 main 增量。` : '当前只拿到部分模块摘要；整仓结果会在完整运行后校准。'}</div></div></div>`;
      }
      body += tiles(metricTiles);
      const history = (dataset.history || []).filter((row) => row.totals?.lines?.percentage != null);
      body += `<div class="grid wide" style="margin-top:12px">
        ${card(`${label} 每日完整行覆盖率`, history.length ? coverageTrend(history, selectedRange?.start) : empty('下一次完整运行后会形成趋势'), { sub: `默认展示最新数据窗口；历史按自然周查看。每天取北京时间最后一个完整覆盖率结果：Nightly 须 UT、ST、Coverage 成功（不受 real E2E 影响），${line.default ? 'main push' : `${esc(line.ref)} push / 手动`} 须 CI 成功；不混入 PR 结果` })}
        ${card(`${label} 数据身份`, kv([
          ['当前', `${badge(kind, tone)} ${esc(dataset.source)}`],
          ['完整基线', baseline ? `${date(baseline.created_at)} · <code>${esc((baseline.sha || '').slice(0, 12))}</code>` : '尚无'],
          ['main 增量', `${n(current.increments?.length || 0)} 次`],
          ['路径数', n(current.groups?.length || baseline?.groups?.length)],
        ]))}
      </div>`;
      // Without per-file totals the tree stops at the summary's groups (directories).
      const sources = current.sources || [], groups = (current.groups || baseline?.groups || []).map((group) => ({ path: group.name, totals: group.totals, files: group.files }));
      const byFile = sources.length > 0, entries = byFile ? sources : groups;
      // One source for the whole tree: the newest result any path took its numbers from.
      const latest = (current.groups || []).reduce((a, g) => ((g.updated_at || '') > (a?.updated_at || '') ? g : a), null);
      const source = latest ? `最新数据：${date(latest.updated_at)}（${ago(latest.updated_at)}）· 提交 <code>${esc((latest.source_sha || '').slice(0, 10))}</code>` : '';
      const reach = byFile ? `${n(sources.length)} 个文件，逐层展开到文件` : `${n(groups.length)} 个覆盖率分组；源仓摘要暂无逐文件数据，只能展开到分组目录`;
      body += sectionHead(`${label} 目录覆盖率`, [reach, source].filter(Boolean).join(' · '));
      const sortSwitch = `<div class="seg cov-sort" role="group" aria-label="排序"><span class="seg-label">排序</span>${[['name', '按名称'], ['lines', '行覆盖率从低到高']].map(([v, l]) => `<button type="button" class="${STATE.covSort === v ? 'on' : ''}" data-cov-sort="${v}" aria-pressed="${STATE.covSort === v}">${l}</button>`).join('')}</div>`;
      body += `<div class="card"><div class="cov-tools"><label class="filter"><span>过滤路径</span><input type="search" data-filter="coverageQ" value="${esc(STATE.filters.coverageQ || '')}" placeholder="packages/schema 或 services/evolve"></label>${entries.length ? `${sortSwitch}<span class="grow"></span><button class="btn small" data-cov-expand="${key}">全部展开</button><button class="btn small" data-cov-collapse="${key}">全部收起</button>` : ''}</div>
        ${entries.length ? coverageTree(key, entries, query, { groups: !byFile }) : empty('当前覆盖率摘要没有路径数据。')}</div>`;
      const prs = (dataset.pull_requests || []).map((row) => ({
        ...row,
        base_branch: row.base_branch || prTargetByNumber.get(Number(row.number)),
        lines_pct: row.totals?.lines?.percentage,
        group_names: (row.groups || []).map((group) => group.name).join(', '),
      }));
      body += sectionHead(`${label} 最近 PR 覆盖率`, `目标为 ${esc(line.ref)} 的 PR 的 UT/ST 门禁实测范围；不会更新该分支当前覆盖率`);
      body += `<div class="card">${table(`cov-prs-${key}`, [
        { key: 'number', label: 'PR', render: (row) => link(`${STATE.snap.repo_url}/pull/${row.number}`, `#${row.number}`) },
        { key: 'branch', label: '来源分支', render: (row) => `<code>${esc(row.branch || '—')}</code>` },
        { key: 'base_branch', label: '目标分支', render: (row) => `<code>${esc(row.base_branch || '—')}</code>` },
        { key: 'lines_pct', label: '门禁实测行覆盖率', num: true, render: (row) => pct(row.lines_pct) },
        { key: 'group_names', label: '覆盖路径', render: (row) => `<span class="mono">${esc(row.group_names)}</span>` },
        { key: 'created_at', label: '时间', render: (row) => ago(row.created_at) },
      ], prs, { limit: 10, emptyText: '还没有 PR 覆盖率摘要' })}</div>`;
      return body;
    };
    html += renderLanguage('node', 'Node.js');
    html += renderLanguage('python', 'Python');
    return html;
  }

  // ------------------------------------------------------------ shell
  const activeTab = () => {
    const requested = location.hash.slice(1);
    const known = [...document.querySelectorAll('#tabs [data-tab]')].some(tab => tab.dataset.tab === requested);
    if (known) return requested;
    if (requested) history.replaceState(history.state, '', location.pathname + location.search + '#overview');
    return 'overview';
  };

  function renderShell() {
    const snap=STATE.snap, btn=$('#refresh-btn'), banner=$('#global-banner');
    btn.disabled=!!STATE.status?.refreshing;
    btn.textContent=btn.disabled?'读取中…':'刷新视图';
    if(snap){
      $('#repo-link').textContent=snap.repo;$('#repo-link').href=snap.repo_url;
      const label=snap.deployment?.label;
      $('.brand-title').textContent=label ? label+' · GitHub 状态看板' : 'GitHub 状态看板';
      document.title=snap.repo+' · '+$('.brand-title').textContent;
      $('#meta').textContent=date(snap.generated_at);
      $('#meta').dateTime=snap.generated_at;
      $('#meta').title='按浏览器时区显示';
      $('#repo-link').title=snap.repo;
    }
    // A quiet collection keeps the snapshot's time, a new UTC day rebuilds it, and the bot collects at
    // least every eight hours: an older snapshot means collection has stopped.
    const stale=snap && Date.now()-new Date(snap.generated_at)>36*3600000;
    const message=STATE.clientError || [...(snap?.notices||[]).map(n=>n.message).filter(message=>message !== '部分补充信息不可读取，请以 GitHub 原页面为准。'), ...(stale?['快照超过 36 小时未更新，采集可能已停止；当前显示最后一次发布的数据。']:[])].join(' ');
    banner.className='banner '+(message?'warn':'hidden');banner.textContent=message;
    document.querySelectorAll('#tabs a').forEach(a=>{
      const active=a.dataset.tab===STATE.tab;a.classList.toggle('active',active);
      if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    });
  }

  // ------------------------------------------------------------ per-tab live GitHub refresh
  const LIVE_REFRESH = {};
  const LIVE_REFRESH_LABELS = {
    issues: '从 GitHub 实时刷新 Issue',
    prs: '从 GitHub 实时刷新 PR',
    ci: '从 GitHub 实时刷新 CI',
    tests: '实时刷新 E2E 与最新运行',
    perf: '实时刷新性能快照与最新运行',
  };
  function liveRefreshBar(tabKey) {
    const st = LIVE_REFRESH[tabKey] || {};
    const label = LIVE_REFRESH_LABELS[tabKey] || '从 GitHub 实时刷新';
    return `<div class="live-refresh-bar">
      <button type="button" class="btn small" data-live-refresh="${tabKey}"${st.loading ? ' disabled' : ''}>${st.loading ? '拉取中…' : `↻ ${label}`}</button>
      <span class="live-refresh-msg ${st.tone || ''}">${esc(st.message || '')}</span>
    </div>`;
  }
  function liveGhHeaders() {
    const h = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    try {
      const tok = (localStorage.getItem('gsb.github.pat.v1') || '').trim();
      if (tok) h.Authorization = `Bearer ${tok}`;
    } catch (e) { /* n/a */ }
    return h;
  }
  async function liveGhGet(url) {
    const r = await fetch(url, { headers: liveGhHeaders() });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(r.status === 403 ? 'GitHub API 限流或无权限（可先在 Issue 抽屉配置 PAT）' : (d.message || `HTTP ${r.status}`));
    }
    return r.json();
  }
  function parseCompletionDateLive(body) {
    const m = String(body || '').match(/(?:^|\n)#{2,4}\s*(?:Target Completion Date(?:\s*\(完成时间\))?|完成时间)\s*\r?\n+\s*(\d{4}-\d{2}-\d{2})\b/i);
    return m ? m[1] : null;
  }
  function daysSinceIso(iso) {
    if (!iso) return null;
    const ms = Date.now() - Date.parse(iso);
    return Number.isFinite(ms) ? Math.max(0, Math.round((ms / 86400000) * 10) / 10) : null;
  }
  async function runLiveRefresh(tabKey) {
    const snap = STATE.snap;
    const repo = snap?.repo;
    if (!snap || !repo) return;
    LIVE_REFRESH[tabKey] = { loading: true, tone: '', message: '正在从 GitHub 拉取最新数据…' };
    renderTabs();
    const nowLabel = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    try {
      if (tabKey === 'issues') {
        const openRaw = [];
        for (let page = 1; page <= 5; page++) {
          const batch = await liveGhGet(`https://api.github.com/repos/${repo}/issues?state=open&sort=updated&direction=desc&per_page=100&page=${page}`);
          if (!Array.isArray(batch) || !batch.length) break;
          for (const it of batch) if (!it.pull_request) openRaw.push(it);
          if (batch.length < 100) break;
        }
        const since30 = new Date(Date.now() - 30 * 86400000).toISOString();
        const closedBatch = await liveGhGet(`https://api.github.com/repos/${repo}/issues?state=closed&since=${encodeURIComponent(since30)}&sort=updated&direction=desc&per_page=50&page=1`).catch(() => []);
        const closedRaw = Array.isArray(closedBatch) ? closedBatch.filter((it) => !it.pull_request && it.closed_at) : [];
        const labelBatch = await liveGhGet(`https://api.github.com/repos/${repo}/labels?per_page=100&page=1`).catch(() => []);
        const toSlim = (it) => {
          const body = String(it.body || '').slice(0, 1200);
          return {
            number: it.number, title: it.title, url: it.html_url, state: it.state,
            author: it.user?.login || null,
            labels: (it.labels || []).map((l) => ({ name: l.name, color: l.color || '' })),
            assignees: (it.assignees || []).map((a) => a.login).filter(Boolean),
            milestone: it.milestone?.title || null, comments: it.comments || 0,
            created_at: it.created_at, updated_at: it.updated_at, closed_at: it.closed_at || null,
            target_completion_date: parseCompletionDateLive(it.body),
            age_days: daysSinceIso(it.created_at), idle_days: daysSinceIso(it.updated_at),
            body,
          };
        };
        const openIssues = openRaw.map(toSlim);
        const closedIssues = closedRaw.map(toSlim);
        const secData = (snap.sections.issues ||= { status: 'ok', data: {} }).data;
        secData.items = openIssues;
        secData.open_count = openIssues.length;
        secData.preview_total = openIssues.length;
        secData.closed_recent = closedIssues;
        secData.recent = [...openIssues].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')).slice(0, 15);
        if (Array.isArray(labelBatch) && labelBatch.length) {
          const catalog = [...new Set(labelBatch.map((l) => l.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
          secData.label_catalog = catalog;
          if (snap.board?.facets) snap.board.facets.repo_labels = catalog;
        }
        if (snap.board?.items) {
          const existingById = new Map(snap.board.items.map((x) => [x.id, x]));
          const prItems = snap.board.items.filter((x) => x.kind !== 'issue');
          const issueBoardItems = [...openIssues, ...closedIssues].map((it) => {
            const id = `issue:${it.number}`;
            const prev = existingById.get(id) || {};
            return {
              ...prev,
              id, kind: 'issue', number: it.number, title: it.title, url: it.url, state: it.state,
              author: it.author, labels: it.labels, assignees: it.assignees, milestone: it.milestone,
              comments: it.comments, created_at: it.created_at, updated_at: it.updated_at, closed_at: it.closed_at,
              target_completion_date: it.target_completion_date, age_days: it.age_days, idle_days: it.idle_days,
              linked: prev.linked || [], draft: false, review_decision: null, ci_state: null, merged: false,
            };
          });
          snap.board.items = [...issueBoardItems, ...prItems];
        }
        snap.details ||= {};
        for (const it of [...openIssues, ...closedIssues]) {
          const id = `issue:${it.number}`;
          snap.details[id] = { ...(snap.details[id] || { cross_references: [] }), body: it.body };
        }
        LIVE_REFRESH[tabKey] = { loading: false, tone: 'ok', message: `✓ 已从 GitHub 实时拉取 ${openIssues.length} 条开放 Issue + ${closedIssues.length} 条近期关闭（${nowLabel}）` };
      } else if (tabKey === 'prs') {
        const openRaw = [];
        for (let page = 1; page <= 3; page++) {
          const batch = await liveGhGet(`https://api.github.com/repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=100&page=${page}`);
          if (!Array.isArray(batch) || !batch.length) break;
          openRaw.push(...batch);
          if (batch.length < 100) break;
        }
        const closedRaw = await liveGhGet(`https://api.github.com/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=50&page=1`).catch(() => []);
        const secData = (snap.sections.prs ||= { status: 'ok', data: {} }).data;
        const prevPrByNum = new Map([...(secData.items || []), ...(secData.recent_merged || []), ...(secData.recent_closed_unmerged || [])].map((p) => [p.number, p]));
        const toPr = (p) => {
          const prev = prevPrByNum.get(p.number) || {};
          return {
            ...prev,
            number: p.number, title: p.title, url: p.html_url, state: p.state, draft: !!p.draft,
            author: p.user?.login || null,
            labels: (p.labels || []).map((l) => ({ name: l.name, color: l.color || '' })),
            assignees: (p.assignees || []).map((a) => a.login).filter(Boolean),
            comments: p.comments ?? prev.comments ?? 0, created_at: p.created_at, updated_at: p.updated_at,
            closed_at: p.closed_at || null, merged_at: p.merged_at || null,
            head: p.head?.ref || null, base: p.base?.ref || null,
            age_days: daysSinceIso(p.created_at), idle_days: daysSinceIso(p.updated_at),
            linked_issues: prev.linked_issues || [],
            requested_reviewers: (p.requested_reviewers || []).map((r) => r.login).filter(Boolean),
            reviews: Array.isArray(prev.reviews) ? prev.reviews : [],
            time_to_merge_h: p.merged_at && p.created_at ? Math.max(0, (Date.parse(p.merged_at) - Date.parse(p.created_at)) / 3600000) : (prev.time_to_merge_h ?? null),
            review_decision: prev.review_decision || 'NONE',
            mergeable: prev.mergeable || 'UNKNOWN',
            ci: prev.ci && typeof prev.ci === 'object' ? prev.ci : { state: null, checks: [] },
          };
        };
        const openPrs = openRaw.map(toPr);
        const closedPrs = (Array.isArray(closedRaw) ? closedRaw : []).map(toPr);
        secData.items = openPrs;
        secData.open_count = openPrs.length;
        secData.draft_count = openPrs.filter((p) => p.draft).length;
        secData.preview_total = openPrs.length;
        secData.recent_merged = closedPrs.filter((p) => p.merged_at);
        secData.recent_closed_unmerged = closedPrs.filter((p) => !p.merged_at);
        if (snap.board?.items) {
          const existingById = new Map(snap.board.items.map((x) => [x.id, x]));
          const issueItems = snap.board.items.filter((x) => x.kind !== 'pr');
          const prBoardItems = [...openPrs, ...closedPrs].map((p) => {
            const id = `pr:${p.number}`;
            const prev = existingById.get(id) || {};
            const merged = !!p.merged_at;
            return {
              ...prev,
              id, kind: 'pr', number: p.number, title: p.title, url: p.url,
              state: p.state === 'closed' || merged ? 'closed' : 'open',
              author: p.author, labels: p.labels, assignees: p.assignees, milestone: null,
              comments: p.comments, created_at: p.created_at, updated_at: p.updated_at,
              closed_at: p.merged_at || p.closed_at, target_completion_date: null,
              age_days: p.age_days, idle_days: p.idle_days, draft: p.draft, merged,
              head: p.head, base: p.base, linked: prev.linked || [],
            };
          });
          snap.board.items = [...issueItems, ...prBoardItems];
        }
        LIVE_REFRESH[tabKey] = { loading: false, tone: 'ok', message: `✓ 已从 GitHub 实时拉取 ${openPrs.length} 条开放 PR + ${closedPrs.length} 条近期关闭（${nowLabel}）` };
      } else if (tabKey === 'ci') {
        const res = await liveGhGet(`https://api.github.com/repos/${repo}/actions/runs?per_page=50`);
        const runs = (res.workflow_runs || []).map((r) => ({
          id: r.id, name: r.name, title: r.display_title || r.name, event: r.event,
          status: r.status, conclusion: r.conclusion,
          branch: r.head_branch, sha: (r.head_sha || '').slice(0, 12), created_at: r.created_at,
          started_at: r.run_started_at || r.created_at, updated_at: r.updated_at,
          url: r.html_url, actor: r.actor?.login || null,
          duration_s: r.run_started_at && r.updated_at ? Math.max(0, Math.round((Date.parse(r.updated_at) - Date.parse(r.run_started_at)) / 1000)) : null,
          _live: true,
        }));
        const ciSec = lineSection(snap, 'ci');
        if (ciSec?.data) {
          const d = ciSec.data;
          const byId = new Map(runs.map((r) => [r.id, r]));
          const prevRuns = (d.recent_runs || []).filter((r) => !byId.has(r.id));
          d.recent_runs = [...runs, ...prevRuns];
          if (Array.isArray(d.workflows)) {
            for (const wf of d.workflows) {
              const latestWfRun = runs.find((r) => r.name === wf.name);
              if (latestWfRun) wf.last_run = latestWfRun;
            }
          }
          const defBranch = d.default_branch || 'main';
          const latestMainRun = runs.find((r) => r.branch === defBranch && (r.event === 'push' || r.event === 'workflow_dispatch'));
          if (latestMainRun && d.latest_main && latestMainRun.id !== d.latest_main.run?.id) {
            d.latest_main = { run: latestMainRun, jobs: d.latest_main.jobs || [] };
          }
        }
        LIVE_REFRESH[tabKey] = { loading: false, tone: 'ok', message: `✓ 已从 GitHub 实时拉取 ${runs.length} 条最新 CI 运行记录（${nowLabel}）` };
      } else {
        const freshSnap = await fetchJson(`./data/snapshot.json?ts=${Date.now()}`);
        if (freshSnap) STATE.snap = freshSnap;
        const res = await liveGhGet(`https://api.github.com/repos/${repo}/actions/runs?per_page=30`).catch(() => null);
        const ghRuns = Array.isArray(res?.workflow_runs) ? res.workflow_runs : [];
        if (tabKey === 'tests' && ghRuns.length) {
          const ciDaily = (lineSection(STATE.snap, 'ci')?.data?.lanes?.lanes || []).find((l) => l.key === 'daily');
          const byId = new Map(ghRuns.map((r) => [String(r.id), r]));
          if (ciDaily && Array.isArray(ciDaily.days)) {
            for (const dayRuns of ciDaily.days) {
              for (const r of dayRuns || []) {
                const live = byId.get(String(r.id));
                if (!live) continue;
                r.status = live.status;
                r.conclusion = live.conclusion;
                r.outcome = live.conclusion || (live.status === 'completed' ? 'completed' : 'running');
                if (live.run_started_at && live.updated_at && live.status === 'completed') {
                  r.duration_s = Math.max(0, Math.round((Date.parse(live.updated_at) - Date.parse(live.run_started_at)) / 1000));
                }
              }
            }
          }
          const activeId = STATE.nightlyView?.runId
            || String((ghRuns.find((r) => /nightly/i.test(r.name || '') && r.head_branch === (STATE.line || 'main')) || {}).id || '');
          if (activeId) {
            const jobsRes = await liveGhGet(`https://api.github.com/repos/${repo}/actions/runs/${activeId}/jobs?per_page=100`).catch(() => null);
            if (Array.isArray(jobsRes?.jobs) && jobsRes.jobs.length) {
              const mappedJobs = jobsRes.jobs.map((j) => ({
                id: j.id,
                name: j.name,
                status: j.status,
                conclusion: j.conclusion,
                url: j.html_url,
                duration_s: j.started_at && j.completed_at ? Math.max(0, Math.round((Date.parse(j.completed_at) - Date.parse(j.started_at)) / 1000)) : null,
                steps: (j.steps || []).map((st) => ({ name: st.name, status: st.status, conclusion: st.conclusion })),
              }));
              const liveAttempt = byId.get(String(activeId))?.run_attempt || 1;
              STATE.nightlyRunJobs[`${activeId}-${liveAttempt}`] = mappedJobs;
              STATE.nightlyRunJobs[`${activeId}-1`] = mappedJobs;
            }
          }
        }
        const pattern = tabKey === 'perf' ? /perf|nightly|release/i : /e2e|nightly|release/i;
        const latestRun = ghRuns.find((r) => pattern.test(r.name || ''));
        const extra = latestRun
          ? `；GitHub 最新相关运行「${latestRun.name}」#${latestRun.run_number}（${latestRun.conclusion || latestRun.status}，${ago(latestRun.updated_at)}）`
          : '';
        LIVE_REFRESH[tabKey] = { loading: false, tone: 'ok', message: `✓ 已重新拉取最新快照并同步 GitHub 运行状态（${nowLabel}）${extra}` };
      }
      if (tabKey === 'issues' || tabKey === 'prs' || tabKey === 'ci') {
        STATE.snap.generated_at = new Date().toISOString();
      }
      if (window.GSBLocalBoard && STATE.snap) {
        window.GSBLocalBoard.setSnapshot(STATE.snap);
      }
      renderAll();
    } catch (err) {
      LIVE_REFRESH[tabKey] = { loading: false, tone: 'err', message: `实时刷新失败：${err.message}` };
      renderTabs();
    }
  }

  function renderTabs() {
    const snap = STATE.snap;
    const render = (id, fn) => { const el = $(`#tab-${id}`); if (el) el.innerHTML = fn(); };
    if (!snap) {
      ['overview', 'issues', 'prs', 'ci', 'tests', 'perf', 'coverage'].forEach((id) => render(id, () => `<div class="skeleton">${STATE.status?.refreshing ? '<span class="spinner"></span>采集中…' : '暂无数据'}</div>`));
      return;
    }
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${STATE.tab}`));
    // One tab's render bug must not blank the others: each tab is isolated and shows its own error.
    const safe = (id, fn) => { try { render(id, fn); } catch (err) { console.error(err); render(id, () => `<div class="banner error"><span class="icon">⛔</span><div><div class="title">该标签页渲染出错</div><div class="mono">${esc(err && err.stack ? err.stack.split('\n').slice(0, 2).join(' | ') : String(err))}</div><div class="hint">其他标签页不受影响；请把这行反馈给维护者。</div></div></div>`); } };
    const keep = lanePositions();
    safe('overview', () => renderOverview(snap));
    safe('issues', () => liveRefreshBar('issues') + renderIssues(snap.sections.issues));
    safe('prs', () => liveRefreshBar('prs') + renderPRs(snap.sections.prs));
    const line = currentLine(snap);
    if (STATE.line !== line.key) {
      STATE.line = line.key;
      try { localStorage.setItem(LINE_KEY, STATE.line); } catch (e) { /* private mode */ }
    }
    safe('ci', () => liveRefreshBar('ci') + lineBar(snap) + renderCI(lineSection(snap, 'ci'), line));
    safe('tests', () => liveRefreshBar('tests') + lineBar(snap) + renderTests(lineSection(snap, 'tests'), line));
    safe('perf', () => liveRefreshBar('perf') + lineBar(snap) + renderPerf(lineSection(snap, 'tests'), line));
    safe('coverage', () => lineBar(snap) + renderCoverage(lineSection(snap, 'tests'), line));
    pinLanes(keep);
    try { if (window.GSBBoard) window.GSBBoard.onSnapshot(snap); } catch (err) { console.error(err); }
    mountBoard();
    drawTrends();
    if (returnFocus.pending && STATE.tab === 'tests') {
      const target = [...document.querySelectorAll('#tab-tests [data-real-case]')]
        .find((item) => item.dataset.realCase === returnFocus.caseName);
      if (target) {
        returnFocus.pending = false;
        requestAnimationFrame(() => {
          target.scrollIntoView({ block: 'center' });
          const url = new URL(location.href);
          url.searchParams.delete('returnLine');
          url.searchParams.delete('returnCase');
          history.replaceState(history.state, '', url);
        });
      }
    }
  }

  function renderAll() { renderShell(); renderTabs(); }

  // ------------------------------------------------------------ data flow
  // Every request has a hard timeout and every code path ends in schedulePoll(), so a hung
  // request, a proxy that drops a response, or a render exception can never freeze the page
  // in the "采集中" state: the worst case is a visible error banner plus a retry a few seconds later.
  const FETCH_TIMEOUT_MS = 20000;
  async function fetchJson(url, opts = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { cache: 'no-store', ...opts, signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }
  async function load() {
    try {
      const doc = await fetchJson('./data/snapshot.json?ts='+Date.now());
      if(!doc.sections || !doc.board)throw new Error('快照格式尚未更新，请稍后刷新');
      STATE.snap=doc;STATE.status={refreshing:false};
      if ((returnFocus.pending || returnFocus.e2ePending) && (doc.lines || []).some((line) => line.key === returnFocus.line)) STATE.line = returnFocus.line;
      window.GSBLocalBoard?.setSnapshot(doc);
      STATE.clientError = null;
      // Run records are optional: a missing index only hides that section.
      STATE.e2e = await fetchJson('./data/e2e/index.json?ts='+Date.now()).catch(() => null);
      STATE.e2eErrors.clear();
    } catch (err) {
      STATE.clientError = err.name === 'AbortError'
        ? `读取静态快照超时（${FETCH_TIMEOUT_MS / 1000} 秒），已保留当前数据`
        : `无法读取快照：${err.message}，已保留当前数据`;
      STATE.status = { ...(STATE.status || {}), refreshing: false };
    }
    try {
      renderAll();
      await loadE2EHistory();
    } catch (err) {
      showRenderError(err);
    }
    schedulePoll();
  }
  function schedulePoll() {
    clearTimeout(STATE.pollTimer);
    const st = STATE.status || {};
    // Quick retry after a client-side failure; 3s while a refresh runs; otherwise 60s to pick up auto refreshes.
    const delay = STATE.clientError ? 5000 : st.refreshing ? 3000 : 60000;
    STATE.pollTimer = setTimeout(load, delay);
  }
  async function refresh() {
    if(STATE.status?.refreshing)return;
    STATE.status={refreshing:true};renderShell();
    await load();
  }
  function showRenderError(err) {
    const banner = $('#global-banner');
    const where = err && err.stack ? esc(err.stack.split('\n').slice(0, 3).join(' | ')) : esc(String(err));
    banner.className = 'banner error';
    banner.innerHTML = `<span class="icon">⛔</span><div><div class="title">页面渲染出错：数据已经拿到，但前端脚本在渲染时抛出异常</div><div class="mono">${where}</div><div class="hint">请把上面这行反馈给维护者；轮询仍在继续，点击「刷新」可重试。</div></div>`;
    console.error(err);
  }
  // ------------------------------------------------------------ events
  $('#tab-tests').addEventListener('change', (ev) => {
    if (ev.target.matches('[data-ue2e-run]')) {
      STATE.uiE2eView.runId = ev.target.value;
      rerenderUiE2e();
      return;
    }
    if (ev.target.matches('[data-ue2e-category]')) {
      STATE.uiE2eView.category = ev.target.value;
      rerenderUiE2e();
      return;
    }
  });
  $('#tab-tests').addEventListener('input', (ev) => {
    const hbQ = ev.target.closest('[data-hb-q]');
    if (hbQ) {
      STATE.hyperbotView.q = hbQ.value;
      const pos = hbQ.selectionStart;
      rerenderHyperbotCompare();
      const el = document.querySelector('[data-hb-q]');
      if (el) { el.focus(); if (pos != null) el.setSelectionRange(pos, pos); }
      return;
    }
    const gateQ = ev.target.closest('[data-e2eg-q]');
    if (gateQ) {
      STATE.e2eGateView.q = gateQ.value;
      renderE2EHistory();
      return;
    }
    const stabsQ = ev.target.closest('[data-stabs-q]');
    if (stabsQ) {
      STATE.summaryView.q = stabsQ.value;
      rerenderSummary();
      return;
    }
    const ueQ = ev.target.closest('[data-ue2e-q]');
    if (ueQ) {
      STATE.uiE2eView.q = ueQ.value;
      rerenderUiE2e();
      return;
    }
    const el = ev.target.closest('[data-e2e-filter]');
    if (!el) return;
    STATE.e2eFilter[el.dataset.e2eFilter] = el.value;
    renderE2EHistory();
  });
  document.addEventListener('click', (ev) => {
    const ueBranchAll = ev.target.closest('[data-ue2e-branch-all]');
    if (ueBranchAll) {
      STATE.uiE2eView.branches = [];
      STATE.uiE2eView.runId = '';
      rerenderUiE2e();
      return;
    }
    const ueBranchToggle = ev.target.closest('[data-ue2e-branch-toggle]');
    if (ueBranchToggle) {
      const branches = STATE.uiE2eView.branches.slice(), target = ueBranchToggle.dataset.ue2eBranchToggle;
      const at = branches.indexOf(target);
      if (at >= 0) branches.splice(at, 1); else branches.push(target);
      STATE.uiE2eView.branches = branches;
      STATE.uiE2eView.runId = '';
      rerenderUiE2e();
      return;
    }
    const hb = ev.target.closest('[data-hb-suite], [data-hb-filter], [data-hb-case], [data-hb-demo]');
    if (hb) {
      const d = hb.dataset;
      if (d.hbSuite != null) { STATE.hyperbotView.suite = d.hbSuite; STATE.hyperbotView.caseRaw = ''; }
      else if (d.hbFilter != null) { STATE.hyperbotView.filter = d.hbFilter; STATE.hyperbotView.caseRaw = ''; }
      else if (d.hbCase != null) STATE.hyperbotView.caseRaw = d.hbCase;
      else if (d.hbDemo != null) STATE.hyperbotView.demo = d.hbDemo === '1';
      rerenderHyperbotCompare();
      return;
    }
    const perf = ev.target.closest('[data-perf-machine], [data-perf-gate], [data-perf-range], [data-perf-day], [data-perf-metric], [data-perf-comp], [data-perf-demo]');
    if (perf) {
      const d = perf.dataset;
      if (d.perfMachine != null) { STATE.perfView.machine = d.perfMachine; STATE.perfView.comp = ''; }
      else if (d.perfGate != null) STATE.perfView.gate = d.perfGate;
      else if (d.perfRange != null) STATE.perfView.range = Number(d.perfRange) === 7 ? 7 : 14;
      else if (d.perfDay != null) STATE.perfView.day = d.perfDay;
      else if (d.perfMetric != null) { STATE.perfView.metric = d.perfMetric; STATE.perfView.comp = ''; }
      else if (d.perfComp != null) STATE.perfView.comp = d.perfComp;
      else if (d.perfDemo != null) STATE.perfView.demo = d.perfDemo === '1';
      rerenderPerf();
      return;
    }
    const liveBtn = ev.target.closest('[data-live-refresh]');
    if (liveBtn) {
      runLiveRefresh(liveBtn.dataset.liveRefresh);
      return;
    }
    const ngw = ev.target.closest('[data-ngw-range], [data-ngw-day], [data-ngw-run], [data-ngw-tile], [data-ngw-metric]');
    if (ngw) {
      const d = ngw.dataset;
      if (d.ngwRange != null) STATE.nightlyView.range = Number(d.ngwRange) === 7 ? 7 : 14;
      else if (d.ngwDay != null) { STATE.nightlyView.day = d.ngwDay; STATE.nightlyView.runId = ''; }
      else if (d.ngwRun != null) STATE.nightlyView.runId = d.ngwRun;
      else if (d.ngwTile != null) STATE.nightlyView.tileId = d.ngwTile;
      else if (d.ngwMetric != null) STATE.nightlyView.metric = d.ngwMetric;
      rerenderNightlyWall();
      return;
    }
    const e2eg = ev.target.closest('[data-e2eg-tier], [data-e2eg-suite], [data-e2eg-status], [data-e2eg-case], [data-e2eg-metric], [data-e2eg-range]');
    if (e2eg) {
      const d = e2eg.dataset;
      if (d.e2egTier != null) { STATE.e2eGateView.tier = d.e2egTier; STATE.e2eGateView.suite = 'ALL'; STATE.e2eGateView.caseRaw = ''; }
      else if (d.e2egSuite != null) { STATE.e2eGateView.suite = d.e2egSuite; STATE.e2eGateView.caseRaw = ''; }
      else if (d.e2egStatus != null) STATE.e2eGateView.status = d.e2egStatus;
      else if (d.e2egCase != null) STATE.e2eGateView.caseRaw = d.e2egCase;
      else if (d.e2egMetric != null) STATE.e2eGateView.metric = d.e2egMetric;
      else if (d.e2egRange != null) STATE.e2eGateView.range = Number(d.e2egRange) === 14 ? 14 : 7;
      renderE2EHistory();
      return;
    }
    const stabs = ev.target.closest('[data-stabs-tab], [data-stabs-case], [data-stabs-metric], [data-stabs-filter]');
    if (stabs) {
      const d = stabs.dataset;
      if (d.stabsTab != null) STATE.summaryView.tab = d.stabsTab;
      else if (d.stabsCase != null) STATE.summaryView.case = d.stabsCase;
      else if (d.stabsMetric != null) STATE.summaryView.metric = d.stabsMetric;
      else if (d.stabsFilter != null) STATE.summaryView.status = d.stabsFilter;
      rerenderSummary();
      return;
    }
    const ueJump = ev.target.closest('[data-ue2e-jump]');
    if (ueJump) {
      document.getElementById(ueJump.dataset.ue2eJump)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const uePickRun = ev.target.closest('[data-ue2e-pick-run]');
    if (uePickRun) {
      STATE.uiE2eView.runId = uePickRun.dataset.ue2ePickRun || '';
      rerenderUiE2e();
      return;
    }
    const ueRange = ev.target.closest('[data-ue2e-range]');
    if (ueRange) {
      STATE.uiE2eView.range = Number(ueRange.dataset.ue2eRange) || 0;
      rerenderUiE2e();
      return;
    }
    const ueFilter = ev.target.closest('[data-ue2e-filter]');
    if (ueFilter) {
      STATE.uiE2eView.filter = ueFilter.dataset.ue2eFilter || 'all';
      rerenderUiE2e();
      return;
    }
    const ueCatPick = ev.target.closest('[data-ue2e-cat-pick]');
    if (ueCatPick) {
      const next = ueCatPick.dataset.ue2eCatPick || '';
      STATE.uiE2eView.category = STATE.uiE2eView.category === next ? '' : next;
      rerenderUiE2e();
      return;
    }
    const category = ev.target.closest('[data-e2e-category]');
    if (category) {
      const open = category.getAttribute('aria-expanded') !== 'true';
      const slice = category.dataset.e2eCategory;
      if (open) STATE.e2eCollapsed.delete(slice); else STATE.e2eCollapsed.add(slice);
      category.setAttribute('aria-expanded', String(open));
      document.getElementById(category.getAttribute('aria-controls')).hidden = !open;
      return;
    }
    const coverageWeekButton = ev.target.closest('[data-coverage-week]');
    if (coverageWeekButton && !coverageWeekButton.disabled) {
      const direction = coverageWeekButton.dataset.coverageWeek;
      if (direction === 'older') STATE.coverageWeekOffset += 1;
      if (direction === 'newer') STATE.coverageWeekOffset = Math.max(0, STATE.coverageWeekOffset - 1);
      if (direction === 'latest') STATE.coverageWeekOffset = 0;
      renderTabs();
      return;
    }
    const th = ev.target.closest('th.sortable[data-table]');
    if (th) {
      const id = th.dataset.table, key = th.dataset.key;
      const cur = STATE.sort[id];
      STATE.sort[id] = cur && cur.key === key ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' };
      renderTabs();
      return;
    }
    const view = ev.target.closest('[data-work-view] button');
    if (view) {
      const tab = view.closest('[data-work-view]').dataset.workView;
      STATE.views[tab] = view.dataset.val;
      try { localStorage.setItem(VIEW_KEY, JSON.stringify(STATE.views)); } catch (e) { /* private mode */ }
      renderTabs();
      return;
    }
    const age = ev.target.closest('[data-age-tab]');
    if (age) {
      const tab = age.dataset.ageTab, prev = STATE.ageFilter[tab];
      const next = 'ageClear' in age.dataset ? null : Number(age.dataset.ageFilter);
      const value = prev === next ? null : next;
      setAgeFilter(tab, value, value ?? prev);
      return;
    }
    const lineButton = ev.target.closest('[data-line]');
    if (lineButton) {
      STATE.line = lineButton.dataset.line;
      // Branch filters and coverage weeks belong to the line that was shown.
      STATE.filters.runBranch = '';
      STATE.coverageWeekOffset = 0;
      // The quality board's run and branch picks belong to the line that was shown.
      STATE.uiE2eView.runId = '';
      STATE.uiE2eView.branches = [];
      try { localStorage.setItem(LINE_KEY, STATE.line); } catch (e) { /* private mode */ }
      renderTabs();
      loadE2EHistory();
      return;
    }
    const covSort = ev.target.closest('[data-cov-sort]');
    if (covSort) {
      STATE.covSort = covSort.dataset.covSort;
      try { localStorage.setItem(COV_SORT_KEY, STATE.covSort); } catch (e) { /* private mode */ }
      renderTabs();
      return;
    }
    const tree = ev.target.closest('[data-cov-expand], [data-cov-collapse]');
    if (tree) {
      const language = tree.dataset.covExpand || tree.dataset.covCollapse, open = !!tree.dataset.covExpand;
      document.querySelectorAll(`.cov-tree[data-language="${language}"] .cov-dir`).forEach((dir) => { dir.open = open; });
      return;
    }
    const act = ev.target.closest('[data-action="refresh"]');
    if (act) { ev.preventDefault(); refresh(); }
  });
  document.addEventListener('input', (ev) => {
    const el = ev.target.closest('[data-filter]');
    if (!el) return;
    STATE.filters[el.dataset.filter] = el.value;
    const focusSel = `[data-filter="${el.dataset.filter}"]`;
    const pos = el.selectionStart;
    renderTabs();
    const again = document.querySelector(focusSel);
    if (again && again.tagName === 'INPUT') { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) { /* select elements */ } }
  });
  $('#refresh-btn').addEventListener('click', refresh);
  // Browsers throttle timers in background tabs; re-sync as soon as the tab is visible again.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { clearTimeout(STATE.pollTimer); load(); } });
  window.addEventListener('hashchange', () => { STATE.tab = activeTab(); renderShell(); mountBoard(); document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${STATE.tab}`)); pinLanes(); drawTrends(); loadE2EHistory(); });
  // Tooltip layer: any element with data-tip.
  const tipEl = $('#tooltip');
  // Beside an element (for keyboard focus); a trend chart anchors it to its crosshair instead.
  function showTip(el) {
    if (!el.dataset.tip) return;
    tipEl.textContent = el.dataset.tip;
    tipEl.classList.remove('hidden');
    const cross = el.closest('svg')?.querySelector('.trend-cross.on'), box = (cross || el).getBoundingClientRect();
    tipEl.style.left = `${Math.max(8, Math.min(box.right + 8, window.innerWidth - tipEl.offsetWidth - 8))}px`;
    tipEl.style.top = `${Math.max(8, Math.min((cross ? box.top : box.bottom) + 6, window.innerHeight - tipEl.offsetHeight - 8))}px`;
  }
  document.addEventListener('mousemove', (ev) => {
    const el = ev.target.closest('[data-tip]');
    if (!el) { tipEl.classList.add('hidden'); return; }
    tipEl.textContent = el.dataset.tip;
    tipEl.classList.remove('hidden');
    const x = Math.min(ev.clientX + 14, window.innerWidth - tipEl.offsetWidth - 8);
    const y = Math.min(ev.clientY + 14, window.innerHeight - tipEl.offsetHeight - 8);
    tipEl.style.left = `${x}px`; tipEl.style.top = `${y}px`;
  });
  // Keyboard focus shows the same details beside the focused mark.
  document.addEventListener('focusin', (ev) => {
    const el = ev.target.closest?.('[data-tip]');
    if (el) showTip(el);
  });
  document.addEventListener('focusout', () => tipEl.classList.add('hidden'));
  document.addEventListener('scroll', (ev) => {
    const el = ev.target;
    if (el.classList?.contains('ci-lanes-scroll')) el.dataset.away = el.scrollLeft + el.clientWidth < el.scrollWidth - 2 ? '1' : '';
  }, true);
  let trendResize = null;
  window.addEventListener('resize', () => { pinLanes(); clearTimeout(trendResize); trendResize = setTimeout(drawTrends, 150); });
  // Trend controls: range presets, custom dates and series toggles redraw only that chart.
  document.addEventListener('click', (ev) => {
    const control = ev.target.closest('[data-trend-kind] button');
    if (!control) return;
    const kind = control.closest('[data-trend-kind]').dataset.trendKind, view = STATE.trend[kind];
    if (control.dataset.trendRange) { const range = control.dataset.trendRange; view.range = range === 'all' ? 'all' : Number(range); }
    if (control.dataset.trendSeries) { const key = control.dataset.trendSeries; if (view.hidden.has(key)) view.hidden.delete(key); else view.hidden.add(key); }
    drawTrend(kind);
    document.querySelector(`[data-trend-kind="${kind}"] [data-trend-${control.dataset.trendRange ? 'range' : 'series'}="${control.dataset.trendRange || control.dataset.trendSeries}"]`)?.focus();
  });
  document.addEventListener('change', (ev) => {
    const input = ev.target.closest('[data-trend-from], [data-trend-to]');
    if (!input || !input.value) return;
    const kind = input.closest('[data-trend-kind]').dataset.trendKind, box = input.closest('[data-trend-kind]');
    Object.assign(STATE.trend[kind], { range: 'custom', from: box.querySelector('[data-trend-from]').value, to: box.querySelector('[data-trend-to]').value });
    drawTrend(kind);
  });
  // SVG sectors are not native buttons: activate them with Enter / Space like the legend buttons.
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const sector = ev.target.closest?.('.age-sector[data-age-tab]');
    if (!sector) return;
    ev.preventDefault();
    sector.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  // Remember expanded coverage directories across the periodic refresh.
  document.addEventListener('toggle', (ev) => {
    const dir = ev.target;
    if (!dir.matches?.('.cov-dir')) return;
    if (dir.open) STATE.covOpen.add(dir.dataset.covPath); else STATE.covOpen.delete(dir.dataset.covPath);
  }, true);

  // Shared helpers for the board module (static/board.js).
  window.GSB = { esc, ago, days, date, n, badge, labelChips, link, codeify, conclusionBadge, tip, empty, kv, CONCLUSION_NAME, refresh, snapshot:()=>STATE.snap, ageBucketOf, AGE_BUCKETS, ageFilter:()=>STATE.ageFilter, setAgeFilter };
  STATE.tab = activeTab();
  load();
})();

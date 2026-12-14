const { test, expect } = require('../.e2e/node_modules/@playwright/test');
const { resolve } = require('node:path');
const shot = name => resolve(__dirname, '../.e2e/' + name + '.png');

test('all existing pages render; only static requests and no promotional copy', async ({ page }) => {
  const requests = [], errors = [];
  page.on('request', r => requests.push(r.url()));
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/github-status-board/');
  // Problems first: the red main CI and overdue PR work lead the overview.
  const health=page.locator('#tab-overview .health');
  await expect(health).toContainText('1 个流水线问题需要处理');
  await expect(health.locator('.attention').first()).toContainText('主干 CI 连续失败 1 次');
  await expect(health).toContainText('1 个 PR 超过 3 天无人评审');
  await expect(page.locator('#tab-overview .tile').filter({hasText:'PR 门禁'})).toContainText('近 30 天成功率');
  await expect(page.locator('#tab-overview .tile').filter({hasText:'PR 门禁'})).toContainText('耗时 18m 44s');
  await expect(page.locator('#tab-overview .tile').filter({hasText:'主干门禁用例'})).toContainText('324');
  await expect(page.locator('#tab-overview .tile').filter({hasText:'整仓行覆盖率'})).toContainText('80.7%');
  await expect(page.locator('#tab-overview .ci-lane-row:not(.ci-axis)')).toHaveCount(5);
  await expect(page.locator('#tab-overview .ci-lane-row[data-lane="pr"] .ci-lane-day')).toHaveCount(14);
  await expect(page.locator('#tab-overview')).toContainText('v1.0');
  await expect(page.locator('#meta')).toContainText('20:00');
  await expect(page.locator('#global-banner')).toContainText('超过 36 小时未更新');
  await expect(page.locator('body')).not.toContainText('把进展与风险放在同一页');
  await page.screenshot({path:shot('overview-desktop'),fullPage:true});
  await expect(page.locator('.topbar #tabs a')).toHaveCount(8);
  await expect(page.locator('.topbar #tabs')).not.toContainText('构建报告');
  await expect(page.locator('.topbar #tabs')).not.toContainText('历史数据');
  await expect(page.locator('body > footer')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('GitHub Pages 静态看板 · GitHub 数据只读');
  await expect(page.locator('#global-banner')).not.toContainText('部分补充信息不可读取');
  const tabsBox=await page.locator('#tabs').boundingBox(), timeBox=await page.locator('#meta').boundingBox();
  expect(timeBox.x).toBeGreaterThan(tabsBox.x+tabsBox.width);
  expect(timeBox.y).toBeLessThan(tabsBox.y+tabsBox.height);
  for (const id of ['issues','prs','ci','tests','perf','coverage','sync']) {
    await page.locator(`[data-tab="${id}"]`).click();
    await expect(page.locator(`#tab-${id}`)).toBeVisible();
    await expect(page.locator(`#tab-${id}`)).not.toContainText('渲染出错');
  }
  expect(errors).toEqual([]);
  expect(requests.every(url => url.startsWith('http://127.0.0.1:18890/github-status-board/'))).toBeTruthy();
  expect(requests.some(url => url.includes('/api/'))).toBeFalsy();
});

test('issue distribution and filters; PR reviews and current commit checks', async ({page})=>{
  await page.goto('/github-status-board/#issues');
  await expect(page.locator('#tab-issues')).toContainText('开启时长');
  await expect(page.locator('#tab-issues')).toContainText('<script>alert(1)</script>');
  expect(await page.locator('#tab-issues script').count()).toBe(0);
  await page.locator('[data-filter="issueQ"]').fill('不存在');
  await expect(page.locator('#tab-issues')).toContainText('0 / 1');
  await page.locator('[data-filter="issueQ"]').fill('超时');
  await expect(page.locator('#tab-issues')).toContainText('1 / 1');
  await page.locator('[data-tab="prs"]').click();
  await expect(page.locator('#tab-prs')).toContainText('需修改');
  await expect(page.locator('#tab-prs')).toContainText('评审负载');
  await page.locator('#tab-prs .work-table summary').click();
  await expect(page.locator('#tab-prs .work-table details')).toContainText('E2E');
});

test('open Issue table defaults to newest updates and resets sorting on reload', async ({page}) => {
  await page.route('**/github-status-board/data/snapshot.json*', async route => {
    const response = await route.fetch(), doc = await response.json();
    const issues = doc.sections.issues.data, original = issues.items[0];
    const item = (number, title, updated_at) => ({...original, number, title, updated_at,
      url: `${doc.repo_url}/issues/${number}`});
    const missing = item(31, '缺失更新时间', undefined);
    // Keep the shared Issue untouched and deliberately return an unsorted list.
    issues.items = [item(30, '空更新时间', null), item(10, '较早更新的 Issue', '2026-09-21T10:00:00Z'),
      original, item(20, '较新更新的 Issue', '2026-09-22T10:00:00Z'), missing];
    issues.open_count = issues.items.length;
    await route.fulfill({response, json: doc});
  });
  await page.goto('/github-status-board/#issues');
  const tab = page.locator('#tab-issues');
  const table = tab.locator('.work-table');
  const numbers = table.locator('tbody tr td:first-child');
  const updateHead = table.locator('th[data-key="updated_at"]');
  const defaultOrder = ['#20', '#10', '#1', '#30', '#31'];
  await expect(numbers).toHaveText(defaultOrder);
  await expect(table.locator('tbody tr').nth(0)).toContainText('较新更新的 Issue');
  await expect(table.locator('tbody tr').nth(1)).toContainText('较早更新的 Issue');
  await expect(updateHead).toHaveText('更新 ▼');
  await expect(tab.getByRole('heading', {name: /^最近更新/})).toHaveCount(0);
  await expect(tab.getByRole('heading', {name: /^最久未动/})).toHaveCount(0);
  await expect(tab.locator('.tiles')).toContainText('陈旧（≥30 天无更新）');
  await expect(tab.getByRole('heading', {name: /^标签分布/})).toBeVisible();
  await expect(tab.getByRole('heading', {name: /^认领负载/})).toBeVisible();
  await expect(tab.getByRole('heading', {name: '里程碑', exact: true})).toBeVisible();
  await table.locator('th[data-key="number"]').click();
  await expect(numbers).toHaveText(['#31', '#30', '#20', '#10', '#1']);
  await expect(updateHead).toHaveText('更新');
  await page.reload();
  await expect(numbers).toHaveText(defaultOrder);
  await expect(updateHead).toHaveText('更新 ▼');
  await page.screenshot({path: shot('issue-list-updated-desktop'), fullPage: true});
  await page.setViewportSize({width: 390, height: 1000});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path: shot('issue-list-updated-narrow'), fullPage: true});
  await page.locator('[data-tab="prs"]').click();
  await expect(page.locator('#tab-prs').getByRole('heading', {name: '最近合并', exact: true})).toBeVisible();
});

// Issue and PR lists switch between the table and the local board.
const showBoard = async (page, tab) => { await page.locator(`[data-work-view="${tab}"] [data-val="board"]`).click(); await expect(page.locator(`#tab-${tab} .work-board .board`)).toBeVisible(); };
test('board grouping, drawer edits and reload retain browser fields', async ({page})=>{
  await page.goto('/github-status-board/#issues');
  await expect(page.locator('#tab-issues .work-table')).toContainText('处理超时问题');
  await showBoard(page, 'issues');
  // Each page shows only its own kind; statistics stay above the list.
  await expect(page.locator('#tab-issues .bcard')).toHaveCount(1);
  await expect(page.locator('#tab-issues')).toContainText('开启时长');
  await page.locator('[data-open="issue:1"]').click();
  await expect(page.locator('#drawer')).toContainText('Reproduction');
  await expect(page.locator('#drawer')).toContainText('<script>alert(2)</script>');
  await expect(page.locator('[data-dfield="priority"]')).toHaveCount(0);
  await expect(page.locator('[data-ghfield="priority"]')).toBeVisible();
  await expect(page.locator('[data-ghfield="due"]')).toBeVisible();
  await expect(page.locator('[data-ghfield="assignees"]')).toBeVisible();
  await expect(page.locator('[data-dfield="iteration"]')).toHaveCount(0);
  await page.locator('[data-dfield="note"]').fill('本地记录');
  await page.locator('[data-dfield="note"]').press('Tab');
  await page.locator('[data-baction="close-drawer"]').click();
  await page.locator('#tab-issues [data-bpref="group"] [data-val="priority"]').click();
  await expect(page.locator('.bcard[data-id="issue:1"]')).toBeVisible();
  await page.locator('[data-tab="prs"]').click();
  await expect(page.locator('#tab-prs .work-table')).toContainText('修复工作流');
  await showBoard(page, 'prs');
  await expect(page.locator('#tab-prs .bcard')).toHaveCount(1);
  await expect(page.locator('#tab-prs .bcard[data-id="pr:3"]')).toBeVisible();
  await page.locator('[data-open="pr:3"]').click();
  await page.locator('[data-dfield="priority"]').selectOption('P1');
  await page.locator('[data-baction="close-drawer"]').click();
  // PR filters and grouping are kept apart from the Issue board.
  await expect(page.locator('#tab-prs [data-bpref="group"] [data-val="status"]')).toHaveClass('on');
  await page.reload();
  await expect(page.locator('#tab-prs .bcard[data-id="pr:3"]')).toContainText('P1');
  await page.locator('[data-tab="issues"]').click();
  await page.locator('[data-open="issue:1"]').click();
  await expect(page.locator('[data-dfield="iteration"]')).toHaveCount(0);
  await expect(page.locator('[data-dfield="note"]')).toHaveValue('本地记录');
  await page.locator('[data-baction="close-drawer"]').click();
  await page.screenshot({path:shot('issue-board'),fullPage:true});
  await page.locator('[data-work-view="issues"] [data-val="table"]').click();
  await expect(page.locator('#tab-issues .work-board')).toHaveCount(0);
  await expect(page.locator('#tab-issues .work-table')).toContainText('处理超时问题');
});

// Open-age pie: bucket counts come from the page's own open items, and clicking a sector
// or legend entry filters only that page's open list. Boundary ages arrive via a patched
// snapshot so the shared fixture keeps its single issue and PR.
const withAgedSnapshot = async (page) => {
  await page.route('**/github-status-board/data/snapshot.json*', async (route) => {
    const res = await route.fetch();
    const doc = await res.json();
    const t = '2026-09-20T12:00:00Z', base = doc.repo_url;
    const mkIssue = (number, age_days) => ({
      number, title: age_days == null ? '样本 无年龄' : `样本 ${age_days}d`, url: `${base}/issues/${number}`,
      state: 'open', author: 'dev', labels: [], assignees: [], milestone: null, comments: 0,
      created_at: t, updated_at: t, closed_at: null, age_days, idle_days: age_days, reactions: 0, body: '',
    });
    const mkPr = (number, age_days) => ({
      number, title: `PR 样本 ${age_days}d`, url: `${base}/pull/${number}`, state: 'open', author: 'dev',
      labels: [], assignees: [], milestone: null, comments: 0, created_at: t, updated_at: t, closed_at: null,
      age_days, idle_days: age_days, draft: false, review_decision: 'NONE', reviews: [], requested_reviewers: [],
      waiting_review: false, mergeable: 'MERGEABLE', ci: { state: 'success', checks: [] }, head: `aged-${number}`, base: 'main',
      linked_issues: [], head_sha: 'b'.repeat(40), body: '',
    });
    const ages = [0, 6.9, 7, 29.9, 30, 89.9, 90, 365, null];
    const issues = doc.sections.issues.data, prs = doc.sections.prs.data;
    ages.forEach((age, i) => issues.items.push(mkIssue(100 + i, age)));
    issues.open_count = issues.items.length;
    prs.items.push(mkPr(50, 45), mkPr(51, 100));
    prs.open_count = prs.items.length;
    prs.recent_merged = [{ number: 99, title: '早前合并的 PR', url: `${base}/pull/99`, author: 'dev', merged_at: t, time_to_merge_h: 5 }];
    const boardItem = (kind, x) => ({
      id: `${kind}:${x.number}`, kind, number: x.number, title: x.title, url: x.url, state: 'open', author: x.author,
      labels: [], assignees: [], milestone: null, comments: 0, created_at: t, updated_at: t, closed_at: null,
      age_days: x.age_days, idle_days: x.age_days, linked: [], draft: false, review_decision: null, ci_state: null, merged: false,
      ...(kind === 'pr' ? { head: x.head, base: x.base } : {}),
    });
    ages.forEach((age, i) => doc.board.items.push(boardItem('issue', mkIssue(100 + i, age))));
    [mkPr(50, 45), mkPr(51, 100)].forEach((p) => doc.board.items.push(boardItem('pr', p)));
    await route.fulfill({ response: res, body: JSON.stringify(doc) });
  });
};

test('open-age pie filters only the open list on its own page', async ({page}) => {
  test.setTimeout(60000);
  await withAgedSnapshot(page);
  const header = tab => page.locator(`#tab-${tab} .open-list-header`);
  const stableClick = async (tab, target, below = false) => {
    await header(tab).evaluate((el, below) => {
      const rect = el.getBoundingClientRect();
      window.scrollTo(0, window.scrollY + (below ? rect.bottom + 20 : rect.top - 120));
    }, below);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(0);
    const height = (await header(tab).boundingBox()).height;
    const list = page.locator(`#tab-${tab} .work-table, #tab-${tab} .work-board`);
    const listTop = await list.evaluate(el => el.getBoundingClientRect().top + window.scrollY);
    // Playwright click would scroll an offscreen sector into view before the handler.
    // Dispatch its click while below the chart to isolate the application's focus/scroll behavior.
    if (below) await target.dispatchEvent('click'); else await target.click();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThanOrEqual(2);
    expect(Math.abs((await header(tab).boundingBox()).height - height)).toBeLessThanOrEqual(2);
    expect(Math.abs(await list.evaluate(el => el.getBoundingClientRect().top + window.scrollY) - listTop)).toBeLessThanOrEqual(2);
  };
  const checkLayout = async (tab, width) => {
    const chart = await page.locator(`#tab-${tab} .age-overview`).boundingBox();
    const controls = await page.locator(`#tab-${tab} .open-list-controls`).boundingBox();
    if (width === 1440) {
      expect(controls.x).toBeGreaterThanOrEqual(chart.x + chart.width);
      expect(Math.abs(controls.y - chart.y)).toBeLessThanOrEqual(2);
    } else {
      expect(controls.y).toBeGreaterThanOrEqual(chart.y + chart.height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  };
  await page.goto('/github-status-board/#issues');
  const pie = page.locator('#tab-issues [data-age-pie="issues"]');
  await expect(pie).toBeVisible();
  const key = (name) => pie.locator('.age-key', {hasText: name});
  const rows = page.locator('#tab-issues .work-table tbody tr');
  // Buckets follow the collector boundaries [0,7) [7,30) [30,90) [90,∞); the item without
  // age_days stays in the list but is not counted in any sector.
  await expect(rows).toHaveCount(10);
  await expect(pie.locator('.age-total')).toHaveText('9');
  await expect(pie.locator('.age-sector')).toHaveCount(4);
  await expect(key('<7d')).toContainText('3');
  await expect(key('<7d')).toContainText('33.3%');
  await expect(key('7-30d')).toContainText('2');
  await expect(key('7-30d')).toContainText('22.2%');
  await expect(key('30-90d')).toContainText('22.2%');
  await expect(key('>90d')).toContainText('22.2%');
  // Legend click filters the open Issue table; summary counts remain unchanged.
  await stableClick('issues', key('7-30d'));
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#tab-issues .list-head')).toContainText('2 / 10');
  await expect(page.locator('#tab-issues .work-table')).toContainText('样本 7d');
  await expect(page.locator('#tab-issues .work-table')).toContainText('样本 29.9d');
  await expect(page.locator('#tab-issues .work-table')).not.toContainText('样本 0d');
  await expect(page.locator('#tab-issues .work-table')).not.toContainText('样本 无年龄');
  await expect(key('7-30d')).toHaveAttribute('aria-pressed', 'true');
  await expect(pie.locator('.age-sector[data-age-filter="1"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#tab-issues .age-filter-slot .chip')).toContainText('开启时长：7-30d');
  await expect(page.locator('#tab-issues').getByRole('heading', {name: /^最近更新/})).toHaveCount(0);
  await expect(page.locator('#tab-issues').getByRole('heading', {name: /^最久未动/})).toHaveCount(0);
  await expect(page.locator('#tab-issues .tiles .tile').filter({hasText: /^开放/})).toContainText('10');
  await page.screenshot({path:shot('issue-age-pie'),fullPage:true});
  // The age bucket intersects with the text search; an empty result keeps the pie.
  await page.locator('[data-filter="issueQ"]').fill('29.9');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('#tab-issues .work-table')).toContainText('样本 29.9d');
  await page.locator('[data-filter="issueQ"]').fill('不存在');
  await expect(rows).toHaveCount(0);
  await expect(page.locator('#tab-issues .work-table')).toContainText('没有符合筛选条件的开放 Issue');
  await expect(pie).toBeVisible();
  await page.locator('[data-filter="issueQ"]').fill('');
  // Clicking the selected legend entry again clears the filter.
  await stableClick('issues', key('7-30d'));
  await expect(rows).toHaveCount(10);
  await expect(page.locator('#tab-issues .age-filter-slot .chip')).toHaveCount(0);
  await expect(key('7-30d')).toHaveAttribute('aria-pressed', 'false');
  // A sector click works too, and the chip clears it.
  await stableClick('issues', pie.locator('.age-sector[data-age-filter="3"]'));
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#tab-issues .work-table')).toContainText('样本 90d');
  await expect(page.locator('#tab-issues .work-table')).toContainText('样本 365d');
  await stableClick('issues', pie.locator('.age-sector[data-age-filter="3"]'), true);
  await expect(rows).toHaveCount(10);
  await stableClick('issues', pie.locator('.age-sector[data-age-filter="3"]'), true);
  await expect(rows).toHaveCount(2);
  await stableClick('issues', page.locator('#tab-issues .age-filter-slot .chip button'));
  await expect(rows).toHaveCount(10);
  // Sectors are keyboard-operable controls.
  await pie.locator('.age-sector[data-age-filter="2"]').focus();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#tab-issues .work-table')).toContainText('样本 30d');
  // The PR page keeps its own pie and selection; zero-count buckets are not clickable.
  await page.locator('[data-tab="prs"]').click();
  const pPie = page.locator('#tab-prs [data-age-pie="prs"]');
  const pRows = page.locator('#tab-prs .work-table tbody tr');
  await expect(pRows).toHaveCount(3);
  await expect(pPie.locator('.age-total')).toHaveText('3');
  await expect(pPie.locator('.age-sector')).toHaveCount(3);
  await expect(pPie.locator('button.age-key')).toHaveCount(3);
  await expect(pPie.locator('span.age-key.zero')).toHaveCount(1);
  await expect(pPie.locator('span.age-key.zero')).toContainText('7-30d');
  await stableClick('prs', pPie.locator('button.age-key', {hasText: '>90d'}));
  await expect(pRows).toHaveCount(1);
  await expect(page.locator('#tab-prs .work-table')).toContainText('PR 样本 100d');
  await expect(page.locator('#tab-prs .age-filter-slot .chip')).toContainText('开启时长：>90d');
  // Recently merged PRs are not touched by the open-list filter.
  await expect(page.locator('#tab-prs')).toContainText('早前合并的 PR');
  // Back on Issues the earlier selection still holds; the PR choice did not follow.
  await page.locator('[data-tab="issues"]').click();
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#tab-issues .work-table')).toContainText('样本 89.9d');
  await expect(key('30-90d')).toHaveAttribute('aria-pressed', 'true');
  await expect(key('>90d')).toHaveAttribute('aria-pressed', 'false');
  // The board view of the same page reads the very same filter.
  await showBoard(page, 'issues');
  await expect(page.locator('#tab-issues .bcard')).toHaveCount(2);
  await expect(page.locator('#tab-issues .age-filter-slot .chip')).toContainText('开启时长：30-90d');
  await stableClick('issues', page.locator('#tab-issues .age-filter-slot .chip button'));
  await expect(page.locator('#tab-issues .bcard')).toHaveCount(10);
  await page.locator('[data-tab="prs"]').click();
  await showBoard(page, 'prs');
  await expect(page.locator('#tab-prs .bcard')).toHaveCount(1);
  await expect(page.locator('#tab-prs .bcard')).toContainText('PR 样本 100d');
  await stableClick('prs', page.locator('#tab-prs .age-filter-slot .chip button'));
  await expect(page.locator('#tab-prs .bcard')).toHaveCount(3);
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height: 1000});
    for (const tab of ['issues', 'prs']) {
      await page.locator(`[data-tab="${tab}"]`).click();
      for (const view of ['table', 'board']) {
        await page.locator(`[data-work-view="${tab}"] [data-val="${view}"]`).click();
        await checkLayout(tab, width);
        for (const colorScheme of ['light', 'dark']) {
          await page.emulateMedia({colorScheme});
          const chart = page.locator(`#tab-${tab} [data-age-pie]`);
          const expected = ['--s2', '--s4', '--s7', '--s3'];
          const colors = await chart.locator('.age-key i').evaluateAll((els, vars) => els.map((el, k) => {
            const probe = document.createElement('i');
            probe.style.backgroundColor = `var(${vars[k]})`; el.append(probe);
            const matches = getComputedStyle(el).backgroundColor === getComputedStyle(probe).backgroundColor;
            probe.remove(); return {matches, color: getComputedStyle(el).backgroundColor};
          }), expected);
          expect(colors.every(c => c.matches)).toBe(true);
          expect(new Set(colors.map(c => c.color)).size).toBe(4);
          const sector = chart.locator('.age-sector[data-age-filter="0"]');
          await stableClick(tab, sector, true);
          await expect(sector).toHaveAttribute('aria-pressed', 'true');
          await expect(sector).not.toHaveAttribute('transform', /translate/);
          await expect(sector).toHaveCSS('stroke', 'rgb(11, 11, 11)');
          await page.evaluate(() => document.activeElement?.blur());
          await page.mouse.move(0, 0);
          await header(tab).evaluate(el => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - document.querySelector('.topbar').getBoundingClientRect().height - 12));
          await header(tab).screenshot({path: shot(`age-layout-${tab}-${view}-${width}-${colorScheme}`)});
          await stableClick(tab, sector, true);
          await expect(sector).toHaveAttribute('aria-pressed', 'false');
          await stableClick(tab, chart.locator('button.age-key').first(), true);
          await stableClick(tab, page.locator(`#tab-${tab} .age-filter-slot button`), true);
          await checkLayout(tab, width);
        }
      }
    }
  }
});

test('drag a card, configure renamed column and WIP, preserve manual status',async({page})=>{
  await page.goto('/github-status-board/#issues');
  await showBoard(page, 'issues');
  // Use the same native drag/drop events as the board; no server mutation occurs.
  const transfer=await page.evaluateHandle(()=>new DataTransfer());
  await page.locator('.bcard[data-id="issue:1"]').dispatchEvent('dragstart',{dataTransfer:transfer});
  await page.locator('.bcol[data-key="进行中"]').dispatchEvent('drop',{dataTransfer:transfer});
  await page.locator('.bcard[data-id="issue:1"]').dispatchEvent('dragend',{dataTransfer:transfer});
  await page.locator('[data-open="issue:1"]').click();
  await expect(page.locator('[data-dfield="status"]')).toHaveValue('进行中');
  await page.locator('[data-baction="close-drawer"]').click();
  await page.locator('[data-baction="settings"]').click();
  const row=page.locator('#status-rows tr').nth(1);
  await row.locator('[name="name"]').fill('处理中');
  await row.locator('[name="limit"]').fill('1');
  await page.locator('[data-baction="add-status"]').click();
  await page.locator('#status-rows tr').last().locator('[name="name"]').fill('临时列');
  await page.locator('#status-rows tr').last().locator('[data-srow="up"]').click();
  await expect(page.locator('#status-rows tr').nth(3).locator('[name="name"]')).toHaveValue('临时列');
  await page.locator('#status-rows tr').nth(3).locator('[data-srow="del"]').click();
  await expect(page.locator('#status-rows tr')).toHaveCount(4);
  await page.locator('#settings-form').getByRole('button',{name:'保存',exact:true}).click();
  await expect(page.locator('#board-settings')).not.toBeVisible();
  await page.getByRole('button',{name:'刷新视图',exact:true}).click();
  await page.locator('[data-open="issue:1"]').click();
  await expect(page.locator('[data-dfield="status"]')).toHaveValue('处理中');
  await page.locator('[data-baction="close-drawer"]').click();
  await page.locator('[data-baction="history"]').click();
  await expect(page.locator('.board-history')).toContainText('手动');
});

test('drawer edits and field import/export stay local',async({page})=>{
  const writes=[];page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url())});
  await page.goto('/github-status-board/#prs');
  await showBoard(page, 'prs');
  await page.locator('[data-open="pr:3"]').click();
  await page.locator('[data-dfield="priority"]').selectOption('P0');
  await page.locator('[data-baction="close-drawer"]').click();
  await expect(page.locator('.bcard[data-id="pr:3"]')).toContainText('P0');
  const download=page.waitForEvent('download');
  await page.locator('#tab-prs [data-local-export]').click();
  expect((await download).suggestedFilename()).toBe('board-fields.json');
  const state=await page.evaluate(()=>JSON.parse(window.GSBLocalBoard.export()));
  state.items['pr:3'].priority='P2';state.items['pr:3'].note='导入的记录';
  await page.locator('#tab-prs [data-local-import]').setInputFiles({name:'fields.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(state))});
  await expect(page.locator('.bcard[data-id="pr:3"]')).toContainText('P2');
  await expect(page.locator('.bcard[data-id="pr:3"]')).toContainText('导入的记录');
  state.repo='example/other';
  await page.locator('#tab-prs [data-local-import]').setInputFiles({name:'wrong.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(state))});
  await expect(page.locator('#board-flash')).toContainText('文件不属于当前仓库');
  expect(writes).toEqual([]);
});

test('CI trends, failed job steps, test distribution and coverage',async({page})=>{
  await page.goto('/github-status-board/#ci');
  await expect(page.locator('#tab-ci')).toContainText('Workflow 健康');
  await expect(page.locator('#tab-ci')).toContainText('Run browser journeys');
  await expect(page.locator('#tab-ci')).toContainText('Coverage');
  const lanes = page.locator('#tab-ci .ci-lanes');
  const lane = (key) => lanes.locator(`.ci-lane-row[data-lane="${key}"]`);
  await expect(lanes.locator('.ci-lane-row:not(.ci-axis)')).toHaveCount(5);
  for (const key of ['pr','main','merge_queue','daily','release']) await expect(lane(key).locator('.ci-lane-day')).toHaveCount(30);
  // One shared day axis: the newest column starts at the same x in every lane.
  const newestX = await Promise.all(['pr','main','merge_queue','daily','release'].map(async (key) => Math.round((await lane(key).locator('.ci-lane-day').last().boundingBox()).x)));
  expect(new Set(newestX).size).toBe(1);
  const today = lane('pr').locator('.ci-lane-day').last().locator('.ci-run');
  await expect(today).toHaveCount(13);
  expect((await today.nth(1).boundingBox()).y).toBeGreaterThan((await today.nth(0).boundingBox()).y);
  await expect(today.first()).toHaveAttribute('aria-label', /00:10（UTC\+8）/);
  await expect(today.first()).toHaveAttribute('href', /\/actions\/runs\/500$/);
  await expect(today.nth(1)).toHaveClass(/failure/);
  await expect(lane('pr').locator('.ci-day-more')).toHaveText('13');
  await today.nth(1).hover();
  await expect(page.locator('#tooltip')).toContainText('CI · pull_request · PR #3');
  // Each finished run says how long it took; each lane gives the median of finished runs.
  await expect(page.locator('#tooltip')).toContainText('失败 · 耗时 11m 57s');
  await expect(lane('pr').locator('.ci-lane-time')).toContainText('中位耗时');
  await expect(page.locator('#tooltip')).toContainText('分支 fix-timeout');
  await expect(lane('main').locator('.ci-run').last()).toHaveAttribute('aria-label', /workflow_dispatch · 手动/);
  await expect(lane('daily').locator('.ci-run')).toHaveCount(8);
  await expect(lane('release').locator('.ci-run')).toHaveCount(0);
  await expect(lane('release')).toContainText('窗口内没有 run');
  await expect(lane('release')).not.toContainText('失败 1');
  await expect(lanes.locator('.ci-lane-head b')).toHaveText(['PR', '主干', '合并队列', 'Daily', '版本']);
  await expect(page.locator('#tab-ci')).not.toContainText(/工作流调用|其他工作流|未知触发/);
  await expect(page.locator('#tab-ci a[href$="/runs/399"], #tab-ci a[href$="/runs/398"], #tab-ci a[href$="/runs/396"]')).toHaveCount(0);
  const queue = lane('merge_queue').locator('.ci-run');
  await expect(queue).toHaveAttribute('href', /\/runs\/397$/);
  await queue.focus();
  await expect(page.locator('#tooltip')).toContainText('CI · merge_group');
  await page.context().route('https://github.com/**/actions/runs/397', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Queue run 397</h1>' }));
  const [openedRun] = await Promise.all([page.waitForEvent('popup'), queue.click()]);
  await expect(openedRun).toHaveURL(/\/actions\/runs\/397$/);
  await expect(openedRun.getByRole('heading')).toHaveText('Queue run 397');
  await openedRun.close();
  await page.mouse.move(0, 0);
  await page.locator('#tab-ci .card:has(.ci-lanes)').screenshot({path:shot('ci-lanes-desktop')});
  // Every finished run prints its time in its cell; a running one has none yet.
  await expect(today.first()).toHaveText('11m');
  await expect(today.nth(4)).toHaveText('');
  await expect(page.locator('#tab-ci [data-lane-time]')).toHaveCount(0);
  await page.setViewportSize({width:390,height:844});
  const scroller = page.locator('#tab-ci .ci-lanes-scroll');
  // The day axis scrolls inside the card and opens on the newest day.
  await expect.poll(() => scroller.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollLeft + el.clientWidth >= el.scrollWidth - 2)).toBeTruthy();
  await expect(lanes.locator('.ci-lane-head b')).toHaveText(['PR', '主干', '合并队列', 'Daily', '版本']);
  await expect(lanes).not.toContainText(/工作流调用|其他工作流|未知触发/);
  const heads = await Promise.all(['pr','main','merge_queue','daily','release'].map(async (key) => (await lane(key).locator('.ci-lane-head').boundingBox())));
  for (const [i, box] of heads.entries()) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    if (i) expect(box.y).toBeGreaterThan(heads[i - 1].y + 20);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.locator('#tab-ci .card:has(.ci-lanes)').screenshot({path:shot('ci-lanes-narrow')});
  // At 390 px the printed time still fits its cell.
  expect(await today.first().evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  await page.setViewportSize({width:1440,height:1000});
  await page.locator('[data-tab="tests"]').click();
  await expect(page.locator('#tab-tests')).toContainText('Nightly 门禁全景看板');
  await expect(page.locator('#tab-tests')).not.toContainText('200.0%');
  await expect(page.locator('#tab-tests')).not.toContainText('undefined');
  await page.screenshot({path:shot('tests-desktop'),fullPage:true});
  await page.locator('[data-tab="coverage"]').click();
  await expect(page.locator('#tab-coverage')).toContainText('整仓行覆盖率');
  await expect(page.locator('#tab-coverage .tiles').first().locator('.tile')).toHaveCount(3);
  await expect(page.locator('#tab-coverage .tiles').first()).not.toContainText('Node.js 函数覆盖率');
  await expect(page.locator('#tab-coverage')).toContainText('80.7%');
  await expect(page.locator('#tab-coverage')).toContainText('Node.js');
  await expect(page.locator('#tab-coverage')).toContainText('83.0%');
  await expect(page.locator('#tab-coverage')).toContainText('Python');
  await expect(page.locator('#tab-coverage')).toContainText('65.4%');
  await expect(page.locator('#tab-coverage')).not.toContainText('口径');
  await expect(page.locator('#tab-coverage')).toContainText('目标为 main 的 PR 的 UT/ST 门禁实测范围');
  await expect(page.locator('#tab-coverage')).toContainText('门禁实测行覆盖率');
  const nodePrCoverage = page.locator('th[data-table="cov-prs-node"]').locator('xpath=ancestor::table');
  await expect(nodePrCoverage).toContainText('来源分支');
  await expect(nodePrCoverage).toContainText('目标分支');
  await expect(nodePrCoverage.getByRole('row').filter({ hasText: '#3' })).toContainText('fix-timeout');
  await expect(nodePrCoverage.getByRole('row').filter({ hasText: '#3' })).toContainText('releases/v0.3.0.beta');
  await expect(page.locator('#tab-coverage .coverage-trend')).toHaveCount(2);
  await expect(page.locator('#tab-coverage .coverage-trend').first().locator('.coverage-dot')).toHaveCount(5);
  await expect(page.locator('#tab-coverage .coverage-trend').first().locator('.coverage-x-label')).toHaveCount(7);
  await expect(page.locator('#tab-coverage .coverage-trend').first().locator('.coverage-y-label')).toHaveCount(5);
  await expect(page.locator('#tab-coverage .coverage-trend').first()).toContainText('9/17');
  await expect(page.locator('#tab-coverage .coverage-week-toolbar')).toContainText('最新 · 9/15–9/21');
  await expect(page.locator('#tab-coverage .coverage-trend').first()).not.toContainText('2026');
  await page.locator('#tab-coverage .coverage-trend').first().locator('.coverage-hit').last().hover();
  await expect(page.locator('#tooltip')).toContainText('83.0%');
  await expect(page.locator('#tooltip')).toContainText('nightly');
  await page.locator('[data-coverage-week="older"]').click();
  await expect(page.locator('#tab-coverage .coverage-trend').first().locator('.coverage-dot')).toHaveCount(4);
  await expect(page.locator('#tab-coverage .coverage-week-toolbar')).toContainText('9/14–9/20');
  await page.locator('[data-coverage-week="older"]').click();
  await expect(page.locator('#tab-coverage .coverage-trend').first().locator('.coverage-dot')).toHaveCount(2);
  await expect(page.locator('#tab-coverage .coverage-week-toolbar')).toContainText('9/7–9/13');
  await page.locator('[data-coverage-week="latest"]').click();
  await expect(page.locator('#tab-coverage .coverage-week-toolbar')).toContainText('最新 · 9/15–9/21');
  const tree=page.locator('#tab-coverage .cov-tree[data-language="node"]');
  await expect(tree.locator('.cov-dir').first()).toContainText('packages/core/src/');
  await expect(tree.locator('.cov-dir').first()).toContainText('62.3%');
  await page.locator('[data-cov-expand="node"]').click();
  await expect(tree.locator('.cov-file', {hasText:'strings.ts'})).toContainText('90.0%');
  await expect(tree.locator('.cov-dir[data-cov-path="node:packages/core/src/util"] > summary')).toContainText('11 / 20 · 2 个文件');
  await page.locator('[data-cov-collapse="node"]').click();
  await expect(tree.locator('.cov-file', {hasText:'strings.ts'})).toBeHidden();
  await page.locator('[data-filter="coverageQ"]').first().fill('numbers');
  await expect(tree.locator('.cov-file')).toHaveCount(1);
  await expect(tree.locator('.cov-file')).toContainText('20.0%');
  await page.locator('[data-filter="coverageQ"]').first().fill('');
  // The tree replaced the per-group table and carries one source line for the latest data.
  await expect(page.locator('th[data-table^="cov-groups"]')).toHaveCount(0);
  await expect(page.locator('#tab-coverage')).not.toContainText('路径覆盖率');
  await expect(page.locator('#tab-coverage .section-head', {hasText:'Node.js 目录覆盖率'})).toContainText('4 个文件，逐层展开到文件 · 最新数据：');
  await expect(page.locator('#tab-coverage .section-head', {hasText:'Node.js 目录覆盖率'})).toContainText('提交 aaaaaaaaaa');
  // Lowest line coverage first, remembered across a reload.
  const pyFiles=page.locator('#tab-coverage .cov-tree[data-language="python"] .cov-file .cov-name');
  await page.locator('[data-cov-expand="python"]').click();
  await expect(pyFiles).toHaveText(['auth.py','candidates.py']);
  await page.locator('[data-cov-sort="lines"]').first().click();
  await expect(page.locator('[data-cov-sort="lines"]').first()).toHaveClass(/on/);
  await page.locator('[data-cov-expand="python"]').click();
  await expect(pyFiles).toHaveText(['candidates.py','auth.py']);
  await page.reload();
  await expect(page.locator('[data-cov-sort="lines"]').first()).toHaveClass(/on/);
  await page.locator('[data-cov-sort="name"]').first().click();
  await page.screenshot({path:shot('coverage-desktop'),fullPage:true});

});

test('Nightly panoramic wall shows 7/14-day timeline, tile sparkbars, and inspector metrics', async ({ page }) => {
  await page.goto('/github-status-board/#tests');
  const wall = page.locator('#legacy-real-e2e .ngw-board');
  await expect(wall).toBeVisible();
  await expect(wall.locator('.ngw-group')).toHaveCount(4);
  await expect(wall.locator('.ngw-tile[data-ngw-tile^="case:"]')).toHaveCount(9);

  // Switch between 7-day and 14-day windows.
  await wall.locator('[data-ngw-range="7"]').click();
  await expect(wall.locator('.ngw-day')).toHaveCount(7);
  await wall.locator('[data-ngw-range="14"]').click();
  // Include the CI-only Nightly day even though it published no E2E report.
  await expect(wall.locator('.ngw-day')).toHaveCount(13);
  const selectedDay = await wall.locator('.ngw-day.on').getAttribute('data-ngw-day');
  await wall.locator('[data-ngw-day="2026-09-13"]').first().click();
  await expect(wall).toContainText('尚未读取到 E2E 用例数据');
  await expect(wall).toContainText('严格通过率：—');
  await expect(wall.locator('.ngw-cal-left')).toContainText('#412');
  await wall.locator(`.ngw-day[data-ngw-day="${selectedDay}"]`).click();


  // Inspect DRB-59 (failed on latest day) and switch single-metric trend tabs.
  await wall.locator('[data-ngw-tile="case:DRB-59"]').click();
  const insp = wall.locator('.ngw-inspector');
  await expect(insp).toContainText('DRB-59');
  await expect(insp).toContainText('交付失败');
  await expect(insp.locator('.ngw-hist-item')).toHaveCount(12);
  await expect(insp.locator('.e2eg-metric-btn')).toHaveText(['RACE', 'Citation accuracy', 'Verification coverage', '运行耗时']);
  await insp.locator('.e2eg-metric-btn', { hasText: 'Citation accuracy' }).click();
  await expect(insp.locator('.e2eg-metric-btn.on')).toHaveText('Citation accuracy');
  await expect(insp.locator('.score-chart')).toHaveCount(1);

  // Inspect PUCT-COMPRESS missing score cross and dashed bridge.
  await wall.locator('[data-ngw-tile="case:PUCT-COMPRESS"]').click();
  await expect(insp.locator('.e2eg-metric-btn')).toHaveCount(3);
  await insp.locator('.e2eg-metric-btn').nth(1).click();
  await expect(insp.locator('.score-chart .score-x')).toHaveCount(1);
  await expect(insp.locator('.score-chart .score-line.gap')).toHaveCount(1);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();
});

test('Nightly panoramic wall keeps history when latest report falls outside current run window', async ({ page }) => {
  await page.route('**/data/snapshot.json*', async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    const tests = snapshot.sections.tests.data;
    tests.score_report = null;
    tests.executed = tests.executed.filter((entry) => !entry.artifact.startsWith('real-e2e-results'));
    await route.fulfill({ response, json: snapshot });
  });
  await page.goto('/github-status-board/#tests');
  const wall = page.locator('#legacy-real-e2e .ngw-board');
  await expect(wall.locator('.ngw-tile[data-ngw-tile^="case:"]')).toHaveCount(9);
  await wall.locator('[data-ngw-tile="case:DRB-59"]').click();
  await wall.locator('.ngw-inspector a', { hasText: '打开旅程报告' }).click();
  await expect(page).toHaveURL(/real-e2e\.html\?line=main&case=DRB-59$/);
  await expect(page.locator('.history-table .real-history-row')).toHaveCount(12);
});

test('Real E2E case names open branch-specific run details from Nightly inspector', async ({ page }) => {
  await page.goto('/github-status-board/#tests');
  const wall = page.locator('#legacy-real-e2e .ngw-board');
  await wall.locator('[data-ngw-tile="case:DRB-59"]').click();
  await wall.locator('.ngw-inspector a', { hasText: '打开旅程报告' }).click();
  await expect(page).toHaveURL(/real-e2e\.html\?line=main&case=DRB-59$/);
  await expect(page.getByRole('heading', { name: '旅程报告 · DRB-59', exact: true })).toBeVisible();
  await expect(page.locator('.history-table .real-history-row')).toHaveCount(12);
  await expect(page.locator('.history-table .badge.failed')).toHaveCount(1);
  await expect(page.locator('.metric-table thead')).toContainText('最新');
  await expect(page.locator('.metric-table thead')).toContainText('平均（实测）');
  await expect(page.locator('.metric-table tbody tr').first()).toContainText('沿用上次实测');
  await expect(page.locator('.real-run-card')).toHaveCount(0);
  for (const heading of ['场景目标', '前置条件', '步骤总览', '运行元数据']) {
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
  await expect(page.getByText('Research DRB-59 and evaluate both delivery and report quality.')).toBeVisible();
  await expect(page.getByText('isolated Swarm stack', { exact: true })).toBeVisible();
  await expect(page.getByText('本次报告没有记录独立的用户步骤。')).toBeVisible();
  await expect(page.locator('.report-meta').last()).toContainText('E2E_API_TOKEN（仅变量名）');
  await page.getByRole('link', { name: '← 返回 E2E 看板' }).click();
  await expect(page.locator('#tab-tests')).toBeVisible();
  await expect(page.locator('#tab-tests .line-switch [data-line="main"]')).toHaveClass(/on/);
});

const wakeTitle = '后台执行完成后显示运行时提示而不是伪装成用户消息，并且保留项目保存结果和完整的任务执行记录供后续查看';
const wakeCase = page => page.locator('[data-e2e-slice="mocked-standard"] .e2e-case')
  .filter({ has: page.getByRole('heading', { name: wakeTitle, exact: true }) })
  .filter({ has: page.locator('.e2e-case-file code', { hasText: /^journey-first-run\.spec\.ts$/ }) });

// Check actual point geometry: hiding overflow must not masquerade as fitting the axis.
async function expectTimelineFits(page, timeline) {
  expect(await timeline.evaluate(el => {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el);
    return el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight
      && !['scroll','auto'].includes(style.overflowX) && !['scroll','auto'].includes(style.overflowY)
      && [...el.querySelectorAll('.e2e-point')].every(point => {
        const p = point.getBoundingClientRect();
        return p.width > 0 && p.height > 0 && p.left >= box.left && p.right <= box.right
          && p.top >= box.top && p.bottom <= box.bottom;
      });
  })).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
}

test('E2E page keeps quality charts while excluding PR and merge-queue runs', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/github-status-board/#tests');
  await expect(page.locator('#ui-e2e')).toBeVisible();
  await expect(page.locator('#ui-e2e')).not.toContainText('gh-readonly-queue/');
  await expect(page.locator('#e2e-records')).not.toContainText('L3 · Merge');
  await expect(page.locator('#e2e-records')).not.toContainText('desktop-evidence-desktop-runs-mocked');
  await expect(page.locator('#legacy-real-e2e .ngw-board')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Performance tab renders 6-metric cards, 7/14-day calendar, and same-machine trend chart', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/github-status-board/#perf');
  const tab = page.locator('#tab-perf');
  await expect(tab).toBeVisible();
  await expect(tab.locator('.perf-cards .e2eg-card')).toHaveCount(6);
  await expect(tab.locator('.ngw-day')).toHaveCount(14);
  await tab.locator('[data-perf-range="7"]').click();
  await expect(tab.locator('.ngw-day')).toHaveCount(7);
  await tab.locator('[data-perf-metric="chat"]').click();
  await expect(tab.locator('.e2eg-drawer .perf-chart')).toHaveCount(1);
  await tab.locator('[data-perf-machine="win-x64"]').click();
  await expect(tab.locator('.e2eg-drawer')).toContainText('win-x64');
  expect(errors).toEqual([]);
});

test('CI, tests and coverage switch between main, legacy and release without mixing', async ({ page }) => {
  await page.goto('/github-status-board/#ci');
  const ci = page.locator('#tab-ci'), rows = ci.locator('.ci-lanes .ci-lane-row:not(.ci-axis)');
  const switchOf = (tab) => page.locator(`#tab-${tab} .line-switch`);
  await expect(switchOf('ci').locator('button')).toHaveText(['main', 'legacy', 'releases/v0.3.0.beta']);
  await expect(switchOf('ci').locator('button.on')).toHaveText('main');
  await expect(rows).toHaveCount(5);
  await expect(ci.locator('.ci-lanes')).not.toContainText('legacy');
  await expect(ci.locator('.ci-lanes .ci-run[href$="/runs/602"]')).toHaveCount(0);
  await switchOf('ci').getByRole('button', { name: 'legacy' }).click();
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1).locator('.ci-lane-head b')).toHaveText('legacy');
  await expect(rows.nth(1).locator('.ci-run')).toHaveAttribute('href', /\/runs\/610$/);
  await expect(rows.filter({has: page.locator('[href$="/runs/611"]')})).toHaveAttribute('data-lane', 'daily');
  await expect(ci.locator('.ci-lanes .ci-run[href$="/runs/602"]')).toHaveCount(0);
  await page.locator('[data-tab="tests"]').click();
  await expect(switchOf('tests').locator('button.on')).toHaveText('legacy');
  await expect(page.locator('#tab-tests')).not.toContainText('323 个用例');
  await page.locator('[data-tab="ci"]').click();
  await switchOf('ci').getByRole('button', { name: 'releases/v0.3.0.beta' }).click();
  // Nightly stays in Daily; hidden categories have no rows or fallback run links.
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1).locator('.ci-lane-head b')).toHaveText('releases/v0.3.0.beta');
  await expect(rows.nth(1).locator('.ci-lane-head')).toContainText('CI · releases/v0.3.0.beta push / 手动');
  await expect(rows.first().locator('.ci-run')).toHaveCount(2);
  await expect(rows.nth(1).locator('.ci-run.failure')).toHaveAttribute('href', /\/runs\/602$/);
  await expect(ci.locator('.ci-lanes .ci-run[href$="/runs/500"]')).toHaveCount(0);
  await expect(ci.locator('.tile').first()).toContainText('releases/v0.3.0.beta 分支成功率');
  await expect(ci).toContainText('Run unit tests');
  const nightly = ci.locator('[data-lane="daily"] .ci-run');
  await expect(nightly).toHaveAttribute('href', /\/runs\/37845266203$/);
  await expect(nightly).toHaveAttribute('target', '_blank');
  await nightly.focus();
  await expect(page.locator('#tooltip')).toContainText('Nightly · workflow_dispatch · 手动');
  await expect(rows.locator('.ci-lane-head b')).toHaveText(['PR', 'releases/v0.3.0.beta', '合并队列', 'Daily', '版本']);
  await expect(ci.locator('[data-lane="merge_queue"]')).toContainText('窗口内没有 run');
  await expect(ci.locator('[data-lane="merge_queue"]')).not.toContainText('失败 1');
  await expect(ci).not.toContainText(/工作流调用|其他工作流|未知触发/);
  await expect(ci.locator('a[href$="/runs/603"], a[href$="/runs/604"]')).toHaveCount(0);
  const recent = ci.locator('th[data-table="ci-runs"]').first().locator('xpath=ancestor::table').locator('tbody tr');
  await expect(recent).toHaveCount(4);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: shot('line-ci-release-desktop') });
  // The choice holds on the test and coverage pages and across a reload.
  await page.locator('[data-tab="tests"]').click();
  const tests = page.locator('#tab-tests');
  await expect(switchOf('tests').locator('button.on')).toHaveText('releases/v0.3.0.beta');
  await expect(tests.locator('#e2e-records .e2eg-board')).toBeVisible();
  await page.locator('[data-tab="coverage"]').click();
  // This line's summaries have no per-file totals: the tree stops at its own groups.
  const swarmCov = page.locator('#tab-coverage');
  await expect(swarmCov.locator('.section-head', { hasText: 'Node.js 目录覆盖率' })).toContainText('2 个覆盖率分组；源仓摘要暂无逐文件数据');
  await expect(swarmCov.locator('.section-head', { hasText: 'Node.js 目录覆盖率' })).toContainText('提交 cccccccccc');
  await page.locator('[data-cov-expand="node"]').click();
  const groupRows = swarmCov.locator('.cov-tree[data-language="node"] .cov-group');
  await expect(groupRows).toHaveCount(2);
  await expect(groupRows.filter({ hasText: 'web/' })).toContainText('12 个文件');
  await expect(groupRows.filter({ hasText: 'web/' })).toContainText('50.0%');
  await expect(swarmCov.locator('.cov-file:not(.cov-group)')).toHaveCount(0);
  await page.mouse.move(0, 0);
  await swarmCov.locator('.card:has(.cov-tree[data-language="node"])').screenshot({ path: shot('coverage-groups-release-desktop') });
  await page.reload();
  await expect(switchOf('coverage').locator('button.on')).toHaveText('releases/v0.3.0.beta');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.locator('[data-tab="ci"]').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.locator('#tab-ci .line-bar').screenshot({ path: shot('line-switch-narrow') });
  // The full branch name fits the narrow lane header instead of being clipped.
  const branchHead = rows.nth(1).locator('.ci-lane-head b');
  await expect(branchHead).toHaveText('releases/v0.3.0.beta');
  expect(await branchHead.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= el.closest('.ci-lane-head').getBoundingClientRect().right + 1)).toBeTruthy();
  await page.locator('#tab-ci .card:has(.ci-lanes)').screenshot({ path: shot('line-ci-release-narrow') });
  await switchOf('ci').getByRole('button', { name: 'main' }).click();
  await expect(rows).toHaveCount(5);
  await page.locator('[data-tab="tests"]').click();
  await expect(switchOf('tests').locator('button.on')).toHaveText('main');
  await expect(page.locator('#tab-tests')).toContainText('Nightly 门禁全景看板');
  // The overview stays on main and still surfaces the failing release run.
  await page.locator('[data-tab="overview"]').click();
  await expect(page.locator('#tab-overview .health')).toContainText('releases/v0.3.0.beta 分支最近一次运行失败');
  await expect(page.locator('#tab-overview .ci-lane-row:not(.ci-axis)')).toHaveCount(5);
});

test('E2E navigation replaces tests and removed tabs have no dangling links', async ({ page }) => {
  await page.goto('/github-status-board/');
  const tabs = page.getByRole('navigation', { name: '看板页面' });
  await expect(tabs.getByRole('link')).toHaveText(['总览', 'Issue', 'PR', 'CI', 'E2E', '性能', 'Coverage', /^GitCode 同步\d*$/]);
  await expect(page.locator('#tab-releases, #tab-ops')).toHaveCount(0);
  await expect(page.locator('a[href="#releases"], a[href="#ops"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '在 GitHub 查看全部版本 ↗' })).toHaveAttribute('href', /github\.com\/.+\/releases$/);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await tabs.getByRole('link', { name: 'E2E', exact: true }).click();
    await expect(page.locator('#tab-tests')).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'E2E', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#tab-tests')).toContainText('Nightly 门禁全景看板');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();
    await page.screenshot({ path: shot(`e2e-tabs-${width}`) });
  }
  // Existing report return links keep #tests; old removed tabs recover to the overview.
  for (const hash of ['releases', 'ops', 'unknown']) {
    await page.goto(`/github-status-board/#${hash}`);
    await expect(page.locator('#tab-overview')).toBeVisible();
    await expect(page).toHaveURL(/#overview$/);
  }
  // Exercise hashchange too, without loading a fresh document.
  await tabs.getByRole('link', { name: 'CI', exact: true }).click();
  await page.evaluate(() => { location.hash = 'ops'; });
  await expect(page.locator('#tab-overview')).toBeVisible();
  await expect(page).toHaveURL(/#overview$/);
});

test('unavailable data is not zero or a passing build',async({page})=>{
  await page.goto('/empty/');
  const health=page.locator('#tab-overview .health');
  await expect(health).toContainText('CI 数据暂不可读取，状态未知');
  await expect(health).not.toContainText('正常');
  await expect(page.locator('#tab-overview .tile').filter({hasText:'主干门禁用例'}).locator('.value')).toHaveText('—');
  await expect(page.locator('#global-banner')).toContainText('结果未知');
  await expect(page.locator('#tabs [data-tab="releases"]')).toHaveCount(0);
});

test('Issue and PR tabs chart daily flow with an adjustable range and series switches', async ({ page }) => {
  await page.goto('/github-status-board/#issues');
  const card = page.locator('[data-trend-card="issues"]');
  const charts = card.locator('.trend-chart');
  // The last month by default: daily counts and the open count are two charts on one time axis.
  await expect(card.locator('[data-trend-range="30"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('[data-trend-from]')).toHaveValue('2026-08-22');
  await expect(card.locator('[data-trend-to]')).toHaveValue('2026-09-20');
  await expect(charts.locator('figcaption')).toHaveText(['每日数量', '存量（当天结束时仍开放）']);
  await expect(charts.first().locator('.trend-line')).toHaveCount(2);
  await expect(charts.last().locator('.trend-line')).toHaveCount(1);
  expect(await card.locator('.trend-tick').evaluateAll((ticks) => ticks.filter((t) => t.getAttribute('text-anchor') === 'end').every((t) => /^\d[\d,]*$/.test(t.textContent)))).toBeTruthy();
  await expect(card.locator('.trend-note')).toContainText('按 UTC 日期统计');
  await expect(card.locator('.trend-note')).not.toContainText('回填');
  await card.locator('.trend-table summary').click();
  await expect(card.locator('.trend-table summary')).toHaveText('按日数据（30 天）');
  await expect(card.locator('.trend-table tbody tr')).toHaveCount(30);
  await expect(card.locator('.trend-table tbody tr').first().locator('td')).toHaveText(['2026-09-20', '0', '1', '95']);

  // Hovering picks the nearest day in both charts; arrow keys step through days.
  const hit = charts.first().locator('[data-trend-hit]');
  const box = await hit.boundingBox();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
  await expect(page.locator('#tooltip')).toHaveText('2026-09-20（UTC）\n0  新增\n1  关闭\n95  存量');
  await expect(card.locator('.trend-cross.on')).toHaveCount(2);
  await expect(card.locator('.trend-focus.on')).toHaveCount(3);
  await page.mouse.move(0, 0);
  await expect(card.locator('.trend-cross.on')).toHaveCount(0);
  await hit.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#tooltip')).toContainText('2026-09-19（UTC）');
  await page.keyboard.press('Home');
  await expect(page.locator('#tooltip')).toContainText('2026-08-22（UTC）');

  // Presets, the whole history and a custom range.
  await card.locator('[data-trend-range="7"]').click();
  await expect(card.locator('[data-trend-from]')).toHaveValue('2026-09-14');
  await expect(card.locator('.trend-table summary')).toHaveText('按日数据（7 天）');
  await card.locator('[data-trend-range="all"]').click();
  await expect(card.locator('[data-trend-from]')).toHaveValue('2026-05-24');
  await expect(card.locator('.trend-table summary')).toHaveText('按日数据（120 天）');
  await card.locator('[data-trend-from]').fill('2026-09-01');
  await card.locator('[data-trend-to]').fill('2026-09-10');
  await expect(card.locator('.trend-table summary')).toHaveText('按日数据（10 天）');
  await expect(card.locator('.seg button[aria-pressed="true"]')).toHaveCount(0);
  // The chosen range survives a data refresh.
  await page.locator('#refresh-btn').click();
  await expect(page.locator('#refresh-btn')).toBeEnabled();
  await expect(card.locator('[data-trend-from]')).toHaveValue('2026-09-01');

  // Each series can be switched off and on; with none left the charts say how to bring them back.
  await card.getByRole('button', { name: '存量' }).click();
  await expect(card.getByRole('button', { name: '存量' })).toHaveAttribute('aria-pressed', 'false');
  await expect(charts).toHaveCount(1);
  await card.getByRole('button', { name: '新增' }).click();
  await card.getByRole('button', { name: '关闭' }).click();
  await expect(card.locator('.trend-none')).toContainText('所有数据都已关闭显示');
  for (const name of ['新增', '关闭', '存量']) await card.getByRole('button', { name }).click();
  await expect(charts).toHaveCount(2);

  // PRs separate merges from PRs closed without merging, and say when history is still filling in.
  await page.goto('/github-status-board/#prs');
  const prs = page.locator('[data-trend-card="prs"]');
  await expect(prs.locator('.trend-toggle')).toHaveText(['新增', '合入', '关闭未合入', '存量']);
  await expect(prs.locator('.trend-chart').first().locator('.trend-line')).toHaveCount(3);
  await expect(prs.locator('.trend-note')).toContainText('历史仍在回填');
  await page.mouse.move(0, 0);
  await prs.screenshot({ path: shot('pr-trend-desktop') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(prs.locator('.trend-chart')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(await prs.evaluate((el) => [...el.querySelectorAll('.trend-svg')].every((svg) => svg.getBoundingClientRect().right <= el.getBoundingClientRect().right))).toBeTruthy();
  await prs.screenshot({ path: shot('pr-trend-narrow') });
});

test('mobile layout and failed refresh preserve snapshot',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/github-status-board/');
  await expect(page.locator('#tab-overview .health')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.screenshot({path:shot('overview-mobile'),fullPage:true});
  await page.route('**/data/snapshot.json*',r=>r.fulfill({status:503,body:'unavailable'}));
  await page.getByRole('button',{name:'刷新视图',exact:true}).click();
  await expect(page.locator('#global-banner')).toContainText('无法读取快照');
  await expect(page.locator('#tab-overview .health')).toContainText('流水线问题');
});

test('board columns scroll independently inside the Issue page',async({page})=>{
  await page.setViewportSize({width:1280,height:720});
  await page.route('**/data/snapshot.json*',async route=>{
    const response=await route.fetch(), doc=await response.json();
    const item=doc.board.items.find(i=>i.kind==='issue');
    doc.board.items=Array.from({length:60},(_,i)=>({...item,id:'issue:'+(100+i),number:100+i,title:'待处理工作项 '+i,linked:[]}));
    await route.fulfill({response,json:doc});
  });
  await page.goto('/github-status-board/#issues');
  await showBoard(page, 'issues');
  const column=page.locator('.bcol[data-key="待处理"] .bcol-body');
  await expect(column.locator('.bcard')).toHaveCount(60);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await expect.poll(()=>column.evaluate(el=>el.scrollHeight>el.clientHeight)).toBeTruthy();
  await column.hover();await page.mouse.wheel(0,700);
  await expect.poll(()=>column.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  const scroll=await column.evaluate(el=>el.scrollTop);
  await page.getByRole('button',{name:'刷新视图',exact:true}).click();
  await expect.poll(()=>column.evaluate(el=>el.scrollTop)).toBe(scroll);
  await page.setViewportSize({width:390,height:640});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  const group=page.locator('#tab-issues [data-bpref="group"]');
  expect(await group.locator('button').evaluateAll(buttons=>buttons.every(b=>b.clientHeight<40))).toBeTruthy();
  await group.locator('[data-val="author"]').click();
  await expect(group.locator('[data-val="author"]')).toHaveClass('on');
});

test('production and test sites show their source and isolate browser fields', async ({page}) => {
  let repo='openJiuwen-ai/sciencediscovery', label='正式';
  await page.route('**/data/snapshot.json*', async route => {
    const response=await route.fetch(), snapshot=await response.json();
    snapshot.repo=repo; snapshot.repo_url='https://github.com/'+repo;
    snapshot.deployment={label};
    await route.fulfill({response,json:snapshot});
  });
  async function note(value) {
    await page.locator('[data-open="issue:1"]').click();
    if(value!==undefined) {
      await page.locator('[data-dfield="note"]').fill(value);
      await page.locator('[data-dfield="note"]').press('Tab');
    }
  }
  await page.goto('/github-status-board/#issues');
  await showBoard(page, 'issues');
  await expect(page.locator('.brand-title')).toHaveText('正式 · GitHub 状态看板');
  await note('正式项目备注');
  await page.locator('[data-baction="close-drawer"]').click();
  repo='ScienceDiscovery/sciencediscovery'; label='测试';
  await page.reload();
  await expect(page.locator('.brand-title')).toHaveText('测试 · GitHub 状态看板');
  await expect(page.locator('#repo-link')).toHaveText(repo);
  await note();
  await expect(page.locator('[data-dfield="note"]')).toHaveValue('');
  await page.locator('[data-baction="close-drawer"]').click();
  repo='openJiuwen-ai/sciencediscovery'; label='正式';
  await page.reload(); await note();
  await expect(page.locator('[data-dfield="note"]')).toHaveValue('正式项目备注');
});

test('release branch entries show window data and hide empty or expired lines after refresh', async ({ page }) => {
  const refs = ['main', 'releases/v0.4.0.rc1', 'release/v0.4.1'];
  let hideRc = false, hideMain = false, hideAll = false;
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const empty = ci => { for (const lane of ci.lanes.lanes) { lane.days = lane.days.map(() => []); lane.summary = { total: 0, success: 0, failure: 0, cancelled: 0, running: 0, other: 0, success_rate: null, median_duration_s: null }; } };
  await page.route('**/data/snapshot.json*', async route => {
    const source = await (await route.fetch()).json();
    const branch = (key, ref, id, running = false) => {
      const sections = structuredClone(source.line_sections.release);
      const ci = sections.ci.data;
      ci.default_branch = ref; ci.lanes.branch = ref;
      const main = ci.lanes.lanes.find(lane => lane.key === 'main');
      const point = structuredClone(main.days.flat()[0]);
      empty(ci); main.label = ref;
      Object.assign(point, { id, branch: ref, url: `https://github.com/ScienceDiscovery/sciencediscovery/actions/runs/${id}`,
        conclusion: running ? null : 'failure', status: running ? 'in_progress' : 'completed', outcome: running ? 'running' : 'failure' });
      main.days.at(-1).push(point); Object.assign(main.summary, { total: 1, failure: running ? 0 : 1, running: running ? 1 : 0, success_rate: running ? null : 0 });
      ci.recent_runs = [point]; ci.latest_main.run = { ...point, title: `Full validation on ${ref}` };
      for (const workflow of ci.workflows) workflow.last_run = ci.latest_main.run;
      source.lines.push({ key, ref, default: false }); source.line_sections[key] = sections;
      return ci;
    };
    const rc = branch('auto-rc1', refs[1], 42805465980);
    const queued = branch('auto-next', refs[2], 42805465981, true);
    empty(source.line_sections.legacy.ci.data); empty(source.line_sections.release.ci.data);
    if (hideRc || hideAll) empty(rc);
    if (hideMain || hideAll) empty(source.sections.ci.data);
    if (hideAll) empty(queued);
    await route.fulfill({ json: source });
  });
  await page.goto('/github-status-board/#ci');
  const ci = page.locator('#tab-ci'), buttons = ci.locator('.line-switch button');
  await expect(buttons).toHaveText(refs);
  await expect(ci.locator('.line-switch')).not.toContainText('legacy');
  await expect(ci.locator('.line-switch')).not.toContainText('releases/v0.3.0.beta');
  await buttons.filter({ hasText: refs[1] }).click();
  await expect(ci.locator('[data-lane="main"] .ci-lane-head b')).toHaveText(refs[1]);
  await expect(ci.locator('[data-lane="main"] .ci-run')).toHaveAttribute('href', /\/runs\/42805465980$/);
  await expect(ci.locator('.card').filter({ hasText: '最近一次' }).first()).toContainText(`Full validation on ${refs[1]}`);
  await ci.locator('.line-bar').screenshot({ path: shot('ci-release-entries-desktop') });
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: shot('ci-release-rc1-desktop') });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const label = ci.locator('[data-lane="main"] .ci-lane-head b');
  expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await buttons.evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= el.closest('.line-switch').getBoundingClientRect().right + 1))).toBe(true);
  await ci.locator('.line-bar').screenshot({ path: shot('ci-release-entries-narrow') });
  await ci.locator('.card:has(.ci-lanes)').screenshot({ path: shot('ci-release-rc1-narrow') });
  await page.locator('[data-tab="tests"]').click();
  await expect(page.locator('#tab-tests .line-switch button.on')).toHaveText(refs[1]);
  await page.locator('[data-tab="coverage"]').click();
  await expect(page.locator('#tab-coverage .line-switch button.on')).toHaveText(refs[1]);
  await page.locator('[data-tab="ci"]').click();
  hideRc = true;
  await page.locator('#refresh-btn').click();
  await expect(buttons).toHaveText([refs[0], refs[2]]);
  await expect(ci.locator('.line-switch button.on')).toHaveText(refs[0]);
  await page.reload();
  await expect(ci.locator('.line-switch button.on')).toHaveText(refs[0]);
  hideMain = true;
  await page.locator('#refresh-btn').click();
  await expect(buttons).toHaveText([refs[2]]);
  await expect(ci.locator('.line-switch button.on')).toHaveText(refs[2]);
  await expect(ci.locator('[data-lane="main"] .ci-run')).toHaveClass(/running/);
  hideAll = true;
  await page.locator('#refresh-btn').click();
  await expect(ci.locator('.line-switch')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('BiomniBench-DA release score trends', async ({ page }) => {
  await page.route('**/github-status-board/data/snapshot.json*', async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    const tests = snapshot.line_sections.release.tests.data;
    const columns = [
      { key: 'ordinal', label: '#' },
      { key: 'case', label: 'case' },
      { key: 'status', label: 'status' },
      { key: 'score', label: 'score' },
      { key: 'memory', label: 'peak memory GB' },
      { key: 'tokens', label: 'total tokens' },
      { key: 'calls', label: 'tool calls' },
      { key: 'duration', label: 'duration min' },
    ];
    const rows = (first, second, firstTokens = '10K', secondTokens = '11K') => [
      { ordinal: '1', case: 'da-10-1', status: 'passed', score: first, memory: '2.1', tokens: firstTokens, calls: '4', duration: '1.2' },
      { ordinal: '2', case: 'da-10-3', status: 'passed', score: second, memory: '2.4', tokens: secondTokens, calls: '5', duration: '1.4' },
      { ordinal: '3', case: 'DRB-58', status: 'passed', score: '91', memory: '3.0', tokens: '20K', calls: '8', duration: '2.2' },
    ];
    const table = (run, created_at, first, second) => ({
      artifact: 'release-summary', run_id: run, attempt: 1, branch: 'releases/v0.3.0.beta',
      sha: 'a'.repeat(40), created_at, url: `https://github.com/ScienceDiscovery/sciencediscovery/actions/runs/${run}/artifacts/1`,
      run_url: `https://github.com/ScienceDiscovery/sciencediscovery/actions/runs/${run}`,
      totals: { tests: 3, passed: 3, failed: 0, skipped: 0, flaky: 0 },
      table: { title: 'case execution', group: { key: 'release', label: 'L5 · release' }, columns, rows: rows(first, second, run === 902 ? '10K' : '8K', run === 902 ? '11K' : '9K') },
    });
    tests.summary_tables = [table(902, '2026-09-20T12:00:00Z', '0.84', '0.76')];
    tests.summary_table_history = [
      table(902, '2026-09-20T12:00:00Z', '0.84', '0.76'),
      table(901, '2026-09-19T12:00:00Z', '0.72', 'n/a'),
    ];
    await route.fulfill({ response, json: snapshot });
  });
  await page.goto('/github-status-board/#tests');
  await page.locator('#tab-tests [data-line="release"]').click();
  const board = page.locator('#e2e-records .e2eg-board');
  await expect(board.locator('.e2eg-row')).toHaveCount(3);
  await board.locator('.e2eg-row', { hasText: 'da-10-1' }).first().click();
  const drawer = board.locator('.e2eg-drawer');
  await expect(drawer).toContainText('da-10-1');
  await drawer.locator('[data-e2eg-metric="score"]').click();
  await expect(drawer.locator('.stabs-chart circle')).toHaveCount(2);
  await drawer.locator('[data-e2eg-metric="tokens"]').click();
  await expect(drawer.locator('.stabs-chart circle')).toHaveCount(2);
  await expect(drawer.locator('.stabs-chart circle title').nth(0)).toContainText('8K');
  await expect(drawer.locator('.stabs-chart circle title').nth(1)).toContainText('10K');
  await board.locator('.e2eg-row', { hasText: 'da-10-3' }).first().click();
  await drawer.locator('[data-e2eg-metric="score"]').click();
  await expect(drawer.locator('.stabs-chart circle')).toHaveCount(1);
  await drawer.locator('[data-e2eg-metric="tokens"]').click();
  await expect(drawer.locator('.stabs-chart circle')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

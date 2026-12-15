import { test, expect } from '@playwright/test';
import { showDetails, showTimeline } from './trace-view.js';

// The trace timeline (#1103). The live stream is mocked, so this runs against
// any Desk and writes nothing.
const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const ticket = (id, title, o = {}) => ({
  id,
  project: 'js',
  kind: 'step',
  title,
  status: 'closed',
  priority: 0,
  fence: 1,
  revision: 1,
  created_at: at(60),
  updated_at: at(10),
  ...o,
});
const seg = (state, from, to, o = {}) => ({ state, start: at(from), ...(to === null ? {} : { end: at(to) }), ...o });

const run = ticket('js-run', 'pr-work for #7', { kind: 'run', status: 'in_progress', closed_at: undefined });
const dev = ticket('js-dev', 'Implement #7', { closed_at: at(20), resolution: 'done', created_at: at(60) });
const review = ticket('js-rev', 'Review #7', { status: 'open', created_at: at(60) });
const ask = ticket('js-ask', 'Question: which base?', { kind: 'task', status: 'open', created_at: at(30) });

const timeline = {
  root: 'js-run',
  truncated: false,
  rows: [
    { id: 'js-run', kind: 'run', title: run.title, status: 'in_progress', depth: 0, created_at: at(60), segments: [seg('working', 60, null)], markers: [] },
    {
      id: 'js-dev',
      kind: 'step',
      title: dev.title,
      status: 'closed',
      resolution: 'done',
      parent: 'js-run',
      depth: 1,
      created_at: at(60),
      started: at(55),
      closed_at: at(20),
      segments: [
        seg('queued', 60, 55),
        seg('working', 55, 45, { actor: 'js-s-1' }),
        seg('retry', 45, 44, { actor: 'js-s-1', detail: 'tests failed' }),
        seg('working', 44, 35, { actor: 'js-s-2' }),
        seg('waiting', 35, 20, {
          detail: 'CI on PR 7',
          ended: 'met',
          wait: [{ type: 'github.checks', label: 'acme/widget PR #7 checks: success', url: 'https://github.com/acme/widget/pull/7', state: 'met' }],
        }),
      ],
      markers: [
        { at: at(44), kind: 'session', label: 'taken over by js-s-2' },
        { at: at(36), kind: 'pr', label: 'PR opened', url: 'https://github.com/acme/widget/pull/7', comment: 4 },
        { at: at(30), kind: 'event', label: 'label added: ci', actor: 'admin', seq: 12 },
      ],
    },
    {
      id: 'js-rev',
      kind: 'step',
      title: review.title,
      status: 'open',
      parent: 'js-run',
      depth: 1,
      created_at: at(60),
      started: at(19),
      segments: [seg('queued', 60, 19), seg('working', 19, 8, { actor: 'js-s-3' }), seg('human', 8, null, { detail: 'needs-human' }), ],
      markers: [{ at: at(12), kind: 'comment', label: 'Looks fine, one nit', actor: 'alice', comment: 5 }],
    },
    {
      id: 'js-ask',
      kind: 'task',
      title: ask.title,
      status: 'open',
      parent: 'js-rev',
      depth: 2,
      created_at: at(30),
      segments: [seg('deferred', 30, 15, { until: at(15) }), seg('queued', 15, null)],
      markers: [],
    },
  ],
  arrows: [
    { from: 'js-dev', to: 'js-rev', kind: 'blocks', state: 'conflict' },
    { from: 'js-dev', to: 'js-ask', kind: 'tracks' },
  ],
};

async function open(page, extra = '', { tl = timeline, sessions } = {}) {
  // The thread of each ticket: the full text behind a marker.
  const threads = {
    'js-rev': {
      comments: [{ id: 5, ticket_id: 'js-rev', author: 'alice', body: 'Looks fine, one nit\n\nPlease rename `x` to **count**.', created_at: at(12) }],
      history: [],
    },
    'js-dev': {
      comments: [{ id: 4, ticket_id: 'js-dev', author: 'js-s-2', body: 'PR https://github.com/acme/widget/pull/7 head abc1234', created_at: at(36) }],
      history: [{ seq: 12, ticket_id: 'js-dev', at: at(30), actor: 'admin', op: 'label_add', revision: 2, diff: { label: 'ci' } }],
    },
  };
  const trace = {
    ticket: run,
    edges: [],
    comments: [],
    history: [],
    graph: {
      root: 'js-run',
      nodes: [run, dev, review, ask],
      relations: [{ from: 'js-rev', to: 'js-dev', kind: 'blocks' }],
      external: [],
      truncated: false,
    },
    timeline: tl,
    ...(sessions ? { sessions } : {}),
  };
  await page.unroute('**/api/live**');
  // Like Desk, an inspected ticket comes back as "inspected".
  await page.route('**/api/live**', (route) => {
    const inspect = new URL(route.request().url()).searchParams.get('inspect');
    const inspected = [run, dev, review, ask].find((t) => t.id === inspect);
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
      body: `event: trace\ndata: ${JSON.stringify(inspected ? { ...trace, inspected, inspection: { ...trace, ticket: inspected, ...(threads[inspected.id] || {}) } } : trace)}\n\n`,
    });
  });
  await page.goto('./?view=trace&ref=js-run' + extra);
}

test('timeline renders bars, conflicts, collapse, zoom and legacy layout=graph', async ({ page }) => {
  await open(page);
  const tl = page.getByRole('region', { name: 'Ticket timeline' });
  await expect(tl).toBeVisible();
  await expect(tl.getByRole('button', { name: 'graph' })).toHaveCount(0);
  await expect(tl).toContainText('4 tickets · 2 arrows');
  const devRow = tl.locator('.tl-row').filter({ hasText: 'Implement #7' });
  await expect(devRow.locator('.tl-seg')).toHaveCount(5);
  await expect(devRow.locator('.tl-seg[data-state="retry"]')).toHaveAttribute('aria-label', /failed attempt · js-s-1 · tests failed/);
  await expect(devRow.locator('.tl-seg[data-state="waiting"]')).toHaveAttribute('aria-label', /waiting on an event · CI on PR 7 · ended met/);
  await expect(tl.locator('.tl-row').filter({ hasText: 'Review #7' })).toHaveAttribute('data-conflict', 'true');
  await expect(tl.locator('path.tl-arrow[data-shape="conflict"]')).toHaveCount(1);
  await expect(tl.locator('path.tl-arrow[data-shape="tracks"]')).toHaveCount(1);
  await expect(tl.locator('.tl-nowline')).toHaveCount(1);

  // Collapse/expand nested rows.
  await expect(tl.locator('.tl-row')).toHaveCount(4);
  await tl.getByRole('button', { name: 'Collapse js-rev' }).click();
  await expect(tl.locator('.tl-row')).toHaveCount(3);
  await tl.getByRole('button', { name: 'Expand js-rev' }).click();
  await expect(tl.locator('.tl-row')).toHaveCount(4);

  // Zoom widens the chart without overflowing the page.
  const canvas = tl.locator('.tl-canvas');
  const before = (await canvas.boundingBox()).width;
  await tl.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await canvas.boundingBox()).width).toBeGreaterThan(before);
  await tl.getByRole('button', { name: 'fit' }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Detail pane lists every segment and its link.
  await tl.getByRole('button', { name: 'Implement #7' }).click();
  await showDetails(page);
  const detail = page.getByLabel('Ticket details', { exact: true });
  await expect(detail.locator('ol.events > li[data-kind="segment"]')).toHaveCount(5);
  await expect(detail.getByRole('link', { name: /PR #7 checks: success/ })).toHaveAttribute('href', 'https://github.com/acme/widget/pull/7');

  // Legacy layout=graph URL still opens the timeline.
  await page.goto('./?view=trace&ref=js-run&layout=graph');
  await expect(tl).toBeVisible();
});

// JOB-184: turns inside a claim, and the open claim's live state.
const turn = (from, to, o = {}) => ({ start: at(from), ...(to === null ? {} : { end: at(to) }), ...o });
const turnTimeline = {
  root: 'js-run',
  truncated: false,
  arrows: [],
  rows: [
    { id: 'js-run', kind: 'run', title: run.title, status: 'in_progress', depth: 0, created_at: at(120), segments: [seg('working', 120, null)], markers: [] },
    // A finished claim with two turns: active 14m in 2 turns, held 46m.
    {
      id: 'js-dev',
      kind: 'step',
      title: dev.title,
      status: 'closed',
      resolution: 'done',
      parent: 'js-run',
      depth: 1,
      created_at: at(120),
      closed_at: at(60),
      segments: [
        seg('working', 120, 60, {
          actor: 'js-s-1',
          turns: [turn(115, 105, { stop: 'end_turn' }), turn(90, 86, { stop: 'cancelled' })],
        }),
      ],
      markers: [],
    },
    // A claim with no turn rows: drawn as before, not as idle.
    { id: 'js-old', kind: 'step', title: 'Old claim', status: 'closed', parent: 'js-run', depth: 1, created_at: at(120), closed_at: at(70), segments: [seg('working', 120, 70, { actor: 'js-s-0' })], markers: [] },
    // Open claims, one per live state.
    { id: 'js-run-now', kind: 'step', title: 'Turn running', status: 'in_progress', parent: 'js-run', depth: 1, created_at: at(50), segments: [seg('working', 50, null, { actor: 'js-s-live', turns: [turn(40, 30, { stop: 'end_turn' }), turn(5, null)] })], markers: [] },
    { id: 'js-idle', kind: 'step', title: 'Held idle', status: 'in_progress', parent: 'js-run', depth: 1, created_at: at(50), segments: [seg('working', 50, null, { actor: 'js-s-idle', turns: [turn(40, 30, { stop: 'end_turn' })] })], markers: [] },
    { id: 'js-lost', kind: 'step', title: 'Host gone', status: 'in_progress', parent: 'js-run', depth: 1, created_at: at(50), segments: [seg('working', 50, null, { actor: 'js-s-lost', turns: [turn(45, 44, { stop: 'error' })] })], markers: [] },
  ],
};
const holders = {
  'js-s-live': { id: 'js-s-live', alive: true, busy: true, tool: 'go test ./...' },
  'js-s-idle': { id: 'js-s-idle', alive: true },
  'js-s-lost': { id: 'js-s-lost', host_lost: true },
};

test('claims show turns, live states, reduced motion and unknown holders', async ({ page }) => {
  await open(page, '', { tl: turnTimeline, sessions: holders });
  const tl = page.getByRole('region', { name: 'Ticket timeline' });
  const bar = (title) => tl.locator('.tl-row').filter({ hasText: title }).locator('.tl-seg');

  // Finished claim with two turns.
  const devBar = bar('Implement #7');
  await expect(devBar).toHaveAttribute('data-turns', '2');
  await expect(devBar.locator('.tl-turn')).toHaveCount(2);
  await expect(devBar).toHaveAttribute('aria-label', /active 14m in 2 turns · held 46m/);
  const outer = await devBar.boundingBox();
  for (const span of await devBar.locator('.tl-turn').all()) {
    const box = await span.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(outer.x - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(outer.x + outer.width + 1);
  }
  const turnLooks = await devBar.evaluate((el) => [getComputedStyle(el).backgroundImage, getComputedStyle(el.firstElementChild).backgroundImage]);
  expect(turnLooks[0]).toContain('repeating-linear-gradient');
  expect(turnLooks[1]).toBe('none');

  // Plain claim with no turn rows.
  const old = bar('Old claim');
  await expect(old).not.toHaveAttribute('data-turns', /.*/);
  await expect(old.locator('.tl-turn')).toHaveCount(0);
  expect(await old.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe('none');
  await expect(old).not.toHaveAttribute('aria-label', /held/);

  // Open claim live states (running, idle, lost) with distinct non-color cues.
  const running = bar('Turn running');
  await expect(running).toHaveAttribute('data-live', 'running');
  await expect(running).toHaveAttribute('aria-label', /turn running: go test/);
  await expect(running.locator('.tl-turn[data-running]')).toHaveCount(1);
  expect(await running.evaluate((el) => getComputedStyle(el).animationName)).toBe('tl-breathe');
  expect(await running.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');

  const idle = bar('Held idle');
  await expect(idle).toHaveAttribute('data-live', 'idle');
  await expect(idle).toHaveAttribute('aria-label', /held, idle between turns/);
  expect(await idle.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');

  const lost = bar('Host gone');
  await expect(lost).toHaveAttribute('data-live', 'lost');
  await expect(lost).toHaveAttribute('aria-label', /host not alive, nobody is working this ticket/);
  expect(await lost.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');

  const looks = await Promise.all(
    [running, idle, lost].map((b) => b.evaluate((el) => getComputedStyle(el).backgroundImage + '|' + getComputedStyle(el).boxShadow + '|' + getComputedStyle(el).borderTopWidth)),
  );
  expect(new Set(looks).size).toBe(3);
  await expect(tl.getByRole('list', { name: 'Segment states' })).toHaveCount(0);

  // Reduced motion disables breathing animation while keeping the ring.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await running.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  expect(await running.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // Detail pane lists the turns in text.
  await tl.getByRole('button', { name: 'Implement #7' }).click();
  await showDetails(page);
  const detail = page.getByLabel('Ticket details', { exact: true });
  await expect(detail).toContainText('active 14m in 2 turns · held 46m');
  await detail.locator('.tl-turns summary').click();
  await expect(detail.locator('.tl-turns li')).toHaveCount(2);
  await expect(detail.locator('.tl-turns li').nth(1)).toContainText('cancelled');

  // Unknown holder is drawn as held, not idle or lost.
  await open(page, '', { tl: turnTimeline, sessions: {} });
  await expect(bar('Held idle')).toHaveAttribute('data-live', 'unknown');
  await expect(bar('Held idle')).not.toHaveAttribute('aria-label', /idle between turns|host not alive/);
});

test('chart stays on top, selection opens under it with parent shading and deep-link tabs (#1183)', { tag: '@mobile' }, async ({ page, isMobile }) => {
  await open(page);
  const tl = page.getByRole('region', { name: 'Ticket timeline' });
  await expect(tl).toBeVisible();
  const lower = page.getByLabel('Ticket details', { exact: true });

  await tl.getByRole('button', { name: 'Zoom in' }).click();
  await tl.getByRole('button', { name: 'Collapse js-rev' }).click();
  const scroller = tl.locator('.tl-scroll');
  const before = await scroller.boundingBox();
  await tl.locator('.tl-row').filter({ hasText: 'Implement #7' }).locator('.tl-seg[data-state="retry"]').click();
  await expect(page).toHaveURL(/inspect=js-dev/);
  await expect(lower).toBeVisible();
  await expect(lower.getByRole('heading', { level: 2 })).toHaveCount(1);
  await expect(lower.locator('ol.events > li.chosen')).toContainText('failed attempt');
  await expect(lower.getByRole('tab', { selected: true })).toHaveText('events');
  await expect(lower.getByRole('tabpanel')).toHaveCount(1);
  await expect(page.getByText('automation invocation')).toHaveCount(0);
  const tabs = await lower.getByRole('tablist').boundingBox();
  const panel = await lower.getByRole('tabpanel').boundingBox();
  expect(tabs.y + tabs.height).toBeLessThanOrEqual(panel.y + 1);

  if (isMobile) {
    const popup = page.getByRole('dialog', { name: 'Selected item' });
    const size = await popup.boundingBox();
    expect(size.width).toBeGreaterThanOrEqual(page.viewportSize().width - 1);
    expect(size.height).toBeGreaterThanOrEqual(page.viewportSize().height - 1);
    await page.getByRole('button', { name: 'Close and return to the timeline', exact: true }).click();
    await expect(popup).toHaveCount(0);
  } else {
    const chart = await scroller.boundingBox();
    expect(chart.y + chart.height).toBeLessThanOrEqual(tabs.y + 1);
  }
  await expect(tl).toBeVisible();
  await expect(tl.locator('.tl-row')).toHaveCount(3);
  await expect(tl.getByRole('button', { name: 'Zoom out' })).toBeEnabled();
  await expect(tl.locator('.tl-seg[aria-pressed="true"]')).toHaveCount(1);
  await expect(tl.locator('.tl-row.tl-picked')).toContainText('Implement #7');
  expect((await scroller.boundingBox()).height).toBe(before.height);

  // Selected row's parent is shaded and named, not described in a block.
  const parent = tl.locator('.tl-row.tl-parent');
  await expect(parent).toHaveCount(1);
  await expect(parent).toContainText('pr-work for #7');
  await expect(parent.locator('.tl-name')).toHaveAttribute('title', /parent of the selected ticket/);
  await expect(page.locator('.ticket-parent')).toHaveCount(0);
  const bg = (row) => row.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await bg(parent)).not.toBe(await bg(tl.locator('.tl-row.tl-picked')));

  // Deep link to a detail tab opens that tab.
  await page.goto('./?view=trace&ref=js-run&inspect=js-dev&tab=raw');
  await expect(page.getByRole('tab', { name: 'raw' })).toHaveAttribute('aria-selected', 'true');
  await showTimeline(page);
  await expect(tl).toBeVisible();
  if (!isMobile) await expect(page.getByRole('tab', { name: 'raw' })).toBeVisible();
});

// #1182: comments and history events sit on the bars at their times. Their
// text is shown in the marker tab under the chart, not drawn in it.
test('markers open comments, events and PRs in marker tab and work by keyboard', async ({ page }) => {
  await open(page);
  const tl = page.getByRole('region', { name: 'Ticket timeline' });
  await expect(page.getByRole('region', { name: 'Marker detail' })).toHaveCount(0);
  await expect(tl.locator('.tl-marker')).toHaveCount(4);
  await expect(tl.locator('.tl-marker').first()).toHaveText('');

  // Open comment marker by keyboard.
  const review = tl.locator('.tl-row').filter({ hasText: 'Review #7' });
  await review.locator('.tl-marker').focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('region', { name: 'Marker detail' });
  await expect(page.getByRole('tab', { name: 'marker', selected: true })).toBeVisible();
  await expect(panel).toContainText('alice');
  await expect(panel.locator('time')).toHaveAttribute('datetime', /\d{4}-\d\d-\d\dT/);
  await expect(panel.locator('.markdown')).toContainText('Please rename');
  await expect(panel.locator('.markdown strong')).toHaveText('count');
  await showTimeline(page);
  await expect(review.locator('.tl-marker')).toHaveAttribute('aria-pressed', 'true');

  // History event and PR markers, stepping through and closing.
  const devRow = tl.locator('.tl-row').filter({ hasText: 'Implement #7' });
  await devRow.getByRole('button', { name: /event: label added: ci/ }).click();
  await expect(panel).toContainText('label added: ci');
  await expect(panel.locator('pre')).toContainText('"label": "ci"');
  await showTimeline(page);
  await devRow.getByRole('button', { name: /pr: PR opened/ }).click();
  await expect(panel.getByRole('link', { name: /acme\/widget PR #7/ })).toHaveAttribute('href', 'https://github.com/acme/widget/pull/7');
  await expect(panel).toContainText('2 of 3');
  await panel.getByRole('button', { name: 'Next marker' }).click();
  await expect(panel).toContainText('3 of 3');
  await expect(panel.getByRole('button', { name: 'Next marker' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Close marker detail' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'events', selected: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

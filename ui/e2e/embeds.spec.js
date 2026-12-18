import { test, expect } from '@playwright/test';

// Embedded apps (JOB-151). Needs the fixture and a Desk configured with the
// embed fixtures from run-isolated.mjs:
//   node e2e/embed-fixture.mjs
// Read only: it never writes to the controller. Without the embeds the whole
// file skips, so the suite still passes against a plain Desk.

const FIXTURE = process.env.EMBED_FIXTURE || 'http://localhost:7497';

test.beforeEach(async ({ request, baseURL }) => {
  const res = await request.get(new URL('api/embeds', baseURL).href);
  const ids = res.ok() ? (await res.json()).embeds.map((e) => e.id) : [];
  test.skip(!ids.includes('cross'), 'Desk has no embed fixtures configured');
});

const nav = (page) => page.getByRole('navigation', { name: 'Main' });
const tab = (page, name) => nav(page).getByRole('button', { name, exact: true });

async function probe(page) {
  const frame = page.frameLocator('iframe.embed-frame');
  await expect(frame.locator('#probe')).not.toHaveText('probing');
  return JSON.parse(await frame.locator('#probe').textContent());
}

test('embed tabs, framing layout, deep link, history and unknown/hostile URLs', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.status')).toContainText('sys ok');
  await expect(tab(page, 'Cross app')).toBeVisible();
  expect(await nav(page).getByRole('button').allTextContents()).toEqual([
    'home',
    'rooms',
    'TL',
    'learn',
    'sys',
    'Cross app',
    'Same host',
    'Denied XFO',
    'Denied CSP',
    'A rather long embed label',
    'catch-up',
  ]);

  await tab(page, 'Cross app').click();
  await expect(page).toHaveURL(/view=embed&embed=cross/);
  const frame = page.locator('iframe.embed-frame');
  await expect(frame).toHaveAttribute('title', 'Cross app (embedded app)');
  await expect(frame).toHaveAttribute('src', `${FIXTURE}/app`);
  await expect(tab(page, 'Cross app')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'open externally' })).toHaveAttribute('href', `${FIXTURE}/app`);
  await expect(page.getByRole('link', { name: 'open externally' })).toHaveAttribute('target', '_blank');
  await expect(page.getByRole('link', { name: 'open externally' })).toHaveAttribute('rel', /noopener/);
  await expect(page.locator('header.top')).toBeVisible();
  await expect(page.locator('.status')).toContainText('sys ok');
  await expect(page.getByRole('complementary', { name: 'Chats' })).toBeVisible();
  const work = await page.locator('.work').boundingBox();
  const box = await frame.boundingBox();
  const rail = await page.locator('.chat-column').boundingBox();
  expect(box.height).toBeGreaterThan(200);
  expect(box.x + box.width).toBeLessThanOrEqual(rail.x + 1);
  expect(box.y).toBeGreaterThanOrEqual(work.y - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Deep link, reload, and browser Back/Forward.
  await page.goto('./?view=embed&embed=same');
  await expect(frame).toHaveAttribute('src', 'http://127.0.0.1:7498/app');
  await page.reload();
  await expect(frame).toHaveAttribute('src', 'http://127.0.0.1:7498/app');
  await page.goto('./?view=system');
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.goBack();
  await expect(frame).toHaveAttribute('src', 'http://127.0.0.1:7498/app');
  await page.goForward();
  await expect(page.locator('iframe')).toHaveCount(0);

  // Unknown, missing, or hostile ids never mount a frame.
  await page.goto('./?view=embed&embed=nope');
  await expect(page.getByText('No embedded app "nope" is configured.')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  for (const hostile of ['javascript:alert(1)', 'https://evil.example/', '//evil.example/', 'cross/../x']) {
    await page.goto('./?view=embed&embed=' + encodeURIComponent(hostile) + '&src=' + encodeURIComponent(hostile));
    await expect(page.locator('iframe')).toHaveCount(0);
  }
  await page.goto('./?view=embed');
  await expect(page.getByText('No embedded app is selected.')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('only the selected embed is mounted and leaving it stops the app', async ({ page, request }) => {
  await request.get(`${FIXTURE}/reset`);
  await page.goto('./?view=embed&embed=cross');
  await expect(page.locator('iframe')).toHaveCount(1);
  await expect.poll(async () => (await (await request.get(`${FIXTURE}/seen`)).json()).ticks).toBeGreaterThan(1);
  await tab(page, 'sys').click();
  await expect(page.locator('iframe')).toHaveCount(0);
  // Fixture ticks every 150ms; after 450ms it should no longer be advancing.
  const stopped = (await (await request.get(`${FIXTURE}/seen`)).json()).ticks;
  await page.waitForTimeout(450);
  expect((await (await request.get(`${FIXTURE}/seen`)).json()).ticks).toBeLessThanOrEqual(stopped + 1);
  await tab(page, 'Cross app').click();
  await expect(page.locator('iframe')).toHaveCount(1);
  await tab(page, 'Same host').click();
  await expect(page.locator('iframe')).toHaveCount(1);
  await expect(page.locator('iframe.embed-frame')).toHaveAttribute('src', 'http://127.0.0.1:7498/app');
});

test('sandbox gives opaque origin, strips same-host allow-same-origin and enforces CSP', async ({ page, request, baseURL }) => {
  await page.route('**/api/whoami', (route) => route.continue());
  await page.goto('./?view=embed&embed=cross');
  const result = await probe(page);
  expect(result.origin).toBe('null');
  expect(result.parentDocument).toMatch(/^blocked:/);
  expect(result.parentLocation).toMatch(/^blocked:/);
  expect(result.parentStore).toMatch(/^blocked:/);
  expect(result.localStorage).toMatch(/^blocked:/);
  expect(result.cookie).toMatch(/^blocked:/);
  expect(result.topNavigation).toMatch(/^blocked:/);
  expect(result.popup).toMatch(/^blocked:/);
  expect(result.deskApi).toMatch(/^blocked:/);
  await expect(page).toHaveURL(/view=embed&embed=cross/);
  const seen = await (await request.get(`${FIXTURE}/seen`)).json();
  expect(seen.headers.cookie).toBeUndefined();
  expect(seen.headers.authorization).toBeUndefined();
  expect(seen.headers['x-jobshop-desk']).toBeUndefined();
  expect(seen.headers.referer).toBeUndefined();

  if (new URL(baseURL).hostname === '127.0.0.1') {
    await page.goto('./?view=embed&embed=same');
    await expect(page.locator('iframe.embed-frame')).toHaveAttribute('sandbox', 'allow-scripts');
    const same = await probe(page);
    expect(same.origin).toBe('null');
    expect(same.parentDocument).toMatch(/^blocked:/);
    expect(same.cookie).toMatch(/^blocked:/);
  }

  // Page CSP allows only configured frame origins and keeps protections.
  const res = await request.get(new URL('./', baseURL).href);
  const csp = res.headers()['content-security-policy'];
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toMatch(/frame-src [^;]*http:\/\/localhost:7497/);
  expect(csp).not.toMatch(/frame-src[^;]*\*/);
  expect(res.headers()['x-frame-options']).toBe('DENY');
  await page.goto('./');
  const violation = await page.evaluate(
    () =>
      new Promise((resolve) => {
        document.addEventListener('securitypolicyviolation', (e) => resolve(e.violatedDirective), { once: true });
        const f = document.createElement('iframe');
        f.src = 'http://localhost:7490/';
        document.body.append(f);
        setTimeout(() => resolve('none'), 3000);
      }),
  );
  expect(violation).toBe('frame-src');
});

test('an app that refuses framing does not show, and Desk stays usable', async ({ page }) => {
  for (const id of ['denied', 'ancestor']) {
    await page.goto(`./?view=embed&embed=${id}`);
    const frame = page.locator('iframe.embed-frame');
    await expect(frame).toBeVisible();
    await expect(page.frameLocator('iframe.embed-frame').getByRole('heading', { name: 'should not show' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'open externally' })).toBeVisible();
    await expect(page.getByText(/refuses to be framed/)).toBeVisible();
    await tab(page, 'home').click();
    await expect(page.locator('iframe')).toHaveCount(0);
  }
});

test('embed tabs stay reachable across desktop and mobile viewports', { tag: '@mobile' }, async ({ page, isMobile }) => {
  await page.goto('./');
  if (isMobile) {
    await page.getByRole('navigation', { name: 'Mobile' }).getByRole('button', { name: 'more' }).click();
    await expectTabsReachable(page);
    return;
  }
  for (const width of [1000, 899, 790, 700, 600]) {
    await page.setViewportSize({ width, height: 700 });
    await expectTabsReachable(page);
  }
});

async function expectTabsReachable(page) {
  for (const name of ['home', 'rooms', 'TL', 'learn', 'sys', 'catch-up', 'Cross app', 'A rather long embed label']) {
    const button = tab(page, name);
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    const viewport = page.viewportSize();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(box.height).toBeGreaterThanOrEqual(20);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

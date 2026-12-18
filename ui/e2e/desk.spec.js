import { test, expect } from '@playwright/test';

// Core Desk layout, navigation, chat drafts/attachments and archive checks.
test('Desk layout and chat rail work across desktop, tablet and mobile viewports', { tag: '@mobile' }, async ({ page, isMobile }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto('./');
  await expect(page.getByRole('region', { name: 'Waiting', exact: true })).toBeVisible();
  await expect(page.locator('.status')).toContainText('sys ok');

  const widths = isMobile ? [page.viewportSize().width] : [1000, 700, 390];
  for (const width of widths) {
    if (!isMobile) await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    if (width < 600) {
      await page.getByRole('navigation', { name: 'Mobile' }).getByRole('button', { name: 'chats', exact: true }).click();
    } else if (width < 760) {
      await page.getByRole('button', { name: 'chats ▸', exact: true }).click();
    }
    await expect(page.getByRole('button', { name: 'new', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'hide', exact: true }).click();
    await expect(page.getByRole('button', { name: 'chats ▸', exact: true })).toBeVisible();
    if (width !== 1000) {
      await page.getByRole('button', { name: 'chats ▸', exact: true }).click();
      await expect(page.getByRole('button', { name: 'new', exact: true })).toBeVisible();
    }
  }
  expect(errors).toEqual([]);
});

test('views load directly without errors and blocked storage still renders', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  for (const view of ['rooms', 'trace', 'improvements', 'system']) {
    await page.goto('./?view=' + view);
    await expect(page.locator('main .tag').first()).toContainText('/' + ({ improvements: 'learn', trace: 'tl' }[view] || view));
    await expect(page.locator('.top nav .chosen')).toHaveText({ rooms: 'rooms', trace: 'TL', improvements: 'learn', system: 'sys' }[view]);
    await expect(page.locator('.status')).toContainText('sys ok');
  }
  expect(errors).toEqual([]);

  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('disabled'); } }));
  await page.goto('./');
  await expect(page.getByRole('region', { name: 'Waiting', exact: true })).toBeVisible();
  await expect(page.locator('.status')).toContainText('sys ok');
});

test('new chat popover, draft lifecycle and local attachments make no writes', async ({ page }) => {
  const writes = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/chat/')) writes.push(request.url());
  });
  await page.goto('./');
  await expect(page.locator('.status')).toContainText('sys ok');

  // New chat popover floats below New without moving the chat selector.
  const button = page.getByRole('button', { name: 'new', exact: true });
  const selector = page.getByRole('button', { name: 'Choose chat', exact: true });
  const previous = await selector.textContent();
  const before = await selector.boundingBox();
  await button.click();
  const popover = page.getByRole('dialog', { name: 'New chat', exact: true });
  await expect(popover).toBeVisible();
  await expect(popover.getByRole('textbox', { name: 'name', exact: true })).toBeFocused();
  const anchor = await button.boundingBox();
  const box = await popover.boundingBox();
  expect(box.height).toBeLessThanOrEqual(38);
  await expect(popover).toHaveCSS('font-size', await page.locator('.chat-tag').evaluate((node) => getComputedStyle(node).fontSize));
  expect(box.y).toBeGreaterThanOrEqual(anchor.y + anchor.height);
  expect(box.y - anchor.y - anchor.height).toBeLessThanOrEqual(8);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  expect(await selector.boundingBox()).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(button).toBeFocused();
  await button.click();
  await page.getByText('desk', { exact: true }).click();
  await expect(popover).toBeHidden();

  // Named draft with local file + pasted document attachments, then dismiss.
  await button.click();
  await page.getByRole('textbox', { name: 'name', exact: true }).fill('Draft only');
  await page.getByRole('textbox', { name: 'name', exact: true }).press('Enter');
  await expect(page.getByRole('region', { name: 'New chat draft', exact: true })).toContainText(
    'Your first message will create this chat. Nothing has been sent yet.',
  );
  await expect(selector).toContainText('new chat: Draft only');
  const input = page.getByRole('textbox', { name: 'First message to new chat: Draft only', exact: true });
  await expect(input).toBeFocused();
  const attach = page.locator('.composer').getByRole('button', { name: 'attach', exact: true });
  const attachLeft = await attach.evaluate((btn) => {
    const text = document.createRange();
    text.selectNodeContents(btn);
    return text.getBoundingClientRect().x;
  });
  const messageBox = await page.locator('#chat-message').boundingBox();
  expect(Math.abs(attachLeft - messageBox.x)).toBeLessThanOrEqual(1);
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes\nNot sent yet.') });
  await expect(page.getByRole('list', { name: 'Message attachments' })).toContainText('notes.md');
  await page.getByRole('button', { name: 'Remove attachment notes.md', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Message attachments' })).toHaveCount(0);
  await page.getByRole('button', { name: 'paste', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Paste document', exact: true });
  await dialog.getByRole('textbox', { name: 'paste text to attach as a document', exact: true }).fill('A short block explicitly attached as a document.');
  await dialog.getByRole('button', { name: 'attach document', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('list', { name: 'Message attachments' })).toContainText('pasted-text-1.txt');
  await input.fill('Unsent message');
  await expect(input).toHaveValue('Unsent message');
  await page.getByRole('button', { name: 'Dismiss new chat', exact: true }).click();
  await expect(selector).toHaveText(previous);
  await expect(page.getByRole('region', { name: 'New chat draft', exact: true })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Message attachments' })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('chat transcript gutter and archived chats table', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 400 });
  await page.goto('./');
  await expect(page.locator('.status')).toContainText('sys ok');
  const transcript = page.locator('.transcript');
  await expect(transcript).toBeVisible();
  const style = await transcript.evaluate((element) => {
    const css = getComputedStyle(element);
    const border = parseFloat(css.borderLeftWidth) + parseFloat(css.borderRightWidth);
    return { gutter: element.offsetWidth - element.clientWidth - border, gutterMode: css.scrollbarGutter, size: css.getPropertyValue('--scrollbar-size').trim() };
  });
  expect(style.gutterMode).toBe('stable');
  expect(style.gutter).toBe(parseFloat(style.size));
  expect(await page.locator('.chat-archive, .table-scroll').evaluateAll((elements) => elements.map((el) => getComputedStyle(el).scrollbarWidth))).not.toContain('auto');

  await page.getByRole('button', { name: 'Choose chat', exact: true }).click();
  await page.getByRole('button', { name: /^archived/ }).click();
  const table = page.getByRole('table', { name: 'Archived chats', exact: true });
  await expect(table).toBeVisible();
  const chats = await (await page.request.get('api/chat')).json();
  const expected = chats.sessions.filter((chat) => chat.state === 'archived').sort((a, b) => b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title));
  await expect(table.getByRole('button')).toHaveCount(expected.length);
  expect(await table.getByRole('button').allTextContents()).toEqual(expected.map((chat) => chat.title));
  if (expected.length) {
    const title = expected[0].title;
    await page.getByRole('searchbox', { name: 'Search chats', exact: true }).fill(title[0] + title.at(-1));
    await expect(table.getByRole('button', { name: title, exact: true })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search chats', exact: true }).fill(crypto.randomUUID());
    await expect(page.getByText('No matching chats.', { exact: true })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search chats', exact: true }).fill('');
  }
  await expect(page.getByRole('tablist', { name: 'Named chats' })).toHaveCount(0);
  const boxes = await table.locator('tbody tr').evaluateAll((elements) =>
    elements.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, bottom: r.bottom };
    }),
  );
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].x).toBe(boxes[0].x);
    expect(boxes[i].y).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
  }
  const archive = page.locator('.chat-archive');
  expect(await archive.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await archive.evaluate((el) => getComputedStyle(el).scrollbarWidth)).toBe('none');
  if (await archive.evaluate((el) => el.scrollHeight > el.clientHeight)) {
    await archive.hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(() => archive.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  }
  const first = table.getByRole('button').first();
  if (await first.count()) {
    await first.click();
    await expect(page.getByRole('button', { name: 'restore', exact: true })).toBeVisible();
  } else {
    await expect(page.getByText('No archived chats.', { exact: true })).toBeVisible();
  }
});

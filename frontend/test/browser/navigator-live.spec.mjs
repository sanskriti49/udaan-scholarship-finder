import { test, expect } from '@playwright/test';

// Opt-in local integration check. Uses the running API and never calls research writes.
test('the running Navigator UI reaches the real API without a false offline banner', async ({ page, request }) => {
  test.skip(!process.env.NAVIGATOR_LIVE_BASE_URL, 'Set NAVIGATOR_LIVE_BASE_URL to the running local frontend.');
  const base = process.env.NAVIGATOR_LIVE_BASE_URL;
  const status = await request.get('http://localhost:5000/api/navigator/status');
  expect(status.ok()).toBe(true);
  expect((await status.json()).available).toBe(true);
  const writes = [], errors = [];
  page.on('request', req => { if (new URL(req.url()).pathname.startsWith('/api/navigator') && req.method() !== 'GET' && req.method() !== 'OPTIONS') writes.push(req.method()); });
  page.on('pageerror', error => errors.push(error.message));
  const readiness = page.waitForResponse(response => new URL(response.url()).pathname === '/api/navigator/status');
  await page.goto(`${base}/navigator`);
  const response = await readiness;
  expect(response.status()).toBe(200);
  expect((await response.json()).available).toBe(true);
  await expect(page.locator('.nv-connection-card')).toHaveCount(0);
  await page.getByRole('button', { name: 'Help with hostel costs', exact: true }).click();
  await expect(page.locator('#nv-goal')).toHaveValue('Find scholarships that could help with tuition and hostel costs.');
  await expect(page.locator('#nv-goal')).toBeFocused();
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: test.info().outputPath('navigator-live-explorer.png') });
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

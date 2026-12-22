import { expect, test } from '@playwright/test';

test.describe('the site as served', () => {
  test('sends the security headers and a strict content policy', async ({ request }) => {
    const res = await request.get('/');
    expect(res.status()).toBe(200);
    const h = res.headers();
    expect(h['cross-origin-opener-policy']).toBe('same-origin');
    expect(h['cross-origin-embedder-policy']).toBe('require-corp');
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['content-security-policy']).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(h['content-security-policy']).not.toMatch(/unsafe-inline|(?<!wasm-)unsafe-eval/);
  });

  test('has a title, a description, a 404 page and robots.txt', async ({ page, request }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Tabular Studio/);
    const description = await page.locator('meta[name="description"]').getAttribute('content');
    expect(description?.length).toBeGreaterThan(50);
    expect((await request.get('/404.html')).status()).toBe(200);
    expect((await request.get('/robots.txt')).status()).toBe(200);
    expect((await request.get('/favicon.png')).status()).toBe(200);
  });

  test('starts the engine with no console errors, no blocked requests and isolation on', async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Home prices/ })).toBeEnabled();
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    expect(problems).toEqual([]);
  });

  test('opens and closes the help panel from the keyboard', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Home prices/ }).click();
    await page.getByRole('button', { name: 'Help' }).click();
    await expect(page.getByRole('dialog', { name: 'Help' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  });
});

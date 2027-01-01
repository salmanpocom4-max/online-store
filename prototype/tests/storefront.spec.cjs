const { test, expect } = require('@playwright/test');

test.describe('یاران سلام — پیش‌نمایش فروشگاه', () => {
  test('صفحه اصلی فارسی و راست‌چین بارگذاری می‌شود', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/یاران سلام/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fa');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('.site-header')).toBeVisible();
    await expect(page.locator('#searchInput')).toBeVisible();
  });

  test('صفحه اصلی در موبایل اسکرول افقی ناخواسته ندارد', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
  });

  test('پیوندهای اصلی فروشگاه و صفحه محصول در دسترس هستند', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.promo-slider a[href="#products"]').first()).toBeVisible();
    await expect(page.locator('a[href^="product.html"]').first()).toBeAttached();
    await page.goto('/product.html');
    await expect(page.locator('.pd-header')).toBeVisible();
    await expect(page.locator('#pdStatus')).toBeVisible();
  });

  test('پنل متصل به سرور محدودیت اتصال را شفاف اعلام می‌کند', async ({ page }) => {
    await page.goto('/admin-live.html');
    await expect(page.locator('#connectionPanel')).toBeVisible();
    await expect(page.locator('.notice')).toContainText('تا وقتی سرور و پایگاه داده راه‌اندازی نشوند');
    await expect(page.locator('#healthButton')).toBeVisible();
  });

  test('بررسی پایه دسترس‌پذیری صفحه اصلی', async ({ page }) => {
    await page.goto('/');
    await page.addScriptTag({ path: require.resolve('axe-core') });
    const results = await page.evaluate(async () => axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }
    }));
    const critical = results.violations.filter(item => item.impact === 'critical');
    expect(critical, critical.map(item => item.id + ': ' + item.help).join('\n')).toHaveLength(0);
  });

  test('پیمایش صفحه با صفحه‌کلید و اعلام تغییر نتایج دسترس‌پذیر است', async ({ page }) => {
    await page.goto('/');
    const skipLink = page.locator('.skip-link');
    await expect(skipLink).toHaveAttribute('href', '#main-content');
    await expect(page.locator('#main-content')).toHaveAttribute('tabindex', '-1');
    await expect(page.locator('h1')).toContainText('یاران سلام');
    await expect(page.locator('#resultCount')).toHaveAttribute('aria-live', 'polite');
    await expect(page.locator('#toast')).toHaveAttribute('role', 'status');
  });

});

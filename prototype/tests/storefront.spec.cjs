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

  test('سبد خرید تعداد و جمع هر کالا را نشان می‌دهد و سفارش نمونه را نمی‌پذیرد', async ({ page }) => {
    await page.goto('/');
    const checkout = page.locator('#checkoutButton');
    await expect(checkout).toBeDisabled();
    await page.locator('.add-button').first().click();
    await page.locator('#cartButton').click();
    await expect(page.locator('#cartDrawer')).toHaveAttribute('aria-hidden', 'false');
    await expect(page.locator('#cartDrawer')).toHaveAttribute('role', 'dialog');
    await expect(checkout).toBeEnabled();
    await expect(page.locator('#cartItems')).toContainText('۱٬۲۵۰٬۰۰۰ تومان برای هر عدد');
    await expect(page.locator('#cartItems')).toContainText('جمع این کالا: ۱٬۲۵۰٬۰۰۰ تومان');
    await page.locator('#cartItems [data-action="plus"]').click();
    await expect(page.locator('#cartItems')).toContainText('جمع این کالا: ۲٬۵۰۰٬۰۰۰ تومان');
    await checkout.click();
    await expect(page.locator('#toast')).toContainText('نمونه پیش‌نمایش');
    await expect(page.locator('#customerModal')).toBeHidden();
    await page.locator('#closeCart').click();
    await expect(page.locator('#cartDrawer')).toHaveAttribute('aria-hidden', 'true');
  });

  test('ثبت سفارش مهمان ارقام فارسی موبایل و کد پستی را ایمن اعتبارسنجی می‌کند', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('store_api_base_url', location.origin));
    await page.route('**/api/categories', route => route.fulfill({ json: { items: [] } }));
    await page.route('**/api/brands', route => route.fulfill({ json: { items: [] } }));
    await page.route('**/api/products?**', route => route.fulfill({ json: { items: [{ id: 501, name: 'کالای آزمایشی زنده', category_name: 'آزمایشی', price_toman: 125000, stock_quantity: 8 }], total: 1, offset: 0 } }));
    await page.route('**/api/products/501/variants', route => route.fulfill({ json: { items: [] } }));
    let postedOrder = null;
    await page.route('**/api/guest/orders', async route => { postedOrder = route.request().postDataJSON(); await route.fulfill({ json: { order: { order_number: 'YS-TEST-1' } } }); });
    await page.goto('/');
    await expect(page.locator('#productGrid .product-card')).toHaveCount(1);
    await page.locator('#productGrid .add-button').click();
    await page.locator('#cartButton').click();
    await page.locator('#checkoutButton').click();
    await page.locator('[data-guest-checkout]').click();
    const form = page.locator('form[data-customer-form="guest-checkout"]');
    await form.locator('[name="full_name"]').fill('خریدار آزمایشی');
    await form.locator('[name="phone"]').fill('۱۲۳۴۵');
    await form.locator('[name="province"]').fill('تهران');
    await form.locator('[name="city"]').fill('تهران');
    await form.locator('[name="address"]').fill('نشانی آزمایشی');
    await form.locator('button[type="submit"]').click();
    await expect(page.locator('.customer-modal-error')).toContainText('شماره موبایل');
    expect(postedOrder).toBeNull();
    await form.locator('[name="phone"]').fill('۰۹۱۲۱۲۳۴۵۶۷');
    await form.locator('[name="postal_code"]').fill('۱۲۳');
    await form.locator('button[type="submit"]').click();
    await expect(page.locator('.customer-modal-error')).toContainText('۱۰ رقم');
    expect(postedOrder).toBeNull();
    await form.locator('[name="postal_code"]').fill('۱۲۳۴۵۶۷۸۹۰');
    await form.locator('button[type="submit"]').click();
    await expect(page.locator('#toast')).toContainText('YS-TEST-1');
    expect(postedOrder.phone).toBe('09121234567');
    expect(postedOrder.postal_code).toBe('1234567890');
  });

  test('تصاویر و نشانه‌های بصری صفحه اصلی استاندارد و قابل دسترس هستند', async ({ page }) => {
    await page.goto('/');
    const imageAudit = await page.locator('main img').evaluateAll(images => images.map(image => ({
      alt: image.getAttribute('alt'),
      width: image.getAttribute('width'),
      height: image.getAttribute('height')
    })));
    expect(imageAudit.length).toBeGreaterThan(0);
    for (const image of imageAudit) {
      expect(image.alt).toBeTruthy();
      expect(Number(image.width)).toBeGreaterThan(0);
      expect(Number(image.height)).toBeGreaterThan(0);
    }
    await expect(page.locator('.benefit svg')).toHaveCount(3);
    await expect(page.locator('.category-card svg')).toHaveCount(6);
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



  test('فیلتر قیمت با ارقام فارسی، مرتب‌سازی محبوبیت و پاک‌کردن فیلترها', async ({ page }) => {
    await page.goto('/');
    await page.locator('#minPrice').fill('۹۰۰۰۰۰');
    await page.locator('#maxPrice').fill('۱۳۰۰۰۰۰');
    await expect(page.locator('#resultCount')).toContainText('۱ محصول');
    await expect(page.locator('#productGrid .product-card:visible h3')).toHaveText('هدفون بی‌سیم');

    await page.locator('#resetFilters').click();
    await expect(page.locator('#resultCount')).toContainText('۶ محصول');
    await expect(page.locator('#minPrice')).toHaveValue('');

    await page.locator('#sortSelect').selectOption('popular');
    await expect(page.locator('#productGrid .product-card').first().locator('h3')).toHaveText('کوله‌پشتی روزمره');
  });

  test('بازه قیمت نامعتبر پیام روشن می‌دهد و نتایج قبلی را خراب نمی‌کند', async ({ page }) => {
    await page.goto('/');
    await page.locator('#minPrice').fill('۹۰۰۰۰۰');
    await page.locator('#maxPrice').fill('۵۰۰۰۰۰');
    await expect(page.locator('#filterFeedback')).toContainText('بازه قیمت معتبر نیست');
    await expect(page.locator('#resultCount')).toContainText('۳ محصول');
    await page.locator('#resetFilters').click();
    await expect(page.locator('#filterFeedback')).toBeEmpty();
    await expect(page.locator('#resultCount')).toContainText('۶ محصول');
  });

  test('فیلترهای کاتالوگ در موبایل قابل استفاده‌اند و اسکرول افقی نمی‌سازند', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');
    await expect(page.locator('#resetFilters')).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
  });


  test('صفحه محصول: تنوع، قیمت، موجودی و سبد خرید به‌درستی کار می‌کنند', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('store_api_base_url', location.origin));
    await page.route('**/api/products/123/detail', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        item: { id: 123, name: 'کالای آزمایشی', category_name: 'نمونه', price_toman: 125000, original_price_toman: 150000, description: 'توضیحات آزمایشی', stock_quantity: 5 },
        images: [{ image_url: 'https://images.example.test/main.svg', alt_text: 'تصویر اصلی' }],
        rating: { average: 8, count: 2 },
        reviews: [{ full_name: 'خریدار نمونه', rating: 99, body: 'نظر آزمایشی' }],
        similar_products: [{ id: 124, name: 'محصول مشابه', price_toman: 50000, image_url: 'javascript:alert(1)' }],
        complementary_products: []
      })
    }));
    await page.route('**/api/products/123/variants', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ items: [
        { id: 7, price_toman: 130000, stock_quantity: 3, option_values: { 'رنگ': 'مشکی' } },
        { id: 8, price_toman: 140000, stock_quantity: 0, option_values: { 'رنگ': 'سفید' } },
        { id: 9, price_toman: '999999999999999999999', stock_quantity: 1.5, option_values: { 'رنگ': 'نامعتبر' } }
      ] })
    }));
    await page.route('https://images.example.test/**', route => route.fulfill({
      status: 200, contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>'
    }));

    await page.goto('/product.html?id=123');
    await expect(page.locator('#productName')).toHaveText('کالای آزمایشی');
    await expect(page.locator('#ratingStars')).toHaveText('★★★★★');
    await expect(page.locator('#similarProducts img')).toHaveCount(0);
    await expect(page.locator('#variantControl')).toBeVisible();
    await expect(page.locator('#productVariant option')).toHaveCount(2);
    await expect(page.locator('#currentPrice')).toContainText('۱۳۰٬۰۰۰');

    await page.locator('#productVariant').selectOption('8');
    await expect(page.locator('#addToCart')).toBeDisabled();
    await page.locator('#productVariant').selectOption('7');
    await expect(page.locator('#addToCart')).toBeEnabled();
    await page.locator('#addToCart').click();
    await expect(page.locator('#purchaseStatus')).toContainText('به سبد خرید آزمایشی اضافه شد');
    const cart = await page.evaluate(() => JSON.parse(localStorage.getItem('online_store_cart_v1') || '{}'));
    expect(cart['variant-7'].quantity).toBe(1);
    expect(cart['variant-7'].price).toBe(130000);
  });

  test('بزرگ‌نمایی تصویر با صفحه‌کلید باز و بسته می‌شود و تمرکز برمی‌گردد', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('store_api_base_url', location.origin));
    await page.route('**/api/products/321/detail', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ item: { id: 321, name: 'محصول تصویر', price_toman: 1000, stock_quantity: 1 },
        images: [{ image_url: 'https://images.example.test/photo.svg', alt_text: 'عکس کالا' }] })
    }));
    await page.route('https://images.example.test/**', route => route.fulfill({
      status: 200, contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>'
    }));
    await page.goto('/product.html?id=321');
    const zoom = page.locator('#zoomImage');
    await zoom.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#imageLightbox')).toBeVisible();
    await expect(page.locator('#imageLightbox')).toHaveAttribute('aria-modal', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('#imageLightbox')).toBeHidden();
    await expect(zoom).toBeFocused();
  });

});

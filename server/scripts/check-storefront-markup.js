'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = (file) => fs.readFileSync(file, 'utf8');
const home = read('prototype/index.html');
const product = read('prototype/product.html');
const productScript = read('prototype/product-detail.js');
const storefrontScript = read('prototype/app.js');
const homeCss = read('prototype/style.css') + '\n' + read('prototype/storefront-enhancements.css');
const productCss = read('prototype/product-detail.css');

assert.match(home, /<html lang="fa" dir="rtl">/, 'Storefront must be Persian and RTL');
assert.match(home, /<title>یاران سلام \| فروشگاه اینترنتی<\/title>/, 'Storefront title must use Yaran Salam branding');
assert.match(home, /id="main-content"/, 'Storefront must expose a main-content landmark');
assert.match(home, /class="skip-link"/, 'Storefront must provide a skip link');

assert.match(homeCss, /--accent:#174f3d/, 'Storefront must use the Yaran Salam evergreen accent');
assert.match(homeCss, /\.promo-slider\{[^}]*border-radius:22px/, 'Desktop hero must use the premium banner treatment');
assert.match(homeCss, /\.search-box:focus-within/, 'Search must expose a visible keyboard focus state');
assert.match(homeCss, /\.product-card:hover/, 'Product cards must provide restrained hover feedback');
assert.match(homeCss, /\.product-art\{width:100%;height:100%;display:block;object-fit:cover/, 'Product imagery must use consistent cover cropping');
assert.match(homeCss, /@media\(max-width:420px\)[\s\S]*?\.product-grid,\.showcase-products\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/, 'Small phones must retain a two-column product grid');
assert.match(homeCss, /@media\(prefers-reduced-motion:reduce\)/, 'Storefront must respect reduced-motion preferences');


const productImages = [...home.matchAll(/<img class="product-art"[^>]*>/g)].map(([tag]) => tag);
assert.equal(productImages.length, 6, 'Expected six sample product images');
for (const [index, tag] of productImages.entries()) {
  assert.match(tag, /\balt="[^"]+"/, 'Product image ' + (index + 1) + ' needs alternative text');
  assert.match(tag, /\bwidth="\d+"/, 'Product image ' + (index + 1) + ' needs width');
  assert.match(tag, /\bheight="\d+"/, 'Product image ' + (index + 1) + ' needs height');
  assert.match(tag, /\bsrc="https:\/\//, 'Product image ' + (index + 1) + ' must use HTTPS');
}
const heroImages = [...home.matchAll(/<img class="promo-art"[^>]*>/g)].map(([tag]) => tag);
assert.equal(heroImages.length, 3, 'Expected three promotional banner images');
for (const [index, tag] of heroImages.entries()) {
  assert.match(tag, /\balt="[^"]+"/, 'Banner image ' + (index + 1) + ' needs alternative text');
  assert.match(tag, /\bwidth="\d+"/, 'Banner image ' + (index + 1) + ' needs width');
  assert.match(tag, /\bheight="\d+"/, 'Banner image ' + (index + 1) + ' needs height');
}
const categories = [...home.matchAll(/<button class="category-card[^"]*"[^>]*>[\s\S]*?<\/button>/g)].map(([card]) => card);
assert.equal(categories.length, 6, 'Expected six category cards');
assert.ok(categories.every((card) => card.includes('<svg')), 'Every category card must use a consistent SVG icon');

assert.match(product, /<title>جزئیات محصول \| یاران سلام<\/title>/, 'Product page must use Yaran Salam branding');
assert.match(product, /class="pd-skip-link"/, 'Product page must provide a skip link');
assert.match(product, /id="main-content"/, 'Product page must expose a main-content landmark');
assert.match(product, /id="compatibilitySection" hidden/, 'Product page must include a hidden-until-needed motorcycle compatibility section');
assert.match(product, /id="compatibilityList" class="pd-chips"/, 'Product page must provide a compatibility list container');
assert.match(productScript, /const compatibility=\(data\.compatibility\|\|\[\]\)/, 'Product compatibility must be rendered from the detail API');
assert.match(productScript, /compatibilitySection'\)\.hidden=!compatibility\.length/, 'Empty compatibility data must stay hidden');
assert.match(product, /role="dialog" aria-modal="true" aria-label="نمایش بزرگ تصویر محصول"/, 'Product image lightbox must expose accessible dialog semantics');
assert.match(productScript, /lightboxReturnFocus/, 'Product image lightbox must restore focus after closing');
assert.match(productScript, /if\(e\.key==='Tab'\)/, 'Product image lightbox must contain keyboard focus');
assert.match(productScript, /url\.startsWith\('https:\/\/'\)\|\|local/, 'Remote product images must use HTTPS');
assert.doesNotMatch(productScript, /url\.startsWith\('http:\/\/'\)/, 'Insecure HTTP product images must be rejected');
assert.match(productScript, /function renderGallery\(images\)/, 'Product gallery must rebuild thumbnails when images change');
assert.match(productScript, /baseImages=\[\]/, 'Base product images must be preserved across variant changes');
assert.match(productScript, /renderGallery\(variantImage\?\[\{url:variantImage,alt:/, 'Variant image selection must fall back to the base gallery');
assert.match(productScript, /const imageUrl=safeImageUrl\(p\.image_url\)/, 'Related product images must use the same safe URL validation');
assert.match(productScript, /\| یاران سلام/, 'Dynamic product title must use Yaran Salam branding');
assert.match(storefrontScript, /function getCartStockIssues\(\)/, 'Cart must detect quantities above known stock');
assert.match(storefrontScript, /function blockCheckoutForKnownStockIssues\(\)/, 'Checkout must stop when saved cart quantity exceeds known stock');
assert.match(storefrontScript, /موجودی تغییر کرده؛ تعداد را اصلاح کن/, 'Cart must explain stale stock to the customer');
assert.match(storefrontScript, /checkoutIdempotencyKey\(payload\)/, 'Checkout retries must reuse a stable idempotency key');
assert.match(storefrontScript, /async function refreshCartPricesAndStock\(\)/, 'Checkout must refresh live prices and stock');
assert.match(storefrontScript, /\/api\/products\/.*\/detail/, 'Checkout refresh must read current product details');
assert.match(storefrontScript, /\/api\/products\/.*\/variants/, 'Checkout refresh must read current variant prices and stock');
assert.match(storefrontScript, /قیمت یا موجودی کالا تغییر کرده/, 'Customer must be asked to review cart when live values change');
assert.match(storefrontScript, /هنوز تعیین نشده/, 'Customer order history must not display an unquoted shipping fee as zero');
assert.match(storefrontScript, /جمع فعلی کالاها \(موقت\)/, 'Order history must mark subtotal as provisional before shipping quote');
assert.match(storefrontScript, /paid:'پرداخت‌شده',preparing:'در حال آماده‌سازی'/, 'Customer order status labels must match backend payment and preparation states');
assert.match(storefrontScript, /مبلغ سفارش؛ هزینه ارسال رد شده/, 'Order history must not label a rejected shipping quote as a final payable amount');
assert.match(storefrontScript, /هزینه ارسال رد شده است؛ این مبلغ نهایی قابل پرداخت نیست/, 'Order history must explain that rejected shipping quotes are not final');

assert.match(storefrontScript, /هزینه ارسال هنوز اعلام نشده است؛ مبلغ زیر نهایی نیست/, 'Invoice must warn when shipping has not been quoted');
assert.match(storefrontScript, /هزینه ارسال اعلام شده اما هنوز توسط مشتری تأیید نشده است/, 'Invoice must distinguish an unapproved shipping quote');
assert.match(storefrontScript, /هزینه ارسال رد شده است؛ این برگه مبلغ قابل پرداخت نهایی نیست/, 'Invoice must not imply a payable total after a rejected shipping quote');

assert.match(home, /جمع کالاها/, 'Cart must label the item subtotal clearly');
assert.match(home, /id="cartShipping">پس از بررسی فروشگاه/, 'Cart must not imply shipping is free before the store quotes it');
assert.match(home, /id="cartGrandTotal">پس از تعیین هزینه ارسال/, 'Cart must keep the final total pending until shipping is known');
assert.match(homeCss, /cart-grand-total/, 'Cart final-total row must have a distinct visual treatment');


assert.match(homeCss, /:focus-visible/, 'Storefront must provide visible keyboard focus');
assert.match(productCss, /:focus-visible/, 'Product page must provide visible keyboard focus');

console.log('Storefront markup checks passed: Persian RTL, branding, image metadata, category icons and keyboard focus.');

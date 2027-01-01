'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');

const admin = fs.readFileSync('prototype/admin-live.html', 'utf8');
const demo = fs.readFileSync('prototype/admin-model-2.html', 'utf8');
const basalamDemo = fs.readFileSync('prototype/basalam-import-demo.html', 'utf8');
const importer = fs.readFileSync('server/src/product-imports.js', 'utf8');
const basalamAdapter = fs.readFileSync('server/src/basalam-public-import.js', 'utf8');

for (const id of [
  'bulkImportSource', 'basalamBoothUrl', 'fetchBasalamBoothButton',
  'fetchNextBasalamPageButton', 'previewBulkImportButton',
  'commitBulkImportButton', 'saveBulkImportDraftButton',
  'bulkImportDraftSelect', 'refreshBasalamHistoryButton',
  'checkBasalamChangesButton', 'bulkImportMarkupPercent',
  'applyBasalamMarkupButton', 'bulkImportMarkupStatus'
]) {
  assert.ok(admin.includes('id="' + id + '"'), 'Missing bulk-import control: ' + id);
}

assert.match(admin, /\/api\/admin\/product-imports\/basalam\/preview/);
assert.match(admin, /\/api\/admin\/product-imports\/basalam\/commit/);
assert.match(admin, /\/api\/admin\/product-imports\/drafts/);
assert.match(admin, /\/api\/admin\/product-imports\/basalam\/runs/);
assert.match(admin, /\/api\/admin\/product-imports\/basalam\/changes/);
assert.match(admin, /bulkImportBasalamNextOffset/);
assert.match(admin, /دریافت ۵۰۰ محصول بعدی/);
assert.match(admin, /تصویر باز نشد/);
assert.match(admin, /x\.duplicate\?' disabled'/);
assert.match(admin, /stockDisabled=.*bulkImportSource.*basalam/);
assert.match(admin, /edited_items:editedItems/);
assert.match(admin, /edited_items:bulkImportDraftItems/);
assert.match(admin, /markup_percent:Number\(importDigits\(\$\('bulkImportMarkupPercent'\)\.value\)\)/);
assert.match(admin, /sourceMeta\.markup_percent/);
assert.match(admin, /const priceWithMarkup=value=>Math\.round\(Number\(value\|\|0\)\*\(100\+percent\)\/100\)/);
assert.match(admin, /price_toman:priceWithMarkup\(base\.price_toman\)/);
assert.match(admin, /priceWithMarkup\(base\.variants\?\.\[variantIndex\]\?\.price_toman\?\?variant\.price_toman\)/);
assert.match(admin, /تکراری قطعی؛ رد می‌شود/);
assert.match(admin, /موجودی همه تنوع‌ها صفر می‌ماند/);

assert.match(importer, /allowRoles\('owner', 'manager', 'catalog'\)/);
assert.match(importer, /BEGIN/);
assert.match(importer, /COMMIT/);
assert.match(importer, /ROLLBACK/);
assert.match(importer, /source_product_id/);
assert.match(importer, /product_images/);
assert.match(basalamAdapter, /const CORE_HOST = 'core\.basalam\.com'/);
assert.match(basalamAdapter, /const SEARCH_HOST = 'services\.basalam\.com'/);
assert.match(basalamAdapter, /redirect: 'error'/);
assert.match(basalamAdapter, /MAX_PRODUCTS = 500/);
assert.ok(demo.includes('href="basalam-import-demo.html"'));
assert.match(basalamDemo, /نسخه نمایشی/);
assert.match(basalamDemo, /هیچ محصول واقعی ثبت نخواهد شد/);
assert.ok(basalamDemo.includes('href="./admin-live.html#bulkProductImport"'));

const addMarkup = (price, percent) => Math.round(Number(price || 0) * (100 + percent) / 100);
assert.equal(addMarkup(1000, 15), 1150);
assert.equal(addMarkup(1001, 15), 1151);
assert.equal(addMarkup(0, 15), 0);
assert.equal(addMarkup(1000, 0), 1000);
assert.equal(addMarkup(1000, 200), 3000);

console.log('Bulk import UI checks passed: Basalam pagination, safe preview, duplicate/image safeguards, draft resume and non-compounding price markup.');

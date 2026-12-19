const fs = require('node:fs');
const assert = require('node:assert/strict');

const index = fs.readFileSync('server/src/index.js', 'utf8');
const variants = fs.readFileSync('server/src/variants.js', 'utf8');
const adminUi = fs.readFileSync('prototype/admin-live.html', 'utf8');
const operations = fs.readFileSync('server/src/operations-extra.js', 'utf8');

assert.match(index, /req\.admin\.role === 'warehouse'[\s\S]{0,180}price_toman/);
assert.match(index, /دلیل تغییر را وارد کن/);
assert.match(index, /product\.update','product'/);
assert.match(index, /product\.create','product'/);
assert.match(index, /product\.deactivate','product'/);
assert.match(index, /stock_change_note/);
assert.match(variants, /variant\.update','product_variant'/);
assert.match(variants, /variant\.deactivate','product_variant'/);
assert.match(variants, /req\.admin\.role === 'warehouse'[\s\S]{0,180}stock_quantity/);
assert.match(variants, /برای تغییر موجودی تنوع، دلیل تغییر را وارد کن/);
assert.match(variants, /\/api\/admin\/variants\/:variantId\/history/);
assert.match(adminUi, /function applyRoleNavigation\(role\)/);
assert.doesNotMatch(adminUi, /\$\('productTools'\)\.classList\.remove\('hidden'\)/);
assert.match(adminUi, /currentAdmin\?\.role==='support'\)actions='فقط مشاهده'/);
assert.match(adminUi, /warehouse:\['inventory','returns'\]/);
assert.match(adminUi, /currentAdmin\?\.role==='warehouse'\)actions=item\.status==='approved'/);
assert.match(operations, /\/api\/admin\/returns\/:id\/review',requireAdmin,allowRoles\('owner','manager','orders'\)/);
assert.match(operations, /\/api\/admin\/returns\/:id\/refund',requireAdmin,allowRoles\('owner','manager','orders'\)/);

console.log('Admin role and stock-safety assertions passed.');

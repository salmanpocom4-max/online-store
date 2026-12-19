'use strict';
const assert = require('node:assert/strict');
const { canonicalImageKey, buildImportPreview } = require('../src/product-name-matching');

const sameImage = 'https://cdn.example.com/products/lamp.jpg?size=large';
const normalized = canonicalImageKey('https://CDN.example.com/products/lamp.jpg?size=large#preview');
assert.equal(normalized, sameImage);
assert.equal(canonicalImageKey('http://cdn.example.com/products/lamp.jpg'), null);
assert.equal(canonicalImageKey('not-a-url'), null);

const existing = [
  { name: 'چراغ جلو موتورسیکلت', sku: 'LAMP-1', slug: 'lamp-1', image_url: sameImage },
  { name: 'آینه موتور', sku: 'MIRROR-1', slug: 'mirror-1', image_url: 'https://cdn.example.com/mirror.jpg' }
];
const preview = buildImportPreview([
  { name: 'چراغ عقب موتورسیکلت', sku: 'LAMP-2', slug: 'lamp-2', image_url: sameImage },
  { name: 'محصول تازه اول', sku: 'NEW-1', slug: 'new-1', image_url: 'https://cdn.example.com/shared.jpg' },
  { name: 'محصول تازه دوم', sku: 'NEW-2', slug: 'new-2', image_url: 'https://cdn.example.com/shared.jpg' },
  { name: 'محصول بدون عکس', sku: 'NEW-3', slug: 'new-3', image_url: null }
], existing);

assert.equal(preview[0].duplicate, false, 'same image must not be an automatic hard duplicate');
assert.equal(preview[0].possible_duplicate, true);
assert.equal(preview[0].action, 'review');
assert.equal(preview[0].image_matches.length, 1);
assert.equal(preview[0].image_matches[0].name, 'چراغ جلو موتورسیکلت');
assert.equal(preview[1].possible_duplicate, false);
assert.equal(preview[2].possible_duplicate, true, 'same image within the current batch needs review');
assert.equal(preview[2].image_matches[0].name, 'محصول تازه اول');
assert.equal(preview[3].possible_duplicate, false);
console.log('Basalam image duplicate review checks passed.');

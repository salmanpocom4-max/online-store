'use strict';

const assert = require('node:assert/strict');
const { sellingPrice, syncConnection } = require('../src/supplier-sync');

class FakeDatabase {
  constructor() {
    this.products = new Map();
    this.variants = new Map();
    this.links = new Map();
    this.nextProductId = 1;
    this.connectionUpdates = [];
    this.existingMatches = [];
  }

  async connect() {
    const db = this;
    return {
      async query(sql, params = []) {
        const q = sql.replace(/\s+/g, ' ').trim();
        if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rows: [], rowCount: null };
        if (q.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [{}], rowCount: 1 };
        if (q.startsWith('SELECT product_id FROM supplier_sync_products')) {
          const id = db.links.get(String(params[1]));
          return { rows: id ? [{ product_id: id }] : [], rowCount: id ? 1 : 0 };
        }
        if (q.startsWith('SELECT id FROM products WHERE sku=$1 OR slug=$2')) {
          return { rows: db.existingMatches.map(id => ({ id })), rowCount: db.existingMatches.length };
        }
        if (q.startsWith('INSERT INTO products')) {
          const id = db.nextProductId++;
          db.products.set(id, {
            id, name: params[0], sku: params[1], slug: params[2],
            description: params[3], price_toman: params[4],
            stock_quantity: 0, image_url: params[5], created_by: params[6]
          });
          return { rows: [{ id }], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO supplier_sync_products')) {
          db.links.set(String(params[1]), params[2]);
          return { rows: [], rowCount: 1 };
        }
        if (q.startsWith('SELECT id FROM products WHERE id=$1')) {
          const row = db.products.get(Number(params[0]));
          return { rows: row ? [{ id: row.id }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('UPDATE products SET price_toman=$1')) {
          const row = db.products.get(Number(params[1]));
          if (!row || row.price_toman === params[0]) return { rows: [], rowCount: 0 };
          row.price_toman = params[0];
          return { rows: [{ id: row.id }], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO product_variants')) {
          const [productId, sku, optionValues, optionSignature, price, imageUrl] = params;
          const old = db.variants.get(sku);
          if (!old) {
            db.variants.set(sku, {
              product_id: productId, sku, option_values: JSON.parse(optionValues),
              option_signature: optionSignature, price_toman: price,
              stock_quantity: 0, image_url: imageUrl
            });
            return { rows: [{ id: db.variants.size }], rowCount: 1 };
          }
          if (old.product_id !== productId || old.price_toman === price) return { rows: [], rowCount: 0 };
          old.price_toman = price;
          return { rows: [{ id: db.variants.size }], rowCount: 1 };
        }
        if (q.startsWith('UPDATE supplier_sync_connections')) {
          db.connectionUpdates.push(params);
          return { rows: [], rowCount: 1 };
        }
        throw new Error('Unexpected SQL in isolated test: ' + q);
      },
      release() {}
    };
  }
}

async function main() {
  assert.equal(sellingPrice(100000, 15), 115000);
  assert.equal(sellingPrice(999, 15), 1149);
  assert.throws(() => sellingPrice(-1, 15));
  assert.throws(() => sellingPrice(100, 201));

  const db = new FakeDatabase();
  const connection = {
    id: 12, booth_url: 'https://basalam.com/testbooth',
    booth_identifier: 'testbooth', markup_percent: '15.00',
    interval_minutes: 360, created_by: 1
  };
  let sourcePrice = 100000;
  let sourceVariantPrice = 50000;
  const calls = [];
  const fetchBooth = async (_url, options) => {
    calls.push(options);
    return {
      booth_product_count: 1,
      vendor: { name: 'غرفه آزمایشی' },
      items: [{
        source_product_id: '90001', sku: 'basalam-90001',
        slug: 'basalam-90001', name: 'محصول آزمایشی',
        description: 'توضیح اولیه', price_toman: sourcePrice,
        image_url: null,
        variants: [{
          sku: 'basalam-90001-v1',
          option_values: { رنگ: 'آبی' },
          price_toman: sourceVariantPrice,
          image_url: null
        }]
      }]
    };
  };

  const first = await syncConnection(db, connection, fetchBooth);
  assert.equal(first.created, 1);
  assert.equal(first.updated, 0, 'New products must not also be counted as updated');
  assert.equal(first.fetched, 1);
  assert.equal(db.products.size, 1);
  const product = [...db.products.values()][0];
  const variant = db.variants.get('basalam-90001-v1');
  assert.equal(product.price_toman, 115000);
  assert.equal(variant.price_toman, 57500);
  assert.equal(product.stock_quantity, 0);
  assert.equal(variant.stock_quantity, 0);

  // Simulate manual inventory and description changes made by the store.
  product.stock_quantity = 8;
  product.description = 'توضیح مدیر فروشگاه';
  variant.stock_quantity = 4;
  sourcePrice = 120000;
  sourceVariantPrice = 60000;

  const second = await syncConnection(db, connection, fetchBooth);
  assert.equal(second.created, 0);
  assert.equal(second.updated, 1);
  assert.equal(second.variants_updated, 1);
  assert.equal(db.products.size, 1);
  assert.equal(product.price_toman, 138000);
  assert.equal(variant.price_toman, 69000);
  assert.equal(product.stock_quantity, 8);
  assert.equal(variant.stock_quantity, 4);
  assert.equal(product.description, 'توضیح مدیر فروشگاه');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].offset, 0);
  assert.equal(db.connectionUpdates.length, 2);

  // Exercise the supplier's multi-page loop beyond the first 500 products.
  const pagingDb = new FakeDatabase();
  const pagingCalls = [];
  const pagingFetch = async (_url, options) => {
    pagingCalls.push(options.offset);
    const start = options.offset;
    const count = Math.min(options.limit, 1201 - start);
    return {
      booth_product_count: 1201,
      vendor: { name: 'غرفه صفحه‌بندی آزمایشی' },
      items: Array.from({ length: count }, (_, index) => {
        const id = start + index + 1;
        return {
          source_product_id: String(id),
          sku: 'basalam-page-' + id,
          slug: 'basalam-page-' + id,
          name: 'محصول صفحه ' + id,
          description: null,
          price_toman: 1000 + id,
          image_url: null,
          variants: []
        };
      })
    };
  };
  const paged = await syncConnection(pagingDb, connection, pagingFetch);
  assert.deepEqual(pagingCalls, [0, 500, 1000]);
  assert.equal(paged.fetched, 1201);
  assert.equal(paged.created, 1201);
  assert.equal(paged.updated, 0);
  assert.equal(paged.truncated, false);
  assert.equal(pagingDb.products.size, 1201);

  // Large catalogs continue from a persisted cursor until every product has been covered.
  const largeDb = new FakeDatabase();
  const largeCalls = [];
  const largeConnection = { ...connection, next_offset: 0 };
  const largeFetch = async (_url, options) => {
    largeCalls.push(options.offset);
    const count = Math.min(options.limit, 12001 - options.offset);
    return {
      booth_product_count: 12001,
      scanned_count: count,
      vendor: { name: 'غرفه بزرگ آزمایشی' },
      items: Array.from({ length: count }, (_, index) => {
        const id = options.offset + index + 1;
        return {
          source_product_id: String(id),
          sku: 'basalam-large-' + id,
          slug: 'basalam-large-' + id,
          name: 'محصول بزرگ ' + id,
          description: null,
          price_toman: 2000 + id,
          image_url: null,
          variants: []
        };
      })
    };
  };
  const runLargeBatch = async () => {
    const result = await syncConnection(largeDb, largeConnection, largeFetch);
    largeConnection.next_offset = result.next_offset;
    return result;
  };
  const largeFirst = await runLargeBatch();
  assert.equal(largeFirst.fetched, 5000);
  assert.equal(largeFirst.next_offset, 5000);
  assert.equal(largeFirst.truncated, true);
  assert.deepEqual(largeCalls, Array.from({ length: 10 }, (_, index) => index * 500));
  const largeSecond = await runLargeBatch();
  assert.equal(largeSecond.fetched, 5000);
  assert.equal(largeSecond.next_offset, 10000);
  assert.equal(largeSecond.truncated, true);
  assert.deepEqual(largeCalls.slice(10), Array.from({ length: 10 }, (_, index) => 5000 + index * 500));
  const largeThird = await runLargeBatch();
  assert.equal(largeThird.fetched, 2001);
  assert.equal(largeThird.next_offset, 0, 'Cursor resets only after the whole booth has been scanned');
  assert.equal(largeThird.truncated, false);
  assert.deepEqual(largeCalls.slice(20), [10000, 10500, 11000, 11500, 12000]);
  assert.equal(largeDb.products.size, 12001, 'All products across batches must be imported exactly once');
  assert.equal(largeDb.connectionUpdates.at(-1)[3], 0);

  // If SKU and slug point to different existing products, refuse to guess.
  const ambiguousDb = new FakeDatabase();
  ambiguousDb.products.set(41, { id: 41, sku: 'sku-match', slug: 'other-slug', price_toman: 7000 });
  ambiguousDb.products.set(42, { id: 42, sku: 'other-sku', slug: 'slug-match', price_toman: 8000 });
  ambiguousDb.nextProductId = 43;
  ambiguousDb.existingMatches = [41, 42];
  const ambiguousFetch = async () => ({
    booth_product_count: 1,
    items: [{ source_product_id: '91001', sku: 'sku-match', slug: 'slug-match', name: 'محصول مبهم', price_toman: 5000, variants: [] }]
  });
  await assert.rejects(
    () => syncConnection(ambiguousDb, connection, ambiguousFetch),
    /بیش از یک محصول رسید/
  );
  assert.equal(ambiguousDb.links.size, 0, 'Ambiguous matches must not be linked');
  assert.equal(ambiguousDb.products.get(41).price_toman, 7000);
  assert.equal(ambiguousDb.products.get(42).price_toman, 8000);

  console.log('Supplier sync isolated checks passed: markup, repeat updates, pagination, resumable large-catalog batches, inventory preservation, and ambiguous-match protection.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

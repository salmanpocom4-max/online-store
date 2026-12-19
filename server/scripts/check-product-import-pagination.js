'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const createProductImportsRouter = require('../src/product-imports');

async function main() {
  process.env.JWT_SECRET = 'test-secret-for-basalam-pagination-only-0123456789';
  const calls = [];
  const pool = {
    async query(sql) {
      if (sql.includes('SELECT name,sku,slug FROM products')) return { rows: [] };
      throw new Error('Unexpected database query: ' + sql);
    }
  };
  const fetchBooth = async (_url, options) => {
    calls.push(options);
    const scanned = Math.max(0, Math.min(options.limit, 1201 - options.offset));
    return {
      booth_product_count: 1201,
      scanned_count: scanned,
      extracted_count: scanned,
      truncated: options.offset + scanned < 1201,
      detail_failures: 0,
      variant_product_count: 0,
      vendor: { name: 'غرفه آزمایشی' },
      items: Array.from({ length: Math.min(scanned, 1) }, (_, index) => ({
        name: 'محصول آزمایشی ' + options.offset + '-' + index,
        sku: 'test-' + options.offset + '-' + index,
        slug: 'test-' + options.offset + '-' + index,
        price_toman: 1000,
        stock_quantity: 0,
        description: '',
        image_url: null,
        variants: []
      }))
    };
  };
  const app = express();
  app.use(express.json());
  const requireAdmin = (_req, _res, next) => { _req.admin = { sub: 7 }; next(); };
  const allowRoles = () => (_req, _res, next) => next();
  app.use(createProductImportsRouter({ pool, requireAdmin, allowRoles, fetchBooth }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const [offset, expectedNext] of [[0, 500], [500, 1000], [1000, null]]) {
      const response = await fetch(base + '/api/admin/product-imports/basalam/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ booth_url: 'https://basalam.com/testbooth', offset })
      });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.offset, offset);
      assert.equal(body.next_offset, expectedNext);
      assert.equal(body.has_more, expectedNext !== null);
      assert.equal(body.truncated, expectedNext !== null);
      assert.equal(body.booth_product_count, 1201);
      assert.equal(body.items.length, 1);
    }
    const invalid = await fetch(base + '/api/admin/product-imports/basalam/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ booth_url: 'https://basalam.com/testbooth', offset: -1 })
    });
    assert.equal(invalid.status, 400);
    assert.deepEqual(calls.map(call => call.offset), [0, 500, 1000]);
    assert(calls.every(call => call.limit === 500));
    console.log('Basalam manual-import pagination checks passed: offsets 0/500/1000, next-page metadata, and invalid-offset rejection.');
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

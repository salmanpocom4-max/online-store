'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');

async function main() {
  process.env.JWT_SECRET = 'test-secret-for-basalam-pagination-only-0123456789';
  const routes = new Map();
  const fakeRouter = {
    get(path, ...handlers) { routes.set('GET ' + path, handlers); },
    post(path, ...handlers) { routes.set('POST ' + path, handlers); },
    delete(path, ...handlers) { routes.set('DELETE ' + path, handlers); }
  };
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === 'express') return { Router: () => fakeRouter };
    return originalLoad.call(this, request, parent, isMain);
  };
  let createRouter;
  try {
    createRouter = require('../src/product-imports');
  } finally {
    Module._load = originalLoad;
  }

  const calls = [];
  const pool = {
    async query(sql) {
      if (sql.includes('SELECT name,sku,slug,image_url FROM products')) return { rows: [] };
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
  createRouter({ pool, requireAdmin: (_req, _res, next) => next(),
    allowRoles: () => (_req, _res, next) => next(), fetchBooth });
  const handlers = routes.get('POST /api/admin/product-imports/basalam/preview');
  assert(handlers && handlers.length >= 1, 'Basalam preview route must be registered');
  const handler = handlers[handlers.length - 1];

  async function invoke(body) {
    let statusCode = 200, payload;
    const req = { body, admin: { sub: 7 } };
    const res = {
      status(code) { statusCode = code; return this; },
      json(value) { payload = value; return this; }
    };
    await handler(req, res);
    return { statusCode, payload };
  }

  for (const [offset, expectedNext] of [[0, 500], [500, 1000], [1000, null]]) {
    const response = await invoke({ booth_url: 'https://basalam.com/testbooth', offset });
    assert.equal(response.statusCode, 200);
    const body = response.payload;
    assert.equal(body.offset, offset);
    assert.equal(body.next_offset, expectedNext);
    assert.equal(body.has_more, expectedNext !== null);
    assert.equal(body.truncated, expectedNext !== null);
    assert.equal(body.booth_product_count, 1201);
    assert.equal(body.items.length, 1);
  }
  const invalid = await invoke({ booth_url: 'https://basalam.com/testbooth', offset: -1 });
  assert.equal(invalid.statusCode, 400);
  assert.deepEqual(calls.map(call => call.offset), [0, 500, 1000]);
  assert(calls.every(call => call.limit === 500));
  console.log('Basalam manual-import pagination checks passed: offsets 0/500/1000, next-page metadata, and invalid-offset rejection.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

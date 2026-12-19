const assert = require('node:assert/strict');
const { hasImageSignature, normalizeSuggestion, parseAssistantContent } = require('../src/product-ai');

assert.equal(hasImageSignature(Buffer.from([255,216,255,0]), 'image/jpeg'), true);
assert.equal(hasImageSignature(Buffer.from([0,1,2]), 'image/jpeg'), false);
assert.equal(hasImageSignature(Buffer.from([137,80,78,71,13,10,26,10]), 'image/png'), true);
assert.equal(hasImageSignature(Buffer.from('RIFF0000WEBP'), 'image/webp'), true);
assert.equal(hasImageSignature(Buffer.from('not an image'), 'image/png'), false);

const suggestion = normalizeSuggestion({
  name: 'چراغ جلو موتورسیکلت',
  slug: 'چراغ جلو / ۱۲۵',
  description: 'توضیح محصول',
  attributes: { 'نوع چراغ': 'جلو', 'نامعتبر': 42 },
  missing_information: ['مدل دقیق مشخص نیست']
});
assert.equal(suggestion.name, 'چراغ جلو موتورسیکلت');
assert.equal(suggestion.attributes['نوع چراغ'], 'جلو');
assert.equal(Object.hasOwn(suggestion.attributes, 'نامعتبر'), false);
assert.equal(suggestion.missing_information.length, 1);
assert.equal(suggestion.country_of_origin, '');
assert.equal(suggestion.technical_code, '');
assert.throws(() => normalizeSuggestion([]));
assert.equal(parseAssistantContent('{"name":"نمونه","attributes":{}}').name, 'نمونه');
assert.throws(() => parseAssistantContent('not-json'));
console.log('AI product suggestion validation checks passed.');

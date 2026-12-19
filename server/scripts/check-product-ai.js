const assert = require('node:assert/strict');
const {
  hasImageSignature,
  normalizeSuggestion,
  parseAssistantContent,
  buildGeminiRequest,
  parseGeminiResponse,
  GEMINI_MODEL,
  getProductAiConfig
} = require('../src/product-ai');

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

const request = buildGeminiRequest({
  prompt: 'چراغ جلو موتور',
  categories: ['چراغ موتورسیکلت'],
  brands: ['هوندا'],
  image: { mimeType: 'image/jpeg', data: 'YWJj' }
});
assert.equal(request.contents[0].parts[0].text.includes('چراغ جلو موتور'), true);
assert.deepEqual(request.contents[0].parts[1].inlineData, { mimeType: 'image/jpeg', data: 'YWJj' });
assert.equal(request.generationConfig.responseMimeType, 'application/json');
assert.equal(GEMINI_MODEL, 'gemini-3.5-flash-lite');
assert.deepEqual(getProductAiConfig({}), { provider: 'disabled', enabled: false, configured: false, mode: 'off' });
assert.deepEqual(getProductAiConfig({ PRODUCT_AI_PROVIDER: 'local' }), { provider: 'local', enabled: false, configured: false, mode: 'not-installed' });
assert.deepEqual(getProductAiConfig({ PRODUCT_AI_PROVIDER: 'gemini' }), { provider: 'gemini', enabled: false, configured: false, mode: 'remote-free-tier-only' });
assert.deepEqual(getProductAiConfig({ PRODUCT_AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-key' }), { provider: 'gemini', enabled: true, configured: true, mode: 'remote-free-tier-only' });
assert.equal(getProductAiConfig({ PRODUCT_AI_PROVIDER: 'openai', PRODUCT_AI_API_KEY: 'legacy-key' }).enabled, false);
assert.equal(JSON.stringify(request).includes('"purchase_cost"'), false);
assert.equal(JSON.stringify(request).includes('"profit_margin"'), false);

const parsed = parseGeminiResponse({
  candidates: [{ content: { parts: [{ text: '{"name":"نمونه محصول","description":"توضیح"}' }] } }]
});
assert.equal(parsed.name, 'نمونه محصول');
assert.throws(() => parseGeminiResponse({ candidates: [] }));
console.log('AI product suggestion validation checks passed.');

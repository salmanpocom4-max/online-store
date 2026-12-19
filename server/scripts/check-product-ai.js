const assert = require('node:assert/strict');
const {
  hasImageSignature,
  normalizeSuggestion,
  parseAssistantContent,
  buildGeminiRequest,
  parseGeminiResponse,
  GEMINI_MODEL,
  getProductAiConfig,
  getLocalAiEndpoint,
  buildLocalRequest,
  parseLocalResponse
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
assert.deepEqual(getProductAiConfig({ PRODUCT_AI_PROVIDER: 'local' }), { provider: 'local', enabled: false, configured: false, mode: 'not-installed', endpoint: null, model: '' });
assert.equal(getLocalAiEndpoint('https://example.com/api/chat'), null);
assert.equal(getLocalAiEndpoint('http://127.0.0.1:11434/api/chat'), 'http://127.0.0.1:11434/api/chat');
assert.equal(getLocalAiEndpoint('http://192.168.1.10:11434/api/chat'), null);
assert.equal(getLocalAiEndpoint('http://127.0.0.1:11434/other'), null);
assert.equal(getLocalAiEndpoint('http://user:pass@127.0.0.1:11434/api/chat'), null);
assert.equal(getLocalAiEndpoint('http://127.0.0.1:11434/api/chat?redirect=https://example.com'), null);
const localConfig = getProductAiConfig({ PRODUCT_AI_PROVIDER: 'local', LOCAL_AI_URL: 'http://127.0.0.1:11434/api/chat', LOCAL_AI_MODEL: 'llava' });
assert.equal(localConfig.enabled, true);
assert.equal(localConfig.mode, 'local-configured');
const localRequest = buildLocalRequest({ prompt: 'چراغ موتور', categories: [], brands: [], image: { data: 'YWJj' }, model: 'llava' });
assert.equal(localRequest.model, 'llava');
assert.deepEqual(localRequest.messages[0].images, ['YWJj']);
assert.equal(JSON.stringify(localRequest).includes('purchase_cost'), false);
assert.equal(parseLocalResponse({ message: { content: '{"name":"نمونه"}' } }).name, 'نمونه');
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

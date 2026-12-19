const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODEL + ':generateContent';

function hasImageSignature(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer)) return false;
  if (mimeType === 'image/jpeg') return buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  if (mimeType === 'image/png') return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (mimeType === 'image/webp') return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

function cleanText(value, maxLength) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function normalizeSuggestion(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ساختار پیشنهاد هوش مصنوعی معتبر نیست.');
  const attributes = {};
  if (value.attributes && typeof value.attributes === 'object' && !Array.isArray(value.attributes)) {
    for (const [key, raw] of Object.entries(value.attributes).slice(0, 30)) {
      const name = cleanText(key, 80);
      const item = cleanText(raw, 240);
      if (name && item) attributes[name] = item;
    }
  }
  const missing = Array.isArray(value.missing_information)
    ? value.missing_information.map(item => cleanText(item, 120)).filter(Boolean).slice(0, 12)
    : [];
  return {
    name: cleanText(value.name, 240),
    slug: cleanText(value.slug, 260).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff_-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, ''),
    description: cleanText(value.description, 1000),
    country_of_origin: cleanText(value.country_of_origin, 100),
    technical_code: cleanText(value.technical_code, 100),
    category_name: cleanText(value.category_name, 120),
    brand_name: cleanText(value.brand_name, 120),
    attributes,
    missing_information: missing
  };
}

function parseAssistantContent(content) {
  if (typeof content !== 'string' || !content.trim()) throw new Error('پاسخ هوش مصنوعی خالی بود.');
  const unfenced = content.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '');
  return normalizeSuggestion(JSON.parse(unfenced));
}

function buildGeminiRequest({ prompt, categories, brands, image }) {
  const instruction = [
    'You create a cautious Persian ecommerce product draft from user-provided text and/or a product photo.',
    'Return ONLY a JSON object with keys: name, slug, description, country_of_origin, technical_code, category_name, brand_name, attributes, missing_information.',
    'Write name, description, and attribute names/values in Persian. slug may use lowercase Latin letters, digits, Persian letters, hyphens, and underscores.',
    'Never invent a model, compatibility, dimensions, material, country, technical code, brand, or any factual specification not clearly supported by the image or user text.',
    'If a fact is uncertain, leave its field empty and mention it in missing_information.',
    'Use category_name and brand_name only when they clearly match one of the supplied choices; otherwise leave them empty.',
    'Do not generate price, stock, purchase cost, profit, discounts, customer information, or image URLs.',
    'Keep description factual, useful, concise, and free of unsupported promises.',
    'Available categories: ' + JSON.stringify(categories),
    'Available brands: ' + JSON.stringify(brands),
    'User notes: ' + (prompt || 'No additional notes.')
  ].join('\n');
  const parts = [{ text: instruction }];
  if (image) parts.push({ inlineData: { mimeType: image.mimeType, data: image.data } });
  return {
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json', maxOutputTokens: 1800 }
  };
}

function parseGeminiResponse(payload) {
  const parts = payload && payload.candidates && payload.candidates[0] &&
    payload.candidates[0].content && payload.candidates[0].content.parts;
  const content = Array.isArray(parts)
    ? parts.filter(part => part && typeof part.text === 'string').map(part => part.text).join('\n')
    : '';
  return parseAssistantContent(content);
}


function getLocalAiEndpoint(value) {
  try {
    const url = new URL(cleanText(value, 500));
    const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
    if (url.protocol !== 'http:' || !localHosts.has(url.hostname) ||
        url.username || url.password || url.search || url.hash ||
        url.pathname !== '/api/chat') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function buildLocalRequest({ prompt, categories, brands, image, model }) {
  const instruction = buildGeminiRequest({ prompt, categories, brands, image }).contents[0].parts[0].text;
  return {
    model,
    stream: false,
    format: 'json',
    options: { temperature: 0.2, num_predict: 1800 },
    messages: [{
      role: 'user',
      content: instruction,
      ...(image ? { images: [image.data] } : {})
    }]
  };
}

function parseLocalResponse(payload) {
  const content = payload && payload.message && payload.message.content;
  return parseAssistantContent(content);
}

function getProductAiConfig(env = process.env) {
  const requestedProvider = cleanText(env.PRODUCT_AI_PROVIDER, 32).toLowerCase() || 'disabled';
  if (requestedProvider === 'gemini') {
    const configured = Boolean(cleanText(env.GEMINI_API_KEY, 500));
    return { provider: 'gemini', enabled: configured, configured, mode: 'remote-free-tier-only' };
  }
  if (requestedProvider === 'local') {
    const endpoint = getLocalAiEndpoint(env.LOCAL_AI_URL);
    const model = cleanText(env.LOCAL_AI_MODEL, 120);
    const configured = Boolean(endpoint && model);
    return { provider: 'local', enabled: configured, configured, mode: configured ? 'local-configured' : 'not-installed', endpoint, model };
  }
  return {
    provider: requestedProvider === 'disabled' ? 'disabled' : 'disabled',
    enabled: false,
    configured: false,
    mode: requestedProvider === 'disabled' ? 'off' : 'invalid-provider'
  };
}

function createProductAiRouter({ requireAdmin, allowRoles }) {
  const express = require('express');
  const multer = require('multer');
  const rateLimit = require('express-rate-limit');
  const router = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 4, fieldSize: 12000 },
    fileFilter: (_req, file, callback) => {
      if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) return callback(new Error('فقط عکس JPG، PNG یا WebP پذیرفته می‌شود.'));
      callback(null, true);
    }
  });
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'تعداد درخواست‌های هوش مصنوعی زیاد است؛ کمی بعد دوباره تلاش کن.' }
  });

  router.get('/api/admin/products/ai-status', requireAdmin, allowRoles('owner', 'manager', 'catalog'), (_req, res) => {
    const config = getProductAiConfig();
    const message = config.mode === 'off'
      ? 'هوش مصنوعی فعلاً خاموش است؛ هیچ سرویس یا هزینه‌ای فعال نیست.'
      : config.mode === 'not-installed'
        ? 'برای اجرای محلی، نشانی امن مدل و نام مدل هنوز تنظیم نشده است.'
        : config.mode === 'local-configured'
          ? 'تنظیمات مدل محلی کامل است؛ در زمان استفاده باید سرویس روی همین سرور در دسترس باشد.'
        : config.mode === 'invalid-provider'
          ? 'تنظیم ارائه‌دهنده معتبر نیست؛ سرویس برای جلوگیری از هزینه متوقف است.'
          : config.configured
            ? 'ارائه‌دهنده Gemini تنظیم شده است؛ فقط در صورت داشتن سهمیه رایگان قابل استفاده است.'
            : 'ارائه‌دهنده Gemini انتخاب شده اما کلید آن تنظیم نشده است.';
    res.json({ provider: config.provider, enabled: config.enabled, configured: config.configured, mode: config.mode, message });
  });

  router.post('/api/admin/products/ai-suggest', requireAdmin, allowRoles('owner', 'manager', 'catalog'), limiter,
    (req, res, next) => upload.single('image')(req, res, error => {
      if (error) return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'حجم عکس بیشتر از ۵ مگابایت است.' : error.message });
      next();
    }),
    async (req, res) => {
      const config = getProductAiConfig();
      if (!config.enabled || !['gemini', 'local'].includes(config.provider)) {
        const error = config.mode === 'not-installed'
          ? 'تنظیمات اجرای محلی کامل نیست؛ هیچ سرویس پولی فعال نمی‌شود.'
          : 'هوش مصنوعی فعلاً غیرفعال است یا تنظیمات امن آن کامل نیست؛ هیچ سرویس پولی فعال نمی‌شود.';
        return res.status(503).json({ error });
      }
      const apiKey = config.provider === 'gemini' ? process.env.GEMINI_API_KEY : null;

      const prompt = cleanText(req.body.prompt, 1200);
      if (!prompt && !req.file) return res.status(400).json({ error: 'عکس یا توضیح محصول را ارسال کن.' });
      if (req.file && !hasImageSignature(req.file.buffer, req.file.mimetype)) {
        return res.status(400).json({ error: 'محتوای فایل با نوع عکس اعلام‌شده مطابقت ندارد.' });
      }
      let categories = [];
      let brands = [];
      try { categories = JSON.parse(cleanText(req.body.categories, 4000)); } catch {}
      try { brands = JSON.parse(cleanText(req.body.brands, 4000)); } catch {}
      if (!Array.isArray(categories)) categories = [];
      if (!Array.isArray(brands)) brands = [];
      categories = categories.filter(x => typeof x === 'string').map(x => cleanText(x, 120)).filter(Boolean).slice(0, 100);
      brands = brands.filter(x => typeof x === 'string').map(x => cleanText(x, 120)).filter(Boolean).slice(0, 100);

      const requestInput = {
        prompt,
        categories,
        brands,
        image: req.file ? { mimeType: req.file.mimetype, data: req.file.buffer.toString('base64') } : null
      };
      const body = config.provider === 'local'
        ? buildLocalRequest({ ...requestInput, model: config.model })
        : buildGeminiRequest(requestInput);
      try {
        const response = await fetch(config.provider === 'local' ? config.endpoint : GEMINI_ENDPOINT, {
          method: 'POST',
          redirect: config.provider === 'local' ? 'error' : 'follow',
          headers: { ...(apiKey ? { 'x-goog-api-key': apiKey } : {}), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(config.provider === 'local' ? 120000 : 45000)
        });
        if (!response.ok) {
          if (response.status === 429) {
            return res.status(503).json({ error: 'سهمیه رایگان فعلاً تمام شده یا سرویس شلوغ است. هیچ مسیر پولی فعال نمی‌شود؛ بعداً دوباره تلاش کن.' });
          }
          if (response.status === 403) {
            return res.status(503).json({ error: 'این کلید به سهمیه رایگان دسترسی ندارد. برای جلوگیری از هزینه، سرویس متوقف شد و پرداخت فعال نمی‌شود.' });
          }
          if (response.status === 400 || response.status === 404) {
            return res.status(503).json({ error: 'سرویس رایگان یا مدل در دسترس نیست؛ هیچ جایگزین پولی استفاده نمی‌شود.' });
          }
          return res.status(502).json({ error: 'سرویس هوش مصنوعی پاسخ موفق نداد.' });
        }
        const payload = await response.json();
        const suggestion = config.provider === 'local' ? parseLocalResponse(payload) : parseGeminiResponse(payload);
        if (!suggestion.name && !suggestion.description && !Object.keys(suggestion.attributes).length) {
          return res.status(502).json({ error: 'اطلاعات کافی برای ساخت پیشنهاد پیدا نشد؛ توضیح بیشتری وارد کن.' });
        }
        return res.json({ suggestion });
      } catch (error) {
        return res.status(502).json({ error: error && error.name === 'TimeoutError' ? 'پاسخ هوش مصنوعی بیش از حد طول کشید؛ دوباره تلاش کن.' : 'ارتباط با سرویس رایگان هوش مصنوعی برقرار نشد یا پاسخ آن قابل‌خواندن نبود.' });
      }
    }
  );
  return router;
}

module.exports = createProductAiRouter;
module.exports.hasImageSignature = hasImageSignature;
module.exports.normalizeSuggestion = normalizeSuggestion;
module.exports.parseAssistantContent = parseAssistantContent;
module.exports.buildGeminiRequest = buildGeminiRequest;
module.exports.parseGeminiResponse = parseGeminiResponse;
module.exports.GEMINI_MODEL = GEMINI_MODEL;
module.exports.getProductAiConfig = getProductAiConfig;
module.exports.getLocalAiEndpoint = getLocalAiEndpoint;
module.exports.buildLocalRequest = buildLocalRequest;
module.exports.parseLocalResponse = parseLocalResponse;

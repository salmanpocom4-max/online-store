function normalizeComparableName(value) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

function compareProductNames(left, right) {
  const a = normalizeComparableName(left).split(' ').filter(Boolean);
  const b = normalizeComparableName(right).split(' ').filter(Boolean);
  if (!a.length || !b.length) return 0;
  const setA = new Set(a), setB = new Set(b);
  let overlap = 0;
  for (const token of setA) if (setB.has(token)) overlap++;
  return (2 * overlap) / (setA.size + setB.size);
}

function canonicalImageKey(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:') return null;
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();
    return url.toString();
  } catch (_error) {
    return null;
  }
}

function buildImportPreview(items, existingRows) {
  const existingSkus = new Set(existingRows.map(x => x.sku).filter(Boolean));
  const existingSlugs = new Set(existingRows.map(x => x.slug).filter(Boolean));
  const seenSkus = new Set(), seenSlugs = new Set();
  const candidates = existingRows.filter(x => x.name).map(x => ({ name: x.name, sku: x.sku || null, image_url: x.image_url || null }));
  return items.map((item, index) => {
    const duplicate = Boolean((item.sku && (existingSkus.has(item.sku) || seenSkus.has(item.sku))) ||
      existingSlugs.has(item.slug) || seenSlugs.has(item.slug));
    const possibleDuplicates = duplicate ? [] : candidates
      .map(candidate => ({ ...candidate, similarity: compareProductNames(item.name, candidate.name) }))
      .filter(candidate => candidate.similarity >= 0.72)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 3)
      .map(candidate => ({ name: candidate.name, sku: candidate.sku,
        similarity: Math.round(candidate.similarity * 100) }));
    const imageKey = canonicalImageKey(item.image_url);
    const imageMatches = imageKey ? candidates
      .filter(candidate => canonicalImageKey(candidate.image_url) === imageKey)
      .slice(0, 5)
      .map(candidate => ({ name: candidate.name, sku: candidate.sku || null })) : [];
    if (item.sku) seenSkus.add(item.sku);
    seenSlugs.add(item.slug);
    candidates.push({ name: item.name, sku: item.sku, image_url: item.image_url || null });
    const needsReview = possibleDuplicates.length > 0 || imageMatches.length > 0;
    return { row: index + 1, ...item, duplicate, possible_duplicate: needsReview,
      possible_duplicates: possibleDuplicates, image_matches: imageMatches,
      action: duplicate ? 'skip' : needsReview ? 'review' : 'create' };
  });
}

module.exports = { normalizeComparableName, compareProductNames, canonicalImageKey, buildImportPreview };

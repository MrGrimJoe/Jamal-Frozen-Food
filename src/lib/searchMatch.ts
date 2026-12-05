import type { Category, Product } from '../shared/types.ts';

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[-_/.,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a === b) return true;
  let i = 0;
  let j = 0;
  let diffs = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      diffs += 1;
      if (diffs > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < a.length || j < b.length) diffs += 1;
  return diffs <= 1;
}

function tokenMatchesWordList(token: string, words: string[], compactText: string): number {
  if (!token) return 0;
  // Exact word prefix match
  for (const w of words) {
    if (w.startsWith(token)) return 3;
  }
  // Substring anywhere in words or compact text
  for (const w of words) {
    if (w.includes(token)) return 2;
  }
  if (compactText.includes(token)) return 2;

  // Mild typo tolerance for tokens of 4+ chars (e.g. "partha" -> "paratha")
  if (token.length >= 4) {
    for (const w of words) {
      if (w.length >= 4) {
        if (editDistanceAtMostOne(token, w)) return 1;
        if (w.length > token.length && editDistanceAtMostOne(token, w.slice(0, token.length))) {
          return 1;
        }
      }
    }
  }
  return 0;
}

export function scoreProductMatch(
  product: Product,
  rawQuery: string,
  categoryName = ''
): number {
  const qNorm = normalizeText(rawQuery);
  if (!qNorm) return 1;

  // Brand and size are part of what people type ("nuggets large", "kn"), so match against the full label.
  const nameNorm = normalizeText(`${product.brand ?? ''} ${product.name} ${product.size_label ?? ''}`);
  const skuNorm = normalizeText(product.sku);
  const barcodeNorm = normalizeText(product.barcode ?? '');
  const catNorm = normalizeText(categoryName);
  const descNorm = normalizeText(product.description ?? '');

  const compactQuery = qNorm.replace(/\s+/g, '');
  const compactName = nameNorm.replace(/\s+/g, '');

  // High-priority direct substring matches
  if (nameNorm === qNorm) return 150;
  if (skuNorm === qNorm || (barcodeNorm && barcodeNorm === qNorm)) return 145;
  if (nameNorm.startsWith(qNorm)) return 130;
  if (nameNorm.includes(qNorm) || compactName.includes(compactQuery)) return 115;
  if (skuNorm.includes(qNorm) || (barcodeNorm && barcodeNorm.includes(qNorm))) return 105;

  const tokens = qNorm.split(' ').filter(Boolean);
  if (tokens.length === 0) return 1;

  const nameWords = nameNorm.split(' ').filter(Boolean);
  const metaWords = [
    ...skuNorm.split(' '),
    ...barcodeNorm.split(' '),
    ...catNorm.split(' '),
    ...descNorm.split(' '),
  ].filter(Boolean);
  const allWords = [...nameWords, ...metaWords];
  const allCompact = `${compactName}${skuNorm}${barcodeNorm}${catNorm}${descNorm}`.replace(/\s+/g, '');

  let score = 0;
  for (const tok of tokens) {
    const nameHit = tokenMatchesWordList(tok, nameWords, compactName);
    if (nameHit > 0) {
      score += 30 * nameHit;
      continue;
    }
    const metaHit = tokenMatchesWordList(tok, allWords, allCompact);
    if (metaHit > 0) {
      score += 15 * metaHit;
      continue;
    }
    return 0;
  }

  return score;
}

export interface RankedProductMatch {
  product: Product;
  score: number;
  categoryName: string;
}

export function searchProducts(
  products: Product[],
  rawQuery: string,
  categories: Category[],
  includeInactive = false
): RankedProductMatch[] {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const q = rawQuery.trim();
  const list = includeInactive ? products : products.filter((p) => p.is_active === 1);

  if (!q) {
    return list.map((product) => ({
      product,
      score: 1,
      categoryName: product.category_id ? catMap.get(product.category_id) ?? '' : '',
    }));
  }

  const ranked: RankedProductMatch[] = [];
  for (const product of list) {
    const categoryName = product.category_id ? catMap.get(product.category_id) ?? '' : '';
    const score = scoreProductMatch(product, q, categoryName);
    if (score > 0) {
      ranked.push({ product, score, categoryName });
    }
  }

  ranked.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
  return ranked;
}

export function matchesTextQuery(haystacks: Array<string | null | undefined>, rawQuery: string): boolean {
  const qNorm = normalizeText(rawQuery);
  if (!qNorm) return true;
  const tokens = qNorm.split(' ').filter(Boolean);
  const combined = haystacks
    .filter((h): h is string => Boolean(h))
    .map(normalizeText)
    .join(' ');
  const words = combined.split(' ').filter(Boolean);
  const compact = combined.replace(/\s+/g, '');

  return tokens.every((tok) => tokenMatchesWordList(tok, words, compact) > 0);
}

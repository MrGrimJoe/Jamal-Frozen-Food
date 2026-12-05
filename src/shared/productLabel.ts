export const DEFAULT_SIZE_OPTIONS = ['Small', 'Medium', 'Large', 'Big Jar', 'Packet'] as const;

export interface LabelledProduct {
  name: string;
  brand?: string | null;
  size_label?: string | null;
}

/** Trim and collapse inner whitespace so "  K&N   " and "K&N" are the same value. */
export function cleanLabel(value: string | null | undefined, maxLen = 60): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/** Full display name used on bills, receipts and pickers: "Brand Name (Size)". */
export function productLabel(p: LabelledProduct): string {
  const brand = cleanLabel(p.brand);
  const size = cleanLabel(p.size_label);
  const base = brand && !p.name.toLowerCase().startsWith(brand.toLowerCase()) ? `${brand} ${p.name}` : p.name;
  return size ? `${base} (${size})` : base;
}

/** Sort rank so sizes list Small < Medium < Large < Big Jar < Packet < custom (alphabetical). */
export function sizeRank(size: string | null | undefined): number {
  const idx = DEFAULT_SIZE_OPTIONS.findIndex((s) => s.toLowerCase() === cleanLabel(size).toLowerCase());
  if (idx >= 0) return idx;
  return cleanLabel(size) ? DEFAULT_SIZE_OPTIONS.length : -1;
}

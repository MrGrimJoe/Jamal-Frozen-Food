export function pkrToPaisa(pkrAmount: number | string): number {
  const num = typeof pkrAmount === 'string' ? Number(pkrAmount) : pkrAmount;
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function paisaToPkr(paisa: number): number {
  return Math.round(paisa) / 100;
}

export function formatPkr(paisa: number): string {
  const value = paisaToPkr(paisa);
  return `PKR ${value.toLocaleString('en-PK', {
    minimumFractionDigits: paisa % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Plain amount for receipt table cells: whole rupees stay whole, paisa are shown (never rounded away). */
export function formatAmount(paisa: number): string {
  const value = Math.round(paisa) / 100;
  return paisa % 100 === 0
    ? value.toLocaleString('en-PK')
    : value.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatQty(qty: number): string {
  const rounded = Math.round(qty * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(3).replace(/\.?0+$/, '');
}

export function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-PK', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateShort(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-PK', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

export function getDateRangePreset(
  preset: 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth'
): { start: string; end: string } {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

  if (preset === 'today') {
    return { start: startOfDay(now).toISOString(), end: endOfDay(now).toISOString() };
  }
  if (preset === 'yesterday') {
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return { start: startOfDay(y).toISOString(), end: endOfDay(y).toISOString() };
  }
  if (preset === 'last7') {
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    return { start: startOfDay(s).toISOString(), end: endOfDay(now).toISOString() };
  }
  if (preset === 'last30') {
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    return { start: startOfDay(s).toISOString(), end: endOfDay(now).toISOString() };
  }
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  return { start: startOfDay(first).toISOString(), end: endOfDay(now).toISOString() };
}

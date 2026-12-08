import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import type { Product } from '../shared/types.ts';
import { searchProducts } from '../lib/searchMatch.ts';
import { productLabel } from '../shared/productLabel.ts';
import { formatQty } from '../lib/currency.ts';

interface ProductPickerProps {
  products: Product[];
  /** Selected product id, or '' for "none / all". */
  value: string;
  onChange: (productId: string) => void;
  id?: string;
  /** When set, an extra first option with value '' is offered (e.g. "All Products"). */
  allLabel?: string;
  /** Hide archived products (receive / adjust should only touch active items). */
  activeOnly?: boolean;
  required?: boolean;
  placeholder?: string;
  className?: string;
}

const MAX_RESULTS = 50;

/**
 * Searchable replacement for the plain <select> product dropdowns.
 * Type to filter by name, brand, size, SKU or barcode (typo tolerant); arrow keys + Enter to pick.
 * The result list renders in normal flow (not floating) so a scrolling modal can never clip it.
 */
export const ProductPicker: React.FC<ProductPickerProps> = ({
  products,
  value,
  onChange,
  id,
  allLabel,
  activeOnly = false,
  required = false,
  placeholder = 'Search item, brand, size, SKU…',
  className = '',
}) => {
  const autoId = useId();
  const inputId = id ?? `picker-${autoId}`;
  const listId = `${inputId}-list`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);

  const pool = useMemo(
    () => (activeOnly ? products.filter((p) => p.is_active === 1 || p.id === value) : products),
    [products, activeOnly, value]
  );
  const selected = useMemo(() => pool.find((p) => p.id === value) ?? null, [pool, value]);

  const results = useMemo(() => {
    const q = query.trim();
    const list = q
      ? searchProducts(pool, q, [], true).map((m) => m.product)
      : [...pool].sort(
          (a, b) => b.is_active - a.is_active || productLabel(a).localeCompare(productLabel(b))
        );
    return list;
  }, [pool, query]);

  const showAll = Boolean(allLabel) && !query.trim();
  const visible = results.slice(0, MAX_RESULTS);
  const optionCount = visible.length + (showAll ? 1 : 0);

  useEffect(() => {
    setHighlight(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.children[highlight] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [highlight, open]);

  const choose = (productId: string) => {
    onChange(productId);
    setOpen(false);
    setQuery('');
  };

  const optionAt = (index: number): string | null => {
    if (showAll) return index === 0 ? '' : (visible[index - 1]?.id ?? null);
    return visible[index]?.id ?? null;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else setHighlight((h) => Math.min(h + 1, Math.max(0, optionCount - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Enter') {
      if (open) {
        e.preventDefault(); // never submit the surrounding form while picking
        const picked = optionAt(highlight);
        if (picked !== null) choose(picked);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation(); // don't close the whole modal
        setOpen(false);
        setQuery('');
      }
    } else if (e.key === 'Tab') {
      setOpen(false);
      setQuery('');
    }
  };

  const closedText = selected ? productLabel(selected) : allLabel && value === '' ? allLabel : '';

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          value={open ? query : closedText}
          placeholder={open ? placeholder : closedText ? undefined : placeholder}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className="w-full min-h-[44px] pl-9 pr-16 text-sm rounded-xl border border-slate-900/[0.12] bg-white text-[#0B1220] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0D6E6E]/25 focus:border-[#0D6E6E]"
        />
        <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
          {open && query && (
            <button
              type="button"
              aria-label="Clear search"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setQuery('')}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </div>
        {required && (
          <input
            tabIndex={-1}
            aria-hidden="true"
            required
            value={value}
            onChange={() => {}}
            className="absolute inset-0 opacity-0 pointer-events-none"
          />
        )}
      </div>

      {open && (
        <div className="mt-1.5 rounded-xl border border-slate-900/[0.1] bg-white shadow-sm overflow-hidden">
          {optionCount === 0 ? (
            <div className="px-3.5 py-3 text-xs text-[#526075]">
              No items match &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            <ul id={listId} ref={listRef} role="listbox" className="max-h-60 overflow-y-auto divide-y divide-slate-100">
              {showAll && (
                <li
                  role="option"
                  aria-selected={value === ''}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose('')}
                  onMouseEnter={() => setHighlight(0)}
                  className={`px-3.5 py-2.5 text-sm cursor-pointer flex items-center justify-between ${
                    highlight === 0 ? 'bg-[#F0F7F7]' : ''
                  }`}
                >
                  <span className="font-medium text-[#0B1220]">{allLabel}</span>
                  {value === '' && <Check className="w-4 h-4 text-[#0D6E6E]" />}
                </li>
              )}
              {visible.map((p, i) => {
                const index = i + (showAll ? 1 : 0);
                const out = p.current_qty <= 0;
                const low = !out && p.current_qty <= p.low_stock_threshold;
                return (
                  <li
                    key={p.id}
                    role="option"
                    aria-selected={p.id === value}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(p.id)}
                    onMouseEnter={() => setHighlight(index)}
                    className={`px-3.5 py-2.5 cursor-pointer flex items-center justify-between gap-3 ${
                      highlight === index ? 'bg-[#F0F7F7]' : ''
                    } ${p.is_active === 0 ? 'opacity-60' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#0B1220] truncate">
                        {productLabel(p)}
                        {p.is_active === 0 && <span className="ml-1.5 text-[11px] text-slate-500">(archived)</span>}
                      </div>
                      <div className="text-[11.5px] text-[#526075] font-mono truncate">{p.sku}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-mono font-semibold ${
                          out ? 'text-red-700' : low ? 'text-amber-700' : 'text-[#334155]'
                        }`}
                      >
                        {out ? 'Out' : `${formatQty(p.current_qty)} ${p.unit}`}
                      </span>
                      {p.id === value && <Check className="w-4 h-4 text-[#0D6E6E]" />}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {results.length > MAX_RESULTS && (
            <div className="px-3.5 py-2 text-[11.5px] text-[#526075] bg-[#F5F7FA] border-t border-slate-100">
              Showing the first {MAX_RESULTS} of {results.length}. Keep typing to narrow it down.
            </div>
          )}
        </div>
      )}
    </div>
  );
};

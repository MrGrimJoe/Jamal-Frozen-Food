import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { card } from './styles';

export const Fold: React.FC<{ title: string; count: number; hint?: string; children: React.ReactNode }> = ({ title, count, hint, children }) => {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <section className={card}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full min-h-[52px] px-4 flex items-center justify-between gap-3 text-left cursor-pointer"
      >
        <span>
          <span className="text-sm font-semibold text-ink">
            {title} <span className="text-ink-3 font-medium">({count})</span>
          </span>
          {hint && <span className="block text-xs text-ink-3">{hint}</span>}
        </span>
        <ChevronDown className={`w-4 h-4 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="border-t border-ink/[0.15]">{children}</div>}
    </section>
  );
};

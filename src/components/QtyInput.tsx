import React, { useState } from 'react';

/** Keeps what is being typed ("0", "0.") until it becomes a quantity above zero. */
export const QtyInput: React.FC<{
  value: number;
  onChange: (qty: number) => void;
  label: string;
  className: string;
}> = ({ value, onChange, label, className }) => {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text ?? String(value)}
      onChange={(e) => {
        const next = e.target.value;
        if (!/^\d*\.?\d{0,3}$/.test(next)) return;
        setText(next);
        if (Number(next) > 0) onChange(Number(next));
      }}
      onBlur={() => setText(null)}
      aria-label={label}
      className={className}
    />
  );
};

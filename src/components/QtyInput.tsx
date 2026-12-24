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
        // Phone keyboards may type a comma or Arabic-script digits and separator; treat them as 0-9 and a dot.
        const next = e.target.value
          .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
          .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
          .replace(/[,\u066b\u066c]/g, '.');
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

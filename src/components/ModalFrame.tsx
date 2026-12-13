import React, { useEffect, useRef } from 'react';

// Open modals, topmost last, so Escape only ever closes the one on top.
const openModals: symbol[] = [];

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

interface ModalFrameProps {
  onClose: () => void;
  /** Accessible name announced by screen readers, e.g. "Edit item". */
  label: string;
  className: string;
  role?: 'dialog' | 'alertdialog';
  children: React.ReactNode;
}

/**
 * Overlay wrapper that gives every modal the same behaviour: dialog semantics, focus moved in on open and
 * returned on close, Tab kept inside, and Escape to close the topmost modal.
 */
export const ModalFrame: React.FC<ModalFrameProps> = ({ onClose, label, className, role = 'dialog', children }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const id = Symbol('modal');
    openModals.push(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    ref.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (openModals[openModals.length - 1] !== id) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !ref.current) return;
      const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null
      );
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === ref.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const index = openModals.indexOf(id);
      if (index >= 0) openModals.splice(index, 1);
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus();
    };
  }, []);

  return (
    <div ref={ref} role={role} aria-modal="true" aria-label={label} tabIndex={-1} className={`modal-overlay ${className} focus:outline-none`}>
      {children}
    </div>
  );
};

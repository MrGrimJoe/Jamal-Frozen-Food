import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Expands a card/row after hovering steadily for `dwellMs` (default 1.2s)
 * or immediately when clicked/toggled. Hover-opened cards auto-collapse on leave,
 * while click-pinned cards stay open until toggled again.
 */
export function useDwellExpand(dwellMs = 1200) {
  const [pinned, setPinned] = useState(false);
  const [hoverOpen, setHoverOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimer(), [clearTimer]);

  const onMouseEnter = useCallback(() => {
    clearTimer();
    timerRef.current = setTimeout(() => {
      setHoverOpen(true);
      timerRef.current = null;
    }, dwellMs);
  }, [clearTimer, dwellMs]);

  const onMouseLeave = useCallback(() => {
    clearTimer();
    setHoverOpen(false);
  }, [clearTimer]);

  const togglePin = useCallback(() => {
    clearTimer();
    setPinned((prev) => {
      const next = !prev;
      if (!next) setHoverOpen(false);
      return next;
    });
  }, [clearTimer]);

  return {
    expanded: pinned || hoverOpen,
    pinned,
    setPinned,
    togglePin,
    bindHover: {
      onMouseEnter,
      onMouseLeave,
    },
  };
}

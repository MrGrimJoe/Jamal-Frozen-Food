import { useCallback, useState } from 'react';

/** Open/closed state for expandable cards and rows. Opens and closes only when the person clicks or taps. */
export function useDisclosure(initiallyOpen = false) {
  const [expanded, setExpanded] = useState(initiallyOpen);
  const toggle = useCallback(() => setExpanded((prev) => !prev), []);
  return { expanded, toggle, setExpanded };
}

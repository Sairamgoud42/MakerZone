"use client";

import { useEffect, useState } from "react";

/**
 * The value, once it has stopped changing for `delayMs`: for live previews
 * and searches that shouldn't call the API on every keystroke.
 */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

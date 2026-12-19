import { useEffect, useRef, useState } from 'react';

// Calls `onNearEnd` when the returned ref's element comes within `rootMargin` of the viewport.
// The observer is rebuilt each time `enabled` turns on, and a new observer reports its target
// straight away, so a marker that is still in view after a page loads asks for the next one.
export function useNearEnd(enabled: boolean, onNearEnd: () => void, rootMargin = '0px 0px 800px') {
  const [marker, setMarker] = useState<Element | null>(null);
  const latest = useRef(onNearEnd);
  useEffect(() => {
    latest.current = onNearEnd;
  });
  useEffect(() => {
    if (!enabled || !marker || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) latest.current();
      },
      { rootMargin },
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, [enabled, marker, rootMargin]);
  return setMarker;
}

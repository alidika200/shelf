import { useLayoutEffect, useRef } from 'react';

/** False when the visitor prefers less motion, or the browser cannot tell us. */
export function motionAllowed(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Marks an element `data-reveal="waiting"` until it scrolls into view, then
 * `"shown"`; the stylesheet animates between the two. The attribute is only
 * added here, so without an observer the content is simply visible.
 */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !motionAllowed() || typeof IntersectionObserver === 'undefined') return;

    element.dataset.reveal = 'waiting';
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        element.dataset.reveal = 'shown';
        observer.disconnect();
      },
      { rootMargin: '0px 0px -12% 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return ref;
}

import { useLayoutEffect, useRef } from 'react';

/** False when the visitor prefers less motion, or the browser cannot tell us. */
export function motionAllowed(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Longer than the slowest entrance in motion.css, including its delays. */
const ENTRANCE_MS = 1600;

/**
 * Marks an element `data-reveal="waiting"` until it scrolls into view, then
 * `"shown"` while it makes its entrance, then removes the mark, so books that
 * arrive later do not make an entrance of their own. The attribute is only added
 * here, so without an observer the content is simply visible.
 */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !motionAllowed() || typeof IntersectionObserver === 'undefined') return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    element.dataset.reveal = 'waiting';
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        element.dataset.reveal = 'shown';
        observer.disconnect();
        timer = setTimeout(() => delete element.dataset.reveal, ENTRANCE_MS);
      },
      { rootMargin: '0px 0px -12% 0px' },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, []);

  return ref;
}

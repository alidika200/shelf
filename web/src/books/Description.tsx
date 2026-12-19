import { useLayoutEffect, useRef, useState } from 'react';

/**
 * A book's description, shortened when it is long so the actions below it stay
 * within reach. The full text is always in the page; only its height is limited.
 */
export function Description({ text }: { text: string }) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [tooLong, setTooLong] = useState(false);

  // Whether it overflows depends on the width, so measure again on resize.
  useLayoutEffect(() => {
    const element = paragraph.current;
    if (!element || expanded) return;
    const measure = () => setTooLong(element.scrollHeight > element.clientHeight + 1);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [text, expanded]);

  return (
    <div className="description">
      <h2>About this book</h2>
      <p ref={paragraph} id="book-description" data-shortened={!expanded}>
        {text}
      </p>
      {tooLong && (
        <button
          type="button"
          className="text-link"
          aria-expanded={expanded}
          aria-controls="book-description"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  );
}

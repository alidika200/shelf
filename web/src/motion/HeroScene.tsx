import { useEffect, useRef, useState } from 'react';
import { motionAllowed } from './useReveal';
import '../styles/motion.css';

const ART = { src: '/reader.webp', width: 1536, height: 1024 };

/**
 * The illustration cut into pieces, back to front. Every piece is the same
 * image clipped to a different outline, so nothing extra is downloaded and the
 * pieces line up exactly once they come to rest. The outlines are in
 * motion.css, next to each piece's movement.
 */
const PIECES = [
  'hills-left',
  'hills-right',
  'bird-one',
  'bird-two',
  'bird-three',
  'ground',
  'plant-left',
  'plant-right',
  'book-one',
  'book-two',
  'book-three',
  'book-four',
  'cat',
  'reader',
];

const INTRO_MS = 3700;

/** The opening plays once per visit, not every time someone comes back home. */
let introPlayed = false;

type Stage = 'still' | 'loading' | 'building' | 'built';

const initialStage = (): Stage => {
  if (!motionAllowed()) return 'still';
  return introPlayed ? 'built' : 'loading';
};

/**
 * The landing page illustration. The stack of books builds itself, the reader
 * and the cat settle on top, and then the scene stays gently alive: pages drift
 * from the open book, birds cross the sky and the picture follows the pointer.
 *
 * All of it is decoration, hidden from assistive technology. With reduced
 * motion it is the plain illustration.
 */
export function HeroScene() {
  const scene = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState(initialStage);

  useEffect(() => {
    if (stage !== 'building') return;
    const timer = setTimeout(() => {
      introPlayed = true;
      setStage('built');
    }, INTRO_MS);
    return () => clearTimeout(timer);
  }, [stage]);

  // Depth: the pointer's position becomes two CSS variables from -1 to 1.
  useEffect(() => {
    const element = scene.current;
    const area = element?.closest('section');
    if (!element || !area || !motionAllowed()) return;

    let frame = 0;
    const follow = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = area.getBoundingClientRect();
        const x = ((event.clientX - box.left) / box.width) * 2 - 1;
        const y = ((event.clientY - box.top) / box.height) * 2 - 1;
        element.style.setProperty('--look-x', x.toFixed(3));
        element.style.setProperty('--look-y', y.toFixed(3));
      });
    };
    const rest = () => {
      cancelAnimationFrame(frame);
      element.style.setProperty('--look-x', '0');
      element.style.setProperty('--look-y', '0');
    };
    area.addEventListener('pointermove', follow);
    area.addEventListener('pointerleave', rest);
    return () => {
      cancelAnimationFrame(frame);
      area.removeEventListener('pointermove', follow);
      area.removeEventListener('pointerleave', rest);
    };
  }, []);

  return (
    <div ref={scene} className="hero-scene" data-stage={stage} aria-hidden="true">
      {stage !== 'still' && <span className="hero-glow" />}
      <div className="hero-picture">
        {stage === 'building' && (
          <>
            <span className="piece-sun" />
            {PIECES.map((piece) => (
              <img key={piece} className={`piece ${piece}`} src={ART.src} alt="" />
            ))}
          </>
        )}
        <img
          className="welcome-art"
          {...ART}
          alt=""
          fetchPriority="high"
          onLoad={() => setStage((now) => (now === 'loading' ? 'building' : now))}
          onError={() => setStage('still')}
        />
      </div>
      {stage === 'built' && (
        <>
          {[1, 2, 3, 4, 5].map((page) => (
            <span key={page} className={`loose-page page-${page}`} />
          ))}
          {[1, 2].map((bird) => (
            <svg key={bird} className={`flyer flyer-${bird}`} viewBox="0 0 40 20">
              <path className="wing" d="M20 12C14 2 7 1 1 3c7 1 12 5 19 11Z" />
              <path className="wing far" d="M20 12C26 2 33 1 39 3c-7 1-12 5-19 11Z" />
            </svg>
          ))}
        </>
      )}
    </div>
  );
}

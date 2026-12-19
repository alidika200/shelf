import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HeroScene } from '../src/motion/HeroScene';
import { useReveal } from '../src/motion/useReveal';

const prefersReducedMotion = (reduce: boolean) =>
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const scene = (container: HTMLElement) => container.querySelector<HTMLElement>('.hero-scene')!;
const picture = (container: HTMLElement) => container.querySelector('img.welcome-art')!;

it('shows the plain illustration to people who prefer reduced motion', () => {
  prefersReducedMotion(true);
  const { container } = render(<HeroScene />);

  fireEvent.load(picture(container));

  expect(scene(container).dataset.stage).toBe('still');
  expect(container.querySelectorAll('img')).toHaveLength(1);
});

it('shows the plain illustration if the picture fails to load', () => {
  prefersReducedMotion(false);
  const { container } = render(<HeroScene />);

  fireEvent.error(picture(container));

  expect(scene(container).dataset.stage).toBe('still');
});

it('builds the scene once it has loaded, and not again on the next visit home', () => {
  prefersReducedMotion(false);
  const first = render(<HeroScene />);
  expect(scene(first.container).dataset.stage).toBe('loading');

  fireEvent.load(picture(first.container));
  expect(scene(first.container).dataset.stage).toBe('building');
  act(() => vi.runAllTimers());
  expect(scene(first.container).dataset.stage).toBe('built');
  first.unmount();

  const second = render(<HeroScene />);
  expect(scene(second.container).dataset.stage).toBe('built');
});

function Section() {
  return <section ref={useReveal<HTMLElement>()}>Books</section>;
}

it('never hides a section when the browser cannot report scrolling', () => {
  prefersReducedMotion(false);
  vi.stubGlobal('IntersectionObserver', undefined);

  const { getByText } = render(<Section />);

  expect(getByText('Books').dataset.reveal).toBeUndefined();
});

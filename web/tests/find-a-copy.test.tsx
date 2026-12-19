import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FindACopy } from '../src/books/FindACopy';

it('searches for the title and first author, safely, in a new tab', () => {
  const authors = [
    { id: 'a1', name: 'Terry Pratchett' },
    { id: 'a2', name: 'Neil Gaiman' },
  ];
  render(<FindACopy book={{ title: 'Good Omens & More?', authors }} />);

  const links = screen.getAllByRole('link', { name: /opens in a new tab/ });
  expect(links.map((link) => link.textContent?.split(' (')[0])).toEqual([
    'Amazon',
    'WorldCat libraries',
  ]);
  for (const [link, host, key] of [
    [links[0]!, 'www.amazon.com', 'k'],
    [links[1]!, 'search.worldcat.org', 'q'],
  ] as const) {
    const url = new URL(link.getAttribute('href')!);
    expect(url.hostname).toBe(host);
    // The & and ? in the title stay part of the search, not of the address.
    expect(url.searchParams.get(key)).toBe('Good Omens & More? Terry Pratchett');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('target', '_blank');
  }
});

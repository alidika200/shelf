import type { Preferences, User } from '@book-library/shared';
import { prisma } from '../../db.js';
import { validationError } from '../../lib/errors.js';

export async function getPreferences(viewer: User): Promise<Preferences> {
  const rows = await prisma.genrePreference.findMany({
    where: { userId: viewer.id },
    select: { genreId: true },
    orderBy: { genre: { name: 'asc' } },
  });
  return { genreIds: rows.map((row) => row.genreId) };
}

/** Replaces the reader's liked genres with exactly this list. */
export async function setPreferences(genreIds: string[], viewer: User): Promise<Preferences> {
  const ids = [...new Set(genreIds)];
  const found = await prisma.genre.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const known = new Set(found.map((genre) => genre.id));
  const details = genreIds.flatMap((id, index) =>
    known.has(id) ? [] : [{ path: `genreIds.${index}`, message: 'Unknown genre' }],
  );
  if (details.length) throw validationError(details);

  await prisma.$transaction([
    prisma.genrePreference.deleteMany({ where: { userId: viewer.id, genreId: { notIn: ids } } }),
    prisma.genrePreference.createMany({
      data: ids.map((genreId) => ({ userId: viewer.id, genreId })),
      skipDuplicates: true,
    }),
  ]);
  return getPreferences(viewer);
}

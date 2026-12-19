import type { AssignableRole, ManagedUser, Page, UserListQuery } from '@book-library/shared';
import { prisma } from '../../db.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { decodeCursor, encodeCursor } from '../../lib/cursor.js';
import { forbidden, notFound } from '../../lib/errors.js';

/** Listed field by field, so a password hash can never reach a response. */
const managedUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type UserRecord = Prisma.UserGetPayload<{ select: typeof managedUserSelect }>;

function toManagedUser(record: UserRecord): ManagedUser {
  return {
    ...record,
    createdAt: record.createdAt.toISOString(),
    canChangeRole: record.role !== 'ADMIN',
  };
}

export async function listUsers(query: UserListQuery): Promise<Page<ManagedUser>> {
  const offset = decodeCursor(query.cursor);
  const where: Prisma.UserWhereInput = {
    ...(query.role ? { role: query.role } : {}),
    ...(query.q
      ? {
          OR: [
            { name: { contains: query.q, mode: 'insensitive' } },
            { email: { contains: query.q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [records, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: managedUserSelect,
      // The unique id breaks ties between equal names, so paging is stable.
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: query.limit + 1,
    }),
    prisma.user.count({ where }),
  ]);

  return {
    items: records.slice(0, query.limit).map(toManagedUser),
    nextCursor: records.length > query.limit ? encodeCursor(offset + query.limit) : null,
    total,
  };
}

/**
 * Makes someone a volunteer, or an ordinary user again.
 *
 * Admin accounts are out of reach here in both directions: the schema does not
 * accept ADMIN as a new role, and an existing admin cannot be changed. A stolen
 * admin session therefore cannot create further admins, and the site can never
 * be left without one. Admins are created by the seed.
 *
 * Takes effect on the person's next request, because sessions look the role up
 * each time instead of carrying a copy of it.
 */
export async function setUserRole(id: string, role: AssignableRole): Promise<ManagedUser> {
  // The admin check is part of the update itself, not a separate read before it.
  const { count } = await prisma.user.updateMany({
    where: { id, role: { not: 'ADMIN' } },
    data: { role },
  });
  const record = await prisma.user.findUnique({ where: { id }, select: managedUserSelect });
  if (!record) throw notFound('User');
  if (count === 0) throw forbidden('Admin accounts cannot be changed here.');
  return toManagedUser(record);
}

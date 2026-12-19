import { createHash, randomBytes } from 'node:crypto';
import type { User } from '@book-library/shared';
import { config } from '../../config.js';
import { prisma } from '../../db.js';

/**
 * Server-side sessions.
 *
 * The browser holds a random 256-bit token in an httpOnly cookie. The database
 * stores only its SHA-256 hash, so reading the sessions table (a leaked backup,
 * an SQL injection elsewhere) does not yield anything that can be replayed.
 * SHA-256 without a salt is enough here because the token is already
 * high-entropy random data, unlike a password.
 */

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Creates a session and returns the raw token to put in the cookie. */
export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.session.ttlMs);

  await prisma.$transaction([
    // Housekeeping at a natural moment: drop this user's expired sessions.
    prisma.session.deleteMany({ where: { userId, expiresAt: { lt: new Date() } } }),
    prisma.session.create({ data: { tokenHash: hashToken(token), userId, expiresAt } }),
  ]);

  return { token, expiresAt };
}

/** Resolves a cookie token to its user, or `null` if unknown or expired. */
export async function findSessionUser(
  token: string,
): Promise<{ user: User; tokenHash: string } | null> {
  const tokenHash = hashToken(token);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    select: {
      expiresAt: true,
      user: { select: { id: true, email: true, name: true, role: true } },
    },
  });
  if (!session) return null;

  if (session.expiresAt.getTime() <= Date.now()) {
    await destroySession(tokenHash);
    return null;
  }

  return { user: session.user, tokenHash };
}

export async function destroySession(tokenHash: string): Promise<void> {
  // deleteMany, not delete: logging out twice must not throw.
  await prisma.session.deleteMany({ where: { tokenHash } });
}

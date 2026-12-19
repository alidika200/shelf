import type { RegisterInput, User } from '@book-library/shared';
import bcrypt from 'bcryptjs';
import { config } from '../../config.js';
import { prisma } from '../../db.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';

const publicUser = { id: true, email: true, name: true, role: true } as const;

/**
 * A real hash that no password matches. Comparing against it when the email is
 * unknown makes that path take as long as a wrong password, so response time
 * does not reveal which emails have accounts.
 */
let dummyHash: string | undefined;
function getDummyHash(): string {
  dummyHash ??= bcrypt.hashSync('no-such-user', config.bcryptCost);
  return dummyHash;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, config.bcryptCost);
}

export async function registerUser(input: RegisterInput): Promise<User> {
  const { email, firstName, lastName } = input;
  const passwordHash = await hashPassword(input.password);
  try {
    // Role is never taken from the request: every registration is a USER.
    return await prisma.user.create({
      data: {
        email,
        firstName,
        lastName: lastName ?? null,
        name: lastName ? `${firstName} ${lastName}` : firstName,
        passwordHash,
      },
      select: publicUser,
    });
  } catch (error) {
    // The unique index, not a prior lookup, is what guarantees one account per
    // email; two simultaneous registrations cannot both pass.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError('EMAIL_TAKEN', 'An account with this email already exists.');
    }
    throw error;
  }
}

export async function verifyCredentials(input: { email: string; password: string }): Promise<User> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...publicUser, passwordHash: true },
  });

  const matches = await bcrypt.compare(input.password, user?.passwordHash ?? getDummyHash());
  if (!user || !matches) {
    // One message for both cases, so the form cannot be used to probe emails.
    throw new AppError('INVALID_CREDENTIALS', 'Incorrect email or password.');
  }

  // Listed field by field so the hash can never leave this function.
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

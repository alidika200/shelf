import type { User } from '@book-library/shared';

declare global {
  namespace Express {
    interface Request {
      /** The signed-in user, set by the `authenticate` middleware. */
      user?: User;
      /** Hash of the session token that authenticated this request. */
      sessionTokenHash?: string;
    }
  }
}

import { ERROR_STATUS, type ErrorCode, type FieldError } from '@book-library/shared';

/**
 * An error the client is meant to see. Anything else that reaches the error
 * handler is treated as a bug and reported as a generic 500.
 */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: FieldError[],
  ) {
    super(message);
    this.name = 'AppError';
    this.status = ERROR_STATUS[code];
  }
}

export const validationError = (details: FieldError[], message = 'Some fields are invalid.') =>
  new AppError('VALIDATION_ERROR', message, details);

export const unauthenticated = () =>
  new AppError('UNAUTHENTICATED', 'You need to sign in to do that.');

export const forbidden = (message = 'You are not allowed to do that.') =>
  new AppError('FORBIDDEN', message);

export const notFound = (what = 'Resource') => new AppError('NOT_FOUND', `${what} not found.`);

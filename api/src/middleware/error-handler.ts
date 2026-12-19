import type { ApiError } from '@book-library/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError, notFound } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export const routeNotFound: RequestHandler = (_req, _res, next) => {
  next(notFound('Route'));
};

/** Errors raised by Express's JSON body parser carry these fields. */
function isBodyParserError(error: unknown): error is { type: string; status: number } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    typeof error.type === 'string' &&
    'status' in error &&
    typeof error.status === 'number'
  );
}

/**
 * The single place a response is produced for a failed request, so every error
 * has the same shape and internal details never leak to the client.
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  // Headers already sent: nothing sensible to do but let Express close it.
  if (res.headersSent) return next(error);

  let appError: AppError;
  if (error instanceof AppError) {
    appError = error;
  } else if (isBodyParserError(error) && error.status >= 400 && error.status < 500) {
    appError = new AppError(
      'VALIDATION_ERROR',
      error.type === 'entity.too.large'
        ? 'The request body is too large.'
        : 'The request body is not valid JSON.',
    );
  } else if (error instanceof URIError) {
    // Express could not decode the path, e.g. `/api/books/%E0%A4%A`.
    appError = new AppError('VALIDATION_ERROR', 'The request URL is malformed.');
  } else {
    logger.error({ err: error, method: req.method, path: req.path }, 'Unhandled error');
    appError = new AppError('INTERNAL_ERROR', 'Something went wrong. Please try again.');
  }

  const body: ApiError = {
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details ? { details: appError.details } : {}),
    },
  };
  res.status(appError.status).json(body);
};

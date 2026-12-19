/** Maps every error code the API can return to its HTTP status. */
export const ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  EMAIL_TAKEN: 409,
  NAME_TAKEN: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export interface FieldError {
  /** Dot path of the offending request field, e.g. `title` or `authors.0`. */
  path: string;
  message: string;
}

/** Body of every non-2xx response. */
export interface ApiError {
  error: {
    code: ErrorCode;
    /** Human readable and safe to show to the user. */
    message: string;
    /** Present only for `VALIDATION_ERROR`. */
    details?: FieldError[];
  };
}

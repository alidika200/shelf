import type { FieldError } from '@book-library/shared';
import type { z } from 'zod';
import { validationError } from './errors.js';

/**
 * Parses `data` with a shared schema, or throws a VALIDATION_ERROR whose
 * details use the request's own field names so a form can show them inline.
 */
export function parseWith<Schema extends z.ZodType>(
  schema: Schema,
  data: unknown,
): z.output<Schema> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;

  const details: FieldError[] = result.error.issues.flatMap((issue) => {
    // Zod reports unknown keys on the parent object; point at each key instead.
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({
        path: [...issue.path, key].join('.'),
        message: 'Unknown field',
      }));
    }
    return [{ path: issue.path.join('.'), message: issue.message }];
  });

  throw validationError(details);
}

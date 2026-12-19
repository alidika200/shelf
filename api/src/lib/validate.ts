import type { FieldError } from '@book-library/shared';
import type { z } from 'zod';
import { validationError } from './errors.js';

/**
 * Paths of strings that contain a NUL character. PostgreSQL cannot store one in
 * text, so without this check such a request would fail as a server error.
 */
function findNulCharacters(value: unknown, path: string[] = []): FieldError[] {
  if (typeof value === 'string') {
    return value.includes('\0')
      ? [{ path: path.join('.'), message: 'Contains an invalid character' }]
      : [];
  }
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) => findNulCharacters(item, [...path, key]));
}

/**
 * Parses `data` with a shared schema, or throws a VALIDATION_ERROR whose
 * details use the request's own field names so a form can show them inline.
 */
export function parseWith<Schema extends z.ZodType>(
  schema: Schema,
  data: unknown,
): z.output<Schema> {
  const nulCharacters = findNulCharacters(data);
  if (nulCharacters.length) throw validationError(nulCharacters);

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

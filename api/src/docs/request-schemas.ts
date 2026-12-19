import { z } from 'zod';
import type { JsonSchema, ParameterObject } from './openapi.types.js';

/**
 * Request schemas for the API document, generated from the shared Zod schemas
 * the routes parse with, so a rule is written once and the documentation
 * cannot disagree with the validation.
 */

type SchemaOverride = NonNullable<NonNullable<Parameters<typeof z.toJSONSchema>[1]>['override']>;

/**
 * `a.pipe(b)` validates with both, but the input side of a pipe is only `a`.
 * When `b` is a validator (an email or URL format) its rules are added back.
 * When `b` is a transform it only reshapes an accepted value, so there is
 * nothing a client needs to know and the input side is already complete.
 */
const includePipedValidator: SchemaOverride = ({ zodSchema, jsonSchema }) => {
  const { def } = zodSchema._zod;
  if (def.type !== 'pipe' || def.out._zod.def.type === 'transform') return;
  jsonSchema.allOf = [requestSchema(def.out)];
};

/**
 * JSON Schema for what a client SENDS (`io: 'input'`), which is the side that
 * matters in documentation: a query string carries `mine=true` as text even
 * though the server works with a boolean, and a coerced number arrives as
 * digits. Zod describes coerced numbers as numbers on this side, which is also
 * how OpenAPI wants a numeric query parameter described.
 *
 * Anything Zod cannot express throws. The document is built when the app is
 * created, so that surfaces in every test run instead of as a hole in the docs.
 * Rules written as `.refine()` are invisible to JSON Schema; callers describe
 * those in words (see the password length in `openapi.ts`).
 */
export function requestSchema(schema: z.core.$ZodType): JsonSchema {
  const jsonSchema: JsonSchema = z.toJSONSchema(schema, {
    io: 'input',
    override: includePipedValidator,
  });
  // The OpenAPI document declares the dialect once for all of its schemas.
  delete jsonSchema.$schema;
  return jsonSchema;
}

/** `requestSchema` with a description added to some of its properties. */
export function describedRequestSchema<Schema extends z.ZodObject>(
  schema: Schema,
  descriptions: Partial<Record<keyof z.input<Schema> & string, string>>,
): JsonSchema {
  const jsonSchema = requestSchema(schema);
  const properties = jsonSchema.properties as Record<string, JsonSchema>;
  for (const [name, description] of Object.entries(descriptions)) {
    properties[name] = { ...properties[name], description };
  }
  return jsonSchema;
}

/**
 * One query parameter per field of a query-string schema. A description is
 * required for every field, so a filter added to the shared schema does not
 * compile until it has been explained here.
 */
export function queryParameters<Schema extends z.ZodObject>(
  schema: Schema,
  descriptions: Record<keyof z.input<Schema> & string, string>,
): ParameterObject[] {
  const { properties, required } = requestSchema(schema) as {
    properties: Record<string, JsonSchema>;
    required?: string[];
  };
  return Object.entries(properties).map(([name, parameterSchema]) => ({
    name,
    in: 'query',
    required: required?.includes(name) ?? false,
    description: (descriptions as Record<string, string>)[name] ?? '',
    schema: parameterSchema,
  }));
}

import type { ReactNode } from 'react';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { errorText, RequestError } from '../api';

export function Field({
  id,
  label,
  error,
  children,
  hint,
}: {
  id: string;
  label: string;
  error?: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {hint && <span id={`${id}-hint`}>{hint}</span>}
      </label>
      {children}
      {error && (
        <p className="field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function fieldProps(id: string, error?: string) {
  return { id, 'aria-invalid': !!error, 'aria-describedby': error ? `${id}-error` : undefined };
}

export function showFormError<T extends FieldValues>(error: unknown, setError: UseFormSetError<T>) {
  if (error instanceof RequestError && error.problem.details?.length) {
    // The editors show a single error below each list of authors or genres.
    for (const issue of error.problem.details) {
      setError((issue.path.split('.')[0] || 'root') as Path<T>, { message: issue.message });
    }
  } else {
    setError('root', { message: errorText(error) });
  }
}

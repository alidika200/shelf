import { useQuery, useQueryClient } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { X } from 'lucide-react';
import {
  bookInputSchema,
  LIMITS,
  type Book,
  type BookInput,
  type User,
} from '@book-library/shared';
import { api, bookDetails, genres, RequestError, session } from '../api';
import { BackLink, Loading, Missing, Problem } from '../components/Feedback';
import { Field, fieldProps, showFormError } from '../components/Field';
import { AuthorPicker } from '../components/AuthorPicker';
import { Cover } from '../components/Cover';
import { SimilarBooks } from './SimilarBooks';

export default function BookEditor() {
  const { id } = useParams();
  const { pathname } = useLocation();
  const viewer = useQuery(session);
  const book = useQuery({
    ...bookDetails(id ?? '', viewer.data?.id),
    enabled: !!id && !!viewer.data,
  });
  if (viewer.isPending) return <Loading />;
  if (viewer.isError) return <Problem error={viewer.error} retry={viewer.refetch} />;
  if (!viewer.data) return <Navigate to="/login" state={{ returnTo: pathname }} replace />;
  if (id) {
    if (book.isPending) return <Loading label="Loading book…" />;
    if (book.isError)
      return book.error instanceof RequestError && book.error.status === 404 ? (
        <Missing message="Book not found." />
      ) : (
        <Problem error={book.error} retry={book.refetch} />
      );
    if (!book.data.permissions.canEdit)
      return <Missing message="You don’t have permission to edit this book." />;
  }
  return <BookForm book={book.data} key={id ?? 'new'} viewer={viewer.data} />;
}

function BookForm({ book, viewer }: { book?: Book; viewer: User }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { state } = useLocation();
  const available = useQuery(genres);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { isSubmitting, errors },
  } = useForm<BookInput>({
    resolver: zodResolver(bookInputSchema),
    defaultValues: {
      title: book?.title ?? '',
      authors: book?.authors.map((a) => a.name) ?? [],
      genreIds: book?.genres.map((g) => g.id) ?? [],
      coverUrl: book?.coverUrl ?? '',
      publishedYear: book?.publishedYear ?? null,
      description: book?.description ?? '',
    },
  });
  const [title, authors, genreIds, url] = watch(['title', 'authors', 'genreIds', 'coverUrl']);
  const coverUrl = url && /^https?:\/\//i.test(url.trim()) ? url.trim() : null;
  const returnTo = book ? `/books/${book.id}` : '/library';
  const suggesting = !book && viewer.role === 'USER';
  const resubmitting = book?.status === 'REJECTED' && !book.permissions.canReview;
  const heading = book ? 'Edit book' : suggesting ? 'Suggest a book' : 'Add book';
  const submitLabel = resubmitting ? 'Resubmit for review' : book ? 'Save changes' : heading;
  function addAuthor(name: string) {
    if (!authors.some((a) => a.toLowerCase() === name.toLowerCase())) {
      setValue('authors', [...authors, name], { shouldValidate: true });
    }
  }
  async function submit(input: BookInput) {
    try {
      const saved = book ? await api.update(book.id, input) : await api.create(input);
      client.setQueryData(bookDetails(saved.id, viewer.id).queryKey, saved);
      void client.invalidateQueries({ queryKey: ['books', 'catalog'] });
      void client.invalidateQueries({ queryKey: ['genres'] });
      void client.invalidateQueries({ queryKey: ['authors'] });
      const submitted = saved.status === 'PENDING' && (suggesting || resubmitting);
      navigate(`/books/${saved.id}`, {
        replace: true,
        state: {
          ...state,
          ...(submitted && { libraryUrl: '/my-suggestions' }),
          submitted,
        },
      });
    } catch (error) {
      showFormError(error, setError);
    }
  }

  return (
    <div className="wrap subpage editor">
      <title>{`${heading} · Shelf`}</title>
      <BackLink to={returnTo}>{book ? 'Back to book' : 'Back to library'}</BackLink>
      <h1>{heading}</h1>
      {suggesting && (
        <p className="suggestion-note">
          A volunteer or administrator will check your suggestion before it appears in the library.
        </p>
      )}
      {resubmitting && book.rejectionReason && (
        <p className="suggestion-note">
          <strong>Reviewer feedback</strong>
          <br />
          {book.rejectionReason}
        </p>
      )}
      <form className="editor-layout" onSubmit={handleSubmit(submit)} noValidate>
        <div className="cover-preview">
          <Cover book={{ title, authors: authors.map((name) => ({ name })), coverUrl }} eager />
          <span>Cover preview</span>
        </div>
        <div className="editor-fields">
          <Field id="title" label="Title" error={errors.title?.message}>
            <input
              {...fieldProps('title', errors.title?.message)}
              {...register('title')}
              maxLength={LIMITS.title.max}
              required
            />
          </Field>
          {suggesting && <SimilarBooks title={title} viewerId={viewer.id} />}
          <Field
            id="authors"
            label="Authors"
            hint="Press Enter to add a name"
            error={errors.authors?.message}
          >
            {authors.length > 0 && (
              <div className="tags">
                {authors.map((a) => (
                  <button
                    className="chip"
                    type="button"
                    key={a}
                    aria-label={`Remove ${a}`}
                    onClick={() =>
                      setValue(
                        'authors',
                        authors.filter((item) => item !== a),
                        { shouldValidate: true },
                      )
                    }
                  >
                    {a}
                    <X />
                  </button>
                ))}
              </div>
            )}
            {authors.length < LIMITS.authorsPerBook.max && (
              <AuthorPicker
                id="authors"
                selected={authors}
                errorId={errors.authors ? 'authors-error' : undefined}
                onSelect={(author) => addAuthor(author.name)}
                onCreate={addAuthor}
              />
            )}
          </Field>
          <fieldset aria-describedby={errors.genreIds ? 'genres-error' : undefined}>
            <legend>
              Genres <span>Choose up to {LIMITS.genresPerBook.max}</span>
            </legend>
            {available.isPending && <Loading label="Loading genres…" />}
            {available.isError && <Problem error={available.error} retry={available.refetch} />}
            <div className="choices">
              {available.data?.map((g) => (
                <label className="choice" key={g.id}>
                  <input
                    type="checkbox"
                    value={g.id}
                    {...register('genreIds')}
                    disabled={
                      !genreIds.includes(g.id) && genreIds.length >= LIMITS.genresPerBook.max
                    }
                  />
                  {g.name}
                </label>
              ))}
            </div>
            {errors.genreIds && (
              <p role="alert" className="field-error" id="genres-error">
                {errors.genreIds.message}
              </p>
            )}
          </fieldset>
          <div className="editor-row">
            <Field
              id="publishedYear"
              label="Publication year"
              hint="Optional"
              error={errors.publishedYear?.message}
            >
              <input
                {...fieldProps('publishedYear', errors.publishedYear?.message)}
                type="number"
                {...LIMITS.publishedYear}
                {...register('publishedYear', {
                  setValueAs: (value) => (value == null || value === '' ? null : Number(value)),
                })}
              />
            </Field>
            <Field id="coverUrl" label="Cover URL" hint="Optional" error={errors.coverUrl?.message}>
              <input
                {...fieldProps('coverUrl', errors.coverUrl?.message)}
                type="url"
                {...register('coverUrl')}
                maxLength={LIMITS.coverUrl.max}
                placeholder="https://…"
              />
            </Field>
          </div>
          <Field
            id="description"
            label="Description"
            hint={`Optional, up to ${LIMITS.description.max} characters`}
            error={errors.description?.message}
          >
            <textarea
              {...fieldProps('description', errors.description?.message)}
              rows={5}
              {...register('description')}
              maxLength={LIMITS.description.max}
            />
          </Field>
          {errors.root && (
            <p className="field-error" role="alert">
              {errors.root.message}
            </p>
          )}
          <div className="actions">
            <Link className="button outline" to={returnTo} state={state}>
              Cancel
            </Link>
            <button
              className="button primary"
              type="submit"
              disabled={isSubmitting || !available.data}
            >
              {isSubmitting ? 'Saving…' : submitLabel}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router';
import { ChevronDown, Search, ShieldCheck, X } from 'lucide-react';
import {
  ASSIGNABLE_ROLES,
  LIMITS,
  type AssignableRole,
  type ManagedUser,
} from '@book-library/shared';
import { api, errorText, session } from './api';
import { Dialog } from './components/Dialog';
import { BackLink, Loading, Missing, Problem } from './components/Feedback';
import { useDebouncedValue } from './useDebouncedValue';
import './styles/people.css';

const roleNames = { USER: 'User', VOLUNTEER: 'Volunteer', ADMIN: 'Administrator' };

function RoleControl({ person }: { person: ManagedUser }) {
  const client = useQueryClient();
  const [next, setNext] = useState<AssignableRole | null>(null);
  const change = useMutation({
    mutationFn: (role: AssignableRole) => api.changeRole(person.id, role),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['people'] });
      setNext(null);
    },
  });
  if (!person.canChangeRole || person.role === 'ADMIN') {
    return (
      <span className="fixed-role">
        <ShieldCheck size={18} aria-hidden /> {roleNames[person.role]}
      </span>
    );
  }

  return (
    <>
      <div className="role-control">
        <select
          aria-label={`Role for ${person.name}, ${person.email}`}
          value={person.role}
          onChange={(event) => {
            const selected = ASSIGNABLE_ROLES.find((role) => role === event.target.value);
            if (selected && selected !== person.role) {
              change.reset();
              setNext(selected);
            }
          }}
        >
          {ASSIGNABLE_ROLES.map((role) => (
            <option key={role} value={role}>
              {roleNames[role]}
            </option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden />
      </div>
      {next && (
        <Dialog title="Change role?" close={() => setNext(null)} busy={change.isPending}>
          <p>
            Change <strong>{person.name}</strong> ({person.email}) from {roleNames[person.role]} to{' '}
            <strong>{roleNames[next]}</strong>?
          </p>
          <p className="muted">
            {next === 'VOLUNTEER'
              ? 'Volunteers can publish books, edit the catalog and review suggestions.'
              : 'This reader will lose access to the review queue and catalog editing.'}
          </p>
          {change.isError && (
            <p className="field-error" role="alert">
              {errorText(change.error)}
            </p>
          )}
          <div className="actions">
            <button
              className="button outline"
              disabled={change.isPending}
              onClick={() => setNext(null)}
            >
              Cancel
            </button>
            <button
              className="button primary"
              disabled={change.isPending}
              onClick={() => change.mutate(next)}
            >
              {change.isPending ? 'Saving…' : 'Change role'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export default function People() {
  const viewer = useQuery(session);
  if (viewer.isPending) return <Loading />;
  if (viewer.isError) return <Problem error={viewer.error} retry={viewer.refetch} />;
  if (!viewer.data) return <Navigate to="/login" state={{ returnTo: '/people' }} replace />;
  if (viewer.data.role !== 'ADMIN')
    return <Missing message="Only administrators can manage people." />;
  return <Directory adminId={viewer.data.id} />;
}

function Directory({ adminId }: { adminId: string }) {
  const [search, setSearch] = useState('');
  const term = useDebouncedValue(search.trim(), 300);
  const people = useInfiniteQuery({
    queryKey: ['people', adminId, term],
    queryFn: ({ pageParam, signal }) => api.users(term, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    // Keep account details in memory only while their results are displayed.
    gcTime: 0,
  });
  const users = people.data?.pages.flatMap((page) => page.items);
  const total = people.data?.pages[0]?.total;

  return (
    <section className="wrap subpage people">
      <title>People · Shelf</title>
      <BackLink />
      <h1>People</h1>
      <p className="muted">Manage who can review suggestions and edit the library.</p>
      <div role="search" className="search">
        <Search size={20} aria-hidden />
        <input
          type="search"
          value={search}
          maxLength={LIMITS.searchQuery.max}
          placeholder="Search by name or email…"
          aria-label="Search by name or email"
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button
            type="button"
            className="icon-button"
            aria-label="Clear search"
            onClick={() => setSearch('')}
          >
            <X />
          </button>
        )}
      </div>
      {people.isPending && <Loading label="Finding people…" />}
      {total !== undefined && (
        <p className="muted" role="status">
          {total === 0
            ? 'No people found. Try another name or email.'
            : `${total} ${total === 1 ? 'person' : 'people'}`}
        </p>
      )}
      {!!users?.length && (
        <ul className="people-list">
          {users.map((person) => (
            <li key={person.id}>
              <span className="person-initial" aria-hidden>
                {person.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="person-name">
                <strong>{person.name}</strong>
                <p className="muted">{person.email}</p>
              </div>
              <RoleControl person={person} />
            </li>
          ))}
        </ul>
      )}
      {people.isError && (
        <Problem
          error={people.error}
          retry={people.isFetchNextPageError ? people.fetchNextPage : people.refetch}
        />
      )}
      {people.hasNextPage && !people.isError && (
        <button
          type="button"
          className="button outline"
          onClick={() => people.fetchNextPage()}
          disabled={people.isFetching}
        >
          {people.isFetchingNextPage ? 'Loading…' : 'Load more people'}
        </button>
      )}
    </section>
  );
}

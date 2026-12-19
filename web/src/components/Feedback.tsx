import { ArrowLeft, LoaderCircle, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { errorText } from '../api';

export function Loading({ label = 'Loading…' }: { label?: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spin" size={19} />
      {slow ? 'The library is starting up. This can take a minute.' : label}
    </div>
  );
}

export function Problem({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="problem" role="alert">
      {errorText(error)}
      <button className="button outline compact" onClick={() => retry()} type="button">
        <RefreshCw />
        Try again
      </button>
    </div>
  );
}

export function BackLink({
  to = '/library',
  children = 'Back to library',
}: {
  to?: string;
  children?: string;
}) {
  return (
    <Link className="back-link" to={to}>
      <ArrowLeft size={18} />
      {children}
    </Link>
  );
}

export function Missing({ message = 'We couldn’t find that page.' }: { message?: string }) {
  return (
    <section className="wrap empty">
      <h1>{message}</h1>
      <BackLink />
    </section>
  );
}

import { HeartIcon } from '@phosphor-icons/react';
import { ProviderCard } from '../../components/ProviderCard.jsx';
import { ButtonLink } from '../../components/ui/Button.jsx';
import { PageHeader } from '../../components/ui/Nav.jsx';
import { CardListSkeleton, EmptyState, ErrorState } from '../../components/ui/States.jsx';
import { useApi, useDocumentTitle } from '../../lib/hooks.js';

/** Providers the customer saved, so a trusted plumber or electrician is one tap away next time. */
export default function Saved() {
  useDocumentTitle('Saved providers');
  const { data, loading, error, reload } = useApi('/users/me/favorites');
  return (
    <div className="container-page py-8 sm:py-10">
      <PageHeader title="Saved providers" description="People you trust. Open a profile to ask them for a quote on your next job." />
      {loading && !data ? (
        <CardListSkeleton count={3} className="sm:grid-cols-2 lg:grid-cols-3" />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={HeartIcon}
          title="No saved providers yet"
          description="Tap Save on a provider's profile to keep them here."
          action={<ButtonLink to="/providers">Find providers</ButtonLink>}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.items.map((p) => (
            <ProviderCard key={p.id} provider={p} />
          ))}
        </div>
      )}
    </div>
  );
}

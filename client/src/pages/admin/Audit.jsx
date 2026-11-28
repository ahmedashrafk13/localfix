import { ListMagnifyingGlassIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { Card } from '../../components/ui/Card.jsx';
import { Input } from '../../components/ui/Field.jsx';
import { PageHeader, Pagination } from '../../components/ui/Nav.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/States.jsx';
import { formatDateTime } from '../../lib/format.js';
import { useApi, useDebounce, useDocumentTitle } from '../../lib/hooks.js';

/** "payout.paid" reads better as "Payout: paid". */
function actionLabel(action) {
  const [area, ...rest] = action.split('.');
  return `${area.charAt(0).toUpperCase()}${area.slice(1).replace(/_/g, ' ')}: ${rest.join(' ').replace(/_/g, ' ') || 'change'}`;
}

export default function Audit() {
  useDocumentTitle('Audit log');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const query = useDebounce(q);
  const { data, loading, error, reload } = useApi('/admin/audit', { q: query, page, limit: 30 });

  return (
    <div>
      <PageHeader title="Audit log" description="Every change made by an admin: who did it, what and when. Kept for one year." />
      <div className="mb-5 max-w-sm">
        <label htmlFor="audit-search" className="sr-only">
          Search the audit log
        </label>
        <Input
          id="audit-search"
          type="search"
          placeholder="Search by action, admin or detail"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
      </div>
      {error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Skeleton className="h-96 w-full rounded-card" />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={ListMagnifyingGlassIcon}
          title="Nothing found"
          description={query ? 'Try a different search.' : 'Admin actions will be listed here.'}
        />
      ) : (
        <Card padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                  {['When', 'Admin', 'Action', 'Details'].map((h) => (
                    <th key={h} scope="col" className="px-5 py-3 font-bold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((a) => (
                  <tr key={a.id}>
                    <td className="whitespace-nowrap px-5 py-3 text-muted">{formatDateTime(a.createdAt)}</td>
                    <td className="whitespace-nowrap px-5 py-3 font-semibold text-ink">{a.actor}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-ink-2">{actionLabel(a.action)}</td>
                    <td className="px-5 py-3 text-muted">{a.summary || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pages={data.pages} onChange={setPage} className="p-4" />
        </Card>
      )}
    </div>
  );
}

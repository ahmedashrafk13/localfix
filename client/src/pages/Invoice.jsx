import { ArrowLeftIcon, PrinterIcon } from '@phosphor-icons/react';
import { Link, useParams } from 'react-router';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { LogoMark } from '../components/ui/Logo.jsx';
import { EmptyState, ErrorState, Skeleton } from '../components/ui/States.jsx';
import { PAYMENT_STATUS, formatDate, pkr } from '../lib/format.js';
import { useApi, useDocumentTitle } from '../lib/hooks.js';

function Party({ title, person }) {
  return (
    <div>
      <h2 className="text-xs font-bold uppercase tracking-wide text-muted">{title}</h2>
      <p className="mt-1 font-semibold text-ink">{person.name}</p>
      {person.headline && <p className="text-sm text-ink-2">{person.headline}</p>}
      {person.phone && <p className="text-sm text-ink-2">{person.phone}</p>}
      {person.email && <p className="text-sm text-ink-2">{person.email}</p>}
      {person.city && <p className="text-sm text-ink-2">{person.city}</p>}
    </div>
  );
}

/** A printable invoice or receipt for one job. "Print" also saves it as a PDF from the browser. */
export default function Invoice() {
  const { id } = useParams();
  const { data, loading, error, reload } = useApi(`/requests/${id}/invoice`);
  const inv = data?.invoice;
  const paid = inv && ['released', 'cash_paid', 'partially_refunded'].includes(inv.status);
  useDocumentTitle(inv ? `${paid ? 'Receipt' : 'Invoice'} ${inv.number}` : 'Invoice');

  if (loading && !data) {
    return (
      <div className="container-page max-w-3xl py-10">
        <Skeleton className="h-[32rem] w-full rounded-card" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="container-page max-w-3xl py-10">
        {error.status === 404 ? (
          <EmptyState title="No invoice yet" description="An invoice is created once a payment method has been chosen for the job." />
        ) : (
          <ErrorState error={error} onRetry={reload} />
        )}
      </div>
    );
  }

  const status = PAYMENT_STATUS[inv.status] || PAYMENT_STATUS.cash_due;
  return (
    <div className="container-page max-w-3xl py-6 sm:py-10">
      <div className="mb-4 flex items-center justify-between gap-3 print:hidden">
        <Link to={`/requests/${inv.request.id}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
          <ArrowLeftIcon size={16} aria-hidden="true" />
          Back to the job
        </Link>
        <Button variant="secondary" icon={PrinterIcon} onClick={() => window.print()}>
          Print or save as PDF
        </Button>
      </div>

      <article className="rounded-card border border-line bg-surface p-6 sm:p-10 print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-6">
          <div className="flex items-center gap-3">
            <LogoMark size={40} />
            <div>
              <p className="font-display text-xl font-bold text-ink">LocalFix</p>
              <p className="text-sm text-muted">Local services marketplace</p>
            </div>
          </div>
          <div className="text-right">
            <h1 className="font-display text-2xl font-bold text-ink">{paid ? 'Receipt' : 'Invoice'}</h1>
            <p className="font-mono text-sm text-ink-2">{inv.number}</p>
            <p className="text-sm text-muted">{formatDate(inv.issuedAt)}</p>
            <div className="mt-2">
              <Badge tone={status.tone}>{status.label}</Badge>
            </div>
          </div>
        </header>

        <section className="grid gap-6 py-6 sm:grid-cols-2">
          <Party title="Billed to" person={inv.customer} />
          <Party title="Service provider" person={inv.provider} />
        </section>

        <section>
          <h2 className="sr-only">Items</h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th scope="col" className="py-2 font-bold">
                  Description
                </th>
                <th scope="col" className="py-2 text-right font-bold">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((line) => (
                <tr key={line.label} className="border-b border-line align-top">
                  <td className="py-3 pr-4">
                    <p className="font-semibold text-ink">{line.label}</p>
                    {line.detail && <p className="mt-0.5 text-ink-2">{line.detail}</p>}
                  </td>
                  <td className="whitespace-nowrap py-3 text-right font-semibold tabular-nums text-ink">
                    {line.amount < 0 ? `-${pkr(-line.amount)}` : pkr(line.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="py-3 text-left text-base font-bold text-ink">
                  Total
                </th>
                <td className="whitespace-nowrap py-3 text-right font-display text-xl font-bold tabular-nums text-ink">{pkr(inv.total)}</td>
              </tr>
              {inv.refunded > 0 && (
                <tr>
                  <th scope="row" className="pb-3 text-left font-semibold text-ink-2">
                    Refunded
                  </th>
                  <td className="pb-3 text-right font-semibold tabular-nums text-ink-2">-{pkr(inv.refunded)}</td>
                </tr>
              )}
            </tfoot>
          </table>
        </section>

        {inv.providerReceives !== undefined && (
          <section className="mt-2 rounded-2xl bg-surface-2 p-4 text-sm">
            <h2 className="font-bold text-ink">Provider statement</h2>
            <dl className="mt-2 space-y-1">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-2">LocalFix service fee ({inv.feePercent}%)</dt>
                <dd className="font-semibold tabular-nums text-ink">-{pkr(inv.fee)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-ink-2">Net to provider</dt>
                <dd className="font-bold tabular-nums text-ink">{pkr(inv.providerReceives - inv.refunded)}</dd>
              </div>
            </dl>
          </section>
        )}

        <footer className="mt-6 space-y-1 border-t border-line pt-5 text-sm text-ink-2">
          <p>
            <span className="font-semibold text-ink">Job:</span> {inv.request.category}, {inv.request.area}, {inv.request.city}
            {inv.request.completedAt ? `. Completed ${formatDate(inv.request.completedAt)}.` : '.'}
          </p>
          <p>
            <span className="font-semibold text-ink">Payment:</span> {inv.method === 'wallet' ? 'LocalFix wallet (escrow)' : 'Cash, paid to the provider'}
          </p>
          {(inv.warrantyDays > 0 || inv.includesMaterials) && (
            <p>
              <span className="font-semibold text-ink">Terms:</span> {inv.warrantyDays > 0 ? `${inv.warrantyDays}-day warranty on the work. ` : ''}
              {inv.includesMaterials ? 'Materials included in the price.' : ''}
            </p>
          )}
          <p className="pt-3 text-xs text-muted">
            The service was provided by the independent provider named above. LocalFix is the marketplace that connected both parties. Questions:
            support@localfix.test
          </p>
        </footer>
      </article>
    </div>
  );
}

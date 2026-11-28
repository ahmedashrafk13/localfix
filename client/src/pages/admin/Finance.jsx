import { BankIcon, CheckIcon, DownloadSimpleIcon, EyeIcon, XIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import { Avatar } from '../../components/ui/Avatar.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardHeader, Stat } from '../../components/ui/Card.jsx';
import { Field, Input, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { PageHeader, Pagination, Tabs } from '../../components/ui/Nav.jsx';
import { CardListSkeleton, EmptyState, ErrorState, Skeleton } from '../../components/ui/States.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../lib/api.js';
import { PAYOUT_METHOD, PAYOUT_STATUS, TRANSACTION_TYPE, formatDate, formatDateTime, pkr, signedPkr } from '../../lib/format.js';
import { useApi, useDocumentTitle } from '../../lib/hooks.js';

/** 14-day bar chart drawn with plain elements; the same numbers are in a table for screen readers. */
function DailyChart({ daily }) {
  const max = Math.max(1, ...daily.map((d) => d.gmv));
  return (
    <figure>
      <div className="flex h-40 items-end gap-1.5" aria-hidden="true">
        {daily.map((d) => (
          <div
            key={d.day}
            className="group relative flex h-full flex-1 flex-col justify-end"
            title={`${formatDate(d.day, { year: undefined })}: ${pkr(d.gmv)} in jobs, ${pkr(d.commission)} commission`}
          >
            <div className="w-full bg-line-strong" style={{ height: `${Math.max(2, (d.gmv / max) * 100)}%` }}>
              <div className="w-full bg-ink" style={{ height: `${d.gmv ? Math.max(6, (d.commission / d.gmv) * 100) : 0}%` }} />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted" aria-hidden="true">
        <span>{formatDate(daily[0].day, { year: undefined })}</span>
        <span>{formatDate(daily[daily.length - 1].day, { year: undefined })}</span>
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-line-strong" aria-hidden="true" /> Value of settled jobs
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-ink" aria-hidden="true" /> LocalFix commission
        </span>
      </figcaption>
      <table className="sr-only">
        <caption>Settled jobs and commission per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Jobs value</th>
            <th scope="col">Commission</th>
          </tr>
        </thead>
        <tbody>
          {daily.map((d) => (
            <tr key={d.day}>
              <th scope="row">{d.day}</th>
              <td>{pkr(d.gmv)}</td>
              <td>{pkr(d.commission)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function Overview() {
  const { data: f, loading, error, reload } = useApi('/admin/finance');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !f) return <CardListSkeleton count={3} />;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Value of settled jobs" value={pkr(f.gmv)} hint={`${f.jobsPaid} jobs, average ${pkr(f.averageJob)}`} />
        <Stat
          label="Net revenue"
          value={pkr(f.netRevenue)}
          hint={`${pkr(f.commission)} commission at ${f.commissionPercent}%, less ${pkr(f.promoCost)} in promo discounts`}
        />
        <Stat label="Held in escrow" value={pkr(f.escrowHeld.amount)} hint={`${f.escrowHeld.jobs} jobs in progress`} />
        <Stat label="Withdrawals waiting" value={pkr(f.pendingPayouts.amount)} hint={`${f.pendingPayouts.count} to pay, ${pkr(f.paidOut)} paid out so far`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <CardHeader title="Last 14 days" description="Jobs settled each day and the commission earned on them." />
          <DailyChart daily={f.daily} />
        </Card>
        <Card>
          <CardHeader title="Where the money sits" />
          <dl className="space-y-3 text-sm">
            {[
              ['Paid through escrow', `${pkr(f.byMethod.wallet?.amount || 0)} (${f.byMethod.wallet?.jobs || 0} jobs)`],
              ['Paid in cash', `${pkr(f.byMethod.cash?.amount || 0)} (${f.byMethod.cash?.jobs || 0} jobs)`],
              ['User wallet balances', pkr(f.walletBalances)],
              ['Commission owed by providers', pkr(f.commissionOwed)],
              ['Tips passed to providers', pkr(f.tips)],
              ['Open disputes', f.openDisputes],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-ink-2">{label}</dt>
                <dd className="font-semibold tabular-nums text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Top earners" description="Providers by escrow earnings after commission." />
          {f.topEarners.length === 0 ? (
            <p className="text-sm text-muted">No earnings yet.</p>
          ) : (
            <ol className="divide-y divide-line">
              {f.topEarners.map((e) => (
                <li key={e.id} className="flex items-center gap-3 py-2.5">
                  <Avatar src={e.avatar} name={e.name} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{e.name}</span>
                  <span className="text-sm tabular-nums text-ink-2">
                    {pkr(e.total)} · {e.jobs} jobs
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Card>
          <CardHeader title="Exports" description="CSV files that open in Excel or Google Sheets. Each download is recorded in the audit log." />
          <div className="flex flex-wrap gap-2">
            {['payments', 'transactions', 'users', 'requests'].map((kind) => (
              <a
                key={kind}
                href={`/api/admin/export/${kind}`}
                download
                className="inline-flex min-h-11 items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-semibold capitalize text-ink transition-colors hover:bg-surface-2"
              >
                <DownloadSimpleIcon size={16} weight="bold" aria-hidden="true" />
                {kind}
              </a>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

function Payouts() {
  const toast = useToast();
  const { reloadStats } = useOutletContext() || {};
  const [status, setStatus] = useState('requested');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useApi('/admin/payouts', { status, page });
  const [account, setAccount] = useState({});
  const [deciding, setDeciding] = useState(null); // { payout, status }
  const [form, setForm] = useState({ reference: '', note: '' });
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const reveal = async (id) => {
    try {
      const res = await api.get(`/admin/payouts/${id}/account`);
      setAccount((a) => ({ ...a, [id]: res.accountNumber }));
    } catch (err) {
      toast.error(err.message);
    }
  };

  const decide = async () => {
    if (deciding.status === 'rejected' && !form.note.trim()) return setFormError('Tell the provider why.');
    setBusy(true);
    try {
      await api.patch(`/admin/payouts/${deciding.payout.id}`, { status: deciding.status, ...form });
      toast.success(deciding.status === 'paid' ? 'Marked as paid. The provider has been told.' : 'Rejected. The money is back in the provider wallet.');
      setDeciding(null);
      reload();
      reloadStats?.();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <Tabs
        className="mb-5"
        label="Withdrawal status"
        value={status}
        onChange={(v) => {
          setStatus(v);
          setPage(1);
        }}
        items={[
          { value: 'requested', label: 'To pay' },
          { value: 'paid', label: 'Paid' },
          { value: 'rejected', label: 'Rejected' },
        ]}
      />
      {error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : loading && !data ? (
        <CardListSkeleton count={3} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={BankIcon}
          title={status === 'requested' ? 'Nothing to pay' : 'Nothing here yet'}
          description="Provider withdrawal requests appear here."
        />
      ) : (
        <>
          <ul className="grid gap-3">
            {data.items.map((p) => (
              <li key={p.id} className="rounded-card border border-line bg-surface p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Avatar src={p.provider?.avatar} name={p.provider?.name} size="md" />
                    <div>
                      <p className="font-bold text-ink">{p.provider?.name || 'Deleted user'}</p>
                      <p className="text-sm text-muted">{p.provider?.email}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="font-display text-2xl font-bold tabular-nums text-ink">{pkr(p.amount)}</p>
                    <Badge tone={PAYOUT_STATUS[p.status].tone}>{PAYOUT_STATUS[p.status].label}</Badge>
                  </div>
                </div>
                <dl className="mt-4 grid gap-3 border-t border-line pt-4 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-muted">Send to</dt>
                    <dd className="font-semibold text-ink">{PAYOUT_METHOD[p.method]}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Account</dt>
                    <dd className="font-semibold text-ink">
                      {p.accountTitle}, <span className="font-mono">{account[p.id] || `•••• ${p.accountLast4}`}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Requested</dt>
                    <dd className="font-semibold text-ink">{formatDateTime(p.createdAt)}</dd>
                  </div>
                </dl>
                {(p.reference || p.note) && (
                  <p className="mt-3 text-sm text-ink-2">
                    {p.reference ? `Reference ${p.reference}. ` : ''}
                    {p.note}
                  </p>
                )}
                {p.status === 'requested' && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {!account[p.id] && (
                      <Button size="sm" variant="secondary" icon={EyeIcon} onClick={() => reveal(p.id)}>
                        Show full account number
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="success"
                      icon={CheckIcon}
                      onClick={() => {
                        setForm({ reference: '', note: '' });
                        setFormError('');
                        setDeciding({ payout: p, status: 'paid' });
                      }}
                    >
                      Mark as paid
                    </Button>
                    <Button
                      size="sm"
                      variant="danger-ghost"
                      icon={XIcon}
                      onClick={() => {
                        setForm({ reference: '', note: '' });
                        setFormError('');
                        setDeciding({ payout: p, status: 'rejected' });
                      }}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Pagination page={data.page} pages={data.pages} onChange={setPage} className="mt-5" />
        </>
      )}
      <Modal
        open={Boolean(deciding)}
        onClose={() => setDeciding(null)}
        size="sm"
        title={deciding?.status === 'paid' ? `Mark ${pkr(deciding?.payout.amount)} as paid?` : 'Reject this withdrawal?'}
        description={deciding?.status === 'paid' ? 'Only confirm after you have sent the money.' : 'The amount goes back to the provider wallet.'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeciding(null)}>
              Go back
            </Button>
            <Button variant={deciding?.status === 'paid' ? 'success' : 'danger'} loading={busy} onClick={decide}>
              {deciding?.status === 'paid' ? 'Mark as paid' : 'Reject withdrawal'}
            </Button>
          </>
        }
      >
        {deciding?.status === 'paid' ? (
          <Field label="Transfer reference" optional error={formError} help="Shown to the provider so they can find the transfer.">
            {(p) => <Input {...p} maxLength={60} value={form.reference} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} />}
          </Field>
        ) : (
          <Field label="Reason" required error={formError} help="Shown to the provider.">
            {(p) => <Textarea {...p} rows={2} maxLength={300} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />}
          </Field>
        )}
      </Modal>
    </div>
  );
}

function Ledger() {
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useApi('/admin/transactions', { page, limit: 25 });
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Skeleton className="h-96 w-full rounded-card" />;
  return (
    <Card padded={false}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              {['When', 'Who', 'Type', 'Details', 'Amount'].map((h, i) => (
                <th key={h} scope="col" className={`px-5 py-3 font-bold ${i === 4 ? 'text-right' : ''}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.items.map((t) => (
              <tr key={t.id}>
                <td className="whitespace-nowrap px-5 py-3 text-muted">{formatDateTime(t.createdAt)}</td>
                <td className="px-5 py-3 font-semibold text-ink">{t.user?.name || 'Deleted user'}</td>
                <td className="whitespace-nowrap px-5 py-3 text-ink-2">{TRANSACTION_TYPE[t.type] || t.type}</td>
                <td className="max-w-xs truncate px-5 py-3 text-muted">{t.request?.title || t.note || t.reference}</td>
                <td className={`whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums ${t.amount > 0 ? 'text-success' : 'text-ink'}`}>
                  {signedPkr(t.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination page={data.page} pages={data.pages} onChange={setPage} className="p-4" />
    </Card>
  );
}

export default function Finance() {
  useDocumentTitle('Finance');
  const { totals } = useOutletContext() || {};
  const [tab, setTab] = useState('overview');
  return (
    <div>
      <PageHeader title="Finance" description="Revenue, escrow, provider withdrawals and the full wallet ledger." />
      <Tabs
        className="mb-6"
        label="Finance sections"
        value={tab}
        onChange={setTab}
        items={[
          { value: 'overview', label: 'Overview' },
          { value: 'payouts', label: 'Withdrawals', count: totals?.pendingPayouts || undefined },
          { value: 'ledger', label: 'Ledger' },
        ]}
      />
      {tab === 'overview' && <Overview />}
      {tab === 'payouts' && <Payouts />}
      {tab === 'ledger' && <Ledger />}
    </div>
  );
}

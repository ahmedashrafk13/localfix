import { CaretDownIcon, ScalesIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useOutletContext } from 'react-router';
import { Button } from '../../components/ui/Button.jsx';
import { Field, Input, Select, Textarea } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { PageHeader, Pagination, Tabs } from '../../components/ui/Nav.jsx';
import { CardListSkeleton, EmptyState, ErrorState } from '../../components/ui/States.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../lib/api.js';
import { DISPUTE_REASON, DISPUTE_RESOLUTION, pkr, timeAgo } from '../../lib/format.js';
import { useApi, useDocumentTitle } from '../../lib/hooks.js';
import { DisputeCase, DisputeStatusBadge } from '../Disputes.jsx';

function ResolveModal({ dispute, onClose, onDone }) {
  const toast = useToast();
  const [resolution, setResolution] = useState('refund_partial');
  const [refundAmount, setRefundAmount] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const p = dispute.payment;
  const moneyMoves = p?.method === 'wallet' && ['held', 'released'].includes(p.status);

  const submit = async () => {
    const v = {};
    if (note.trim().length < 10) v.note = 'Explain the decision to both sides (at least 10 characters).';
    if (resolution === 'refund_partial' && !(Number(refundAmount) >= 1 && Number(refundAmount) < (p?.customerPays ?? Infinity)))
      v.refundAmount = `Enter an amount below ${pkr(p?.customerPays)}.`;
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    try {
      const res = await api.post(`/admin/disputes/${dispute.id}/resolve`, {
        resolution,
        note,
        ...(resolution === 'refund_partial' ? { refundAmount: Number(refundAmount) } : {}),
      });
      toast.success('Dispute resolved. Both sides have been told.');
      onDone(res.dispute);
      onClose();
    } catch (err) {
      setErrors(err.fields || { note: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Decide this dispute"
      description={
        p
          ? `Payment: ${pkr(p.amount)} by ${p.method === 'wallet' ? 'escrow' : 'cash'}, currently ${p.status.replace('_', ' ')}.`
          : 'No payment is recorded for this job.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy} icon={ScalesIcon}>
            Confirm decision
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field
          label="Decision"
          required
          help={moneyMoves ? 'The money moves as soon as you confirm.' : 'No money is held by LocalFix for this job, so the decision is recorded only.'}
        >
          {(f) => (
            <Select {...f} value={resolution} onChange={(e) => setResolution(e.target.value)}>
              {Object.entries(DISPUTE_RESOLUTION).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {resolution === 'refund_partial' && (
          <Field label="Amount to refund (Rs)" required error={errors.refundAmount}>
            {(f) => <Input {...f} type="number" inputMode="numeric" min="1" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} />}
          </Field>
        )}
        <Field label="Explanation for both sides" required error={errors.note}>
          {(f) => <Textarea {...f} rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

export default function AdminDisputes() {
  useDocumentTitle('Disputes');
  const { reloadStats } = useOutletContext() || {};
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload, setData } = useApi('/admin/disputes', { status, page });
  const [openId, setOpenId] = useState(null);
  const [resolving, setResolving] = useState(null);

  const replace = (dispute) => setData((d) => ({ ...d, items: d.items.map((x) => (x.id === dispute.id ? dispute : x)) }));

  return (
    <div>
      <PageHeader title="Disputes" description="Read both sides, look at the evidence and the chat, then decide where the money goes." />
      <Tabs
        className="mb-6"
        label="Dispute status"
        value={status}
        onChange={(v) => {
          setStatus(v);
          setPage(1);
          setOpenId(null);
        }}
        items={[
          { value: 'open', label: 'To decide', count: data?.open || undefined },
          { value: 'resolved', label: 'Resolved' },
        ]}
      />
      {error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : loading && !data ? (
        <CardListSkeleton count={3} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={ScalesIcon}
          title={status === 'open' ? 'No disputes waiting' : 'No resolved disputes'}
          description="Disputes opened by customers or providers appear here."
        />
      ) : (
        <>
          <ul className="grid gap-4">
            {data.items.map((d) => {
              const expanded = openId === d.id;
              return (
                <li key={d.id} className="rounded-card border border-line bg-surface">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setOpenId(expanded ? null : d.id)}
                    className="flex w-full items-start justify-between gap-3 p-5 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block font-bold text-ink">{d.request.title}</span>
                      <span className="mt-0.5 block text-sm text-ink-2">
                        {DISPUTE_REASON[d.reason]} · {d.customer.name} and {d.provider.name}
                      </span>
                      <span className="mt-1 block text-xs text-muted">
                        Opened {timeAgo(d.createdAt)} by the {d.openedBy} · {d.commentCount} messages
                        {d.payment ? ` · ${pkr(d.payment.amount)}` : ''}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <DisputeStatusBadge dispute={d} />
                      <CaretDownIcon size={18} className={`text-muted transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </span>
                  </button>
                  {expanded && (
                    <div className="border-t border-line p-5">
                      <DisputeCase dispute={d} onChange={replace} />
                      {d.status === 'open' && (
                        <Button className="mt-6" icon={ScalesIcon} onClick={() => setResolving(d)}>
                          Decide this dispute
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <Pagination page={data.page} pages={data.pages} onChange={setPage} className="mt-5" />
        </>
      )}
      {resolving && (
        <ResolveModal
          dispute={resolving}
          onClose={() => setResolving(null)}
          onDone={() => {
            reload();
            reloadStats?.();
          }}
        />
      )}
    </div>
  );
}

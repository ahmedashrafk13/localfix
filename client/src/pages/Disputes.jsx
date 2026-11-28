import { ArrowLeftIcon, PaperPlaneRightIcon, ScalesIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Avatar } from '../components/ui/Avatar.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Button, ButtonLink } from '../components/ui/Button.jsx';
import { Card, CardHeader } from '../components/ui/Card.jsx';
import { Field, Textarea } from '../components/ui/Field.jsx';
import { ImageGallery } from '../components/ui/Lightbox.jsx';
import { PageHeader } from '../components/ui/Nav.jsx';
import { CardListSkeleton, EmptyState, ErrorState, InlineAlert } from '../components/ui/States.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { api } from '../lib/api.js';
import { DISPUTE_REASON, DISPUTE_RESOLUTION, PAYMENT_STATUS, formatDate, formatDateTime, pkr, timeAgo } from '../lib/format.js';
import { useApi, useDocumentTitle } from '../lib/hooks.js';
import { tr } from '../lib/i18n.jsx';

const ROLE_LABEL = { customer: 'Customer', provider: 'Provider', admin: 'LocalFix team' };

export function DisputeStatusBadge({ dispute }) {
  return dispute.status === 'open' ? <Badge tone="warning">Under review</Badge> : <Badge tone="success">Resolved</Badge>;
}

/** The case itself: what was claimed, the evidence, the conversation and the decision. Shared with the admin screen. */
export function DisputeCase({ dispute: d, onChange }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const opener = d.openedBy === 'customer' ? d.customer : d.provider;

  const send = async (e) => {
    e.preventDefault();
    if (text.trim().length < 2) return;
    setBusy(true);
    try {
      const res = await api.post(`/disputes/${d.id}/comments`, { text });
      setText('');
      onChange(res.dispute);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {d.status === 'resolved' && (
        <InlineAlert
          tone="success"
          icon={ScalesIcon}
          title={`Decision: ${DISPUTE_RESOLUTION[d.resolution]}${d.refundAmount ? ` (${pkr(d.refundAmount)})` : ''}`}
        >
          {d.resolutionNote} <span className="text-muted">Decided {formatDate(d.resolvedAt)}.</span>
        </InlineAlert>
      )}

      <Card>
        <CardHeader
          title={tr(DISPUTE_REASON[d.reason])}
          description={`Opened by ${opener.name} (${d.openedBy}) on ${formatDateTime(d.createdAt)}`}
          action={<DisputeStatusBadge dispute={d} />}
        />
        <p className="whitespace-pre-line text-ink-2">{d.description}</p>
        {d.evidence?.length > 0 && <ImageGallery images={d.evidence} alt="Evidence photo" className="mt-4 grid-cols-2 sm:grid-cols-4" />}
        <dl className="mt-5 grid gap-4 border-t border-line pt-5 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted">Job</dt>
            <dd>
              <Link
                to={`/requests/${d.request.id}`}
                className="font-semibold text-ink underline decoration-accent decoration-2 underline-offset-4 hover:decoration-ink"
              >
                {d.request.title}
              </Link>
            </dd>
          </div>
          <div>
            <dt className="text-muted">Customer / provider</dt>
            <dd className="font-semibold text-ink">
              {d.customer.name} / {d.provider.name}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Payment</dt>
            <dd className="font-semibold text-ink">
              {d.payment ? `${pkr(d.payment.amount)}, ${PAYMENT_STATUS[d.payment.status]?.label.toLowerCase()}` : 'No payment recorded'}
            </dd>
          </div>
        </dl>
      </Card>

      <Card>
        <CardHeader title="Conversation" description="Both sides and the LocalFix team can write here until the dispute is decided." />
        {d.comments.length === 0 ? (
          <p className="text-sm text-muted">No messages yet. Add anything that helps explain your side.</p>
        ) : (
          <ol className="space-y-4">
            {d.comments.map((c) => {
              const person = c.role === 'customer' ? d.customer : c.role === 'provider' ? d.provider : null;
              return (
                <li key={c.id} className="flex gap-3">
                  {person ? (
                    <Avatar src={person.avatar} name={person.name} size="sm" />
                  ) : (
                    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-bold text-bg">LF</span>
                  )}
                  <div
                    className={`min-w-0 flex-1 rounded-2xl px-4 py-3 ${c.role === 'admin' ? 'bg-info-soft' : c.mine ? 'bg-accent-soft/60' : 'bg-surface-2'}`}
                  >
                    <p className="text-xs font-semibold text-muted">
                      {c.mine ? 'You' : person?.name || 'LocalFix team'} · {ROLE_LABEL[c.role]} · {timeAgo(c.createdAt)}
                    </p>
                    <p className="mt-1 whitespace-pre-line text-sm text-ink">{c.text}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {d.status === 'open' && (
          <form onSubmit={send} className="mt-5 space-y-3 border-t border-line pt-5">
            <Field label="Add a message">
              {(p) => (
                <Textarea
                  {...p}
                  rows={3}
                  maxLength={1500}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Stick to the facts: what was agreed, what happened, what you would accept."
                />
              )}
            </Field>
            <Button type="submit" loading={busy} disabled={text.trim().length < 2} icon={PaperPlaneRightIcon}>
              Send
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

export function DisputeDetail() {
  const { id } = useParams();
  const { data, loading, error, reload, setData } = useApi(`/disputes/${id}`);
  useDocumentTitle('Dispute');
  return (
    <div className="container-page max-w-3xl py-6 sm:py-8">
      <Link to="/disputes" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeftIcon size={16} aria-hidden="true" />
        All disputes
      </Link>
      <h1 className="mb-6 mt-2 text-3xl font-bold text-ink">Dispute</h1>
      {loading && !data ? (
        <CardListSkeleton count={2} />
      ) : error ? (
        error.status === 404 ? (
          <EmptyState
            icon={ScalesIcon}
            title="Dispute not found"
            description="It may belong to another account."
            action={<ButtonLink to="/disputes">Your disputes</ButtonLink>}
          />
        ) : (
          <ErrorState error={error} onRetry={reload} />
        )
      ) : (
        <DisputeCase dispute={data.dispute} onChange={(dispute) => setData({ dispute })} />
      )}
    </div>
  );
}

export default function Disputes() {
  useDocumentTitle('Disputes');
  const { data, loading, error, reload } = useApi('/disputes', { limit: 30 });
  return (
    <div className="container-page max-w-3xl py-8 sm:py-10">
      <PageHeader
        title="Disputes"
        description="Problems with a job that you and the other person could not settle. The LocalFix team reads both sides and decides."
      />
      {loading && !data ? (
        <CardListSkeleton count={3} />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={ScalesIcon}
          title="No disputes"
          description="That is how it should be. If a job goes wrong, open the job and choose Report a problem."
          action={
            <ButtonLink to="/safety" variant="secondary">
              Read the safety guide
            </ButtonLink>
          }
        />
      ) : (
        <ul className="space-y-4">
          {data.items.map((d) => (
            <li key={d.id}>
              <Link
                to={`/disputes/${d.id}`}
                className="block rounded-card border border-line bg-surface p-5 transition-colors hover:border-line-strong hover:bg-surface-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-bold text-ink">{d.request.title}</p>
                  <DisputeStatusBadge dispute={d} />
                </div>
                <p className="mt-1 text-sm text-ink-2">{tr(DISPUTE_REASON[d.reason])}</p>
                <p className="mt-2 text-xs text-muted">
                  With {d.myRole === 'customer' ? d.provider.name : d.customer.name} · opened {timeAgo(d.createdAt)} · {d.commentCount} message
                  {d.commentCount === 1 ? '' : 's'}
                  {d.status === 'resolved' ? ` · ${DISPUTE_RESOLUTION[d.resolution]}` : ''}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

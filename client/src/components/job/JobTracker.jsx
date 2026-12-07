import { CalendarCheckIcon, CheckIcon, ClockClockwiseIcon, MapPinLineIcon, MotorcycleIcon, WrenchIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../lib/api.js';
import { PROGRESS, TIMELINE_EVENT, formatDateTime, timeAgo, toLocalInput } from '../../lib/format.js';
import { tr } from '../../lib/i18n.jsx';
import { Button } from '../ui/Button.jsx';
import { Card, CardHeader } from '../ui/Card.jsx';
import { Field, Input, Textarea } from '../ui/Field.jsx';
import { Modal } from '../ui/Modal.jsx';
import { InlineAlert } from '../ui/States.jsx';
import { LiveTracking } from './LiveTracking.jsx';

const STEPS = ['scheduled', 'on_the_way', 'arrived', 'working', 'done'];
const NEXT = {
  scheduled: { step: 'on_the_way', label: 'I am on my way', icon: MotorcycleIcon },
  on_the_way: { step: 'arrived', label: 'I have arrived', icon: MapPinLineIcon },
  arrived: { step: 'working', label: 'Start the work', icon: WrenchIcon },
};

function RescheduleModal({ open, onClose, request, onDone }) {
  const toast = useToast();
  const [date, setDate] = useState(() =>
    toLocalInput(request.scheduledFor && new Date(request.scheduledFor) > new Date() ? request.scheduledFor : Date.now() + 24 * 3600_000)
  );
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const when = new Date(date);
    if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() + 10 * 60_000) return setError('Choose a time at least 10 minutes from now.');
    setBusy(true);
    setError('');
    try {
      await api.post(`/requests/${request.id}/reschedule`, { date: when.toISOString(), note });
      toast.success('New time sent. It changes once the other person agrees.');
      onDone();
      onClose();
    } catch (err) {
      setError(err.fields?.date || err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Propose a new time"
      description="The visit only moves when the other person accepts."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Send proposal
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="New date and time" required error={error}>
          {(p) => <Input {...p} type="datetime-local" min={toLocalInput(Date.now())} value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <Field label="Reason" optional>
          {(p) => (
            <Textarea
              {...p}
              rows={2}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="For example: stuck on another job until 4 pm"
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

/**
 * Live view of a hired job for both sides: the booked time, where the provider is, a pending
 * request to move the visit, and the full activity history.
 */
export function JobTracker({ request: r, role, reload }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const active = r.status === 'assigned';
  const current = Math.max(0, STEPS.indexOf(r.progress || 'scheduled'));
  const next = role === 'provider' && active ? NEXT[r.progress || 'scheduled'] : null;
  const pending = r.reschedule?.status === 'pending' ? r.reschedule : null;

  const act = async (path, body, message) => {
    setBusy(true);
    try {
      await api.post(`/requests/${r.id}/${path}`, body);
      if (message) toast.success(message);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const events = [...(r.timeline || [])].reverse();
  const shown = showAll ? events : events.slice(0, 4);

  return (
    <Card>
      <CardHeader
        title={active ? 'Job progress' : 'Job history'}
        description={
          active && r.scheduledFor
            ? `Visit booked for ${formatDateTime(r.scheduledFor)}`
            : r.completedAt
              ? `Completed ${formatDateTime(r.completedAt)}`
              : undefined
        }
        action={
          active && !pending && r.progress !== 'done' ? (
            <Button variant="ghost" size="sm" icon={ClockClockwiseIcon} onClick={() => setMoving(true)}>
              Change time
            </Button>
          ) : null
        }
      />

      {active && (
        <ol className="mb-5 grid grid-cols-5 gap-1.5" aria-label="Job progress">
          {STEPS.map((step, i) => {
            const done = i <= current;
            return (
              <li key={step} className="min-w-0" aria-current={i === current ? 'step' : undefined}>
                <span className={`block h-1 rounded-[1px] ${done ? 'bg-success' : 'bg-line'}`} aria-hidden="true" />
                <span
                  className={`mt-1.5 block text-[0.72rem] font-semibold leading-tight sm:text-xs ${i === current ? 'text-ink' : done ? 'text-ink-2' : 'text-muted'}`}
                >
                  {tr(PROGRESS[step])}
                  <span className="sr-only">{done ? ', done' : ', not yet'}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}

      <LiveTracking request={r} role={role} />

      {pending && (
        <div className="mb-5">
          <InlineAlert
            tone="warning"
            icon={CalendarCheckIcon}
            title={pending.byMe ? `You asked to move the visit to ${formatDateTime(pending.date)}` : `New time proposed: ${formatDateTime(pending.date)}`}
            action={
              pending.byMe ? null : (
                <span className="flex gap-2">
                  <Button size="sm" variant="success" loading={busy} onClick={() => act('reschedule/respond', { accept: true }, 'New time confirmed.')}>
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => act('reschedule/respond', { accept: false }, 'You kept the original time.')}
                  >
                    Decline
                  </Button>
                </span>
              )
            }
          >
            {pending.note ? `"${pending.note}" ` : ''}
            {pending.byMe ? 'Waiting for the other person to answer.' : 'The original time stands unless you accept.'}
          </InlineAlert>
        </div>
      )}

      {next && (
        <Button icon={next.icon} loading={busy} onClick={() => act('progress', { step: next.step }, 'The customer has been told.')} className="mb-5">
          {next.label}
        </Button>
      )}

      <ol className="space-y-3 border-l-2 border-line pl-4">
        {shown.map((e, i) => (
          <li key={`${e.type}-${e.at}-${i}`} className="relative text-sm">
            <span
              className="absolute -left-[1.4rem] top-1 inline-flex size-3 items-center justify-center rounded-full bg-surface ring-2 ring-line-strong"
              aria-hidden="true"
            >
              {i === 0 && <CheckIcon size={8} weight="bold" className="text-success" />}
            </span>
            <p className="font-semibold text-ink">{tr(TIMELINE_EVENT[e.type] || e.type)}</p>
            <p className="text-muted">
              <time dateTime={e.at} title={formatDateTime(e.at)}>
                {timeAgo(e.at)}
              </time>
              {e.note ? `: ${e.note}` : ''}
            </p>
          </li>
        ))}
      </ol>
      {events.length > 4 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-3 text-sm font-semibold text-ink underline decoration-accent decoration-2 underline-offset-4 hover:decoration-ink"
        >
          {showAll ? 'Show less' : `Show all ${events.length} updates`}
        </button>
      )}
      {moving && <RescheduleModal open={moving} onClose={() => setMoving(false)} request={r} onDone={reload} />}
    </Card>
  );
}

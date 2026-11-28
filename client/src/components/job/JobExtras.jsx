// Smaller tools for a hired job: opening a dispute, the provider withdrawing, and the provider
// rating the customer once the work is done.
import { ScalesIcon, WarningDiamondIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../lib/api.js';
import { DISPUTE_REASON, DISPUTE_RESOLUTION, formatDate } from '../../lib/format.js';
import { ImagePicker } from '../ImagePicker.jsx';
import { tr } from '../../lib/i18n.jsx';
import { Button, ButtonLink } from '../ui/Button.jsx';
import { Card, CardHeader } from '../ui/Card.jsx';
import { Field, Select, Textarea } from '../ui/Field.jsx';
import { Modal } from '../ui/Modal.jsx';
import { InlineAlert } from '../ui/States.jsx';
import { StarInput, Stars } from '../ui/Stars.jsx';

export function DisputeDialog({ open, onClose, request, hasEscrow }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState([]);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const v = {};
    if (!reason) v.reason = 'Choose what went wrong.';
    if (description.trim().length < 20) v.description = 'Explain what happened in at least 20 characters.';
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    try {
      const res = await api.upload(`/requests/${request.id}/dispute`, { data: { reason, description }, files: { evidence: files } });
      toast.success('Dispute opened. Our team will review it and reply within one working day.');
      onClose();
      navigate(`/disputes/${res.dispute.id}`);
    } catch (err) {
      setErrors(err.fields || { _: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Open a dispute"
      description="Use this when you and the other person cannot agree. The LocalFix team reads both sides and decides."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={submit} loading={busy} icon={ScalesIcon}>
            Open dispute
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {hasEscrow && (
          <InlineAlert tone="info" title="The payment will be frozen">
            Money held in escrow stays where it is until the dispute is decided. Nobody loses it in the meantime.
          </InlineAlert>
        )}
        <Field label="What went wrong?" required error={errors.reason}>
          {(p) => (
            <Select {...p} value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">{tr('Choose a reason')}</option>
              {Object.entries(DISPUTE_REASON).map(([value, label]) => (
                <option key={value} value={value}>
                  {tr(label)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label="What happened?"
          required
          error={errors.description}
          help="Say what was agreed, what was done and what you would like to happen. The other person will see this."
        >
          {(p) => <Textarea {...p} rows={5} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />}
        </Field>
        <ImagePicker
          files={files}
          onChange={setFiles}
          max={4}
          label="Add photos as evidence"
          help="Up to 4 photos. Only you, the other person and the LocalFix team can see them."
        />
        {errors._ && (
          <p className="text-sm font-medium text-danger" role="alert">
            {errors._}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Banner on the request page when a dispute exists, linking to the case. */
export function DisputeBanner({ dispute }) {
  if (!dispute) return null;
  const open = dispute.status === 'open';
  return (
    <InlineAlert
      tone={open ? 'warning' : 'info'}
      icon={ScalesIcon}
      title={open ? 'A dispute is open for this job' : `Dispute resolved: ${DISPUTE_RESOLUTION[dispute.resolution] || 'decided'}`}
      action={
        <ButtonLink to={`/disputes/${dispute.id}`} size="sm" variant="secondary">
          {open ? 'View and reply' : 'View decision'}
        </ButtonLink>
      }
    >
      {open
        ? `Opened ${formatDate(dispute.createdAt)}: ${DISPUTE_REASON[dispute.reason] || ''}. The LocalFix team is reviewing it.`
        : 'You can read the decision and the full conversation.'}
    </InlineAlert>
  );
}

/** The hired provider cannot do the job after all: the request re-opens for the customer. */
export function ProviderWithdrawDialog({ open, onClose, request, onDone }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (reason.trim().length < 5) return setError('Tell the customer why, in a few words.');
    setBusy(true);
    try {
      await api.post(`/requests/${request.id}/provider-cancel`, { reason });
      toast.success('You withdrew from this job. The customer has been told.');
      onClose();
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="Withdraw from this job?"
      description="The request re-opens so the customer can hire someone else, and any payment held is refunded to them."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Keep the job
          </Button>
          <Button variant="danger" onClick={submit} loading={busy} icon={WarningDiamondIcon}>
            Withdraw
          </Button>
        </>
      }
    >
      <Field label="Reason" required error={error} help="Shared with the customer.">
        {(p) => (
          <Textarea
            {...p}
            rows={2}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="For example: my vehicle broke down"
          />
        )}
      </Field>
    </Modal>
  );
}

/** After a completed job the provider rates the customer. Other providers see the average. */
export function RateCustomerCard({ request: r, reload }) {
  const toast = useToast();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (r.customerRating) {
    return (
      <Card>
        <CardHeader title="Your rating of this customer" />
        <Stars value={r.customerRating.rating} showValue size={18} />
        {r.customerRating.comment && <p className="mt-2 text-sm text-ink-2">{r.customerRating.comment}</p>}
      </Card>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    if (!rating) return setError('Choose a star rating.');
    setBusy(true);
    setError('');
    try {
      await api.post(`/requests/${r.id}/rate-customer`, { rating, comment });
      toast.success('Thanks. Your rating helps other providers.');
      reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title={`How was working with ${r.customer.name.split(' ')[0]}?`}
        description="Only the average is shown to other providers. The customer does not see your comment."
      />
      <form onSubmit={submit} className="space-y-4">
        <StarInput value={rating} onChange={setRating} name="customer-rating" />
        <Field label="Comment" optional help="Were they clear about the job? Did they pay on time?">
          {(p) => <Textarea {...p} rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />}
        </Field>
        {error && (
          <p className="text-sm font-medium text-danger" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" variant="secondary" loading={busy}>
          Save rating
        </Button>
      </form>
    </Card>
  );
}

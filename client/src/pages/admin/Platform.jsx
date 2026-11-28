import { PlusIcon, TagIcon, TrashIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { Checkbox, ChoiceChips, Field, Input, Select, Toggle } from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { PageHeader } from '../../components/ui/Nav.jsx';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/States.jsx';
import { useAppData } from '../../context/AppDataContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../lib/api.js';
import { formatDate, pkr } from '../../lib/format.js';
import { useApi, useDocumentTitle } from '../../lib/hooks.js';

function SettingsCard() {
  const toast = useToast();
  const { reload: reloadMeta } = useAppData();
  const { data, loading, error, reload } = useApi('/admin/settings');
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data?.settings) setForm(data.settings);
  }, [data]);

  if (error) return <ErrorState error={error} onRetry={reload} />;
  if ((loading && !data) || !form) return <Skeleton className="h-80 w-full rounded-card" />;
  const num = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const ann = (patch) => setForm((f) => ({ ...f, announcement: { ...f.announcement, ...patch } }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      await api.put('/admin/settings', {
        commissionPercent: Number(form.commissionPercent),
        minPayout: Number(form.minPayout),
        referralBonus: Number(form.referralBonus),
        maxTopup: Number(form.maxTopup),
        announcement: form.announcement,
      });
      toast.success('Settings saved.');
      reloadMeta();
    } catch (err) {
      setErrors(err.fields || {});
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader title="Money rules" description="Changes apply to payments set up from now on. Every change is recorded in the audit log." />
      <form onSubmit={save} noValidate className="space-y-6">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Commission (%)" required error={errors.commissionPercent} help="Taken from the provider's side of each job. 0 to 30.">
            {(p) => <Input {...p} type="number" min="0" max="30" step="0.5" value={form.commissionPercent} onChange={num('commissionPercent')} />}
          </Field>
          <Field label="Minimum withdrawal (Rs)" required error={errors.minPayout}>
            {(p) => <Input {...p} type="number" min="100" value={form.minPayout} onChange={num('minPayout')} />}
          </Field>
          <Field
            label="Referral bonus (Rs)"
            required
            error={errors.referralBonus}
            help="Paid to both people after the invited person's first job. 0 turns it off."
          >
            {(p) => <Input {...p} type="number" min="0" value={form.referralBonus} onChange={num('referralBonus')} />}
          </Field>
          <Field label="Largest single top-up (Rs)" required error={errors.maxTopup}>
            {(p) => <Input {...p} type="number" min="1000" value={form.maxTopup} onChange={num('maxTopup')} />}
          </Field>
        </div>
        <fieldset className="space-y-4 rounded-2xl border border-line p-4">
          <legend className="px-1 text-sm font-bold text-ink">Site-wide announcement</legend>
          <Toggle
            label="Show the announcement bar"
            description="Appears at the top of every page for everyone."
            checked={Boolean(form.announcement.active)}
            onChange={(v) => ann({ active: v })}
          />
          <Field label="Message" error={errors['announcement.text']}>
            {(p) => (
              <Input
                {...p}
                maxLength={200}
                value={form.announcement.text || ''}
                onChange={(e) => ann({ text: e.target.value })}
                placeholder="For example: Eid holidays, support replies within 24 hours."
              />
            )}
          </Field>
          <ChoiceChips
            legend="Style"
            name="announcement-tone"
            value={form.announcement.tone || 'info'}
            onChange={(v) => ann({ tone: v })}
            options={[
              { value: 'info', label: 'Information' },
              { value: 'success', label: 'Good news' },
              { value: 'warning', label: 'Warning' },
            ]}
          />
        </fieldset>
        <Button type="submit" loading={busy}>
          Save settings
        </Button>
      </form>
    </Card>
  );
}

const EMPTY_PROMO = {
  code: '',
  description: '',
  kind: 'percent',
  value: '',
  maxDiscount: '',
  minAmount: '',
  usageLimit: '',
  expiresAt: '',
  firstJobOnly: false,
};

function PromoModal({ onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY_PROMO);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const optional = (v) => (v === '' ? null : Number(v));

  const save = async () => {
    setBusy(true);
    setErrors({});
    try {
      await api.post('/admin/promos', {
        code: form.code,
        description: form.description,
        kind: form.kind,
        value: Number(form.value),
        maxDiscount: form.kind === 'percent' ? optional(form.maxDiscount) : null,
        minAmount: Number(form.minAmount) || 0,
        usageLimit: optional(form.usageLimit),
        expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59`).toISOString() : null,
        firstJobOnly: form.firstJobOnly,
      });
      toast.success('Promo code created.');
      onSaved();
      onClose();
    } catch (err) {
      setErrors(err.fields || { code: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="New promo code"
      description="The discount is paid by LocalFix. The provider still receives the full agreed price less commission."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Create code
          </Button>
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Code" required error={errors.code} help="3 to 20 letters and numbers.">
          {(p) => (
            <Input
              {...p}
              maxLength={20}
              autoCapitalize="characters"
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))}
              data-autofocus
            />
          )}
        </Field>
        <Field label="Type" required>
          {(p) => (
            <Select {...p} value={form.kind} onChange={set('kind')}>
              <option value="percent">Percentage off</option>
              <option value="fixed">Fixed amount off</option>
            </Select>
          )}
        </Field>
        <Field label={form.kind === 'percent' ? 'Percent off' : 'Amount off (Rs)'} required error={errors.value}>
          {(p) => <Input {...p} type="number" min="1" max={form.kind === 'percent' ? 100 : undefined} value={form.value} onChange={set('value')} />}
        </Field>
        {form.kind === 'percent' && (
          <Field label="Largest discount (Rs)" optional error={errors.maxDiscount}>
            {(p) => <Input {...p} type="number" min="1" value={form.maxDiscount} onChange={set('maxDiscount')} />}
          </Field>
        )}
        <Field label="Smallest job (Rs)" optional error={errors.minAmount}>
          {(p) => <Input {...p} type="number" min="0" value={form.minAmount} onChange={set('minAmount')} />}
        </Field>
        <Field label="Total uses allowed" optional error={errors.usageLimit}>
          {(p) => <Input {...p} type="number" min="1" value={form.usageLimit} onChange={set('usageLimit')} />}
        </Field>
        <Field label="Last day" optional error={errors.expiresAt}>
          {(p) => <Input {...p} type="date" value={form.expiresAt} onChange={set('expiresAt')} />}
        </Field>
        <Field label="Description" optional className="sm:col-span-2">
          {(p) => (
            <Input {...p} maxLength={140} value={form.description} onChange={set('description')} placeholder="Shown to the customer when the code is applied" />
          )}
        </Field>
        <Checkbox
          className="sm:col-span-2"
          label="First job only"
          description="Works only for customers who have not completed a paid job yet."
          checked={form.firstJobOnly}
          onChange={(e) => setForm((f) => ({ ...f, firstJobOnly: e.target.checked }))}
        />
      </div>
    </Modal>
  );
}

function PromosCard() {
  const toast = useToast();
  const { data, loading, error, reload } = useApi('/admin/promos');
  const [adding, setAdding] = useState(false);

  const toggle = async (p) => {
    try {
      await api.patch(`/admin/promos/${p.id}`, { active: !p.active });
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };
  const remove = async (p) => {
    try {
      const res = await api.del(`/admin/promos/${p.id}`);
      toast.success(res.deactivated ? 'This code has been used, so it was switched off instead of deleted.' : 'Promo code deleted.');
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Promo codes"
        description="Discounts customers can apply when they pay through escrow."
        action={
          <Button size="sm" icon={PlusIcon} onClick={() => setAdding(true)}>
            New code
          </Button>
        }
      />
      {error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Skeleton className="h-24 w-full" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={TagIcon} title="No promo codes" description="Create one to run an offer." className="border-0 py-8" />
      ) : (
        <ul className="divide-y divide-line">
          {data.items.map((p) => {
            const expired = p.expiresAt && new Date(p.expiresAt) < new Date();
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <code className="font-mono font-bold text-ink">{p.code}</code>
                    <Badge tone={expired ? 'neutral' : p.active ? 'success' : 'neutral'}>{expired ? 'Expired' : p.active ? 'Active' : 'Off'}</Badge>
                  </p>
                  <p className="text-sm text-ink-2">
                    {p.kind === 'percent' ? `${p.value}% off${p.maxDiscount ? `, up to ${pkr(p.maxDiscount)}` : ''}` : `${pkr(p.value)} off`}
                    {p.minAmount ? `, jobs from ${pkr(p.minAmount)}` : ''}
                    {p.firstJobOnly ? ', first job only' : ''}
                  </p>
                  <p className="text-xs text-muted">
                    Used {p.used}
                    {p.usageLimit ? ` of ${p.usageLimit}` : ''} times{p.expiresAt ? ` · ${expired ? 'ended' : 'ends'} ${formatDate(p.expiresAt)}` : ''}
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => toggle(p)}>
                  {p.active ? 'Switch off' : 'Switch on'}
                </Button>
                <Button size="sm" variant="danger-ghost" icon={TrashIcon} onClick={() => remove(p)} aria-label={`Delete ${p.code}`} />
              </li>
            );
          })}
        </ul>
      )}
      {adding && <PromoModal onClose={() => setAdding(false)} onSaved={reload} />}
    </Card>
  );
}

export default function Platform() {
  useDocumentTitle('Platform settings');
  return (
    <div>
      <PageHeader title="Platform settings" description="Commission, limits, the announcement bar and promo codes." />
      <div className="space-y-6">
        <SettingsCard />
        <PromosCard />
      </div>
    </div>
  );
}

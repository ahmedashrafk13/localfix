import { HandCoinsIcon, LockKeyIcon, MoneyIcon, ReceiptIcon, ShieldCheckIcon, TagIcon, WalletIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAppData } from '../../context/AppDataContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../lib/api.js';
import { PAYMENT_STATUS, pkr } from '../../lib/format.js';
import { Badge } from '../ui/Badge.jsx';
import { Button, ButtonLink } from '../ui/Button.jsx';
import { Card, CardHeader } from '../ui/Card.jsx';
import { Field, Input } from '../ui/Field.jsx';
import { Modal } from '../ui/Modal.jsx';
import { InlineAlert } from '../ui/States.jsx';
import { TopUpModal } from '../wallet/TopUpModal.jsx';

function Row({ label, value, strong, muted }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${strong ? 'border-t border-line pt-2 text-base font-bold text-ink' : 'text-sm'}`}>
      <dt className={muted ? 'text-muted' : 'text-ink-2'}>{label}</dt>
      <dd className={`tabular-nums ${strong ? '' : 'font-semibold text-ink'}`}>{value}</dd>
    </div>
  );
}

/** The customer chooses between escrow (wallet) and cash, with an optional promo code. */
function ChoosePayment({ request, price, onPaid }) {
  const toast = useToast();
  const { meta } = useAppData();
  const [method, setMethod] = useState('wallet');
  const [balance, setBalance] = useState(null);
  const [code, setCode] = useState('');
  const [promo, setPromo] = useState(null);
  const [promoError, setPromoError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [topUp, setTopUp] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get(`/requests/${request.id}/payment`)
      .then((res) => alive && setBalance(res.walletBalance ?? 0))
      .catch(() => alive && setBalance(0));
    return () => {
      alive = false;
    };
  }, [request.id]);

  const total = price - (promo?.discount || 0);
  const short = balance === null ? 0 : Math.max(0, total - balance);

  const applyPromo = async () => {
    if (!code.trim()) return;
    setChecking(true);
    setPromoError('');
    try {
      setPromo(await api.post('/wallet/promo/check', { code: code.trim(), amount: price }));
    } catch (err) {
      setPromo(null);
      setPromoError(err.message);
    } finally {
      setChecking(false);
    }
  };

  const pay = async (chosen) => {
    setBusy(true);
    try {
      const res = await api.post(`/requests/${request.id}/payment`, { method: chosen, ...(chosen === 'wallet' && promo ? { promoCode: promo.code } : {}) });
      toast.success(chosen === 'wallet' ? `${pkr(res.payment.customerPays)} is held safely until you confirm the job.` : 'Cash on completion selected.');
      onPaid();
    } catch (err) {
      if (err.status === 402) setTopUp(true);
      else toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const option = (value, Icon, title, text) => (
    <label
      className={`flex cursor-pointer gap-3 rounded-2xl border p-4 transition-colors ${method === value ? 'border-accent bg-accent-soft/50' : 'border-line hover:bg-surface-2'}`}
    >
      <input
        type="radio"
        name="pay-method"
        value={value}
        checked={method === value}
        onChange={() => setMethod(value)}
        className="mt-1 size-4 accent-[var(--accent)]"
      />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 font-semibold text-ink">
          <Icon size={18} aria-hidden="true" />
          {title}
        </span>
        <span className="mt-0.5 block text-sm text-ink-2">{text}</span>
      </span>
    </label>
  );

  return (
    <Card>
      <CardHeader title="How would you like to pay?" description={`Agreed price ${pkr(price)}. You can decide now or any time before the job is finished.`} />
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="sr-only">Payment method</legend>
        {option(
          'wallet',
          ShieldCheckIcon,
          'Pay safely through LocalFix',
          'Your money is held in escrow and only released to the provider when you confirm the job is done. Refunded in full if the job is cancelled.'
        )}
        {option('cash', MoneyIcon, 'Cash on completion', 'Pay the provider in person when the work is finished. LocalFix cannot refund cash payments.')}
      </fieldset>

      {method === 'wallet' && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Promo code" optional error={promoError} className="min-w-0 flex-1">
              {(p) => (
                <Input
                  {...p}
                  value={code}
                  maxLength={20}
                  autoCapitalize="characters"
                  placeholder="For example WELCOME10"
                  onChange={(e) => {
                    setCode(e.target.value.toUpperCase());
                    setPromo(null);
                    setPromoError('');
                  }}
                />
              )}
            </Field>
            <Button variant="secondary" icon={TagIcon} loading={checking} disabled={!code.trim()} onClick={applyPromo} className={promoError ? 'mb-6' : ''}>
              Apply
            </Button>
          </div>
          <dl className="space-y-2 rounded-2xl bg-surface-2 p-4">
            <Row label="Agreed price" value={pkr(price)} />
            {promo && <Row label={`Promo ${promo.code}`} value={`-${pkr(promo.discount)}`} />}
            <Row label="You pay now" value={pkr(total)} strong />
            <Row label="Wallet balance" value={balance === null ? '…' : pkr(balance)} muted />
          </dl>
          {short > 0 && (
            <InlineAlert
              tone="warning"
              icon={WalletIcon}
              title={`Add ${pkr(short)} to pay for this job`}
              action={
                <Button size="sm" variant="secondary" onClick={() => setTopUp(true)}>
                  Add money
                </Button>
              }
            >
              Your wallet does not have enough yet.
            </InlineAlert>
          )}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button
          icon={method === 'wallet' ? LockKeyIcon : MoneyIcon}
          loading={busy}
          disabled={method === 'wallet' && (balance === null || short > 0)}
          onClick={() => pay(method)}
        >
          {method === 'wallet' ? `Pay ${pkr(total)} into escrow` : 'Choose cash on completion'}
        </Button>
        {meta?.paymentGateway === 'sandbox' && <span className="text-xs text-muted">Sandbox payments: no real money moves.</span>}
      </div>
      <TopUpModal open={topUp} onClose={() => setTopUp(false)} suggested={short} maxTopup={meta?.maxTopup} onDone={setBalance} />
    </Card>
  );
}

function TipModal({ open, onClose, request, providerName, onDone }) {
  const toast = useToast();
  const [amount, setAmount] = useState('200');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const value = Number(amount);
    if (!Number.isInteger(value) || value < 50) return setError('Enter a whole amount of at least Rs 50.');
    setBusy(true);
    setError('');
    try {
      await api.post(`/requests/${request.id}/tip`, { amount: value });
      toast.success(`${pkr(value)} tip sent to ${providerName}.`);
      onDone();
      onClose();
    } catch (err) {
      setError(err.status === 402 ? 'Your wallet balance is too low. Add money from your wallet page first.' : err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={`Tip ${providerName}`}
      description="Paid from your wallet. The whole tip goes to the provider."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Not now
          </Button>
          <Button onClick={send} loading={busy} icon={HandCoinsIcon}>
            Send tip
          </Button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Quick amounts">
        {[100, 200, 500, 1000].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setAmount(String(n))}
            className={`min-h-9 rounded-md border px-3.5 text-sm font-semibold transition-colors ${Number(amount) === n ? 'border-ink bg-ink text-bg' : 'border-line-strong text-ink-2 hover:bg-surface-2'}`}
          >
            {pkr(n)}
          </button>
        ))}
      </div>
      <Field label="Amount (Rs)" required error={error}>
        {(p) => <Input {...p} type="number" inputMode="numeric" min="50" value={amount} onChange={(e) => setAmount(e.target.value)} />}
      </Field>
    </Modal>
  );
}

/**
 * Payment summary for a hired job. The customer chooses how to pay; afterwards both sides see
 * where the money is. `price` is the agreed offer price.
 */
export function PaymentCard({ request: r, payment, price, role, reload }) {
  const [tipOpen, setTipOpen] = useState(false);
  const isCustomer = role === 'customer';

  if (!payment) {
    if (r.status !== 'assigned') return null;
    if (isCustomer) return <ChoosePayment request={r} price={price} onPaid={reload} />;
    return (
      <InlineAlert tone="info" icon={WalletIcon} title="The customer has not chosen how to pay yet">
        They can pay through LocalFix escrow or in cash when the job is done. You will be told as soon as they decide.
      </InlineAlert>
    );
  }

  const status = PAYMENT_STATUS[payment.status] || PAYMENT_STATUS.cash_due;
  const providerName = r.assignedProvider?.name?.split(' ')[0] || 'the provider';

  return (
    <Card>
      <CardHeader
        title="Payment"
        description={payment.disputed ? 'Frozen while the LocalFix team reviews the dispute.' : status.hint}
        action={<Badge tone={payment.disputed ? 'warning' : status.tone}>{payment.disputed ? 'On hold: dispute' : status.label}</Badge>}
      />
      <dl className="space-y-2">
        <Row label="Agreed price" value={pkr(payment.amount)} />
        {payment.discount > 0 && isCustomer && <Row label={`Promo ${payment.promoCode}`} value={`-${pkr(payment.discount)}`} />}
        {isCustomer && payment.discount > 0 && <Row label="You paid" value={pkr(payment.customerPays)} />}
        {!isCustomer && payment.fee !== undefined && <Row label={`LocalFix service fee (${payment.feePercent}%)`} value={`-${pkr(payment.fee)}`} />}
        {payment.tip > 0 && <Row label="Tip" value={`+${pkr(payment.tip)}`} />}
        {payment.refundAmount > 0 && <Row label="Refunded to the customer" value={pkr(payment.refundAmount)} />}
        {!isCustomer && payment.providerReceives !== undefined && (
          <Row
            label={payment.method === 'cash' ? 'You keep (after the fee)' : payment.status === 'held' ? 'You will receive' : 'You received'}
            value={pkr(payment.providerReceives + (payment.tip || 0) - (payment.status.includes('refund') ? payment.refundAmount : 0))}
            strong
          />
        )}
      </dl>
      {!isCustomer && payment.method === 'cash' && payment.status === 'cash_due' && (
        <p className="mt-3 text-sm text-muted">
          Collect {pkr(payment.amount)} in cash from the customer. The service fee is taken from your wallet when the job is confirmed.
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <ButtonLink to={`/requests/${r.id}/invoice`} variant="secondary" size="sm" icon={ReceiptIcon}>
          {r.status === 'completed' ? 'View receipt' : 'View invoice'}
        </ButtonLink>
        {isCustomer && payment.status === 'cash_due' && r.status === 'assigned' && <SwitchToEscrow request={r} price={price} reload={reload} />}
        {isCustomer && r.status === 'completed' && !payment.tip && (
          <Button variant="secondary" size="sm" icon={HandCoinsIcon} onClick={() => setTipOpen(true)}>
            Add a tip
          </Button>
        )}
        <Link
          to="/wallet"
          className="inline-flex min-h-9 items-center px-2 text-sm font-semibold text-ink underline decoration-accent decoration-2 underline-offset-4 hover:decoration-ink"
        >
          Open wallet
        </Link>
      </div>
      <TipModal open={tipOpen} onClose={() => setTipOpen(false)} request={r} providerName={providerName} onDone={reload} />
    </Card>
  );
}

/** A customer who chose cash can still move the job into escrow before it is finished. */
function SwitchToEscrow({ request, price, reload }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" icon={ShieldCheckIcon} onClick={() => setOpen(true)}>
        Pay through LocalFix instead
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} size="lg" title="Pay through LocalFix">
        <ChoosePayment
          request={request}
          price={price}
          onPaid={() => {
            setOpen(false);
            reload();
          }}
        />
      </Modal>
    </>
  );
}

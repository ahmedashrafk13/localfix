import { BankIcon, CreditCardIcon, DeviceMobileIcon, FlaskIcon, LockKeyIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../lib/api.js';
import { pkr } from '../../lib/format.js';
import { Button } from '../ui/Button.jsx';
import { Checkbox, ChoiceChips, Field, Input } from '../ui/Field.jsx';
import { Modal } from '../ui/Modal.jsx';
import { InlineAlert } from '../ui/States.jsx';

const METHODS = [
  { value: 'card', label: 'Debit or credit card', icon: <CreditCardIcon size={16} aria-hidden="true" /> },
  { value: 'jazzcash', label: 'JazzCash', icon: <DeviceMobileIcon size={16} aria-hidden="true" /> },
  { value: 'easypaisa', label: 'Easypaisa', icon: <DeviceMobileIcon size={16} aria-hidden="true" /> },
  { value: 'bank', label: 'Bank transfer', icon: <BankIcon size={16} aria-hidden="true" /> },
];

const PRESETS = [1000, 2000, 5000, 10000];

/**
 * Adds money to the wallet. `suggested` pre-fills the amount (for example the shortfall for a job).
 * The payment gateway is a sandbox: it approves instantly and no real money moves.
 */
export function TopUpModal({ open, onClose, onDone, suggested, maxTopup = 200000 }) {
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('card');
  const [decline, setDecline] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // 'stripe' when the server has Stripe Checkout configured for card payments.
  const [cardCheckout, setCardCheckout] = useState(null);
  // true when the server has PayFast configured (cards, JazzCash, Easypaisa, bank).
  const [payfast, setPayfast] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAmount(suggested ? String(Math.max(100, Math.ceil(suggested / 100) * 100)) : '');
    setError('');
    setDecline(false);
    let alive = true;
    api
      .get('/wallet')
      .then((w) => {
        if (!alive) return;
        setCardCheckout(w.cardCheckout || null);
        setPayfast(Boolean(w.payfast));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, suggested]);

  const viaStripe = method === 'card' && cardCheckout === 'stripe';
  const viaPayfast = payfast && !viaStripe;

  const submit = async (e) => {
    e?.preventDefault();
    const value = Number(amount);
    if (!Number.isInteger(value) || value < 100) return setError('Enter a whole amount of at least Rs 100.');
    if (value > maxTopup) return setError(`You can add up to ${pkr(maxTopup)} at a time.`);
    if (viaStripe && value < 200) return setError('The minimum card payment is Rs 200.');
    setBusy(true);
    setError('');
    if (viaStripe) {
      try {
        // Card details are entered on Stripe's hosted page; the wallet is credited when Stripe confirms.
        const session = await api.post('/wallet/checkout', { amount: value });
        window.location.assign(session.url);
      } catch (err) {
        setError(err.fields?.amount || err.message);
        setBusy(false);
      }
      return;
    }
    if (viaPayfast) {
      try {
        // PayFast hosts the payment page; the browser posts the signed fields there.
        const checkout = await api.post('/wallet/payfast', { amount: value, method });
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = checkout.action;
        for (const [name, val] of Object.entries(checkout.fields)) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = name;
          input.value = val;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
      } catch (err) {
        setError(err.fields?.amount || err.message);
        setBusy(false);
      }
      return;
    }
    try {
      const res = await api.post('/wallet/topup', { amount: value, method, ...(decline ? { token: 'tok_decline' } : {}) });
      toast.success(`${pkr(value)} added to your wallet.`);
      onDone?.(res.balance);
      onClose();
    } catch (err) {
      setError(err.fields?.amount || err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add money to your wallet"
      description="Money in your wallet pays for jobs through escrow."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {viaPayfast
              ? Number(amount) >= 100
                ? `Pay ${pkr(amount)} with PayFast`
                : 'Continue to payment'
              : viaStripe
                ? Number(amount) >= 200
                  ? `Pay ${pkr(amount)} by card`
                  : 'Continue to payment'
                : Number(amount) >= 100
                  ? `Add ${pkr(amount)}`
                  : 'Add money'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-5">
        <Field label="Amount (Rs)" required error={error}>
          {(p) => (
            <Input {...p} type="number" inputMode="numeric" min="100" step="100" value={amount} onChange={(e) => setAmount(e.target.value)} data-autofocus />
          )}
        </Field>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Quick amounts">
          {PRESETS.map((n) => (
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
        <ChoiceChips legend="Pay with" name="topup-method" value={method} onChange={setMethod} options={METHODS} />
        {viaPayfast ? (
          <InlineAlert tone="info" icon={LockKeyIcon} title="Secure payment by PayFast">
            You will pay on PayFast's page with your card, JazzCash, Easypaisa or bank account, then come straight back here. LocalFix never sees your card or
            wallet PIN.
          </InlineAlert>
        ) : viaStripe ? (
          <InlineAlert tone="info" icon={LockKeyIcon} title="Secure card payment by Stripe">
            You will enter your card on Stripe's payment page and come straight back here. LocalFix never sees your card number.
          </InlineAlert>
        ) : (
          <>
            <InlineAlert tone="info" icon={FlaskIcon} title="Sandbox payments">
              This is a demonstration gateway. It approves the payment straight away and no real money is charged, so there are no card details to enter.
            </InlineAlert>
            <Checkbox
              label="Test a declined payment"
              description="Shows what happens when the bank refuses the charge."
              checked={decline}
              onChange={(e) => setDecline(e.target.checked)}
            />
          </>
        )}
      </form>
    </Modal>
  );
}

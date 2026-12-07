import { ArrowDownIcon, ArrowUpIcon, BankIcon, CopyIcon, GiftIcon, LockKeyIcon, PlusIcon, ReceiptIcon, WalletIcon } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Badge } from '../components/ui/Badge.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Card, CardHeader, Stat } from '../components/ui/Card.jsx';
import { Field, Input, Select } from '../components/ui/Field.jsx';
import { Modal } from '../components/ui/Modal.jsx';
import { PageHeader, Pagination, Tabs } from '../components/ui/Nav.jsx';
import { EmptyState, ErrorState, InlineAlert, Skeleton } from '../components/ui/States.jsx';
import { TopUpModal } from '../components/wallet/TopUpModal.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { api } from '../lib/api.js';
import { PAYOUT_METHOD, PAYOUT_STATUS, TRANSACTION_TYPE, formatDateTime, pkr, signedPkr } from '../lib/format.js';
import { useApi, useDocumentTitle } from '../lib/hooks.js';
import { tr } from '../lib/i18n.jsx';

function TransactionRow({ t }) {
  const incoming = t.amount > 0;
  return (
    <li className="flex items-center gap-3 py-3">
      <span
        className={`inline-flex size-9 shrink-0 items-center justify-center rounded-full ${incoming ? 'bg-success-soft text-success' : 'bg-surface-3 text-ink-2'}`}
        aria-hidden="true"
      >
        {incoming ? <ArrowDownIcon size={16} weight="bold" /> : <ArrowUpIcon size={16} weight="bold" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{tr(TRANSACTION_TYPE[t.type] || t.type)}</p>
        <p className="truncate text-xs text-muted">
          {formatDateTime(t.createdAt)}
          {t.request?.title ? (
            <>
              {' · '}
              <Link to={`/requests/${t.request.id}`} className="hover:underline">
                {t.request.title}
              </Link>
            </>
          ) : t.note ? (
            ` · ${t.note}`
          ) : (
            ''
          )}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className={`text-sm font-bold tabular-nums ${incoming ? 'text-success' : 'text-ink'}`}>{signedPkr(t.amount)}</p>
        <p className="text-xs tabular-nums text-muted">
          {tr('Balance')} {pkr(t.balanceAfter)}
        </p>
      </div>
    </li>
  );
}

function Transactions() {
  const [page, setPage] = useState(1);
  const [type, setType] = useState('');
  const { data, loading, error, reload } = useApi('/wallet/transactions', { page, limit: 15, type });
  return (
    <Card>
      <CardHeader
        title="Transactions"
        description="Every rupee in and out of your wallet."
        action={
          <div className="w-44">
            <label htmlFor="tx-type" className="sr-only">
              Filter by type
            </label>
            <Select
              id="tx-type"
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                setPage(1);
              }}
            >
              <option value="">{tr('All types')}</option>
              {Object.entries(TRANSACTION_TYPE).map(([value, label]) => (
                <option key={value} value={value}>
                  {tr(label)}
                </option>
              ))}
            </Select>
          </div>
        }
      />
      {error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : loading && !data ? (
        <div className="space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={ReceiptIcon}
          title="No transactions yet"
          description={type ? 'Nothing of this type so far.' : 'Add money or complete a job and it will show here.'}
          className="border-0 py-8"
        />
      ) : (
        <>
          <ul className="divide-y divide-line">
            {data.items.map((t) => (
              <TransactionRow key={t.id} t={t} />
            ))}
          </ul>
          <Pagination page={data.page} pages={data.pages} onChange={setPage} className="mt-4" />
        </>
      )}
    </Card>
  );
}

function PayoutModal({ open, onClose, wallet, onDone }) {
  const { user } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ amount: '', method: 'jazzcash', accountTitle: user.name, accountNumber: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async () => {
    const v = {};
    const amount = Number(form.amount);
    if (!Number.isInteger(amount) || amount < wallet.limits.minPayout) v.amount = `The minimum withdrawal is ${pkr(wallet.limits.minPayout)}.`;
    else if (amount > wallet.balance) v.amount = `You have ${pkr(wallet.balance)} available.`;
    if (form.accountTitle.trim().length < 3) v.accountTitle = 'Enter the name on the account.';
    if (!/^[A-Za-z0-9\s-]{10,40}$/.test(form.accountNumber.trim())) v.accountNumber = 'Enter a valid account number, mobile wallet number or IBAN.';
    setErrors(v);
    if (Object.keys(v).length) return;
    setBusy(true);
    try {
      await api.post('/wallet/payouts', { ...form, amount });
      toast.success(`Withdrawal of ${pkr(amount)} requested. It usually arrives within one working day.`);
      onDone();
      onClose();
    } catch (err) {
      setErrors(err.fields || { amount: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Withdraw earnings"
      description={`Available: ${pkr(wallet.balance)}. Minimum ${pkr(wallet.limits.minPayout)}.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy} icon={BankIcon}>
            Request withdrawal
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Amount (Rs)" required error={errors.amount}>
          {(p) => (
            <Input
              {...p}
              type="number"
              inputMode="numeric"
              min={wallet.limits.minPayout}
              max={wallet.balance}
              value={form.amount}
              onChange={set('amount')}
              data-autofocus
            />
          )}
        </Field>
        <Field label="Send to" required>
          {(p) => (
            <Select {...p} value={form.method} onChange={set('method')}>
              {Object.entries(PAYOUT_METHOD).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Name on the account" required error={errors.accountTitle}>
          {(p) => <Input {...p} autoComplete="name" value={form.accountTitle} onChange={set('accountTitle')} />}
        </Field>
        <Field
          label={form.method === 'bank' ? 'Account number or IBAN' : 'Mobile wallet number'}
          required
          error={errors.accountNumber}
          help="Stored securely. Only the last 4 digits are shown afterwards."
        >
          {(p) => (
            <Input
              {...p}
              inputMode={form.method === 'bank' ? 'text' : 'numeric'}
              autoComplete="off"
              value={form.accountNumber}
              onChange={set('accountNumber')}
              placeholder={form.method === 'bank' ? 'PK36 SCBL 0000 0011 2345 6702' : '0300 1234567'}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

function Payouts({ reloadKey }) {
  const { data, loading } = useApi('/wallet/payouts', { limit: 10, k: reloadKey });
  if (loading && !data) return <Skeleton className="h-32 w-full rounded-card" />;
  if (!data?.items.length) return null;
  return (
    <Card>
      <CardHeader title="Withdrawals" description="Requests to move earnings to your bank or mobile wallet." />
      <ul className="divide-y divide-line">
        {data.items.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">
                {pkr(p.amount)} to {PAYOUT_METHOD[p.method]} ending {p.accountLast4}
              </p>
              <p className="text-xs text-muted">
                Requested {formatDateTime(p.createdAt)}
                {p.reference ? ` · Reference ${p.reference}` : ''}
                {p.status === 'rejected' && p.note ? ` · ${p.note}` : ''}
              </p>
            </div>
            <Badge tone={PAYOUT_STATUS[p.status].tone}>{PAYOUT_STATUS[p.status].label}</Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ReferralCard({ referral }) {
  const toast = useToast();
  const link = `${window.location.origin}/register?ref=${referral.code}`;
  const copy = async () => {
    try {
      if (navigator.share)
        await navigator.share({ title: 'LocalFix', text: `Join LocalFix with my code ${referral.code} and we both get ${pkr(referral.bonus)}.`, url: link });
      else {
        await navigator.clipboard.writeText(link);
        toast.success('Invite link copied.');
      }
    } catch (err) {
      if (err.name !== 'AbortError') toast.error('Could not copy the link.');
    }
  };
  if (!referral.code || !referral.bonus) return null;
  return (
    <Card>
      <CardHeader
        title={`Invite a friend, you both get ${pkr(referral.bonus)}`}
        description="The bonus lands in both wallets when your friend completes a first job."
      />
      <div className="flex flex-wrap items-center gap-3">
        <code className="rounded-xl border border-dashed border-line-strong bg-surface-2 px-4 py-2.5 font-mono text-lg font-bold tracking-widest text-ink">
          {referral.code}
        </code>
        <Button variant="secondary" icon={CopyIcon} onClick={copy}>
          Share invite link
        </Button>
      </div>
      <p className="mt-3 flex items-center gap-1.5 text-sm text-muted">
        <GiftIcon size={16} aria-hidden="true" />
        {referral.invited === 0
          ? 'Nobody has joined with your code yet.'
          : `${referral.invited} joined with your code, ${referral.rewarded} earned you a bonus.`}
      </p>
    </Card>
  );
}

export default function Wallet() {
  useDocumentTitle('Wallet');
  const { user } = useAuth();
  const { data: w, loading, error, reload } = useApi('/wallet');
  const [tab, setTab] = useState('activity');
  const [topUp, setTopUp] = useState(false);
  const [payout, setPayout] = useState(false);
  const [key, setKey] = useState(0);
  const isProvider = user.role === 'provider';
  const refresh = () => {
    reload();
    setKey((k) => k + 1);
  };

  // Returning from Stripe Checkout: confirm the session with the server (idempotent), then tidy the URL.
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const handled = useRef(false);
  useEffect(() => {
    const outcome = params.get('topup');
    const payfastOutcome = params.get('payfast');
    if ((!outcome && !payfastOutcome) || handled.current) return;
    handled.current = true;
    if (payfastOutcome) {
      const basket = params.get('basket');
      setParams({}, { replace: true });
      const done = (r) => {
        if (r?.status === 'paid') toast.success(`${pkr(r.amount)} added to your wallet.`);
        else if (r?.status === 'failed') toast.error(r.message ? `Payment failed: ${r.message}` : 'The payment did not go through. Nothing was charged.');
        else toast.info('Your payment is still processing. The money appears here as soon as PayFast confirms it.');
        reload();
        setKey((k) => k + 1);
      };
      if (payfastOutcome === 'invalid' || !basket) {
        toast.error('We could not verify that payment. If money left your account, contact support with the PayFast receipt.');
        return;
      }
      api
        .get(`/wallet/payfast/${encodeURIComponent(basket)}`)
        .then(done)
        .catch((err) => toast.error(err.message));
      return;
    }
    const sessionId = params.get('session_id');
    setParams({}, { replace: true });
    if (outcome === 'cancelled') {
      toast.info('Card payment cancelled. Nothing was charged.');
      return;
    }
    if (outcome === 'success' && sessionId) {
      api
        .get(`/wallet/checkout/${encodeURIComponent(sessionId)}`)
        .then((r) => {
          if (r.status === 'paid') toast.success(`${pkr(r.amount)} added to your wallet.`);
          else toast.info('Your payment is still processing. The money appears here as soon as the bank confirms it.');
          reload();
          setKey((k) => k + 1);
        })
        .catch((err) => toast.error(err.message));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once for the return URL
  }, [params]);

  if (error) {
    return (
      <div className="container-page py-10">
        <ErrorState error={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="container-page max-w-4xl py-8 sm:py-10">
      <PageHeader
        title="Wallet"
        description={isProvider ? 'Your earnings, service fees and withdrawals.' : 'Money for jobs, refunds and bonuses.'}
        actions={
          w && (
            <>
              {isProvider && (
                <Button variant="secondary" icon={BankIcon} onClick={() => setPayout(true)} disabled={w.balance < w.limits.minPayout}>
                  Withdraw money
                </Button>
              )}
              <Button icon={PlusIcon} variant={isProvider ? 'secondary' : 'primary'} onClick={() => setTopUp(true)}>
                Add money
              </Button>
            </>
          )
        }
      />

      {loading && !w ? (
        <div className="grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28 rounded-card" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {w.balance < 0 && (
            <InlineAlert
              tone="warning"
              icon={WalletIcon}
              title={`You owe ${pkr(-w.balance)} in service fees`}
              action={
                <Button size="sm" variant="secondary" onClick={() => setTopUp(true)}>
                  Settle now
                </Button>
              }
            >
              Fees from cash jobs are taken from your wallet. Add money to clear the balance, or it is deducted from your next escrow earning.
            </InlineAlert>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat
              label="Available balance"
              value={pkr(w.balance)}
              icon={WalletIcon}
              hint={isProvider ? `Minimum withdrawal ${pkr(w.limits.minPayout)}` : 'Ready to pay for a job'}
            />
            <Stat
              label={isProvider ? 'Waiting for customers to confirm' : 'Held in escrow'}
              value={pkr(w.inEscrow)}
              icon={LockKeyIcon}
              hint={isProvider ? 'Released when each job is confirmed' : 'Released when you confirm each job'}
            />
            {isProvider ? (
              <Stat
                label="Earned this month"
                value={pkr(w.earnedThisMonth)}
                hint={`${pkr(w.earnedTotal)} all time, after the ${w.limits.commissionPercent}% fee`}
              />
            ) : (
              <Stat label="Spent this month" value={pkr(w.spentThisMonth)} hint="On completed jobs" />
            )}
          </div>

          {isProvider && w.pendingPayouts > 0 && (
            <InlineAlert tone="info" icon={BankIcon} title={`${pkr(w.pendingPayouts)} is on its way to your account`}>
              Withdrawals are usually paid within one working day.
            </InlineAlert>
          )}

          <Tabs
            value={tab}
            onChange={setTab}
            label="Wallet sections"
            items={[
              { value: 'activity', label: 'Activity' },
              ...(isProvider ? [{ value: 'payouts', label: 'Withdrawals' }] : []),
              { value: 'invite', label: 'Invite friends' },
            ]}
          />
          {tab === 'activity' && <Transactions key={key} />}
          {tab === 'payouts' && (
            <>
              <Payouts reloadKey={key} />
              <p className="text-sm text-muted">
                LocalFix keeps {w.limits.commissionPercent}% of each job as a service fee. Tips are yours in full. Questions about a payment?{' '}
                <Link to="/contact" className="font-semibold text-ink underline decoration-accent decoration-2 underline-offset-4 hover:decoration-ink">
                  Contact support
                </Link>
                .
              </p>
            </>
          )}
          {tab === 'invite' && <ReferralCard referral={w.referral} />}

          {w.gateway === 'sandbox' && (
            <p className="text-xs text-muted">Payments run on a sandbox gateway for demonstration. No real money is charged or paid out.</p>
          )}
        </div>
      )}

      {w && (
        <TopUpModal
          open={topUp}
          onClose={() => setTopUp(false)}
          onDone={refresh}
          maxTopup={w.limits.maxTopup}
          suggested={w.balance < 0 ? -w.balance : undefined}
        />
      )}
      {w && payout && <PayoutModal open={payout} onClose={() => setPayout(false)} wallet={w} onDone={refresh} />}
    </div>
  );
}

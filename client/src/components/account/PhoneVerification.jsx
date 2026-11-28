import { ChatCircleTextIcon, SealCheckIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../lib/api.js';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { Card, CardHeader } from '../ui/Card.jsx';
import { Field, Input } from '../ui/Field.jsx';
import { Modal } from '../ui/Modal.jsx';
import { InlineAlert } from '../ui/States.jsx';

const RESEND_SECONDS = 30;

/**
 * Verifies the mobile number with a one-time SMS code (Twilio Verify on the server; development
 * codes when no SMS provider is configured). A verified number is shown to customers as a trust signal.
 */
export function PhoneVerificationCard() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState('phone'); // phone -> code
  const [phone, setPhone] = useState(user.phone || '');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const begin = () => {
    setPhone(user.phone || '');
    setStep('phone');
    setCode('');
    setDevCode('');
    setError('');
    setOpen(true);
  };

  const send = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/users/me/phone/verification', { phone });
      setSentTo(res.phone);
      setDevCode(res.devCode || '');
      setStep('code');
      setWait(RESEND_SECONDS);
    } catch (err) {
      setError(err.fields?.phone || err.message);
    } finally {
      setBusy(false);
    }
  };

  const check = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/users/me/phone/verification/check', { code: code.trim() });
      setUser(res.user);
      toast.success('Your mobile number is verified.');
      setOpen(false);
    } catch (err) {
      setError(err.fields?.code || err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Mobile number verification"
        description="Customers and providers see a verified badge, and we can reach you by SMS about a job."
        action={
          user.phoneVerified ? (
            <Badge tone="success" icon={SealCheckIcon}>
              Verified
            </Badge>
          ) : (
            <Badge tone="warning" dot>
              Not verified
            </Badge>
          )
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-[0.9rem] text-ink">{user.phone || 'No number yet'}</p>
        <Button variant={user.phoneVerified ? 'secondary' : 'primary'} size="sm" icon={ChatCircleTextIcon} onClick={begin}>
          {user.phoneVerified ? 'Verify a new number' : 'Verify by SMS'}
        </Button>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={step === 'phone' ? 'Verify your mobile number' : 'Enter the code'}
        description={step === 'phone' ? 'We will text you a 6-digit code.' : `We sent a code to ${sentTo}.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => (step === 'code' ? setStep('phone') : setOpen(false))}>
              {step === 'code' ? 'Change number' : 'Cancel'}
            </Button>
            {step === 'phone' ? (
              <Button onClick={send} loading={busy}>
                Send code
              </Button>
            ) : (
              <Button onClick={check} loading={busy} disabled={code.trim().length < 4}>
                Verify
              </Button>
            )}
          </>
        }
      >
        {step === 'phone' ? (
          <form onSubmit={send} noValidate>
            <Field label="Mobile number" required error={error} help="Pakistani mobile numbers, for example 0300 1234567.">
              {(p) => <Input {...p} type="tel" autoComplete="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} data-autofocus />}
            </Field>
          </form>
        ) : (
          <form onSubmit={check} noValidate className="space-y-4">
            <Field label="6-digit code" required error={error}>
              {(p) => (
                <Input
                  {...p}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  className="font-mono tracking-[0.3em]"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  data-autofocus
                />
              )}
            </Field>
            {devCode && (
              <InlineAlert tone="info" title="Development mode">
                No SMS provider is configured, so the code is shown here: <span className="font-mono font-semibold text-ink">{devCode}</span>
              </InlineAlert>
            )}
            <button
              type="button"
              onClick={send}
              disabled={wait > 0 || busy}
              className="text-[0.85rem] font-medium text-ink underline decoration-accent decoration-2 underline-offset-4 disabled:text-muted disabled:no-underline"
            >
              {wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}
            </button>
          </form>
        )}
      </Modal>
    </Card>
  );
}

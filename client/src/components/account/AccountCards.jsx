// Settings cards for security and personal lists: two-step verification, signed-in devices,
// notification channels, saved addresses and blocked people.
import { DeviceMobileIcon, DesktopIcon, KeyIcon, MapPinIcon, PlusIcon, ProhibitIcon, ShieldCheckIcon, SignOutIcon, TrashIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useAppData } from '../../context/AppDataContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../lib/api.js';
import { timeAgo } from '../../lib/format.js';
import { useApi } from '../../lib/hooks.js';
import { Avatar } from '../ui/Avatar.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Button } from '../ui/Button.jsx';
import { Card, CardHeader } from '../ui/Card.jsx';
import { Field, Input, Select } from '../ui/Field.jsx';
import { Modal } from '../ui/Modal.jsx';
import { InlineAlert, Skeleton } from '../ui/States.jsx';

/* ---------- Two-step verification ---------- */

export function TwoFactorCard() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [setup, setSetup] = useState(null); // { secret, qr }
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState(null);
  const [turningOff, setTurningOff] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      setSetup(await api.post('/auth/2fa/setup'));
      setCode('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const enable = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/auth/2fa/enable', { code });
      setUser(res.user);
      setBackupCodes(res.backupCodes);
      setSetup(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/auth/2fa/disable', user.hasPassword ? { password } : { code: password });
      setUser(res.user);
      setTurningOff(false);
      setPassword('');
      toast.success('Two-step verification is off.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const copyCodes = async () => {
    try {
      await navigator.clipboard.writeText(backupCodes.join('\n'));
      toast.success('Recovery codes copied.');
    } catch {
      toast.error('Could not copy. Write the codes down instead.');
    }
  };

  return (
    <Card>
      <CardHeader
        title="Two-step verification"
        description="Ask for a code from an authenticator app when you log in, so a stolen password is not enough."
        action={<Badge tone={user.twoFactorEnabled ? 'success' : 'neutral'}>{user.twoFactorEnabled ? 'On' : 'Off'}</Badge>}
      />
      {user.twoFactorEnabled ? (
        <Button variant="secondary" onClick={() => setTurningOff(true)}>
          Turn off
        </Button>
      ) : (
        <Button variant="secondary" icon={ShieldCheckIcon} loading={busy && !setup} onClick={start}>
          Set up
        </Button>
      )}

      <Modal
        open={Boolean(setup)}
        onClose={() => setSetup(null)}
        title="Set up two-step verification"
        description="Works with Google Authenticator, Microsoft Authenticator, Authy and similar apps."
      >
        {setup && (
          <form onSubmit={enable} className="space-y-5">
            <ol className="list-decimal space-y-2 pl-5 text-sm text-ink-2">
              <li>Open your authenticator app and choose to add an account.</li>
              <li>Scan this code, or type the key below it.</li>
              <li>Enter the 6-digit code the app shows.</li>
            </ol>
            <div className="flex flex-col items-center gap-3 rounded-2xl bg-white p-4">
              <img src={setup.qr} alt="QR code for your authenticator app" width="200" height="200" />
              <code className="break-all text-center font-mono text-sm font-semibold tracking-wider text-zinc-900">
                {setup.secret.match(/.{1,4}/g).join(' ')}
              </code>
            </div>
            <Field label="6-digit code" required error={error}>
              {(p) => (
                <Input
                  {...p}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  pattern="[0-9]*"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  className="text-center font-mono text-xl tracking-[0.4em]"
                />
              )}
            </Field>
            <Button type="submit" block loading={busy} disabled={code.length !== 6}>
              Turn on two-step verification
            </Button>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(backupCodes)}
        onClose={() => setBackupCodes(null)}
        title="Save your recovery codes"
        description="Each code logs you in once if you lose your phone. They are shown only now."
        footer={
          <>
            <Button variant="secondary" onClick={copyCodes}>
              Copy codes
            </Button>
            <Button onClick={() => setBackupCodes(null)}>I have saved them</Button>
          </>
        }
      >
        <ul className="grid grid-cols-2 gap-2 rounded-2xl bg-surface-2 p-4 font-mono text-sm font-semibold text-ink">
          {(backupCodes || []).map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted">Keep them somewhere safe and private, such as a password manager.</p>
      </Modal>

      <Modal
        open={turningOff}
        onClose={() => setTurningOff(false)}
        size="sm"
        title="Turn off two-step verification?"
        description="Your account will be protected by your password only."
        footer={
          <>
            <Button variant="ghost" onClick={() => setTurningOff(false)}>
              Keep it on
            </Button>
            <Button variant="danger" loading={busy} disabled={!password} onClick={disable}>
              Turn off
            </Button>
          </>
        }
      >
        <Field label={user.hasPassword ? 'Enter your password to confirm' : 'Enter a current code from your app'} required error={error}>
          {(p) => (
            <Input
              {...p}
              type={user.hasPassword ? 'password' : 'text'}
              autoComplete={user.hasPassword ? 'current-password' : 'one-time-code'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      </Modal>
    </Card>
  );
}

/* ---------- Signed-in devices ---------- */

const METHOD = { password: 'Password', google: 'Google', two_factor: 'Password and code', signup: 'Sign-up', reset: 'Password reset' };

export function SessionsCard() {
  const toast = useToast();
  const { setUser } = useAuth();
  const { data, loading, reload } = useApi('/auth/sessions');
  const [busy, setBusy] = useState('');

  const revoke = async (id) => {
    setBusy(id);
    try {
      const res = await api.del(`/auth/sessions/${id}`);
      if (res.signedOut) return setUser(null);
      toast.success('That device has been signed out.');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy('');
    }
  };

  const revokeOthers = async () => {
    setBusy('all');
    try {
      await api.post('/auth/sessions/revoke-others');
      toast.success('Every other device has been signed out.');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy('');
    }
  };

  const items = data?.items || [];
  return (
    <Card>
      <CardHeader
        title="Where you are logged in"
        description="Sign out a device you no longer use or do not recognise."
        action={
          items.length > 1 ? (
            <Button variant="ghost" size="sm" icon={SignOutIcon} loading={busy === 'all'} onClick={revokeOthers}>
              Sign out all others
            </Button>
          ) : null
        }
      />
      {loading && !data ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <ul className="divide-y divide-line">
          {items.map((s) => {
            const Icon = /Android|iOS/.test(s.device) ? DeviceMobileIcon : DesktopIcon;
            return (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <Icon size={24} className="shrink-0 text-muted" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                    {s.device}
                    {s.current && <Badge tone="success">This device</Badge>}
                  </p>
                  <p className="text-xs text-muted">
                    {METHOD[s.method] || 'Login'} · active {timeAgo(s.lastSeenAt)}
                    {s.ipHint ? ` · network ${s.ipHint}` : ''}
                  </p>
                </div>
                {!s.current && (
                  <Button variant="ghost" size="sm" loading={busy === s.id} onClick={() => revoke(s.id)}>
                    Sign out
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/* ---------- Notification channels ---------- */

const GROUPS = [
  { key: 'offers', label: 'Offers and invitations', hint: 'New offers on your requests, new jobs near you, invitations to quote' },
  { key: 'messages', label: 'Messages', hint: 'Chat messages from customers and providers' },
  { key: 'jobs', label: 'Job updates', hint: 'On the way, done, rescheduled, reviews and disputes' },
  { key: 'payments', label: 'Payments', hint: 'Escrow, refunds, withdrawals, tips and bonuses' },
  { key: 'account', label: 'Account and security', hint: 'Verification, password changes and new logins' },
];

export function NotificationPrefsCard() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [saving, setSaving] = useState('');

  const toggle = async (channel, group, value) => {
    setSaving(`${channel}.${group}`);
    try {
      const res = await api.patch('/users/me/preferences', { [channel]: { [group]: value } });
      setUser(res.user);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving('');
    }
  };

  return (
    <Card>
      <CardHeader
        title="What to notify you about"
        description="Notifications always appear inside LocalFix. Choose what also reaches you by push and by email."
      />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-muted">
              <th scope="col" className="pb-2 font-bold">
                Topic
              </th>
              <th scope="col" className="w-16 pb-2 text-center font-bold">
                Push
              </th>
              <th scope="col" className="w-16 pb-2 text-center font-bold">
                Email
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {GROUPS.map((g) => (
              <tr key={g.key}>
                <th scope="row" className="py-3 pr-3 text-left font-normal">
                  <span className="block font-semibold text-ink">{g.label}</span>
                  <span className="block text-muted">{g.hint}</span>
                </th>
                {['push', 'email'].map((channel) => (
                  <td key={channel} className="py-3 text-center">
                    <input
                      type="checkbox"
                      className="size-5 cursor-pointer accent-[var(--accent)]"
                      aria-label={`${g.label} by ${channel}`}
                      checked={Boolean(user.notificationPrefs?.[channel]?.[g.key])}
                      disabled={saving === `${channel}.${g.key}`}
                      onChange={(e) => toggle(channel, g.key, e.target.checked)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------- Saved addresses ---------- */

function AddressModal({ open, onClose, initial, onSaved }) {
  const { cities, areasFor } = useAppData();
  const toast = useToast();
  const [form, setForm] = useState(initial || { label: '', city: cities[0]?.name || 'Islamabad', area: '', address: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = async () => {
    const v = {};
    if (!form.label.trim()) v.label = 'Give this address a name, like Home.';
    if (!form.area) v.area = 'Choose an area.';
    setErrors(v);
    if (Object.keys(v).length) return;
    // The pin is the centre of the chosen area; it can be fine-tuned when posting a request.
    const area = areasFor(form.city).find((a) => a.name === form.area);
    const body = { label: form.label, city: form.city, area: form.area, address: form.address, lat: area?.lat ?? 33.6938, lng: area?.lng ?? 73.0652 };
    setBusy(true);
    try {
      const res = initial?.id ? await api.patch(`/users/me/addresses/${initial.id}`, body) : await api.post('/users/me/addresses', body);
      toast.success('Address saved.');
      onSaved(res.items);
      onClose();
    } catch (err) {
      setErrors(err.fields || { label: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial?.id ? 'Edit address' : 'Add an address'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Save address
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Name" required error={errors.label}>
          {(p) => <Input {...p} maxLength={40} value={form.label} onChange={set('label')} placeholder="Home, Office, Parents' house" data-autofocus />}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="City" required>
            {(p) => (
              <Select {...p} value={form.city} onChange={(e) => setForm((f) => ({ ...f, city: e.target.value, area: '' }))}>
                {cities.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Area" required error={errors.area}>
            {(p) => (
              <Select {...p} value={form.area} onChange={set('area')}>
                <option value="">Choose area</option>
                {areasFor(form.city).map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="House and street" optional help="Only shared with the provider you hire.">
          {(p) => <Input {...p} maxLength={200} autoComplete="street-address" value={form.address} onChange={set('address')} />}
        </Field>
      </div>
    </Modal>
  );
}

export function AddressesCard() {
  const toast = useToast();
  const { data, loading, setData } = useApi('/users/me/addresses');
  const [editing, setEditing] = useState(null); // null | {} | address
  const items = data?.items || [];

  const remove = async (id) => {
    try {
      const res = await api.del(`/users/me/addresses/${id}`);
      setData(res);
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Saved addresses"
        description="Fill in the location with one tap when you post a request."
        action={
          items.length < 10 ? (
            <Button variant="secondary" size="sm" icon={PlusIcon} onClick={() => setEditing({})}>
              Add
            </Button>
          ) : null
        }
      />
      {loading && !data ? (
        <Skeleton className="h-14 w-full" />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted">No saved addresses yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-3">
              <MapPinIcon size={22} className="shrink-0 text-muted" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{a.label}</p>
                <p className="truncate text-sm text-muted">
                  {a.address ? `${a.address}, ` : ''}
                  {a.area}, {a.city}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setEditing(a)}>
                Edit
              </Button>
              <Button variant="danger-ghost" size="sm" icon={TrashIcon} onClick={() => remove(a.id)} aria-label={`Delete ${a.label}`} />
            </li>
          ))}
        </ul>
      )}
      {editing && <AddressModal open onClose={() => setEditing(null)} initial={editing.id ? editing : null} onSaved={(list) => setData({ items: list })} />}
    </Card>
  );
}

/* ---------- Blocked people ---------- */

export function BlockedCard() {
  const toast = useToast();
  const { data, loading, reload } = useApi('/users/me/blocked');
  const items = data?.items || [];

  const unblock = async (id) => {
    try {
      await api.del(`/users/me/blocked/${id}`);
      toast.success('Unblocked.');
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (loading && !data) return null;
  return (
    <Card>
      <CardHeader title="Blocked people" description="They cannot message you, send you offers or invite you. They are not told." />
      {items.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <ProhibitIcon size={18} aria-hidden="true" />
          You have not blocked anyone. You can block someone from their profile or from a chat.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((u) => (
            <li key={u.id} className="flex items-center gap-3 py-3">
              <Avatar src={u.avatar} name={u.name} size="sm" />
              <p className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{u.name}</p>
              <Button variant="secondary" size="sm" onClick={() => unblock(u.id)}>
                Unblock
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Shown instead of the password form's "current password" hint for accounts created with Google. */
export function GooglePasswordNote() {
  return (
    <InlineAlert tone="info" icon={KeyIcon} title="You signed up with Google">
      You can keep logging in with Google, or choose a password here to log in either way.
    </InlineAlert>
  );
}

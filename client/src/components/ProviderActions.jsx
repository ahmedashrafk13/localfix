import { HeartIcon, PaperPlaneTiltIcon, PlusIcon, ProhibitIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { api } from '../lib/api.js';
import { timeAgo } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';
import { Button, ButtonLink } from './ui/Button.jsx';
import { ConfirmDialog, Modal } from './ui/Modal.jsx';
import { Skeleton } from './ui/States.jsx';

/** Invite this provider to one of the customer's open requests, or start a new request for them. */
function QuoteModal({ open, onClose, provider }) {
  const toast = useToast();
  const { data, loading } = useApi('/requests/mine', { status: 'open', limit: 20 }, { enabled: open });
  const [invited, setInvited] = useState({});
  const [busy, setBusy] = useState('');
  const first = provider.name.split(' ')[0];
  const newRequest = `/post-request?provider=${provider.id}&category=${provider.categories[0]?.slug || ''}`;

  const invite = async (requestId) => {
    setBusy(requestId);
    try {
      await api.post(`/requests/${requestId}/invite`, { providerId: provider.id });
      setInvited((v) => ({ ...v, [requestId]: true }));
      toast.success(`${first} has been asked for a quote.`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Ask ${first} for a quote`}
      description="They are told you chose them by name. Other matching providers can still send offers too."
      footer={
        <ButtonLink to={newRequest} icon={PlusIcon}>
          Post a new request
        </ButtonLink>
      }
    >
      {loading && !data ? (
        <Skeleton className="h-20 w-full" />
      ) : data?.items.length ? (
        <>
          <p className="mb-2 text-sm font-semibold text-ink">Invite to one of your open requests</p>
          <ul className="divide-y divide-line">
            {data.items.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">{r.title}</p>
                  <p className="text-xs text-muted">
                    {r.category?.name} · posted {timeAgo(r.createdAt)} · {r.offerCount} offer{r.offerCount === 1 ? '' : 's'}
                  </p>
                </div>
                <Button size="sm" variant="secondary" loading={busy === r.id} disabled={invited[r.id]} onClick={() => invite(r.id)}>
                  {invited[r.id] ? 'Invited' : 'Invite'}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-ink-2">You have no open requests. Post one and {first} will be invited straight away.</p>
      )}
    </Modal>
  );
}

/** Buttons on a provider's public profile: ask for a quote, save, block. */
export function ProviderActions({ provider, viewer, onChange }) {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [quoting, setQuoting] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [busy, setBusy] = useState(false);
  const favorite = Boolean(viewer?.favorite);
  const blocked = Boolean(viewer?.blocked);

  if (!user) return <ButtonLink to={`/login?next=/providers/${provider.id}`}>Log in to ask for a quote</ButtonLink>;

  const toggleFavorite = async () => {
    setBusy(true);
    try {
      if (favorite) await api.del(`/users/me/favorites/${provider.id}`);
      else await api.put(`/users/me/favorites/${provider.id}`);
      toast.success(favorite ? 'Removed from your saved providers.' : 'Saved. Find them under Saved providers.');
      onChange();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleBlock = async () => {
    setBusy(true);
    try {
      if (blocked) await api.del(`/users/me/blocked/${provider.id}`);
      else await api.put(`/users/me/blocked/${provider.id}`);
      toast.success(blocked ? 'Unblocked.' : `${provider.name} is blocked and cannot contact you.`);
      setBlocking(false);
      onChange();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {user.role === 'customer' && !blocked && (
        <>
          <Button icon={PaperPlaneTiltIcon} onClick={() => setQuoting(true)}>
            Ask for a quote
          </Button>
          <Button variant="secondary" icon={HeartIcon} loading={busy} onClick={toggleFavorite} aria-pressed={favorite}>
            {favorite ? 'Saved' : 'Save'}
          </Button>
        </>
      )}
      {user.role !== 'admin' && (
        <Button variant="ghost" size="sm" icon={ProhibitIcon} onClick={() => (blocked ? toggleBlock() : setBlocking(true))}>
          {blocked ? 'Unblock' : 'Block'}
        </Button>
      )}
      {quoting && <QuoteModal open onClose={() => setQuoting(false)} provider={provider} navigate={navigate} />}
      <ConfirmDialog
        open={blocking}
        onClose={() => setBlocking(false)}
        onConfirm={toggleBlock}
        busy={busy}
        tone="danger"
        title={`Block ${provider.name}?`}
        description="They will not be able to message you, send offers on your requests or see your new requests. They are not told. You can undo this in Settings."
        confirmLabel="Block"
      />
    </>
  );
}

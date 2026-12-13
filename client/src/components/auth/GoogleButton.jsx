import { useEffect, useRef, useState } from 'react';
import { useAppData } from '../../context/AppDataContext.jsx';
import { api } from '../../lib/api.js';

const SCRIPT = 'https://accounts.google.com/gsi/client';
let loading = null;

/** Loads Google Identity Services once, on the first page that shows the button. */
function loadGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve();
  loading ||= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = SCRIPT;
    el.async = true;
    el.onload = resolve;
    el.onerror = () => {
      loading = null;
      reject(new Error('Google sign-in could not be loaded.'));
    };
    document.head.appendChild(el);
  });
  return loading;
}

/**
 * "Continue with Google". Renders nothing unless the server has a Google client id configured.
 * `extra` is sent with the token (role, city and referral code when signing up).
 * `onUser(user, created)` is called once signed in; `onNeedsRole(profile)` when the Google address
 * has no account yet and no role was given; `onTwoFactor(ticket)` when the account has two-step
 * verification and the authenticator code is still needed.
 */
export function GoogleButton({ extra, onUser, onNeedsRole, onTwoFactor, onError, text = 'continue_with' }) {
  const { meta } = useAppData();
  const holder = useRef(null);
  const latest = useRef({ extra, onUser, onNeedsRole, onTwoFactor, onError });
  latest.current = { extra, onUser, onNeedsRole, onTwoFactor, onError };
  const [failed, setFailed] = useState(false);
  const clientId = meta?.googleClientId;

  useEffect(() => {
    if (!clientId) return undefined;
    let cancelled = false;
    loadGoogle()
      .then(() => {
        if (cancelled || !holder.current) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async ({ credential }) => {
            const now = latest.current;
            try {
              const res = await api.post('/auth/google', { credential, ...(now.extra || {}) });
              if (res.twoFactorRequired) {
                // The account has two-step verification: the code step takes over from here.
                if (now.onTwoFactor) now.onTwoFactor(res.ticket);
                else now.onError?.(new Error('This account uses two-step verification. Log in to enter your code.'));
                return;
              }
              now.onUser?.(res.user, res.created);
            } catch (err) {
              if (err.status === 409 && now.onNeedsRole) now.onNeedsRole(credential);
              else now.onError?.(err);
            }
          },
        });
        window.google.accounts.id.renderButton(holder.current, {
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          text,
          width: Math.min(360, holder.current.offsetWidth || 320),
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [clientId, text]);

  if (!clientId || failed) return null;
  return (
    <div>
      <div ref={holder} className="flex min-h-11 justify-center" />
      <div className="my-5 flex items-center gap-3 text-xs font-semibold uppercase tracking-wide text-muted" role="separator">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>
    </div>
  );
}

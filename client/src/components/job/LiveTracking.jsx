import { MapPinLineIcon, NavigationArrowIcon, WarningIcon } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocketEvent } from '../../context/RealtimeContext.jsx';
import { api } from '../../lib/api.js';
import { LiveMap } from '../LazyMaps.jsx';
import { Button } from '../ui/Button.jsx';

const SEND_EVERY_MS = 5000;

function useNow(intervalMs = 5000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function ago(at, now) {
  const s = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s} s ago`;
  return `${Math.round(s / 60)} min ago`;
}

function EtaLine({ live, name, now }) {
  if (!live) return null;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <p className="font-display text-2xl font-extrabold text-ink" aria-live="polite">
        {live.nearby ? `${name} is outside` : live.etaMin != null ? `Arriving in ~${live.etaMin} min` : `${name} is on the way`}
      </p>
      <p className="text-sm text-muted">
        {live.distanceKm != null && !live.nearby ? `${live.distanceKm} km by road · ` : ''}
        updated {ago(live.at, now)}
        {live.etaSource === 'estimate' ? ' · rough estimate' : ''}
      </p>
    </div>
  );
}

/** Customer side: a live map of the provider on the way, with the ETA. */
function CustomerTracking({ request: r }) {
  const [live, setLive] = useState(null);
  const now = useNow();
  const name = r.assignedProvider?.name?.split(' ')[0] || 'Your provider';

  useEffect(() => {
    let alive = true;
    api
      .get(`/requests/${r.id}/location`)
      .then((res) => alive && setLive(res.live))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [r.id]);

  useSocketEvent('job:location', (p) => {
    if (p?.requestId !== r.id) return;
    setLive(p.stopped ? null : p);
  });

  const stale = live && now - new Date(live.at).getTime() > 2 * 60_000;
  return (
    <section aria-label="Live location" className="mb-5 space-y-3">
      {live ? (
        <EtaLine live={live} name={name} now={now} />
      ) : (
        <p className="flex items-center gap-2 text-sm text-ink-2" role="status">
          <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden="true" />
          {name} is on the way. Their live location appears here as soon as their phone shares it.
        </p>
      )}
      {stale && (
        <p className="flex items-center gap-1.5 text-sm text-warning">
          <WarningIcon size={16} aria-hidden="true" /> No signal from {name}'s phone for a couple of minutes. The last known position is shown.
        </p>
      )}
      {r.location?.lat != null && <LiveMap job={r.location} live={live} />}
    </section>
  );
}

/** Provider side: shares the phone's GPS position while on the way. */
function ProviderSharing({ request: r }) {
  const [state, setState] = useState('starting'); // starting | sharing | denied | unsupported | error | paused
  const [live, setLive] = useState(null);
  const watchId = useRef(null);
  const lastSent = useRef(0);
  const now = useNow();

  const send = useCallback(
    async (pos) => {
      if (Date.now() - lastSent.current < SEND_EVERY_MS) return;
      lastSent.current = Date.now();
      const { latitude, longitude, accuracy, heading, speed } = pos.coords;
      try {
        const res = await api.post(`/requests/${r.id}/location`, {
          lat: latitude,
          lng: longitude,
          accuracy: Math.round(accuracy),
          heading: Number.isFinite(heading) ? heading : null,
          speed: Number.isFinite(speed) ? speed : null,
        });
        setLive(res.live);
        setState('sharing');
      } catch {
        setState('error');
      }
    },
    [r.id]
  );

  const start = useCallback(() => {
    if (!('geolocation' in navigator)) return setState('unsupported');
    setState('starting');
    lastSent.current = 0;
    watchId.current = navigator.geolocation.watchPosition(send, (err) => setState(err.code === err.PERMISSION_DENIED ? 'denied' : 'error'), {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 20_000,
    });
  }, [send]);

  const stop = () => {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    setState('paused');
  };

  useEffect(() => {
    start();
    return () => {
      if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
    };
  }, [start]);

  return (
    <section aria-label="Live location sharing" className="mb-5 rounded-card border border-line bg-surface-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 font-semibold text-ink" role="status">
          <NavigationArrowIcon size={18} weight="fill" className={state === 'sharing' ? 'text-success' : 'text-muted'} aria-hidden="true" />
          {state === 'sharing' && `Sharing your live location${live?.etaMin != null ? ` · customer sees ~${live.etaMin} min` : ''}`}
          {state === 'starting' && 'Finding your location…'}
          {state === 'paused' && 'Location sharing is paused'}
          {state === 'denied' && 'Location access is blocked'}
          {state === 'unsupported' && 'This browser cannot share location'}
          {state === 'error' && 'Could not send your location. Retrying…'}
        </p>
        {state === 'paused' || state === 'denied' || state === 'error' ? (
          <Button size="sm" variant="secondary" onClick={start}>
            {state === 'paused' ? 'Resume sharing' : 'Try again'}
          </Button>
        ) : (
          state !== 'unsupported' && (
            <Button size="sm" variant="ghost" onClick={stop}>
              Pause
            </Button>
          )
        )}
      </div>
      <p className="mt-1 text-sm text-ink-2">
        {state === 'denied'
          ? 'Allow location for LocalFix in your browser settings so the customer can see you coming.'
          : `The customer sees your position only until you arrive. Keep this page open while you travel${live ? `; last sent ${ago(live.at, now)}` : ''}.`}
      </p>
      {live?.nearby && (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-ink">
          <MapPinLineIcon size={16} aria-hidden="true" /> You look close to the job. Tap "I have arrived" when you are there.
        </p>
      )}
    </section>
  );
}

/** Shown in the job tracker while the provider is on the way. */
export function LiveTracking({ request, role }) {
  if (request.status !== 'assigned' || request.progress !== 'on_the_way') return null;
  return role === 'provider' ? <ProviderSharing request={request} /> : <CustomerTracking request={request} />;
}

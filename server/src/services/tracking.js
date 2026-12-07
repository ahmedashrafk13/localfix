// Live provider tracking ("on the way" with a moving pin and an ETA, like ride-hailing apps).
//
// The provider's browser sends its GPS position every few seconds while the job is "on the way".
// The server keeps only the latest point, works out the road ETA (OSRM, refreshed every ~30 s or
// after a few hundred metres; scaled by the straight-line distance in between, so the public OSRM
// server is not hit on every update), and pushes it to the customer over Socket.IO.
// When the provider arrives, the position is deleted. Nothing is kept as a history.
import { env } from '../config/env.js';
import { getRoute } from '../integrations/routing.js';
import { LiveLocation } from '../models/LiveLocation.js';
import { emitToUser } from '../socket/index.js';
import { haversineKm } from '../utils/serialize.js';
import { notify } from './notify.js';

export const MIN_UPDATE_MS = env.isTest ? 0 : 3000; // faster updates are accepted but not re-processed
const ROUTE_REFRESH_MS = 30_000;
const ROUTE_REFRESH_KM = 0.3;
const STALE_MS = 10 * 60_000; // older positions are not shown as "live"
const EXPIRE_MS = 60 * 60_000;
export const NEAR_MIN = 5; // "about 5 minutes away" notification
export const ARRIVED_KM = 0.1; // within 100 m the provider is offered "I have arrived"

const km = (a, b) => haversineKm([a.lng, a.lat], [b.lng, b.lat]);

function jobPoint(request) {
  const [lng, lat] = request.location.point.coordinates;
  return { lat, lng };
}

/** What both parties see. `route` is a list of [lat, lng] pairs for the map. */
export function serializeLive(live, request) {
  if (!live || Date.now() - new Date(live.at).getTime() > STALE_MS) return null;
  const straightKm = km(live, jobPoint(request));
  return {
    requestId: String(request._id),
    lat: live.lat,
    lng: live.lng,
    accuracy: live.accuracy ?? null,
    heading: live.heading ?? null,
    at: live.at,
    etaMin: live.etaMin ?? null,
    distanceKm: live.distanceKm ?? null,
    etaSource: live.etaSource || null,
    route: live.route || null,
    nearby: straightKm <= ARRIVED_KM,
  };
}

/**
 * Records a new position for a job that is on the way. Returns the serialized live state.
 * @param {object} request ServiceRequest document (status assigned, progress on_the_way)
 * @param {object} provider the signed-in provider
 * @param {{lat:number,lng:number,accuracy?:number,heading?:number,speed?:number}} fix
 */
export async function recordPosition(request, provider, fix) {
  const now = new Date();
  const dest = jobPoint(request);
  let live = await LiveLocation.findOne({ request: request._id });
  if (live && now - live.at < MIN_UPDATE_MS) return serializeLive(live, request);

  live ||= new LiveLocation({ request: request._id, provider: provider._id });
  Object.assign(live, {
    lat: fix.lat,
    lng: fix.lng,
    accuracy: fix.accuracy ?? null,
    heading: fix.heading ?? null,
    speed: fix.speed ?? null,
    at: now,
    expiresAt: new Date(now.getTime() + EXPIRE_MS),
  });

  const straightKm = km(fix, dest);
  const needRoute =
    !live.etaAt || now - live.etaAt > ROUTE_REFRESH_MS || !live.routeFrom?.lat || km(fix, live.routeFrom) > ROUTE_REFRESH_KM || live.etaMin == null;
  if (needRoute) {
    const route = await getRoute(fix, dest);
    Object.assign(live, {
      etaMin: route.durationMin,
      distanceKm: route.distanceKm,
      etaSource: route.source,
      route: route.geometry || undefined,
      routeFrom: { lat: fix.lat, lng: fix.lng },
      straightKmAtRoute: straightKm,
      etaAt: now,
    });
  } else if (live.straightKmAtRoute > 0) {
    // Between road look-ups, shrink the last road ETA in proportion to the remaining distance.
    const ratio = Math.min(1.5, straightKm / live.straightKmAtRoute);
    live.etaMin = Math.max(1, Math.round(live.etaMin * ratio));
    live.distanceKm = Math.round(live.distanceKm * ratio * 10) / 10;
  }
  if (straightKm <= ARRIVED_KM) live.etaMin = 1;

  const notifyNear = !live.nearNotified && live.etaMin != null && live.etaMin <= NEAR_MIN && straightKm > ARRIVED_KM;
  if (notifyNear) live.nearNotified = true;
  await live.save();

  const state = serializeLive(live, request);
  emitToUser(request.customer, 'job:location', state);
  if (notifyNear) {
    await notify(request.customer, {
      type: 'job_progress',
      title: `${provider.name} is about ${live.etaMin} min away`,
      body: `For "${request.title}". Please be ready to let them in.`,
      link: `/requests/${request._id}`,
    });
  }
  return state;
}

export async function getLive(request) {
  if (request.progress !== 'on_the_way') return null;
  return serializeLive(await LiveLocation.findOne({ request: request._id }).lean(), request);
}

/** Called when the job leaves "on the way": forget the position and tell the customer's map. */
export async function stopTracking(request) {
  const { deletedCount } = await LiveLocation.deleteOne({ request: request._id });
  if (deletedCount) emitToUser(request.customer, 'job:location', { requestId: String(request._id), stopped: true });
}

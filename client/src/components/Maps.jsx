// Leaflet maps (OpenStreetMap tiles). This module is lazy-loaded so the map library and its CSS
// never slow down pages that do not show a map.
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useMemo } from 'react';
import { Circle, CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { Link } from 'react-router';
import { pkr } from '../lib/format.js';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const pinIcon = L.divIcon({
  className: '',
  html: '<span style="display:block;width:28px;height:28px;border-radius:50% 50% 50% 0;background:var(--accent);transform:rotate(-45deg);border:3px solid var(--surface);box-shadow:0 6px 14px rgba(0,0,0,.25)"></span>',
  iconSize: [28, 28],
  iconAnchor: [14, 28],
});

function Recenter({ lat, lng, zoom }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lng], zoom ?? map.getZoom(), { animate: true });
  }, [lat, lng, zoom, map]);
  return null;
}

/** Zooms out just enough to show the whole route once it arrives. */
function FitRoute({ points }) {
  const map = useMap();
  useEffect(() => {
    if (points?.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [28, 28], animate: true });
  }, [points, map]);
  return null;
}

/**
 * Shows where a job is. Non-privileged viewers get a ~1 km circle instead of the exact pin.
 * `route` (a list of [lat, lng] pairs) draws the drive from `origin` to the job.
 */
export function LocationMap({ lat, lng, approximate, route, origin, className = 'h-64' }) {
  return (
    <div className={`overflow-hidden rounded-card border border-line ${className}`}>
      <MapContainer center={[lat, lng]} zoom={approximate ? 13 : 15} scrollWheelZoom={false} className="size-full" attributionControl>
        <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
        {approximate ? (
          <Circle center={[lat, lng]} radius={900} pathOptions={{ color: '#c2410c', fillColor: '#f97316', fillOpacity: 0.18, weight: 2 }} />
        ) : (
          <Marker position={[lat, lng]} icon={pinIcon} />
        )}
        {route?.length > 1 && (
          <>
            <Polyline positions={route} pathOptions={{ color: '#ffffff', weight: 8, opacity: 0.9 }} />
            <Polyline positions={route} pathOptions={{ color: '#1d4ed8', weight: 4, opacity: 0.95 }} />
            <FitRoute points={route} />
          </>
        )}
        {origin && (
          <CircleMarker center={[origin.lat, origin.lng]} radius={7} pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#1d4ed8', fillOpacity: 1 }} />
        )}
      </MapContainer>
    </div>
  );
}

function ClickToPlace({ onChange }) {
  useMapEvents({
    click(e) {
      onChange({ lat: Math.round(e.latlng.lat * 1e6) / 1e6, lng: Math.round(e.latlng.lng * 1e6) / 1e6 });
    },
  });
  return null;
}

/** Map where the user taps (or drags the pin) to set an exact location. */
export function LocationPicker({ value, onChange, className = 'h-72' }) {
  const handlers = useMemo(
    () => ({
      dragend(e) {
        const ll = e.target.getLatLng();
        onChange({ lat: Math.round(ll.lat * 1e6) / 1e6, lng: Math.round(ll.lng * 1e6) / 1e6 });
      },
    }),
    [onChange]
  );
  return (
    <div className={`overflow-hidden rounded-card border border-line ${className}`}>
      <MapContainer center={[value.lat, value.lng]} zoom={15} scrollWheelZoom className="size-full">
        <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
        <Recenter lat={value.lat} lng={value.lng} />
        <ClickToPlace onChange={onChange} />
        <Marker position={[value.lat, value.lng]} icon={pinIcon} draggable eventHandlers={handlers} keyboard={false} />
      </MapContainer>
    </div>
  );
}

/** Many open requests on one map, each with a popup linking to the request. */
export function RequestsMap({ requests, center, className = 'h-[32rem]' }) {
  const start = center || (requests[0] ? { lat: requests[0].location.lat, lng: requests[0].location.lng } : { lat: 33.6938, lng: 73.0652 });
  return (
    <div className={`overflow-hidden rounded-card border border-line ${className}`}>
      <MapContainer center={[start.lat, start.lng]} zoom={11} scrollWheelZoom className="size-full">
        <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
        {center && <Recenter lat={center.lat} lng={center.lng} zoom={12} />}
        {requests.map((r) => (
          <CircleMarker
            key={r.id}
            center={[r.location.lat, r.location.lng]}
            radius={10}
            pathOptions={{ color: '#ffffff', weight: 2, fillColor: '#c2410c', fillOpacity: 0.95 }}
          >
            <Popup>
              <div className="min-w-48 font-sans">
                <p className="text-xs font-semibold text-[#b13a0a]">{r.category?.name}</p>
                <p className="mt-0.5 font-bold text-zinc-900">{r.title}</p>
                <p className="mt-0.5 text-xs text-zinc-600">
                  {r.location.area}, {r.offerCount} offer{r.offerCount === 1 ? '' : 's'}
                  {r.lowestOffer ? `, from ${pkr(r.lowestOffer)}` : ''}
                </p>
                <Link to={`/requests/${r.id}`} className="mt-1 inline-block text-sm font-semibold text-[#b13a0a]">
                  View request
                </Link>
              </div>
            </Popup>
          </CircleMarker>
        ))}
        {center && <CircleMarker center={[center.lat, center.lng]} radius={7} pathOptions={{ color: '#1d4ed8', fillColor: '#3b82f6', fillOpacity: 1 }} />}
      </MapContainer>
    </div>
  );
}

const providerIcon = (heading) =>
  L.divIcon({
    className: '',
    html: `<span style="position:relative;display:block;width:30px;height:30px">
      <span style="position:absolute;inset:0;border-radius:50%;background:rgba(242,183,5,.35);animation:lf-pulse 1.8s ease-out infinite"></span>
      <span style="position:absolute;inset:5px;border-radius:50%;background:#1c1c1a;border:3px solid #f2b705;box-shadow:0 4px 10px rgba(0,0,0,.3)"></span>
      ${heading == null ? '' : `<span style="position:absolute;left:11px;top:-4px;width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-bottom:7px solid #1c1c1a;transform-origin:4px 19px;transform:rotate(${Math.round(heading)}deg)"></span>`}
    </span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });

/** Fits the provider and the job in view once, then only again when the route is recomputed. */
function FitLive({ points, fitKey }) {
  const map = useMap();
  useEffect(() => {
    if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [36, 36], animate: true, maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only when the key changes, not on every GPS tick
  }, [fitKey, map]);
  return null;
}

/**
 * Live tracking map: the provider's moving position, the job pin and the road route between them.
 * `live` is the server's live state ({ lat, lng, heading, route, accuracy }).
 */
export function LiveMap({ job, live, className = 'h-72' }) {
  const route = live?.route?.length > 1 ? live.route : null;
  const points = [[job.lat, job.lng], ...(live ? [[live.lat, live.lng]] : [])];
  return (
    <div className={`overflow-hidden rounded-card border border-line ${className}`}>
      <style>{'@keyframes lf-pulse{0%{transform:scale(.6);opacity:1}100%{transform:scale(1.9);opacity:0}}'}</style>
      <MapContainer center={[job.lat, job.lng]} zoom={14} scrollWheelZoom={false} className="size-full" attributionControl>
        <TileLayer url={TILE_URL} attribution={ATTRIBUTION} />
        {route && (
          <>
            <Polyline positions={route} pathOptions={{ color: '#ffffff', weight: 8, opacity: 0.9 }} />
            <Polyline positions={route} pathOptions={{ color: '#1c1c1a', weight: 4, opacity: 0.9 }} />
          </>
        )}
        <Marker position={[job.lat, job.lng]} icon={pinIcon} />
        {live && (
          <>
            {live.accuracy > 30 && (
              <Circle center={[live.lat, live.lng]} radius={Math.min(live.accuracy, 1000)} pathOptions={{ color: '#1c1c1a', weight: 1, fillOpacity: 0.06 }} />
            )}
            <Marker position={[live.lat, live.lng]} icon={providerIcon(live.heading)} />
          </>
        )}
        <FitLive points={route ? [...route, ...points] : points} fitKey={`${Boolean(live)}-${route?.length || 0}-${route?.[0]?.join() || ''}`} />
      </MapContainer>
    </div>
  );
}

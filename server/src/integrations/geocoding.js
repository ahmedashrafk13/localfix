// Geocoding through OpenStreetMap data.
//   - Address search (type-ahead): Photon by Komoot, which is built for autocomplete.
//   - Reverse geocoding (coordinates -> address): Nominatim. Its usage policy forbids autocomplete,
//     allows 1 request per second and requires an identifying User-Agent; the upstream client enforces both.
// Results are mapped onto LocalFix's own launch areas so a found place can fill the City and Area fields.
import { env } from '../config/env.js';
import { CITIES } from '../config/places.js';
import { haversineKm } from '../utils/serialize.js';
import { createUpstream, UpstreamError } from './upstream.js';

const photon = createUpstream({
  name: 'photon',
  label: 'Photon (Komoot)',
  purpose: 'Address search as you type',
  docsUrl: 'https://photon.komoot.io',
  baseUrl: env.PHOTON_URL,
  headers: { 'User-Agent': env.OUTBOUND_USER_AGENT },
  timeoutMs: 5000,
  cacheTtlMs: 24 * 60 * 60_000,
});

const nominatim = createUpstream({
  name: 'nominatim',
  label: 'Nominatim (OpenStreetMap)',
  purpose: 'Turning a map pin into an address',
  docsUrl: 'https://nominatim.org/release-docs/latest/api/Reverse/',
  baseUrl: env.NOMINATIM_URL,
  headers: { 'User-Agent': env.OUTBOUND_USER_AGENT },
  timeoutMs: 6000,
  minIntervalMs: 1100,
  cacheTtlMs: 7 * 24 * 60 * 60_000,
});

// Google Maps Platform (optional). With GOOGLE_MAPS_API_KEY set, Google answers first and the
// OpenStreetMap services above become the automatic fallback. The key stays on the server.
const googlePlaces = createUpstream({
  name: 'google-places',
  label: 'Google Places API (New)',
  purpose: 'Address search as you type (primary when a key is set)',
  docsUrl: 'https://developers.google.com/maps/documentation/places/web-service/text-search',
  baseUrl: 'https://places.googleapis.com',
  timeoutMs: 5000,
  cacheTtlMs: 24 * 60 * 60_000,
});

const googleGeocode = createUpstream({
  name: 'google-geocoding',
  label: 'Google Geocoding API',
  purpose: 'Turning a map pin into an address (primary when a key is set)',
  docsUrl: 'https://developers.google.com/maps/documentation/geocoding/requests-reverse-geocoding',
  baseUrl: 'https://maps.googleapis.com',
  timeoutMs: 5000,
  cacheTtlMs: 7 * 24 * 60 * 60_000,
});

const hasGoogle = () => Boolean(env.GOOGLE_MAPS_API_KEY);
const round6 = (n) => Math.round(n * 1e6) / 1e6;

// Bounding box around the launch region (Islamabad and Rawalpindi): west, south, east, north.
const all = CITIES.flatMap((c) => c.areas);
const PAD = 0.12;
export const SERVICE_BBOX = [
  Math.min(...all.map((a) => a.lng)) - PAD,
  Math.min(...all.map((a) => a.lat)) - PAD,
  Math.max(...all.map((a) => a.lng)) + PAD,
  Math.max(...all.map((a) => a.lat)) + PAD,
].map((n) => Math.round(n * 1000) / 1000);

const REGION_CENTER = { lat: (SERVICE_BBOX[1] + SERVICE_BBOX[3]) / 2, lng: (SERVICE_BBOX[0] + SERVICE_BBOX[2]) / 2 };
const MAX_AREA_DISTANCE_KM = 6;

/** The LocalFix area closest to a point, or null when the point is outside the service region. */
export function nearestArea(lat, lng) {
  let best = null;
  for (const city of CITIES) {
    for (const area of city.areas) {
      const km = haversineKm([lng, lat], [area.lng, area.lat]);
      if (!best || km < best.distanceKm) best = { city: city.name, area: area.name, distanceKm: km };
    }
  }
  if (!best || best.distanceKm > MAX_AREA_DISTANCE_KM) return null;
  return { ...best, distanceKm: Math.round(best.distanceKm * 10) / 10 };
}

const uniq = (parts) => [...new Set(parts.map((p) => (p || '').trim()).filter(Boolean))];

async function searchPlacesGoogle(query) {
  const [west, south, east, north] = SERVICE_BBOX;
  const { data, stale } = await googlePlaces.postJson('/v1/places:searchText', {
    headers: {
      'X-Goog-Api-Key': env.GOOGLE_MAPS_API_KEY,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.shortFormattedAddress,places.location',
    },
    body: {
      textQuery: query,
      maxResultCount: 6,
      languageCode: 'en',
      regionCode: 'PK',
      locationRestriction: { rectangle: { low: { latitude: south, longitude: west }, high: { latitude: north, longitude: east } } },
    },
  });
  const items = [];
  for (const p of data?.places || []) {
    const lat = p.location?.latitude;
    const lng = p.location?.longitude;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;
    const label = p.displayName?.text || p.shortFormattedAddress || p.formattedAddress;
    if (!label) continue;
    const detail = (p.formattedAddress || '').replace(/, Pakistan$/, '');
    items.push({
      id: `G${p.id}`,
      label,
      detail: detail === label ? '' : detail,
      address: uniq([label, detail]).join(', ').slice(0, 200),
      lat: round6(lat),
      lng: round6(lng),
      match: nearestArea(lat, lng),
    });
  }
  return { items, stale, provider: 'google', attribution: 'Search by Google Maps' };
}

/** Type-ahead address search, limited to the service region. Google first when configured. */
export async function searchPlaces(query) {
  if (hasGoogle()) {
    try {
      return await searchPlacesGoogle(query);
    } catch {
      // fall through to OpenStreetMap
    }
  }
  return searchPlacesOsm(query);
}

async function searchPlacesOsm(query) {
  const { data, stale } = await photon.getJson('/api/', {
    params: { q: query, limit: 6, lang: 'en', lat: REGION_CENTER.lat, lon: REGION_CENTER.lng, bbox: SERVICE_BBOX.join(',') },
  });
  const seen = new Set();
  const items = [];
  for (const f of data?.features || []) {
    const [lng, lat] = f.geometry?.coordinates || [];
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;
    const p = f.properties || {};
    const line1 = uniq([p.name, [p.housenumber, p.street].filter(Boolean).join(' ')]).join(', ');
    const line2 = uniq([p.district || p.locality, p.city || p.county]).join(', ');
    const label = line1 || line2;
    if (!label || seen.has(`${label}|${line2}`)) continue;
    seen.add(`${label}|${line2}`);
    items.push({
      id: `${p.osm_type || 'N'}${p.osm_id || items.length}`,
      label,
      detail: line1 ? line2 : '',
      address: uniq([line1, line2]).join(', ').slice(0, 200),
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      match: nearestArea(lat, lng),
    });
  }
  return { items, stale, provider: 'osm', attribution: 'Search by Photon. Data © OpenStreetMap contributors' };
}

async function reverseGeocodeGoogle(lat, lng) {
  const { data, stale } = await googleGeocode.getJson('/maps/api/geocode/json', {
    params: { latlng: `${lat},${lng}`, key: env.GOOGLE_MAPS_API_KEY, language: 'en' },
  });
  // Google reports errors (bad key, billing, quota) inside a 200 response.
  if (data?.status !== 'OK' || !data.results?.length) {
    googleGeocode.clearCache();
    throw new UpstreamError('google-geocoding', 'http', data?.error_message || data?.status || 'no result');
  }
  const best = data.results[0];
  const part = (type) => best.address_components?.find((c) => c.types.includes(type))?.long_name || '';
  const street = uniq([[part('street_number'), part('route')].filter(Boolean).join(' '), part('neighborhood') || part('premise')]).join(', ');
  const suburb = part('sublocality_level_1') || part('sublocality') || '';
  const city = part('locality') || part('administrative_area_level_2') || '';
  return {
    address: (uniq([street, suburb]).join(', ') || best.formatted_address.replace(/, Pakistan$/, '')).slice(0, 200),
    street,
    suburb,
    city,
    displayName: best.formatted_address,
    match: nearestArea(lat, lng),
    stale,
    provider: 'google',
    attribution: 'Address by Google Maps',
  };
}

/** Coordinates -> a short street address plus the matching LocalFix city and area. Google first when configured. */
export async function reverseGeocode(lat, lng) {
  if (hasGoogle()) {
    try {
      return await reverseGeocodeGoogle(Math.round(lat * 1e4) / 1e4, Math.round(lng * 1e4) / 1e4);
    } catch {
      // fall through to OpenStreetMap
    }
  }
  return reverseGeocodeOsm(lat, lng);
}

async function reverseGeocodeOsm(lat, lng) {
  // ~11 m precision is plenty for an address and makes nearby lookups share a cache entry.
  const rLat = Math.round(lat * 1e4) / 1e4;
  const rLng = Math.round(lng * 1e4) / 1e4;
  const { data, stale } = await nominatim.getJson('/reverse', {
    params: { lat: rLat, lon: rLng, format: 'jsonv2', zoom: 18, addressdetails: 1, 'accept-language': 'en' },
  });
  const a = data?.address || {};
  const street = uniq([[a.house_number, a.road].filter(Boolean).join(' '), a.neighbourhood]).join(', ');
  const suburb = a.suburb || a.city_district || a.quarter || '';
  const city = a.city || a.town || a.village || a.county || '';
  return {
    address: uniq([street, suburb]).join(', ').slice(0, 200),
    street,
    suburb,
    city,
    displayName: data?.display_name || '',
    match: nearestArea(lat, lng),
    stale,
    provider: 'osm',
    attribution: 'Data © OpenStreetMap contributors',
  };
}

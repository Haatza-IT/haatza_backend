export interface LatLng {
  lat: number;
  lng: number;
}

export interface PreparedPolygon {
  points: LatLng[];
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Accepts:
 *  - { lat, lng }
 *  - { latitude, longitude }
 *  - [lng, lat]  (GeoJSON order)
 */
export function parsePoint(raw: unknown): LatLng | null {
  if (Array.isArray(raw)) {
    if (raw.length < 2) return null;
    const lng = toNumber(raw[0]);
    const lat = toNumber(raw[1]);
    return lat === null || lng === null ? null : { lat, lng };
  }

  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const lat = toNumber(obj.lat ?? obj.latitude);
    const lng = toNumber(obj.lng ?? obj.lon ?? obj.longitude);
    return lat === null || lng === null ? null : { lat, lng };
  }

  return null;
}

/**
 * Converts the raw jsonb[] into a prepared polygon with its bounding box.
 * Returns null when the polygon is missing or invalid (fewer than 3 valid points).
 */
export function preparePolygon(raw: unknown[] | null | undefined): PreparedPolygon | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  // Handle a single jsonb element that itself holds the whole ring,
  // e.g. [ [ [lng,lat], [lng,lat], ... ] ] or [ [ {lat,lng}, ... ] ]
  let items: unknown[] = raw;
  if (raw.length === 1 && Array.isArray(raw[0]) && raw[0].length > 2) {
    items = raw[0] as unknown[];
  }

  const points: LatLng[] = [];
  for (const item of items) {
    const p = parsePoint(item);
    if (p) points.push(p);
  }

  if (points.length < 3) return null;

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  return { points, minLat, maxLat, minLng, maxLng };
}

export function inBBox(lat: number, lng: number, poly: PreparedPolygon): boolean {
  return (
    lat >= poly.minLat &&
    lat <= poly.maxLat &&
    lng >= poly.minLng &&
    lng <= poly.maxLng
  );
}

/** Ray-casting algorithm */
export function pointInPolygon(lat: number, lng: number, points: LatLng[]): boolean {
  if (points.length < 3) return false;

  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const yi = points[i].lat;
    const xi = points[i].lng;
    const yj = points[j].lat;
    const xj = points[j].lng;

    const intersects =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;

    if (intersects) inside = !inside;
  }
  return inside;
}
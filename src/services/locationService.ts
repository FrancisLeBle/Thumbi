import { ARGENTINA_LOCATIONS, LocationOption } from '../data/locations';

export type { LocationOption };

interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  suburb?: string;
  neighbourhood?: string;
  state_district?: string;
  state?: string;
  country?: string;
}

interface NominatimResultItem {
  place_id: number | string;
  lat: string;
  lon: string;
  display_name: string;
  name?: string;
  address?: NominatimAddress;
}

const nominatimCache = new Map<string, LocationOption[]>();

/**
 * Normaliza texto eliminando tildes, diacríticos y mayúsculas para comparación tolerante.
 */
export function normalizeLocationText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Busca coincidencias instantáneas en el catálogo local curado de Argentina.
 */
export function searchLocalLocations(query: string, limit = 8): LocationOption[] {
  const normalizedQuery = normalizeLocationText(query);
  if (!normalizedQuery) {
    return ARGENTINA_LOCATIONS.slice(0, limit);
  }

  const tokens = normalizedQuery.split(' ').filter(Boolean);

  const scored: Array<{ item: LocationOption; score: number }> = [];

  for (const item of ARGENTINA_LOCATIONS) {
    const normLabel = normalizeLocationText(item.label);
    const normCity = normalizeLocationText(item.city);
    const normProvince = normalizeLocationText(item.province);
    const combined = `${normLabel} ${normCity} ${normProvince}`;

    const allTokensMatch = tokens.every((token) => combined.includes(token));
    if (!allTokensMatch) continue;

    let score = 1;
    if (normCity === normalizedQuery || normLabel === normalizedQuery) {
      score = 100;
    } else if (normCity.startsWith(normalizedQuery) || normLabel.startsWith(normalizedQuery)) {
      score = 70;
    } else if (normLabel.includes(normalizedQuery)) {
      score = 50;
    } else if (normCity.includes(normalizedQuery)) {
      score = 40;
    } else if (normProvince.includes(normalizedQuery)) {
      score = 20;
    }

    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return scored.slice(0, limit).map((entry) => entry.item);
}

function cleanProvinceName(rawState?: string): string {
  if (!rawState) return 'Argentina';
  return rawState
    .replace(/^Provincia de\s+/i, '')
    .replace(/^Ciudad Autónoma de Buenos Aires$/i, 'Ciudad Autónoma de Buenos Aires')
    .trim();
}

function normalizeNominatimItem(item: NominatimResultItem): LocationOption | null {
  const lat = Number.parseFloat(item.lat);
  const lng = Number.parseFloat(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }

  const addr = item.address;
  const parts = item.display_name
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  const primaryName = item.name?.trim() || parts[0] || 'Ubicación';
  const city =
    addr?.city ||
    addr?.town ||
    addr?.village ||
    addr?.municipality ||
    addr?.suburb ||
    parts[1] ||
    primaryName;
  const province = cleanProvinceName(addr?.state || addr?.state_district);

  const normPrimary = normalizeLocationText(primaryName);
  const normCity = normalizeLocationText(city);
  const label =
    normPrimary && normCity && normPrimary !== normCity
      ? `${primaryName} (${city})`
      : city;

  return {
    id: `nom-${String(item.place_id)}`,
    label,
    city,
    province,
    lat,
    lng,
  };
}

/**
 * Consulta gratuita de respaldo en Nominatim (OpenStreetMap) restringida a Argentina.
 */
export async function searchNominatimLocations(
  query: string,
  signal?: AbortSignal
): Promise<LocationOption[]> {
  const trimmed = query.trim();
  if (trimmed.length < 3) {
    return [];
  }

  const cacheKey = normalizeLocationText(trimmed);
  const cached = nominatimCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=ar&limit=5&addressdetails=1&q=${encodeURIComponent(
    trimmed
  )}`;

  const response = await fetch(url, {
    method: 'GET',
    signal,
    headers: {
      Accept: 'application/json',
      'Accept-Language': 'es',
    },
  });

  if (!response.ok) {
    throw new Error(`Nominatim HTTP ${response.status}`);
  }

  const rawItems = (await response.json()) as NominatimResultItem[];
  if (!Array.isArray(rawItems)) {
    return [];
  }

  const normalized: LocationOption[] = [];
  const seenLabels = new Set<string>();

  for (const raw of rawItems) {
    const parsed = normalizeNominatimItem(raw);
    if (!parsed) continue;
    const dedupKey = `${normalizeLocationText(parsed.label)}|${normalizeLocationText(parsed.province)}`;
    if (seenLabels.has(dedupKey)) continue;
    seenLabels.add(dedupKey);
    normalized.push(parsed);
  }

  nominatimCache.set(cacheKey, normalized);
  return normalized;
}

/**
 * Combina resultados locales instantáneos con respaldo opcional de Nominatim cuando
 * hay al menos 3 caracteres y pocos resultados locales.
 */
export async function searchLocationsWithFallback(
  query: string,
  signal?: AbortSignal
): Promise<LocationOption[]> {
  const local = searchLocalLocations(query, 8);
  const trimmed = query.trim();

  if (trimmed.length < 3 || local.length >= 3) {
    return local;
  }

  try {
    const remote = await searchNominatimLocations(trimmed, signal);
    const merged: LocationOption[] = [...local];

    for (const item of remote) {
      const exists = merged.some(
        (existing) =>
          existing.id === item.id ||
          normalizeLocationText(existing.label) === normalizeLocationText(item.label) ||
          (Math.abs(existing.lat - item.lat) < 0.002 &&
            Math.abs(existing.lng - item.lng) < 0.002)
      );
      if (!exists) {
        merged.push(item);
      }
    }

    return merged.slice(0, 8);
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return local;
  }
}

/**
 * Verifica si dos ubicaciones seleccionadas corresponden al mismo lugar.
 */
export function isSameLocation(
  a: LocationOption | null | undefined,
  b: LocationOption | null | undefined
): boolean {
  if (!a || !b) return false;
  if (a.id === b.id) return true;
  if (normalizeLocationText(a.label) === normalizeLocationText(b.label)) {
    return true;
  }
  return Math.abs(a.lat - b.lat) < 0.0005 && Math.abs(a.lng - b.lng) < 0.0005;
}

/**
 * Obtiene una ubicación del catálogo por id o coincidencia de texto.
 */
export function findCatalogLocation(idOrQuery: string): LocationOption | null {
  const byId = ARGENTINA_LOCATIONS.find((loc) => loc.id === idOrQuery);
  if (byId) return byId;

  const norm = normalizeLocationText(idOrQuery);
  if (!norm) return null;

  const exact = ARGENTINA_LOCATIONS.find(
    (loc) =>
      normalizeLocationText(loc.label) === norm ||
      normalizeLocationText(loc.city) === norm
  );
  if (exact) return exact;

  const partial = searchLocalLocations(idOrQuery, 1);
  return partial[0] || null;
}

export const locationService = {
  normalizeLocationText,
  searchLocalLocations,
  searchNominatimLocations,
  searchLocationsWithFallback,
  isSameLocation,
  findCatalogLocation,
};

export default locationService;

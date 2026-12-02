/**
 * Utilidades de fecha y hora locales para evitar desfases UTC y fechas fijas heredadas.
 */

export function toLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayLocalDate(): string {
  return toLocalDateString(new Date());
}

export function getTomorrowLocalDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return toLocalDateString(d);
}

export function getDefaultDepartureDateTime(hour = 18, minute = 30): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
  if (target.getTime() <= now.getTime() + 15 * 60 * 1000) {
    target.setDate(target.getDate() + 1);
  }
  const hh = String(target.getHours()).padStart(2, '0');
  const mm = String(target.getMinutes()).padStart(2, '0');
  return `${toLocalDateString(target)}T${hh}:${mm}`;
}

export function formatRelativeTripDate(dateStr: string): string {
  const trimmed = dateStr.trim();
  if (!trimmed) return 'Hoy';
  if (trimmed === getTodayLocalDate()) return 'Hoy';
  if (trimmed === getTomorrowLocalDate()) return 'Mañana';
  const parts = trimmed.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return trimmed;
}

export function formatIsoHour(isoStr: string, fallback = '--:--'): string {
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return fallback;
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  } catch {
    return fallback;
  }
}

export function formatArrivalHour(
  isoStr: string,
  durationMinutes: number,
  fallback = '--:--'
): string {
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return fallback;
    const arrival = new Date(d.getTime() + Math.max(1, durationMinutes) * 60 * 1000);
    const hh = String(arrival.getHours()).padStart(2, '0');
    const mm = String(arrival.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  } catch {
    return fallback;
  }
}

export function formatRelativeDateTimeFromIso(isoStr: string): string {
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return 'Fecha a confirmar';
    const localKey = toLocalDateString(d);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    if (localKey === getTodayLocalDate()) return `Hoy, ${hh}:${mm} hs`;
    if (localKey === getTomorrowLocalDate()) return `Mañana, ${hh}:${mm} hs`;
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mo}, ${hh}:${mm} hs`;
  } catch {
    return 'Fecha a confirmar';
  }
}

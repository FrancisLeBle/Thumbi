import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const TOKEN_TTL_SECONDS = 7200; // 2 horas para pruebas continuas en preview
const JWT_SECRET = process.env.SESSION_SECRET || 'thumbi-preview-local-session-secret';

type UserRole = 'PASSENGER' | 'DRIVER' | 'ADMIN';
type KYCStatus = 'NOT_STARTED' | 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';
type TripStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
type BookingStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED';

interface StoredUser {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string;
  avatar_url?: string;
  role: UserRole;
  kyc_status: KYCStatus;
  is_driver_active: boolean;
  rating_avg: number;
  rating_count: number;
}

interface StoredVehicle {
  id: string;
  user_id: string;
  brand: string;
  model: string;
  year: number;
  plate_number: string;
  color: string;
  seat_capacity: number;
  is_active: boolean;
  status: 'APPROVED' | 'PENDING_VERIFICATION' | 'REJECTED';
}

interface StoredPayoutAccount {
  id: string;
  user_id: string;
  name: string;
  alias: string;
  cvu_masked: string;
  bank_name: string;
  is_primary: boolean;
  is_verified: boolean;
}

interface StoredSavedCard {
  id: string;
  user_id: string;
  brand: string;
  type: string;
  last_four: string;
  expiry: string;
  holder: string;
  is_default: boolean;
}

interface StoredTripRecord {
  id: string;
  driver_id: string;
  driver_name: string;
  driver_rating: number;
  driver_reviews_count: number;
  driver_verified: boolean;
  driver_phone: string;
  vehicle_id: string;
  car_model: string;
  car_color: string;
  car_plate: string;
  origin_title: string;
  origin_lat: number;
  origin_lon: number;
  destination_title: string;
  destination_lat: number;
  destination_lon: number;
  departure_time: string;
  duration_minutes: number;
  seats_offered: number;
  available_seats: number;
  price_per_seat: number;
  currency: 'ARS' | 'USD';
  status: TripStatus;
}

interface StoredBookingRecord {
  id: string;
  trip_id: string;
  passenger_id: string;
  seats_booked: number;
  unit_price: number;
  base_amount: number;
  platform_fee: number;
  total_price: number;
  currency: 'ARS' | 'USD';
  status: BookingStatus;
  payment_gateway_ref?: string;
  created_at: string;
}

interface StoredDisputeRecord {
  id: string;
  booking_id: string;
  reporter_id: string;
  reason: string;
  description: string;
  status: string;
  created_at: string;
}

interface TokenClaims {
  sub: string;
  email: string;
  first_name: string;
  last_name: string;
  role: UserRole;
  jti: string;
  iat: number;
  exp: number;
}

interface AuthenticatedRequest extends Request {
  authUser?: StoredUser;
  authToken?: string;
  authJti?: string;
}

const usersById = new Map<string, StoredUser>();
const usersByEmail = new Map<string, StoredUser>();
const vehiclesByUserId = new Map<string, StoredVehicle[]>();
const payoutAccountsByUserId = new Map<string, StoredPayoutAccount[]>();
const savedCardsByUserId = new Map<string, StoredSavedCard[]>();
const tripsById = new Map<string, StoredTripRecord>();
const bookingsById = new Map<string, StoredBookingRecord>();
const disputesById = new Map<string, StoredDisputeRecord>();
const revokedJtis = new Set<string>();

function seedInitialData(): void {
  const defaultDriver: StoredUser = {
    id: 'drv-carlos-101',
    email: 'carlos.m@thumbi.app',
    first_name: 'Carlos',
    last_name: 'M.',
    phone: '+5491148291123',
    role: 'DRIVER',
    kyc_status: 'APPROVED',
    is_driver_active: true,
    rating_avg: 4.9,
    rating_count: 38,
  };

  const valeriaDriver: StoredUser = {
    id: 'drv-valeria-102',
    email: 'valeria.r@thumbi.app',
    first_name: 'Valeria',
    last_name: 'R.',
    phone: '+5491159382214',
    role: 'DRIVER',
    kyc_status: 'APPROVED',
    is_driver_active: true,
    rating_avg: 5.0,
    rating_count: 52,
  };

  const martinDriver: StoredUser = {
    id: 'drv-martin-103',
    email: 'martin.g@thumbi.app',
    first_name: 'Martín',
    last_name: 'G.',
    phone: '+5491164129980',
    role: 'DRIVER',
    kyc_status: 'APPROVED',
    is_driver_active: true,
    rating_avg: 4.8,
    rating_count: 19,
  };

  for (const u of [defaultDriver, valeriaDriver, martinDriver]) {
    usersById.set(u.id, u);
    usersByEmail.set(u.email.toLowerCase(), u);
  }

  const seededTrips: StoredTripRecord[] = [
    {
      id: 'trip-carlos-1',
      driver_id: defaultDriver.id,
      driver_name: 'Carlos M.',
      driver_rating: 4.9,
      driver_reviews_count: 38,
      driver_verified: true,
      driver_phone: '+5491148291123',
      vehicle_id: 'veh-carlos-1',
      car_model: 'Toyota Corolla',
      car_color: 'Blanco',
      car_plate: 'AA 123 CD',
      origin_title: 'Palermo (Plaza Italia)',
      origin_lat: -34.5815,
      origin_lon: -58.4208,
      destination_title: 'Pilar (Parque Industrial / Km 50)',
      destination_lat: -34.4587,
      destination_lon: -58.9142,
      departure_time: '2026-09-17T18:30:00Z',
      duration_minutes: 45,
      seats_offered: 4,
      available_seats: 3,
      price_per_seat: 1800,
      currency: 'ARS',
      status: 'SCHEDULED',
    },
    {
      id: 'trip-pal-pil-1',
      driver_id: defaultDriver.id,
      driver_name: 'Carlos M.',
      driver_rating: 4.9,
      driver_reviews_count: 24,
      driver_verified: true,
      driver_phone: '+5491148291123',
      vehicle_id: 'veh-carlos-1',
      car_model: 'Toyota Corolla',
      car_color: 'Blanco',
      car_plate: 'AA 123 CD',
      origin_title: 'Palermo (Puente Pacífico)',
      origin_lat: -34.5815,
      origin_lon: -58.4208,
      destination_title: 'Pilar (Centro / Las Palmas)',
      destination_lat: -34.4587,
      destination_lon: -58.9142,
      departure_time: '2026-09-17T08:15:00Z',
      duration_minutes: 45,
      seats_offered: 3,
      available_seats: 3,
      price_per_seat: 3500,
      currency: 'ARS',
      status: 'SCHEDULED',
    },
    {
      id: 'trip-pal-pil-2',
      driver_id: valeriaDriver.id,
      driver_name: 'Valeria R.',
      driver_rating: 5.0,
      driver_reviews_count: 52,
      driver_verified: true,
      driver_phone: '+5491159382214',
      vehicle_id: 'veh-valeria-1',
      car_model: 'Peugeot 208',
      car_color: 'Gris',
      car_plate: 'AE 456 XY',
      origin_title: 'Palermo (Plaza Italia)',
      origin_lat: -34.5815,
      origin_lon: -58.4208,
      destination_title: 'Pilar (Km 50)',
      destination_lat: -34.4587,
      destination_lon: -58.9142,
      departure_time: '2026-09-17T08:45:00Z',
      duration_minutes: 40,
      seats_offered: 3,
      available_seats: 2,
      price_per_seat: 2100,
      currency: 'ARS',
      status: 'SCHEDULED',
    },
    {
      id: 'trip-nun-lap-1',
      driver_id: valeriaDriver.id,
      driver_name: 'Valeria R.',
      driver_rating: 5.0,
      driver_reviews_count: 52,
      driver_verified: true,
      driver_phone: '+5491159382214',
      vehicle_id: 'veh-valeria-1',
      car_model: 'Peugeot 208',
      car_color: 'Gris',
      car_plate: 'AE 456 XY',
      origin_title: 'Nuñez (Puente Saavedra)',
      origin_lat: -34.5458,
      origin_lon: -58.4619,
      destination_title: 'La Plata (Terminal / Calle 44)',
      destination_lat: -34.9215,
      destination_lon: -57.9545,
      departure_time: '2026-09-17T09:00:00Z',
      duration_minutes: 60,
      seats_offered: 4,
      available_seats: 3,
      price_per_seat: 2500,
      currency: 'ARS',
      status: 'SCHEDULED',
    },
    {
      id: 'trip-bel-san-1',
      driver_id: martinDriver.id,
      driver_name: 'Martín G.',
      driver_rating: 4.8,
      driver_reviews_count: 19,
      driver_verified: true,
      driver_phone: '+5491164129980',
      vehicle_id: 'veh-martin-1',
      car_model: 'Chevrolet Onix',
      car_color: 'Negro',
      car_plate: 'AF 789 KL',
      origin_title: 'Belgrano (Cabildo y Juramento)',
      origin_lat: -34.5615,
      origin_lon: -58.4565,
      destination_title: 'San Isidro (Estación Mitre)',
      destination_lat: -34.4716,
      destination_lon: -58.5275,
      departure_time: '2026-09-17T14:00:00Z',
      duration_minutes: 30,
      seats_offered: 3,
      available_seats: 2,
      price_per_seat: 1200,
      currency: 'ARS',
      status: 'SCHEDULED',
    },
  ];

  for (const trip of seededTrips) {
    tripsById.set(trip.id, trip);
  }
}

seedInitialData();

function base64UrlEncode(value: string): string {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signToken(claims: TokenClaims): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(JSON.stringify(claims));
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${payload}.${signature}`;
}

function verifyToken(token: string): TokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [header, payload, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  if (signature !== expectedSig) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(payload)) as TokenClaims;
    if (!parsed || typeof parsed.sub !== 'string' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (parsed.exp * 1000 <= Date.now()) {
      return null;
    }
    if (parsed.jti && revokedJtis.has(parsed.jti)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function createNumericId(prefix: string): string {
  const pinDigits = String(crypto.randomInt(1000, 9999));
  const randHex = crypto.randomBytes(4).toString('hex');
  return `${prefix}-${randHex}-${pinDigits}`;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader) return null;
  const parts = authHeader.split(' ');
  if (parts.length === 2 && parts[0].toLowerCase() === 'bearer' && parts[1].trim()) {
    return parts[1].trim();
  }
  return null;
}

function getOrHydrateUserFromClaims(claims: TokenClaims): StoredUser {
  const existing = usersById.get(claims.sub);
  if (existing) return existing;

  const normalizedRole: UserRole =
    claims.role === 'ADMIN' ? 'ADMIN' : claims.role === 'DRIVER' ? 'DRIVER' : 'PASSENGER';

  const hydrated: StoredUser = {
    id: claims.sub,
    email: claims.email || 'usuario@thumbi.app',
    first_name: claims.first_name || 'Usuario',
    last_name: claims.last_name || '',
    phone: '',
    role: normalizedRole,
    kyc_status: 'NOT_STARTED',
    is_driver_active: normalizedRole === 'DRIVER',
    rating_avg: 0,
    rating_count: 0,
  };
  usersById.set(hydrated.id, hydrated);
  usersByEmail.set(hydrated.email.toLowerCase(), hydrated);

  return hydrated;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      code: 'UNAUTHORIZED',
      message: 'Tu sesión ha expirado o no has iniciado sesión.',
    });
    return;
  }

  const claims = verifyToken(token);
  if (!claims) {
    res.status(401).json({
      code: 'UNAUTHORIZED',
      message: 'Token de sesión inválido o expirado.',
    });
    return;
  }

  req.authUser = getOrHydrateUserFromClaims(claims);
  req.authToken = token;
  req.authJti = claims.jti;
  next();
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

interface ActivePricingState {
  id: string;
  currency: 'ARS' | 'USD';
  passenger_service_fee_bps: number;
  passenger_fixed_fee_cents: number;
  early_cancel_fee_retention_bps: number;
  late_cancel_window_hours: number;
  late_cancel_fee_retention_bps: number;
  late_cancel_passenger_refund_bps: number;
  late_cancel_driver_comp_bps: number;
  late_cancel_platform_retention_bps: number;
  fuel_price_per_liter_cents: number;
  fuel_consumption_liters_per_100km: number;
  toll_rate_per_station_cents: number;
  toll_interval_km: number;
  vehicle_depreciation_per_km_cents: number;
  is_active: boolean;
  updated_by?: string;
  updated_at: string;
}

const activePricingState: ActivePricingState = {
  id: '00000000-0000-0000-0000-000000000001',
  currency: 'ARS',
  passenger_service_fee_bps: 1500,
  passenger_fixed_fee_cents: 0,
  early_cancel_fee_retention_bps: 0,
  late_cancel_window_hours: 2,
  late_cancel_fee_retention_bps: 10000,
  late_cancel_passenger_refund_bps: 5000,
  late_cancel_driver_comp_bps: 3500,
  late_cancel_platform_retention_bps: 1500,
  fuel_price_per_liter_cents: 232400,
  fuel_consumption_liters_per_100km: 8.5,
  toll_rate_per_station_cents: 550000,
  toll_interval_km: 130,
  vehicle_depreciation_per_km_cents: 0,
  is_active: true,
  updated_at: new Date().toISOString(),
};

function buildPricingConfig() {
  const s = activePricingState;
  return {
    id: s.id,
    currency: s.currency,
    passenger_service_fee_bps: s.passenger_service_fee_bps,
    passenger_service_fee_percent: s.passenger_service_fee_bps / 100,
    passenger_fixed_fee: { amount: s.passenger_fixed_fee_cents, currency: s.currency },
    early_cancel_fee_retention_bps: s.early_cancel_fee_retention_bps,
    early_cancel_fee_retention_percent: s.early_cancel_fee_retention_bps / 100,
    late_cancel_window_hours: s.late_cancel_window_hours,
    late_cancel_fee_retention_bps: s.late_cancel_fee_retention_bps,
    late_cancel_fee_retention_percent: s.late_cancel_fee_retention_bps / 100,
    late_cancel_passenger_refund_bps: s.late_cancel_passenger_refund_bps,
    late_cancel_passenger_refund_percent: s.late_cancel_passenger_refund_bps / 100,
    late_cancel_driver_comp_bps: s.late_cancel_driver_comp_bps,
    late_cancel_driver_comp_percent: s.late_cancel_driver_comp_bps / 100,
    late_cancel_platform_retention_bps: s.late_cancel_platform_retention_bps,
    late_cancel_platform_retention_percent: s.late_cancel_platform_retention_bps / 100,
    fuel_price_per_liter: { amount: s.fuel_price_per_liter_cents, currency: s.currency },
    fuel_consumption_liters_per_100km: s.fuel_consumption_liters_per_100km,
    toll_rate_per_station: { amount: s.toll_rate_per_station_cents, currency: s.currency },
    toll_interval_km: s.toll_interval_km,
    vehicle_depreciation_per_km: { amount: s.vehicle_depreciation_per_km_cents, currency: s.currency },
    is_active: s.is_active,
    ...(s.updated_by ? { updated_by: s.updated_by } : {}),
    updated_at: s.updated_at,
  };
}

function resolveMajorOrCentsParam(centsVal: unknown, majorVal: unknown): number | undefined {
  if (typeof centsVal === 'number' && Number.isFinite(centsVal)) {
    return Math.round(centsVal);
  }
  if (typeof majorVal === 'number' && Number.isFinite(majorVal)) {
    return Math.round(majorVal * 100);
  }
  return undefined;
}

function calculateDynamicCapPriceArs(
  origLat: number,
  origLon: number,
  destLat: number,
  destLon: number,
  seatsOffered: number
): { distanceKm: number; capPricePerSeat: number } {
  const straightMeters = haversineMeters(origLat, origLon, destLat, destLon);
  const distanceKm = Math.max(8, Math.round((straightMeters / 1000) * 1.22));
  const fuelPriceArs = activePricingState.fuel_price_per_liter_cents / 100;
  const consumption = activePricingState.fuel_consumption_liters_per_100km;
  const tollRateArs = activePricingState.toll_rate_per_station_cents / 100;
  const tollInterval = Math.max(10, activePricingState.toll_interval_km);
  const depreciationArsPerKm = activePricingState.vehicle_depreciation_per_km_cents / 100;

  const fuelCost = (distanceKm / 100) * consumption * fuelPriceArs;
  const tollCost = Math.floor(distanceKm / tollInterval) * tollRateArs;
  const depreciationCost = distanceKm * depreciationArsPerKm;
  const totalSharedCost = fuelCost + tollCost + depreciationCost;
  const capPricePerSeat = Math.round((totalSharedCost / Math.max(1, seatsOffered)) * 1.1);
  return { distanceKm, capPricePerSeat };
}

function createApiRouter(): express.Router {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', mode: 'preview-api', timestamp: new Date().toISOString() });
  });

  router.get('/ready', (_req, res) => {
    res.json({ status: 'ready' });
  });

  // ==========================================
  // AUTH ENDPOINTS
  // ==========================================
  router.post('/auth/social-login', (req, res) => {
    const body = (req.body || {}) as {
      provider?: string;
      id_token?: string;
      email?: string;
      first_name?: string;
      last_name?: string;
      phone?: string;
      role?: UserRole;
    };

    const rawToken = typeof body.id_token === 'string' ? body.id_token.trim() : '';
    const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const email =
      rawEmail ||
      (rawToken.includes('@')
        ? rawToken.toLowerCase()
        : `usuario-${crypto.randomBytes(3).toString('hex')}@thumbi.app`);

    let user = usersByEmail.get(email);
    let isNewUser = false;

    if (!user) {
      isNewUser = true;
      const emailPrefix = email.split('@')[0] || 'Usuario';
      const derivedFirst =
        body.first_name?.trim() ||
        emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1);
      const derivedLast = body.last_name?.trim() || '';

      const initialRole: UserRole =
        body.role === 'ADMIN' ? 'ADMIN' : body.role === 'DRIVER' ? 'DRIVER' : 'PASSENGER';

      user = {
        id: crypto.randomUUID(),
        email,
        first_name: derivedFirst,
        last_name: derivedLast,
        phone: body.phone?.trim() || '',
        role: initialRole,
        kyc_status: 'NOT_STARTED',
        is_driver_active: initialRole === 'DRIVER',
        rating_avg: 0,
        rating_count: 0,
      };
      usersById.set(user.id, user);
      usersByEmail.set(email, user);
    } else {
      if (body.first_name?.trim()) user.first_name = body.first_name.trim();
      if (body.last_name?.trim()) user.last_name = body.last_name.trim();
      if (body.phone?.trim()) user.phone = body.phone.trim();
      if (body.role === 'DRIVER' || body.role === 'PASSENGER' || body.role === 'ADMIN') {
        user.role = body.role;
        user.is_driver_active = body.role === 'DRIVER';
      }
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const jti = crypto.randomUUID();
    const accessToken = signToken({
      sub: user.id,
      email: user.email,
      first_name: user.first_name,
      last_name: user.last_name,
      role: user.role,
      jti,
      iat: nowSec,
      exp: nowSec + TOKEN_TTL_SECONDS,
    });

    res.status(isNewUser ? 201 : 200).json({
      message: 'autenticación exitosa',
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: TOKEN_TTL_SECONDS,
      is_new_user: isNewUser,
      user,
    });
  });

  router.post('/auth/refresh', (req, res) => {
    const body = (req.body || {}) as { token?: string };
    const token = body.token?.trim() || extractBearerToken(req);
    if (!token) {
      res.status(400).json({ code: 'MISSING_TOKEN', message: 'Token requerido para renovar.' });
      return;
    }

    const claims = verifyToken(token);
    if (!claims) {
      res.status(401).json({ code: 'UNAUTHORIZED', message: 'Sesión inválida o expirada.' });
      return;
    }

    const user = getOrHydrateUserFromClaims(claims);
    const nowSec = Math.floor(Date.now() / 1000);
    const nextToken = signToken({
      sub: user.id,
      email: user.email,
      first_name: user.first_name,
      last_name: user.last_name,
      role: user.role,
      jti: crypto.randomUUID(),
      iat: nowSec,
      exp: nowSec + TOKEN_TTL_SECONDS,
    });

    res.json({
      message: 'sesión extendida exitosamente',
      access_token: nextToken,
      token_type: 'Bearer',
      expires_in: TOKEN_TTL_SECONDS,
      user,
    });
  });

  router.post('/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      const claims = verifyToken(token);
      if (claims?.jti) {
        revokedJtis.add(claims.jti);
      }
    }
    res.json({ message: 'sesión cerrada exitosamente' });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    res.json({
      user,
      capabilities: {
        can_book_rides: true,
        can_publish_rides: user.role === 'DRIVER' && user.kyc_status === 'APPROVED',
      },
    });
  });

  router.post('/kyc/verify', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    user.kyc_status = 'APPROVED';
    res.json({
      message: 'Identidad verificada exitosamente.',
      kyc_status: user.kyc_status,
      user,
    });
  });

  // ==========================================
  // VEHICLES ENDPOINTS
  // ==========================================
  router.get('/vehicles/status', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const vehicles = vehiclesByUserId.get(user.id) || [];
    const activeVehicle = vehicles.find((v) => v.is_active) || vehicles[0];
    if (!activeVehicle) {
      res.json({ has_vehicle: false, vehicles: [] });
      return;
    }
    res.json({
      has_vehicle: true,
      status: activeVehicle.status,
      vehicle: activeVehicle,
      vehicles,
    });
  });

  router.post('/vehicles/register', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as {
      brand?: string;
      model?: string;
      year?: number;
      plate_number?: string;
      color?: string;
      seat_capacity?: number;
      is_active?: boolean;
    };

    if (!body.brand?.trim() || !body.model?.trim() || !body.plate_number?.trim()) {
      res.status(400).json({
        code: 'INVALID_REQUEST_PAYLOAD',
        message: 'Marca, modelo y patente son obligatorios.',
      });
      return;
    }

    const existing = vehiclesByUserId.get(user.id) || [];
    const makeActive = body.is_active !== false || existing.length === 0;
    const normalizedExisting = makeActive
      ? existing.map((v) => ({ ...v, is_active: false }))
      : existing;

    const vehicle: StoredVehicle = {
      id: `veh-${crypto.randomBytes(4).toString('hex')}`,
      user_id: user.id,
      brand: body.brand.trim(),
      model: body.model.trim(),
      year: body.year || new Date().getFullYear(),
      plate_number: body.plate_number.trim().toUpperCase(),
      color: body.color?.trim() || 'Blanco',
      seat_capacity: body.seat_capacity || 4,
      is_active: makeActive,
      status: 'APPROVED',
    };

    vehiclesByUserId.set(user.id, [vehicle, ...normalizedExisting]);
    user.role = 'DRIVER';
    user.is_driver_active = true;

    res.status(201).json({
      message: 'Vehículo registrado y verificado.',
      status: vehicle.status,
      vehicle,
      vehicles: vehiclesByUserId.get(user.id) || [vehicle],
    });
  });

  router.post('/vehicles/:id/active', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const existing = vehiclesByUserId.get(user.id) || [];
    const found = existing.some((v) => v.id === req.params.id);
    if (!found) {
      res.status(404).json({ code: 'VEHICLE_NOT_FOUND', message: 'Vehículo no encontrado.' });
      return;
    }
    const updated = existing.map((v) => ({ ...v, is_active: v.id === req.params.id }));
    vehiclesByUserId.set(user.id, updated);
    res.json({ vehicles: updated });
  });

  // ==========================================
  // PAYMENT METHODS ENDPOINTS
  // ==========================================
  router.get('/payment-methods', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    res.json({
      payout_accounts: payoutAccountsByUserId.get(user.id) || [],
      saved_cards: savedCardsByUserId.get(user.id) || [],
    });
  });

  router.post('/payment-methods/payout', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as {
      alias?: string;
      cbu?: string;
      bank_name?: string;
    };
    const cbu = body.cbu?.trim() || '';
    if (!cbu) {
      res.status(400).json({ code: 'INVALID_REQUEST_PAYLOAD', message: 'El CBU o CVU es obligatorio.' });
      return;
    }
    const existing = payoutAccountsByUserId.get(user.id) || [];
    const lastFour = cbu.slice(-4) || '0000';
    const bankName = body.bank_name?.trim() || 'Mercado Pago';
    const account: StoredPayoutAccount = {
      id: `payout-${crypto.randomBytes(4).toString('hex')}`,
      user_id: user.id,
      name: `${bankName} / Cuenta`,
      alias: body.alias?.trim().toLowerCase() || 'thumbi.cobro',
      cvu_masked: `•••• ${lastFour}`,
      bank_name: bankName,
      is_primary: existing.length === 0,
      is_verified: true,
    };
    const next = [...existing, account];
    payoutAccountsByUserId.set(user.id, next);
    res.status(201).json({ account, payout_accounts: next });
  });

  router.post('/payment-methods/card', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as {
      card_number?: string;
      holder?: string;
      expiry?: string;
    };
    const cleanNum = (body.card_number || '').replace(/\s+/g, '');
    if (cleanNum.length < 4) {
      res.status(400).json({ code: 'INVALID_REQUEST_PAYLOAD', message: 'El número de tarjeta es obligatorio.' });
      return;
    }
    const existing = savedCardsByUserId.get(user.id) || [];
    const isMaster = cleanNum.startsWith('5');
    const brand = isMaster ? 'MASTERCARD' : 'VISA';
    const type = `${isMaster ? 'Mastercard' : 'Visa'} Crédito`;
    const card: StoredSavedCard = {
      id: `card-${crypto.randomBytes(4).toString('hex')}`,
      user_id: user.id,
      brand,
      type,
      last_four: cleanNum.slice(-4),
      expiry: body.expiry?.trim() || '12/28',
      holder: body.holder?.trim().toUpperCase() || `${user.first_name} ${user.last_name}`.trim().toUpperCase() || 'USUARIO THUMBI',
      is_default: existing.length === 0,
    };
    const next = [...existing, card];
    savedCardsByUserId.set(user.id, next);
    res.status(201).json({ card, saved_cards: next });
  });

  // ==========================================
  // PRICING ENDPOINTS
  // ==========================================
  router.get('/pricing/config', (_req, res) => {
    res.json(buildPricingConfig());
  });

  router.get('/admin/pricing-config', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authUser?.role !== 'ADMIN') {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'Solo administradores pueden consultar la configuración administrativa de precios.',
      });
      return;
    }
    res.json(buildPricingConfig());
  });

  router.put('/admin/pricing-config', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authUser?.role !== 'ADMIN') {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'Acceso denegado: solo los administradores pueden parametrizar tarifas y costos operativos.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;

    const nextFuelPriceCents = resolveMajorOrCentsParam(
      body.fuel_price_per_liter_cents,
      body.fuel_price_per_liter
    );
    if (nextFuelPriceCents !== undefined) {
      if (nextFuelPriceCents <= 0) {
        res.status(400).json({ code: 'INVALID_PRICING_CONFIG', message: 'fuel_price_per_liter debe ser mayor a 0.' });
        return;
      }
      activePricingState.fuel_price_per_liter_cents = nextFuelPriceCents;
    }

    if (typeof body.fuel_consumption_liters_per_100km === 'number' && Number.isFinite(body.fuel_consumption_liters_per_100km)) {
      const val = body.fuel_consumption_liters_per_100km;
      if (val <= 0 || val > 50) {
        res.status(400).json({ code: 'INVALID_PRICING_CONFIG', message: 'fuel_consumption_liters_per_100km debe estar entre 0 y 50.' });
        return;
      }
      activePricingState.fuel_consumption_liters_per_100km = val;
    }

    const nextTollRateCents = resolveMajorOrCentsParam(
      body.toll_rate_per_station_cents,
      body.toll_rate_per_station
    );
    if (nextTollRateCents !== undefined) {
      if (nextTollRateCents < 0) {
        res.status(400).json({ code: 'INVALID_PRICING_CONFIG', message: 'toll_rate_per_station no puede ser negativo.' });
        return;
      }
      activePricingState.toll_rate_per_station_cents = nextTollRateCents;
    }

    if (typeof body.toll_interval_km === 'number' && Number.isFinite(body.toll_interval_km)) {
      const val = Math.round(body.toll_interval_km);
      if (val < 10) {
        res.status(400).json({ code: 'INVALID_PRICING_CONFIG', message: 'toll_interval_km debe ser al menos 10 km.' });
        return;
      }
      activePricingState.toll_interval_km = val;
    }

    const nextDepreciationCents = resolveMajorOrCentsParam(
      body.vehicle_depreciation_per_km_cents,
      body.vehicle_depreciation_per_km
    );
    if (nextDepreciationCents !== undefined) {
      if (nextDepreciationCents < 0) {
        res.status(400).json({ code: 'INVALID_PRICING_CONFIG', message: 'vehicle_depreciation_per_km no puede ser negativo.' });
        return;
      }
      activePricingState.vehicle_depreciation_per_km_cents = nextDepreciationCents;
    }

    const nextServiceFeeBps = resolveMajorOrCentsParam(
      body.passenger_service_fee_bps,
      body.passenger_service_fee_percent
    );
    if (nextServiceFeeBps !== undefined && nextServiceFeeBps >= 0 && nextServiceFeeBps <= 5000) {
      activePricingState.passenger_service_fee_bps = nextServiceFeeBps;
    }

    const nextFixedFeeCents = resolveMajorOrCentsParam(
      body.passenger_fixed_fee_cents,
      body.passenger_fixed_fee
    );
    if (nextFixedFeeCents !== undefined && nextFixedFeeCents >= 0) {
      activePricingState.passenger_fixed_fee_cents = nextFixedFeeCents;
    }

    activePricingState.updated_by = req.authUser.id;
    activePricingState.updated_at = new Date().toISOString();

    res.json(buildPricingConfig());
  });

  router.get('/pricing/quote', (req, res) => {
    const tripId = String(req.query.trip_id || '').trim();
    const seatsRequested = Math.max(1, Number(req.query.seats || 1) || 1);
    const trip = tripsById.get(tripId);
    const unitPrice = trip ? trip.price_per_seat : 3500;
    const baseAmount = unitPrice * seatsRequested;
    const feeBps = 1500;
    const platformFee = Math.round((baseAmount * feeBps) / 10000);
    const totalPrice = baseAmount + platformFee;

    res.json({
      trip_id: tripId || 'trip-carlos-1',
      seats_requested: seatsRequested,
      currency: trip?.currency || 'ARS',
      unit_price: { amount: unitPrice, currency: trip?.currency || 'ARS' },
      base_amount: { amount: baseAmount, currency: trip?.currency || 'ARS' },
      platform_fee: { amount: platformFee, currency: trip?.currency || 'ARS' },
      total_price: { amount: totalPrice, currency: trip?.currency || 'ARS' },
      driver_payout: { amount: baseAmount, currency: trip?.currency || 'ARS' },
      service_fee_bps: feeBps,
      service_fee_percent: 15,
      fixed_fee: { amount: 0, currency: trip?.currency || 'ARS' },
    });
  });

  // ==========================================
  // TRIPS ENDPOINTS
  // ==========================================
  router.get('/trips/search', (req, res) => {
    const origLat = Number(req.query.orig_lat);
    const origLon = Number(req.query.orig_lon);
    const destLat = Number(req.query.dest_lat);
    const destLon = Number(req.query.dest_lon);
    const seats = Math.max(1, Number(req.query.seats || 1) || 1);
    const radiusMeters = Math.max(5000, Number(req.query.radius_meters || 25000) || 25000);

    const activeTrips = Array.from(tripsById.values()).filter(
      (t) => t.status === 'SCHEDULED' && t.available_seats >= seats
    );

    const hasCoords =
      Number.isFinite(origLat) &&
      Number.isFinite(origLon) &&
      Number.isFinite(destLat) &&
      Number.isFinite(destLon);

    let matched = activeTrips;
    if (hasCoords) {
      const withinRadius = activeTrips.filter((t) => {
        const dOrig = haversineMeters(origLat, origLon, t.origin_lat, t.origin_lon);
        const dDest = haversineMeters(destLat, destLon, t.destination_lat, t.destination_lon);
        return dOrig <= radiusMeters && dDest <= radiusMeters;
      });
      if (withinRadius.length > 0) {
        matched = withinRadius;
      }
    }

    const results = matched.map((t) => ({
      id: t.id,
      driver_id: t.driver_id,
      driver_name: t.driver_name,
      driver_full_name: t.driver_name,
      driver_rating: t.driver_rating,
      driver_reviews_count: t.driver_reviews_count,
      driver_verified: t.driver_verified,
      driver_phone_number: t.driver_phone,
      driver_phone: t.driver_phone,
      car_model: `${t.car_model} ${t.car_color}`.trim(),
      car_color: t.car_color,
      vehicle_brand: t.car_model.split(' ')[0] || t.car_model,
      vehicle_model: t.car_model,
      vehicle_plate: t.car_plate,
      duration_minutes: t.duration_minutes,
      origin: t.origin_title,
      origin_title: t.origin_title,
      destination: t.destination_title,
      destination_title: t.destination_title,
      price_per_seat: t.price_per_seat,
      available_seats: t.available_seats,
      seats_offered: t.seats_offered,
      departure_time: t.departure_time,
      status: t.status,
    }));

    res.json({
      results,
      count: results.length,
    });
  });

  router.get('/trips/:id', (req, res) => {
    const trip = tripsById.get(req.params.id);
    if (!trip) {
      res.status(404).json({ code: 'TRIP_NOT_FOUND', message: 'El viaje indicado no existe.' });
      return;
    }

    res.json({
      trip: {
        id: trip.id,
        driver_id: trip.driver_id,
        vehicle_id: trip.vehicle_id,
        origin_title: trip.origin_title,
        destination_title: trip.destination_title,
        departure_time: trip.departure_time,
        total_seats_offered: trip.seats_offered,
        available_seats: trip.available_seats,
        price_per_seat: trip.price_per_seat,
        status: trip.status,
      },
    });
  });

  router.post('/trips', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as {
      vehicle_id?: string;
      origin_title?: string;
      origin_lat?: number;
      origin_lon?: number;
      destination_title?: string;
      destination_lat?: number;
      destination_lon?: number;
      departure_time?: string;
      seats_offered?: number;
      price_per_seat?: number | { amount: number; currency?: string };
    };

    const originTitle = body.origin_title?.trim();
    const destinationTitle = body.destination_title?.trim();
    if (!originTitle || !destinationTitle) {
      res.status(400).json({
        code: 'INVALID_REQUEST_PAYLOAD',
        message: 'Debes indicar origen y destino para publicar el viaje.',
      });
      return;
    }

    const rawPrice =
      typeof body.price_per_seat === 'number'
        ? body.price_per_seat
        : body.price_per_seat?.amount ?? 3500;

    if (rawPrice <= 0) {
      res.status(400).json({
        code: 'INVALID_PRICE',
        message: 'El precio por asiento debe ser mayor a 0.',
      });
      return;
    }

    const seatsOffered = Math.max(1, Math.min(8, Number(body.seats_offered) || 3));
    const userVehicles = vehiclesByUserId.get(user.id) || [];
    const userVehicle =
      userVehicles.find((v) => v.id === body.vehicle_id) ||
      userVehicles.find((v) => v.is_active) ||
      userVehicles[0];

    if (!userVehicle) {
      res.status(400).json({
        code: 'VEHICLE_REQUIRED',
        message: 'Debes registrar un vehículo en tu perfil antes de publicar un viaje.',
      });
      return;
    }

    const fullName = `${user.first_name} ${user.last_name}`.trim() || user.email;

    const origLat = typeof body.origin_lat === 'number' ? body.origin_lat : -34.5815;
    const origLon = typeof body.origin_lon === 'number' ? body.origin_lon : -58.4208;
    const destLat = typeof body.destination_lat === 'number' ? body.destination_lat : -34.4587;
    const destLon = typeof body.destination_lon === 'number' ? body.destination_lon : -58.9142;

    const { distanceKm, capPricePerSeat } = calculateDynamicCapPriceArs(
      origLat,
      origLon,
      destLat,
      destLon,
      seatsOffered
    );

    const newTrip: StoredTripRecord = {
      id: `trip-${crypto.randomBytes(4).toString('hex')}`,
      driver_id: user.id,
      driver_name: fullName,
      driver_rating: user.rating_avg || 0,
      driver_reviews_count: user.rating_count || 0,
      driver_verified: user.kyc_status === 'APPROVED',
      driver_phone: user.phone || '+5491145678901',
      vehicle_id: userVehicle.id,
      car_model: `${userVehicle.brand} ${userVehicle.model}`,
      car_color: userVehicle.color || 'Blanco',
      car_plate: userVehicle.plate_number,
      origin_title: originTitle,
      origin_lat: origLat,
      origin_lon: origLon,
      destination_title: destinationTitle,
      destination_lat: destLat,
      destination_lon: destLon,
      departure_time: body.departure_time || new Date().toISOString(),
      duration_minutes: Math.max(25, Math.round((distanceKm / 80) * 60)),
      seats_offered: seatsOffered,
      available_seats: seatsOffered,
      price_per_seat: rawPrice,
      currency: 'ARS',
      status: 'SCHEDULED',
    };

    tripsById.set(newTrip.id, newTrip);

    res.status(201).json({
      message: 'Viaje publicado con éxito',
      trip: {
        id: newTrip.id,
        driver_id: newTrip.driver_id,
        origin: newTrip.origin_title,
        origin_title: newTrip.origin_title,
        destination: newTrip.destination_title,
        destination_title: newTrip.destination_title,
        price_per_seat: newTrip.price_per_seat,
        cap_price_per_seat: capPricePerSeat,
        estimated_distance_km: distanceKm,
        available_seats: newTrip.available_seats,
        departure_time: newTrip.departure_time,
        status: newTrip.status,
      },
    });
  });

  router.post('/trips/:id/complete', requireAuth, (req: AuthenticatedRequest, res) => {
    const trip = tripsById.get(req.params.id);
    if (!trip) {
      res.status(404).json({ code: 'TRIP_NOT_FOUND', message: 'El viaje indicado no existe.' });
      return;
    }
    trip.status = 'COMPLETED';
    res.json({
      message: 'Viaje finalizado exitosamente y liquidación procesada',
      status: trip.status,
      trip: {
        id: trip.id,
        driver_id: trip.driver_id,
        origin: trip.origin_title,
        destination: trip.destination_title,
        price_per_seat: trip.price_per_seat,
        available_seats: trip.available_seats,
        departure_time: trip.departure_time,
        status: trip.status,
      },
    });
  });

  router.patch('/trips/:id/status', requireAuth, (req: AuthenticatedRequest, res) => {
    const trip = tripsById.get(req.params.id);
    if (!trip) {
      res.status(404).json({ code: 'TRIP_NOT_FOUND', message: 'El viaje indicado no existe.' });
      return;
    }
    const body = (req.body || {}) as { status?: TripStatus };
    if (body.status) {
      trip.status = body.status;
    }
    res.json({
      id: trip.id,
      driver_id: trip.driver_id,
      origin: trip.origin_title,
      destination: trip.destination_title,
      price_per_seat: trip.price_per_seat,
      available_seats: trip.available_seats,
      departure_time: trip.departure_time,
      status: trip.status,
    });
  });

  router.delete('/trips/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const trip = tripsById.get(req.params.id);
    if (!trip) {
      res.status(404).json({ code: 'TRIP_NOT_FOUND', message: 'El viaje indicado no existe.' });
      return;
    }
    trip.status = 'CANCELLED';
    res.json({
      message: 'Viaje cancelado exitosamente',
      status: trip.status,
    });
  });

  // ==========================================
  // BOOKINGS ENDPOINTS
  // ==========================================
  router.post('/bookings', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as {
      trip_id?: string;
      seats_requested?: number;
    };

    const tripId = typeof body.trip_id === 'string' ? body.trip_id.trim() : '';
    const seatsRequested = Number(body.seats_requested);

    if (!tripId || !Number.isInteger(seatsRequested) || seatsRequested <= 0) {
      res.status(400).json({
        code: 'INVALID_SEATS_REQUESTED',
        message: 'La cantidad de asientos solicitados no es válida.',
      });
      return;
    }

    const trip = tripsById.get(tripId);
    if (!trip) {
      res.status(404).json({
        code: 'BOOKING_NOT_FOUND',
        message: 'El viaje seleccionado ya no se encuentra disponible.',
      });
      return;
    }

    if (trip.status === 'CANCELLED' || trip.status === 'COMPLETED') {
      res.status(409).json({
        code: 'TRIP_NOT_AVAILABLE',
        message: 'Este viaje ya no admite nuevas reservas.',
      });
      return;
    }

    if (trip.available_seats < seatsRequested) {
      res.status(409).json({
        code: 'SEATS_EXCEED_CAPACITY',
        message: `Solo quedan ${trip.available_seats} asiento(s) disponible(s) en este viaje.`,
      });
      return;
    }

    // Descuento atómico de cupos en el viaje
    trip.available_seats -= seatsRequested;

    const unitPrice = trip.price_per_seat;
    const baseAmount = unitPrice * seatsRequested;
    const platformFee = Math.round(baseAmount * 0.15);
    const totalPrice = baseAmount + platformFee;

    const booking: StoredBookingRecord = {
      id: createNumericId('bkg'),
      trip_id: trip.id,
      passenger_id: user.id,
      seats_booked: seatsRequested,
      unit_price: unitPrice,
      base_amount: baseAmount,
      platform_fee: platformFee,
      total_price: totalPrice,
      currency: trip.currency,
      status: 'CONFIRMED',
      payment_gateway_ref: `pay-escrow-${Date.now()}`,
      created_at: new Date().toISOString(),
    };

    bookingsById.set(booking.id, booking);

    res.status(201).json({
      message: 'Reserva confirmada exitosamente. Fondos asegurados en Escrow.',
      booking: {
        ...booking,
        seats_requested: booking.seats_booked,
        trip_summary: {
          trip_id: trip.id,
          origin_title: trip.origin_title,
          destination_title: trip.destination_title,
          departure_time: trip.departure_time,
          driver_id: trip.driver_id,
          driver_full_name: trip.driver_name,
          vehicle_brand: trip.car_model.split(' ')[0] || trip.car_model,
          vehicle_model: trip.car_model,
          vehicle_plate: trip.car_plate,
        },
      },
    });
  });

  router.post('/bookings/:id/confirm-payment', requireAuth, (req: AuthenticatedRequest, res) => {
    const booking = bookingsById.get(req.params.id);
    if (!booking) {
      res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'La reserva indicada no existe.' });
      return;
    }
    const body = (req.body || {}) as { payment_ref?: string; payment_gateway_ref?: string };
    booking.status = 'CONFIRMED';
    booking.payment_gateway_ref = body.payment_gateway_ref || body.payment_ref || booking.payment_gateway_ref;
    res.json({
      message: 'Pago acreditado en Escrow',
      status: booking.status,
      booking,
    });
  });

  router.get('/bookings/my-bookings', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;

    const passengerBookings = Array.from(bookingsById.values())
      .filter((b) => b.passenger_id === user.id)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map((b) => {
        const trip = tripsById.get(b.trip_id);
        return {
          id: b.id,
          trip_id: b.trip_id,
          passenger_id: b.passenger_id,
          seats_requested: b.seats_booked,
          seats_booked: b.seats_booked,
          status: b.status,
          payment_gateway_ref: b.payment_gateway_ref,
          created_at: b.created_at,
          role: 'passenger' as const,
          trip: trip
            ? {
                id: trip.id,
                origin_title: trip.origin_title,
                destination_title: trip.destination_title,
                departure_time: trip.departure_time,
                price_per_seat: trip.price_per_seat,
                seats_offered: trip.seats_offered,
                available_seats: trip.available_seats,
                status: trip.status,
                driver_name: trip.driver_name,
                driver_phone: trip.driver_phone,
                driver_rating: trip.driver_rating,
                driver_reviews_count: trip.driver_reviews_count,
                car_model: trip.car_model,
                car_plate: trip.car_plate,
                vehicle: `${trip.car_model} • ${trip.car_plate}`,
              }
            : undefined,
        };
      });

    const driverTrips = Array.from(tripsById.values())
      .filter((t) => t.driver_id === user.id)
      .map((t) => ({
        id: t.id,
        trip_id: t.id,
        passenger_id: user.id,
        seats_requested: t.seats_offered,
        status: t.status,
        created_at: t.departure_time,
        role: 'driver' as const,
        trip: {
          id: t.id,
          origin_title: t.origin_title,
          destination_title: t.destination_title,
          departure_time: t.departure_time,
          price_per_seat: t.price_per_seat,
          seats_offered: t.seats_offered,
          available_seats: t.available_seats,
          status: t.status,
          driver_name: t.driver_name,
          driver_phone: t.driver_phone,
          driver_rating: t.driver_rating,
          driver_reviews_count: t.driver_reviews_count,
          car_model: t.car_model,
          car_plate: t.car_plate,
          vehicle: `${t.car_model} • ${t.car_plate}`,
        },
      }));

    const combined = [...passengerBookings, ...driverTrips];
    res.json({
      bookings: combined,
      count: combined.length,
    });
  });

  router.get('/bookings/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const booking = bookingsById.get(req.params.id);
    if (!booking) {
      res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'La reserva indicada no existe.' });
      return;
    }
    res.json({ booking });
  });

  router.get('/bookings/:id/contact-link', requireAuth, (req: AuthenticatedRequest, res) => {
    const booking = bookingsById.get(req.params.id);
    const trip = booking ? tripsById.get(booking.trip_id) : undefined;
    const driverPhone = trip?.driver_phone || '+5491148291123';
    const driverName = trip?.driver_name || 'Carlos M.';
    const pin = (booking?.id.replace(/\D/g, '').slice(-4) || '4829').padStart(4, '4');
    const cleanPhone = driverPhone.replace(/[^\d]/g, '');

    res.json({
      driver_name: driverName,
      driver_phone: driverPhone,
      pin,
      whatsapp_url: `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
        `Hola ${driverName}, reservé un asiento en Thumbi (PIN ${pin}).`
      )}`,
    });
  });

  const handleCancelBooking = (req: AuthenticatedRequest, res: Response) => {
    const booking = bookingsById.get(req.params.id);
    if (!booking) {
      res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'La reserva indicada no existe.' });
      return;
    }
    if (booking.status !== 'CANCELLED') {
      booking.status = 'CANCELLED';
      const trip = tripsById.get(booking.trip_id);
      if (trip) {
        trip.available_seats = Math.min(trip.seats_offered, trip.available_seats + booking.seats_booked);
      }
    }
    res.json({
      message: 'reserva cancelada exitosamente',
      status: booking.status,
    });
  };

  router.delete('/bookings/:id', requireAuth, handleCancelBooking);
  router.post('/bookings/:id/cancel', requireAuth, handleCancelBooking);

  // ==========================================
  // DISPUTES ENDPOINT
  // ==========================================
  router.post('/disputes', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as {
      booking_id?: string;
      reason?: string;
      description?: string;
    };

    if (!body.booking_id || !body.reason) {
      res.status(400).json({ code: 'BAD_REQUEST', message: 'booking_id y reason son obligatorios.' });
      return;
    }

    const dispute: StoredDisputeRecord = {
      id: createNumericId('dsp'),
      booking_id: body.booking_id,
      reporter_id: user.id,
      reason: body.reason,
      description: body.description || '',
      status: 'OPEN',
      created_at: new Date().toISOString(),
    };
    disputesById.set(dispute.id, dispute);
    res.status(201).json(dispute);
  });

  return router;
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  const apiRouter = createApiRouter();
  app.use('/api/v1', apiRouter);
  app.use('/v1', apiRouter);

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'thumbi-preview-server' });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({
      code: 'NOT_FOUND',
      message: 'Endpoint de API no encontrado.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = process.env.DISABLE_HMR || 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patchedCode = result.code.replace(
          /transport\.connect\(createHMRHandler\(handleMessage\)\);?/g,
          '/* HMR WebSocket disabled in preview */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(patchedCode);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
        return;
      }
      res.status(404).send('Build no encontrado');
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Thumbi preview server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();

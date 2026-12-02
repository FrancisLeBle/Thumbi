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
type KYCStatus = 'NOT_STARTED' | 'PENDING_VERIFICATION' | 'PENDING_MANUAL_REVIEW' | 'APPROVED' | 'REJECTED';
type TripStatus = 'PUBLISHED' | 'FULL' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
type BookingStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'CANCELLED_BY_PASSENGER'
  | 'CANCELLED_BY_DRIVER'
  | 'EXPIRED'
  | 'COMPLETED';
type DisputeStatus =
  | 'OPENED'
  | 'IN_REVIEW'
  | 'RESOLVED_PASSENGER_REFUND'
  | 'RESOLVED_DRIVER_PAYOUT'
  | 'REJECTED';
type DisputeReason =
  | 'NO_SHOW'
  | 'ROUTE_DEVIATION'
  | 'RECKLESS_DRIVING'
  | 'VEHICLE_MISMATCH'
  | 'PASSENGER_MISCONDUCT'
  | 'EXTRA_CHARGE_REQUESTED'
  | 'OTHER';

const CANONICAL_DISPUTE_REASONS = new Set<DisputeReason>([
  'NO_SHOW',
  'ROUTE_DEVIATION',
  'RECKLESS_DRIVING',
  'VEHICLE_MISMATCH',
  'PASSENGER_MISCONDUCT',
  'EXTRA_CHARGE_REQUESTED',
  'OTHER',
]);

type AuthProvider = 'GOOGLE' | 'APPLE' | 'EMAIL';

interface StoredUser {
  id: string;
  email: string;
  email_verified: boolean;
  first_name: string;
  last_name: string;
  phone: string;
  avatar_url?: string;
  provider?: AuthProvider;
  password_hash?: string;
  role: UserRole;
  kyc_status: KYCStatus;
  is_driver_active: boolean;
  rating_avg: number;
  rating_count: number;
}

interface StoredUserIdentity {
  id: string;
  user_id: string;
  provider: 'GOOGLE' | 'APPLE';
  provider_user_id: string;
  email: string;
  email_verified: boolean;
  created_at: string;
}

type ActionTokenPurpose = 'EMAIL_VERIFICATION' | 'PASSWORD_RESET';

interface StoredActionToken {
  id: string;
  user_id: string;
  purpose: ActionTokenPurpose;
  token_hash: string;
  expires_at: number;
  used_at?: number;
  revoked_at?: number;
}

interface StoredKYCSubmission {
  id: string;
  user_id: string;
  document_type: 'DNI' | 'PASAPORTE' | 'CEDULA';
  document_number: string;
  front_image_ref: string;
  back_image_ref: string;
  selfie_3d_ref: string;
  status: KYCStatus;
  rejection_reason?: string;
  reviewed_by?: string;
  reviewed_at?: string;
  created_at: string;
  updated_at: string;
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
  driver_license_url?: string;
  vehicle_cedula_url?: string;
  insurance_policy_url?: string;
  is_active: boolean;
  status: 'APPROVED' | 'PENDING_VERIFICATION' | 'REJECTED';
  rejection_reason?: string;
  reviewed_by?: string;
  verified_at?: string;
  created_at?: string;
  updated_at?: string;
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

interface StoredTripStop {
  stop_order: number;
  location_title: string;
  lat: number;
  lon: number;
  estimated_arrival_time?: string;
}

interface StoredTripRecord {
  id: string;
  driver_id: string;
  driver_first_name: string;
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
  stops?: StoredTripStop[];
  departure_time: string;
  duration_minutes: number;
  total_distance_km?: number;
  seats_offered: number;
  available_seats: number;
  price_per_seat: number;
  cap_price_per_seat?: number;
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
  payment_intent_id?: string;
  payment_gateway_ref?: string;
  checkout_url?: string;
  expires_at: string;
  confirmed_at?: string;
  cancelled_at?: string;
  cancellation_reason?: string;
  created_at: string;
}

type EscrowStatus = 'HELD' | 'RELEASED' | 'REFUNDED_FULL' | 'REFUNDED_PARTIAL' | 'DISPUTED';

interface StoredEscrowRecord {
  id: string;
  booking_id: string;
  trip_id: string;
  payer_id: string;
  payee_id: string;
  amount_cents: number;
  base_amount_cents: number;
  platform_fee_cents: number;
  currency: 'ARS' | 'USD';
  payment_gateway_ref: string;
  status: EscrowStatus;
  held_at: string;
  released_at?: string;
}

interface StoredRefundRecord {
  id: string;
  escrow_transaction_id: string;
  booking_id: string;
  passenger_refund_amount: { amount: number; currency: 'ARS' | 'USD' };
  driver_compensation_amount: { amount: number; currency: 'ARS' | 'USD' };
  platform_retained_amount: { amount: number; currency: 'ARS' | 'USD' };
  refund_type: string;
  gateway_refund_ref?: string;
  processed_at: string;
  created_at: string;
}

type PhoneVisibility = 'BOOKING_ONLY' | 'PUBLIC' | 'HIDDEN';

interface StoredDisputeRecord {
  id: string;
  escrow_transaction_id: string;
  booking_id: string;
  trip_id: string;
  reporter_id: string;
  defendant_id: string;
  reason: DisputeReason;
  description: string;
  evidence_urls: string[];
  status: DisputeStatus;
  admin_notes?: string;
  resolved_by?: string;
  resolved_at?: string;
  created_at: string;
  updated_at: string;
}

interface StoredReviewRecord {
  id: string;
  trip_id: string;
  booking_id: string;
  reviewer_id: string;
  reviewee_id: string;
  rating: number;
  comment: string;
  created_at: string;
}

interface StoredNotificationRecord {
  id: string;
  user_id: string;
  type: string;
  title: string;
  message: string;
  metadata: Record<string, string>;
  is_read: boolean;
  read_at?: string;
  created_at: string;
}

interface StoredNotificationPreferences {
  user_id: string;
  push_enabled: boolean;
  email_enabled: boolean;
  trip_updates: boolean;
  payment_alerts: boolean;
  promo_offers: boolean;
  updated_at: string;
}

interface StoredPrivacySettings {
  user_id: string;
  phone_visibility: PhoneVisibility;
  biometric_enabled: boolean;
  updated_at: string;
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
  rawBody?: Buffer;
}

const usersById = new Map<string, StoredUser>();
const usersByEmail = new Map<string, StoredUser>();
const identitiesByKey = new Map<string, StoredUserIdentity>();
const actionTokensByHash = new Map<string, StoredActionToken>();
const userActiveJtis = new Map<string, Set<string>>();
const kycSubmissionsByUserId = new Map<string, StoredKYCSubmission>();
const kycSubmissionsById = new Map<string, StoredKYCSubmission>();
const vehiclesByUserId = new Map<string, StoredVehicle[]>();
const payoutAccountsByUserId = new Map<string, StoredPayoutAccount[]>();
const savedCardsByUserId = new Map<string, StoredSavedCard[]>();
const tripsById = new Map<string, StoredTripRecord>();
const bookingsById = new Map<string, StoredBookingRecord>();
const escrowsByBookingId = new Map<string, StoredEscrowRecord>();
const refundsByBookingId = new Map<string, StoredRefundRecord>();
const disputesById = new Map<string, StoredDisputeRecord>();
const reviewsById = new Map<string, StoredReviewRecord>();
const notificationsByUserId = new Map<string, StoredNotificationRecord[]>();
const notificationPrefsByUserId = new Map<string, StoredNotificationPreferences>();
const privacySettingsByUserId = new Map<string, StoredPrivacySettings>();
const revokedJtis = new Set<string>();

function createUserNotification(
  userId: string,
  type: string,
  title: string,
  message: string,
  metadata: Record<string, string> = {}
): StoredNotificationRecord {
  const notif: StoredNotificationRecord = {
    id: crypto.randomUUID(),
    user_id: userId,
    type,
    title,
    message,
    metadata,
    is_read: false,
    created_at: new Date().toISOString(),
  };
  const existing = notificationsByUserId.get(userId) || [];
  notificationsByUserId.set(userId, [notif, ...existing]);
  return notif;
}

function getOrDefaultNotificationPrefs(userId: string): StoredNotificationPreferences {
  const existing = notificationPrefsByUserId.get(userId);
  if (existing) return existing;
  const defaults: StoredNotificationPreferences = {
    user_id: userId,
    push_enabled: true,
    email_enabled: true,
    trip_updates: true,
    payment_alerts: true,
    promo_offers: false,
    updated_at: new Date().toISOString(),
  };
  notificationPrefsByUserId.set(userId, defaults);
  return defaults;
}

function getOrDefaultPrivacySettings(userId: string): StoredPrivacySettings {
  const existing = privacySettingsByUserId.get(userId);
  if (existing) return existing;
  const defaults: StoredPrivacySettings = {
    user_id: userId,
    phone_visibility: 'BOOKING_ONLY',
    biometric_enabled: false,
    updated_at: new Date().toISOString(),
  };
  privacySettingsByUserId.set(userId, defaults);
  return defaults;
}

function deriveBookingPin(bookingId: string): string {
  let acc = 0;
  for (let i = 0; i < bookingId.length; i++) {
    acc = (acc * 31 + bookingId.charCodeAt(i)) % 10000;
  }
  return String(acc).padStart(4, '0');
}

function seedInitialData(): void {
  const defaultDriver: StoredUser = {
    id: 'drv-carlos-101',
    email: 'carlos.gomez@thumbi.app',
    email_verified: true,
    first_name: 'Carlos',
    last_name: 'Gómez',
    phone: '+5491158392410',
    role: 'DRIVER',
    kyc_status: 'APPROVED',
    is_driver_active: true,
    rating_avg: 4.9,
    rating_count: 38,
  };

  const valeriaDriver: StoredUser = {
    id: 'drv-valeria-102',
    email: 'valeria.r@thumbi.app',
    email_verified: true,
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
    email_verified: true,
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

  vehiclesByUserId.set(defaultDriver.id, [
    {
      id: 'veh-carlos-1',
      user_id: defaultDriver.id,
      brand: 'Toyota',
      model: 'Corolla',
      year: 2022,
      plate_number: 'AA 123 CD',
      color: 'Blanco',
      seat_capacity: 5,
      is_active: true,
      status: 'APPROVED',
    },
  ]);

  vehiclesByUserId.set(valeriaDriver.id, [
    {
      id: 'veh-valeria-1',
      user_id: valeriaDriver.id,
      brand: 'Peugeot',
      model: '208',
      year: 2023,
      plate_number: 'AE 456 XY',
      color: 'Gris',
      seat_capacity: 5,
      is_active: true,
      status: 'APPROVED',
    },
  ]);

  vehiclesByUserId.set(martinDriver.id, [
    {
      id: 'veh-martin-1',
      user_id: martinDriver.id,
      brand: 'Chevrolet',
      model: 'Onix',
      year: 2023,
      plate_number: 'AF 789 KL',
      color: 'Negro',
      seat_capacity: 5,
      is_active: true,
      status: 'APPROVED',
    },
  ]);

  function buildRelativeDepartureIso(daysOffset: number, hour: number, minute: number): string {
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysOffset, hour, minute, 0, 0);
    return d.toISOString();
  }

  const seededTrips: StoredTripRecord[] = [
    // Corredores interurbanos argentinos principales (Spec 04)
    {
      id: 'trip-ba-mdp-1',
      driver_id: defaultDriver.id,
      driver_first_name: 'Carlos',
      driver_name: 'Carlos Gómez',
      driver_rating: 4.9,
      driver_reviews_count: 38,
      driver_verified: true,
      driver_phone: '+5491158392410',
      vehicle_id: 'veh-carlos-1',
      car_model: 'Toyota Corolla',
      car_color: 'Blanco',
      car_plate: 'AA 123 CD',
      origin_title: 'Retiro (Terminal / CABA)',
      origin_lat: -34.5914,
      origin_lon: -58.3746,
      destination_title: 'Mar del Plata (Centro / Terminal)',
      destination_lat: -38.0055,
      destination_lon: -57.5426,
      stops: [
        { stop_order: 1, location_title: 'Chascomús (Ruta 2)', lat: -35.575, lon: -58.0089 },
      ],
      departure_time: buildRelativeDepartureIso(0, 8, 30),
      duration_minutes: 315,
      seats_offered: 3,
      available_seats: 2,
      price_per_seat: 22500,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-ba-ros-1',
      driver_id: valeriaDriver.id,
      driver_first_name: 'Valeria',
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
      destination_title: 'Rosario (Centro / Monumento)',
      destination_lat: -32.9468,
      destination_lon: -60.6393,
      stops: [
        { stop_order: 1, location_title: 'Zárate (Ruta 9)', lat: -34.0981, lon: -59.0286 },
        { stop_order: 2, location_title: 'San Nicolás de los Arroyos', lat: -33.3358, lon: -60.2252 },
      ],
      departure_time: buildRelativeDepartureIso(0, 9, 15),
      duration_minutes: 225,
      seats_offered: 3,
      available_seats: 3,
      price_per_seat: 16500,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-cba-ba-1',
      driver_id: martinDriver.id,
      driver_first_name: 'Martín',
      driver_name: 'Martín G.',
      driver_rating: 4.8,
      driver_reviews_count: 19,
      driver_verified: true,
      driver_phone: '+5491164129980',
      vehicle_id: 'veh-martin-1',
      car_model: 'Chevrolet Onix',
      car_color: 'Negro',
      car_plate: 'AF 789 KL',
      origin_title: 'Córdoba (Nueva Córdoba / Terminal)',
      origin_lat: -31.4201,
      origin_lon: -64.1888,
      destination_title: 'Retiro (Terminal / CABA)',
      destination_lat: -34.5914,
      destination_lon: -58.3746,
      stops: [
        { stop_order: 1, location_title: 'Villa María (Terminal)', lat: -32.4075, lon: -63.2402 },
        { stop_order: 2, location_title: 'Rosario (Terminal Mariano Moreno)', lat: -32.9412, lon: -60.674 },
      ],
      departure_time: buildRelativeDepartureIso(0, 7, 30),
      duration_minutes: 480,
      seats_offered: 3,
      available_seats: 2,
      price_per_seat: 34000,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-cba-ros-1',
      driver_id: defaultDriver.id,
      driver_first_name: 'Carlos',
      driver_name: 'Carlos Gómez',
      driver_rating: 4.9,
      driver_reviews_count: 38,
      driver_verified: true,
      driver_phone: '+5491158392410',
      vehicle_id: 'veh-carlos-1',
      car_model: 'Toyota Corolla',
      car_color: 'Blanco',
      car_plate: 'AA 123 CD',
      origin_title: 'Córdoba (Nueva Córdoba / Terminal)',
      origin_lat: -31.4201,
      origin_lon: -64.1888,
      destination_title: 'Rosario (Centro / Monumento)',
      destination_lat: -32.9468,
      destination_lon: -60.6393,
      stops: [
        { stop_order: 1, location_title: 'Villa María (Terminal)', lat: -32.4075, lon: -63.2402 },
      ],
      departure_time: buildRelativeDepartureIso(0, 14, 0),
      duration_minutes: 270,
      seats_offered: 3,
      available_seats: 3,
      price_per_seat: 19500,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-ba-gchu-1',
      driver_id: valeriaDriver.id,
      driver_first_name: 'Valeria',
      driver_name: 'Valeria R.',
      driver_rating: 5.0,
      driver_reviews_count: 52,
      driver_verified: true,
      driver_phone: '+5491159382214',
      vehicle_id: 'veh-valeria-1',
      car_model: 'Peugeot 208',
      car_color: 'Gris',
      car_plate: 'AE 456 XY',
      origin_title: 'Retiro (Terminal / CABA)',
      origin_lat: -34.5914,
      origin_lon: -58.3746,
      destination_title: 'Gualeguaychú (Terminal / Costanera)',
      destination_lat: -33.0094,
      destination_lon: -58.5172,
      stops: [
        { stop_order: 1, location_title: 'Zárate (Ruta 9 / Puente)', lat: -34.0981, lon: -59.0286 },
      ],
      departure_time: buildRelativeDepartureIso(0, 17, 30),
      duration_minutes: 170,
      seats_offered: 3,
      available_seats: 2,
      price_per_seat: 12800,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-ba-par-1',
      driver_id: martinDriver.id,
      driver_first_name: 'Martín',
      driver_name: 'Martín G.',
      driver_rating: 4.8,
      driver_reviews_count: 19,
      driver_verified: true,
      driver_phone: '+5491164129980',
      vehicle_id: 'veh-martin-1',
      car_model: 'Chevrolet Onix',
      car_color: 'Negro',
      car_plate: 'AF 789 KL',
      origin_title: 'Retiro (Terminal / CABA)',
      origin_lat: -34.5914,
      origin_lon: -58.3746,
      destination_title: 'Paraná (Costanera / Terminal)',
      destination_lat: -31.732,
      destination_lon: -60.5238,
      stops: [
        { stop_order: 1, location_title: 'Rosario (Centro / Monumento)', lat: -32.9468, lon: -60.6393 },
        { stop_order: 2, location_title: 'Santa Fe (Centro / Boulevard)', lat: -31.6333, lon: -60.7 },
      ],
      departure_time: buildRelativeDepartureIso(0, 11, 0),
      duration_minutes: 340,
      seats_offered: 3,
      available_seats: 3,
      price_per_seat: 21500,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-mdz-cba-1',
      driver_id: defaultDriver.id,
      driver_first_name: 'Carlos',
      driver_name: 'Carlos Gómez',
      driver_rating: 4.9,
      driver_reviews_count: 38,
      driver_verified: true,
      driver_phone: '+5491158392410',
      vehicle_id: 'veh-carlos-1',
      car_model: 'Toyota Corolla',
      car_color: 'Blanco',
      car_plate: 'AA 123 CD',
      origin_title: 'Mendoza (Centro / Terminal)',
      origin_lat: -32.8895,
      origin_lon: -68.8458,
      destination_title: 'Córdoba (Nueva Córdoba / Terminal)',
      destination_lat: -31.4201,
      destination_lon: -64.1888,
      stops: [
        { stop_order: 1, location_title: 'San Luis (Centro / Terminal)', lat: -33.3017, lon: -66.3378 },
      ],
      departure_time: buildRelativeDepartureIso(0, 10, 0),
      duration_minutes: 420,
      seats_offered: 3,
      available_seats: 2,
      price_per_seat: 28000,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-ba-mdp-tmrw',
      driver_id: valeriaDriver.id,
      driver_first_name: 'Valeria',
      driver_name: 'Valeria R.',
      driver_rating: 5.0,
      driver_reviews_count: 52,
      driver_verified: true,
      driver_phone: '+5491159382214',
      vehicle_id: 'veh-valeria-1',
      car_model: 'Peugeot 208',
      car_color: 'Gris',
      car_plate: 'AE 456 XY',
      origin_title: 'Retiro (Terminal / CABA)',
      origin_lat: -34.5914,
      origin_lon: -58.3746,
      destination_title: 'Mar del Plata (Centro / Terminal)',
      destination_lat: -38.0055,
      destination_lon: -57.5426,
      stops: [
        { stop_order: 1, location_title: 'Chascomús (Ruta 2)', lat: -35.575, lon: -58.0089 },
      ],
      departure_time: buildRelativeDepartureIso(1, 9, 0),
      duration_minutes: 310,
      seats_offered: 3,
      available_seats: 3,
      price_per_seat: 21000,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    // Corredores AMBA / La Plata de cercanía
    {
      id: 'trip-carlos-1',
      driver_id: defaultDriver.id,
      driver_first_name: 'Carlos',
      driver_name: 'Carlos Gómez',
      driver_rating: 4.9,
      driver_reviews_count: 38,
      driver_verified: true,
      driver_phone: '+5491158392410',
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
      departure_time: buildRelativeDepartureIso(0, 18, 30),
      duration_minutes: 45,
      seats_offered: 4,
      available_seats: 3,
      price_per_seat: 1800,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-pal-pil-2',
      driver_id: valeriaDriver.id,
      driver_first_name: 'Valeria',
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
      departure_time: buildRelativeDepartureIso(0, 19, 15),
      duration_minutes: 40,
      seats_offered: 3,
      available_seats: 2,
      price_per_seat: 2100,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-nun-lap-1',
      driver_id: valeriaDriver.id,
      driver_first_name: 'Valeria',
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
      departure_time: buildRelativeDepartureIso(0, 16, 0),
      duration_minutes: 60,
      seats_offered: 4,
      available_seats: 3,
      price_per_seat: 2500,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
    {
      id: 'trip-bel-san-1',
      driver_id: martinDriver.id,
      driver_first_name: 'Martín',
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
      departure_time: buildRelativeDepartureIso(0, 14, 0),
      duration_minutes: 30,
      seats_offered: 3,
      available_seats: 2,
      price_per_seat: 1200,
      currency: 'ARS',
      status: 'PUBLISHED',
    },
  ];

  for (const trip of seededTrips) {
    const waypoints: Array<{ lat: number; lon: number }> = [
      { lat: trip.origin_lat, lon: trip.origin_lon },
      ...(trip.stops || []).map((s) => ({ lat: s.lat, lon: s.lon })),
      { lat: trip.destination_lat, lon: trip.destination_lon },
    ];
    const { distanceKm, capPricePerSeat } = calculatePolylineCapPriceArs(waypoints, trip.seats_offered);
    trip.total_distance_km = distanceKm;
    trip.cap_price_per_seat = capPricePerSeat;
    tripsById.set(trip.id, trip);
  }
}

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
    email_verified: true,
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

const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const DUMMY_SCRYPT_SALT = '00112233445566778899aabbccddeeff';
const DUMMY_SCRYPT_HASH = crypto
  .scryptSync('thumbi-dummy-timing-guard', DUMMY_SCRYPT_SALT, 64)
  .toString('hex');

function toPublicUser(user: StoredUser): Omit<StoredUser, 'password_hash'> {
  const { password_hash: _omitted, ...publicFields } = user;
  return publicFields;
}

function normalizeEmailInput(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'La contraseña debe tener al menos 8 caracteres.';
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    return 'La contraseña no puede superar los 72 bytes.';
  }
  return null;
}

function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordScrypt(storedHash: string | undefined, password: string): boolean {
  if (!storedHash) {
    crypto.scryptSync(password, DUMMY_SCRYPT_SALT, 64);
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    crypto.scryptSync(password, DUMMY_SCRYPT_SALT, 64);
    return false;
  }
  const [, salt, hexDigest] = parts;
  const expectedBuf = Buffer.from(hexDigest, 'hex');
  const actualBuf = crypto.scryptSync(password, salt, 64);
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function hashActionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

function issueActionToken(
  userId: string,
  purpose: ActionTokenPurpose,
  ttlMs: number
): string {
  const now = Date.now();
  for (const existing of actionTokensByHash.values()) {
    if (
      existing.user_id === userId &&
      existing.purpose === purpose &&
      !existing.used_at &&
      !existing.revoked_at
    ) {
      existing.revoked_at = now;
    }
  }

  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashActionToken(rawToken);
  actionTokensByHash.set(tokenHash, {
    id: crypto.randomUUID(),
    user_id: userId,
    purpose,
    token_hash: tokenHash,
    expires_at: now + ttlMs,
  });
  return rawToken;
}

interface ConsumeActionTokenResult {
  record?: StoredActionToken;
  error?: { status: number; code: string; message: string };
}

function consumeActionToken(
  purpose: ActionTokenPurpose,
  rawToken: string
): ConsumeActionTokenResult {
  const trimmed = rawToken.trim();
  if (!trimmed) {
    return {
      error: { status: 400, code: 'INVALID_ACTION_TOKEN', message: 'El enlace o código es inválido.' },
    };
  }
  const record = actionTokensByHash.get(hashActionToken(trimmed));
  if (!record || record.purpose !== purpose || record.revoked_at) {
    return {
      error: {
        status: 400,
        code: 'INVALID_ACTION_TOKEN',
        message: 'El enlace de verificación o recuperación no es válido.',
      },
    };
  }
  if (record.used_at) {
    return {
      error: {
        status: 400,
        code: 'TOKEN_ALREADY_USED',
        message: 'Este enlace ya fue utilizado.',
      },
    };
  }
  if (record.expires_at <= Date.now()) {
    return {
      error: {
        status: 410,
        code: 'ACTION_TOKEN_EXPIRED',
        message: 'El enlace ha expirado. Solicita uno nuevo.',
      },
    };
  }
  record.used_at = Date.now();
  return { record };
}

function issueUserSession(user: StoredUser): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  let activeSet = userActiveJtis.get(user.id);
  if (!activeSet) {
    activeSet = new Set<string>();
    userActiveJtis.set(user.id, activeSet);
  }
  activeSet.add(jti);

  return signToken({
    sub: user.id,
    email: user.email,
    first_name: user.first_name,
    last_name: user.last_name,
    role: user.role,
    jti,
    iat: nowSec,
    exp: nowSec + TOKEN_TTL_SECONDS,
  });
}

function revokeAllUserSessions(userId: string): void {
  const activeSet = userActiveJtis.get(userId);
  if (!activeSet) return;
  for (const jti of activeSet) {
    revokedJtis.add(jti);
  }
  activeSet.clear();
}

function logPreviewTransactionalEmail(
  kind: 'verify' | 'reset',
  email: string,
  rawToken: string
): void {
  if (process.env.NODE_ENV === 'production') return;
  const param = kind === 'verify' ? 'verify_token' : 'reset_token';
  const masked = email.replace(/(^.).*(@.*$)/, '$1***$2');
  console.info(
    `[preview-email:${kind}] destinatario=${masked} enlace=/?${param}=${rawToken}`
  );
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

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'ADMIN') {
    res.status(403).json({
      code: 'FORBIDDEN',
      message: 'Acceso denegado: se requiere rol ADMIN para realizar esta operación.',
    });
    return;
  }
  next();
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isPlaceholderEnvValue(val: string): boolean {
  const clean = val.trim().toLowerCase();
  return !clean || clean.startsWith('replace_with_') || clean.includes('your_');
}

function getMercadoPagoConfig() {
  const accessToken = (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
  const webhookSecret = (process.env.MERCADOPAGO_WEBHOOK_SECRET || '').trim();
  const baseUrl = (process.env.MERCADOPAGO_BASE_URL || 'https://api.mercadopago.com').trim().replace(/\/+$/, '');
  const sandbox = (process.env.MERCADOPAGO_SANDBOX || 'true').trim().toLowerCase() !== 'false';
  const apiPublicUrl = (process.env.API_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const provider = (process.env.PAYMENT_PROVIDER || '').trim().toLowerCase();
  const enabled =
    (provider === 'mercadopago' || (!isPlaceholderEnvValue(accessToken) && accessToken.length > 0)) &&
    !isPlaceholderEnvValue(accessToken);

  return {
    provider,
    enabled,
    accessToken,
    webhookSecret: !isPlaceholderEnvValue(webhookSecret) ? webhookSecret : '',
    baseUrl,
    sandbox,
    apiPublicUrl,
    appUrl,
  };
}

function verifyMercadoPagoSignature(req: AuthenticatedRequest, secret: string): boolean {
  const sigHeader = (req.get('x-signature') || '').trim();
  if (!sigHeader || !secret) return false;

  let ts = '';
  let v1 = '';
  for (const part of sigHeader.split(',')) {
    const [rawKey, ...rest] = part.split('=');
    const key = (rawKey || '').trim().toLowerCase();
    const val = rest.join('=').trim();
    if (key === 'ts') ts = val;
    if (key === 'v1') v1 = val.toLowerCase();
  }
  if (!v1) return false;

  const queryDataId = typeof req.query['data.id'] === 'string' ? req.query['data.id'].trim() : '';
  const bodyData = (req.body || {}) as { data?: { id?: string | number } };
  const bodyDataId = bodyData.data?.id !== undefined ? String(bodyData.data.id).trim() : '';
  const dataId = queryDataId || bodyDataId;
  const reqId = (req.get('x-request-id') || '').trim();

  let manifest = '';
  if (dataId) manifest += `id:${dataId.toLowerCase()};`;
  if (reqId) manifest += `request-id:${reqId};`;
  if (ts) manifest += `ts:${ts};`;
  if (!manifest) return false;

  const expectedHex = crypto.createHmac('sha256', secret).update(manifest).digest('hex').toLowerCase();
  return timingSafeStringEqual(v1, expectedHex);
}

function requireWebhookAuthWithSecrets(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
  secrets: string[]
): void {
  const validSecrets = secrets.map((s) => s.trim()).filter(Boolean);

  if (req.get('x-signature')) {
    const mpOk = validSecrets.some((sec) => verifyMercadoPagoSignature(req, sec));
    if (!mpOk) {
      res.status(401).json({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'Firma x-signature de Mercado Pago inválida.',
      });
      return;
    }
    next();
    return;
  }

  const signatureHeader = (
    req.get('X-Webhook-Signature') ||
    req.get('X-Signature-SHA256') ||
    ''
  ).trim();

  if (signatureHeader) {
    const providedHex = signatureHeader.replace(/^sha256=/i, '').toLowerCase();
    const bodyBuffer = req.rawBody ?? Buffer.from(JSON.stringify(req.body || {}));
    const sigMatched = validSecrets.some((sec) => {
      const expectedHex = crypto.createHmac('sha256', sec).update(bodyBuffer).digest('hex').toLowerCase();
      return timingSafeStringEqual(providedHex, expectedHex);
    });
    if (!sigMatched) {
      res.status(401).json({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'Firma HMAC-SHA256 del webhook inválida.',
      });
      return;
    }
    next();
    return;
  }

  const secretHeader = (req.get('X-Webhook-Secret') || '').trim();
  const authHeader = (req.get('Authorization') || '').trim();
  const bearerSecret = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const providedSecret = secretHeader || bearerSecret;

  if (providedSecret) {
    const secretMatched = validSecrets.some((sec) => timingSafeStringEqual(providedSecret, sec));
    if (!secretMatched) {
      res.status(401).json({
        code: 'INVALID_WEBHOOK_SECRET',
        message: 'Secreto de webhook inválido.',
      });
      return;
    }
    next();
    return;
  }

  res.status(401).json({
    code: 'UNAUTHORIZED_WEBHOOK',
    message: 'Se requiere firma HMAC-SHA256 o secreto de webhook autorizado.',
  });
}

function requireWebhookAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const secret = (process.env.WEBHOOK_SECRET || 'thumbi-preview-webhook-secret-key-32-chars').trim();
  requireWebhookAuthWithSecrets(req, res, next, [secret]);
}

function requirePaymentWebhookAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const webhookSecret = (process.env.WEBHOOK_SECRET || 'thumbi-preview-webhook-secret-key-32-chars').trim();
  const mpConfig = getMercadoPagoConfig();
  requireWebhookAuthWithSecrets(req, res, next, [webhookSecret, mpConfig.webhookSecret]);
}

async function createMercadoPagoPreference(params: {
  booking: StoredBookingRecord;
  trip: StoredTripRecord;
  payerEmail?: string;
  requestOrigin?: string;
}): Promise<{
  preferenceId: string;
  initPoint: string;
  sandboxInitPoint: string;
  checkoutUrl: string;
}> {
  const cfg = getMercadoPagoConfig();
  const resolvedAppUrl = cfg.appUrl || (params.requestOrigin || '').replace(/\/+$/, '');
  const payload: Record<string, unknown> = {
    items: [
      {
        id: params.booking.id,
        title: `Thumbi: ${params.trip.origin_title} → ${params.trip.destination_title}`,
        quantity: 1,
        currency_id: params.booking.currency,
        unit_price: Number(params.booking.total_price.toFixed(2)),
      },
    ],
    external_reference: params.booking.id,
    statement_descriptor: 'THUMBI',
    expires: true,
    expiration_date_to: params.booking.expires_at,
  };

  if (params.payerEmail) {
    payload.payer = { email: params.payerEmail };
  }

  if (resolvedAppUrl) {
    payload.back_urls = {
      success: `${resolvedAppUrl}/?mp_status=approved&booking_id=${encodeURIComponent(params.booking.id)}`,
      failure: `${resolvedAppUrl}/?mp_status=failure&booking_id=${encodeURIComponent(params.booking.id)}`,
      pending: `${resolvedAppUrl}/?mp_status=pending&booking_id=${encodeURIComponent(params.booking.id)}`,
    };
    if (resolvedAppUrl.toLowerCase().startsWith('https://')) {
      payload.auto_return = 'approved';
    }
  }

  if (cfg.apiPublicUrl && cfg.apiPublicUrl.toLowerCase().startsWith('https://')) {
    payload.notification_url = `${cfg.apiPublicUrl}/v1/payments/webhook`;
  }

  const response = await fetch(`${cfg.baseUrl}/checkout/preferences`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': `thumbi-pref-${params.booking.id}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error(`Mercado Pago preferences API devolvió HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    id?: string;
    init_point?: string;
    sandbox_init_point?: string;
  };
  const preferenceId = (data.id || '').trim();
  const initPoint = (data.init_point || '').trim();
  const sandboxInitPoint = (data.sandbox_init_point || '').trim();
  if (!preferenceId || (!initPoint && !sandboxInitPoint)) {
    throw new Error('Respuesta incompleta de Mercado Pago al crear preferencia');
  }

  const checkoutUrl = cfg.sandbox && sandboxInitPoint ? sandboxInitPoint : initPoint || sandboxInitPoint;
  return { preferenceId, initPoint, sandboxInitPoint, checkoutUrl };
}

async function verifyMercadoPagoPayment(paymentId: string): Promise<{
  paymentId: string;
  status: string;
  approved: boolean;
  externalReference: string;
  currencyId: string;
  transactionAmount: number;
}> {
  const cfg = getMercadoPagoConfig();
  const cleanId = paymentId.trim();
  const response = await fetch(`${cfg.baseUrl}/v1/payments/${encodeURIComponent(cleanId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(10000),
  });

  if (response.status === 404) {
    throw new Error('MP_PAYMENT_NOT_FOUND');
  }
  if (!response.ok) {
    throw new Error(`Mercado Pago payments API devolvió HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    id?: number | string;
    status?: string;
    external_reference?: string;
    currency_id?: string;
    transaction_amount?: number;
  };
  const status = (data.status || '').trim().toLowerCase();
  return {
    paymentId: data.id !== undefined ? String(data.id) : cleanId,
    status,
    approved: status === 'approved',
    externalReference: (data.external_reference || '').trim(),
    currencyId: (data.currency_id || '').trim().toUpperCase(),
    transactionAmount: Number(data.transaction_amount || 0),
  };
}

async function refundMercadoPagoPayment(
  paymentId: string,
  amountMajor: number,
  idempotencyKey: string
): Promise<{ refundId: string; status: string }> {
  const cfg = getMercadoPagoConfig();
  const response = await fetch(
    `${cfg.baseUrl}/v1/payments/${encodeURIComponent(paymentId)}/refunds`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({ amount: Number(amountMajor.toFixed(2)) }),
      signal: AbortSignal.timeout(10000),
    }
  );
  if (!response.ok) {
    throw new Error(`Mercado Pago refunds API devolvió HTTP ${response.status}`);
  }
  const data = (await response.json()) as { id?: number | string; status?: string };
  return {
    refundId: data.id !== undefined ? String(data.id) : `mp-ref-${Date.now()}`,
    status: (data.status || 'approved').trim().toLowerCase(),
  };
}

function isLiveMercadoPagoPaymentRef(ref?: string): boolean {
  if (!ref) return false;
  const clean = ref.trim();
  return (
    clean.length > 0 &&
    !clean.startsWith('mp-pref-') &&
    !clean.startsWith('pay-escrow-') &&
    !clean.startsWith('pi_mock_')
  );
}

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

function normalizeAndValidateDocType(raw?: string): 'DNI' | 'PASAPORTE' | 'CEDULA' | null {
  const clean = (raw || '').trim().toUpperCase();
  if (clean === 'DNI') return 'DNI';
  if (clean === 'PASAPORTE' || clean === 'PASSPORT') return 'PASAPORTE';
  if (clean === 'CEDULA' || clean === 'CÉDULA') return 'CEDULA';
  return null;
}

function normalizeAndValidatePlate(raw?: string): string | null {
  const cleaned = (raw || '').trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!/^[A-Z0-9]{6,8}$/.test(cleaned)) return null;
  if (!/[A-Z]/.test(cleaned) || !/[0-9]/.test(cleaned)) return null;
  return cleaned;
}

function detectDocumentExtension(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return '.jpg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return '.png';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp';
  }
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-') {
    return '.pdf';
  }
  return null;
}

function validateAndStorePreviewDocument(
  category: 'kyc' | 'vehicles',
  ownerId: string,
  docName: string,
  rawInput?: string
): { ref?: string; error?: string } {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { error: 'Documento requerido.' };
  }
  let base64Part = trimmed;
  let declaredMime = '';
  if (trimmed.toLowerCase().startsWith('data:')) {
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx === -1) {
      return { error: 'Data URL inválida.' };
    }
    const header = trimmed.slice(5, commaIdx).toLowerCase();
    if (!header.endsWith(';base64')) {
      return { error: 'El documento debe codificarse en base64.' };
    }
    declaredMime = header.slice(0, -';base64'.length);
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'].includes(declaredMime)) {
      return { error: 'Tipo de archivo no admitido (usa JPG, PNG, WEBP o PDF).' };
    }
    base64Part = trimmed.slice(commaIdx + 1).trim();
  }
  if (!base64Part || !/^[A-Za-z0-9+/=\r\n]+$/.test(base64Part)) {
    return { error: 'Contenido base64 inválido.' };
  }
  const decoded = Buffer.from(base64Part, 'base64');
  if (decoded.length === 0 || decoded.length > MAX_DOCUMENT_BYTES) {
    return { error: 'El archivo supera el tamaño máximo de 5 MB o está vacío.' };
  }
  const ext = detectDocumentExtension(decoded);
  if (!ext) {
    return { error: 'Formato de archivo no válido. Subí una imagen JPG/PNG/WEBP o PDF real.' };
  }
  const safeOwner = ownerId.replace(/[^a-zA-Z0-9_-]/g, '');
  const ref = `local://${category}/${safeOwner}/${docName}_${crypto.randomUUID()}${ext}`;
  return { ref };
}

function findVehicleById(vehicleId: string): { ownerId: string; index: number; vehicle: StoredVehicle } | null {
  for (const [ownerId, list] of vehiclesByUserId.entries()) {
    const idx = list.findIndex((v) => v.id === vehicleId);
    if (idx !== -1) {
      return { ownerId, index: idx, vehicle: list[idx] };
    }
  }
  return null;
}

function applyVehicleResolution(
  vehicleId: string,
  approved: boolean,
  reason: string,
  adminId?: string
): { vehicle?: StoredVehicle; statusCode?: number; code?: string; message?: string } {
  const found = findVehicleById(vehicleId);
  if (!found) {
    return { statusCode: 404, code: 'VEHICLE_NOT_FOUND', message: 'Vehículo no encontrado.' };
  }
  const user = usersById.get(found.ownerId);
  if (!user) {
    return { statusCode: 404, code: 'USER_NOT_FOUND', message: 'Propietario del vehículo no encontrado.' };
  }

  const list = vehiclesByUserId.get(found.ownerId) || [];
  const nowIso = new Date().toISOString();
  const target = { ...found.vehicle };

  if (approved) {
    const hasOtherActiveApproved = list.some(
      (v) => v.id !== target.id && v.status === 'APPROVED' && v.is_active
    );
    target.status = 'APPROVED';
    target.rejection_reason = '';
    target.reviewed_by = adminId;
    target.verified_at = nowIso;
    target.updated_at = nowIso;
    if (!hasOtherActiveApproved) {
      target.is_active = true;
    }
    list[found.index] = target;
    vehiclesByUserId.set(found.ownerId, list);
    if (user.role !== 'ADMIN') {
      user.role = 'DRIVER';
    }
    user.is_driver_active = true;
  } else {
    target.status = 'REJECTED';
    target.is_active = false;
    target.rejection_reason = reason.trim() || 'Documentación vehicular rechazada en revisión.';
    target.reviewed_by = adminId;
    target.updated_at = nowIso;
    list[found.index] = target;
    vehiclesByUserId.set(found.ownerId, list);

    const hasOtherApproved = list.some((v) => v.id !== target.id && v.status === 'APPROVED');
    if (!hasOtherApproved && user.role !== 'ADMIN') {
      user.role = 'PASSENGER';
      user.is_driver_active = false;
    }
  }

  createUserNotification(
    user.id,
    approved ? 'VEHICLE_APPROVED' : 'VEHICLE_REJECTED',
    approved ? 'Vehículo aprobado' : 'Vehículo observado',
    approved
      ? `Tu vehículo ${target.brand} ${target.model} (${target.plate_number}) fue aprobado y ya podés publicar viajes.`
      : `Tu vehículo ${target.brand} ${target.model} fue rechazado: ${target.rejection_reason}`,
    { vehicle_id: target.id }
  );

  return { vehicle: target };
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

function projectPointOntoPolyline(
  lat: number,
  lon: number,
  waypoints: Array<{ lat: number; lon: number }>
): { minDistanceMeters: number; routeFraction: number } {
  if (waypoints.length === 0) {
    return { minDistanceMeters: Infinity, routeFraction: 0 };
  }
  if (waypoints.length === 1) {
    return {
      minDistanceMeters: haversineMeters(lat, lon, waypoints[0].lat, waypoints[0].lon),
      routeFraction: 0,
    };
  }

  const refLatRad = (waypoints[0].lat * Math.PI) / 180;
  const metersPerDegLat = 111132.92;
  const metersPerDegLon = 111412.84 * Math.cos(refLatRad);

  const toXY = (ptLat: number, ptLon: number) => ({
    x: (ptLon - waypoints[0].lon) * metersPerDegLon,
    y: (ptLat - waypoints[0].lat) * metersPerDegLat,
  });

  const p = toXY(lat, lon);
  const projectedPts = waypoints.map((w) => toXY(w.lat, w.lon));

  let totalLen = 0;
  const segLens: number[] = [];
  for (let i = 0; i < projectedPts.length - 1; i++) {
    const segLen = Math.hypot(
      projectedPts[i + 1].x - projectedPts[i].x,
      projectedPts[i + 1].y - projectedPts[i].y
    );
    segLens.push(segLen);
    totalLen += segLen;
  }

  let minDistanceMeters = Infinity;
  let bestAlong = 0;
  let cumLen = 0;

  for (let i = 0; i < projectedPts.length - 1; i++) {
    const a = projectedPts[i];
    const b = projectedPts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
    }
    const projX = a.x + t * dx;
    const projY = a.y + t * dy;
    const dist = Math.hypot(p.x - projX, p.y - projY);
    if (dist < minDistanceMeters) {
      minDistanceMeters = dist;
      bestAlong = cumLen + t * segLens[i];
    }
    cumLen += segLens[i];
  }

  return {
    minDistanceMeters,
    routeFraction: totalLen > 0 ? bestAlong / totalLen : 0,
  };
}

function calculatePolylineCapPriceArs(
  waypoints: Array<{ lat: number; lon: number }>,
  seatsOffered: number
): { distanceKm: number; capPricePerSeat: number } {
  let straightMeters = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    straightMeters += haversineMeters(
      waypoints[i].lat,
      waypoints[i].lon,
      waypoints[i + 1].lat,
      waypoints[i + 1].lon
    );
  }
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

function formatLocalDateKey(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return isoTimestamp.slice(0, 10);
  }
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

seedInitialData();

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
  router.post('/auth/register', (req, res) => {
    const body = (req.body || {}) as {
      email?: string;
      password?: string;
      first_name?: string;
      last_name?: string;
      phone?: string;
      role?: UserRole;
    };

    const email = normalizeEmailInput(body.email);
    if (!isValidEmailFormat(email)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: 'Ingresa un correo electrónico válido.' });
      return;
    }

    const firstName = body.first_name?.trim() || '';
    const lastName = body.last_name?.trim() || '';
    if (!firstName || !lastName) {
      res.status(400).json({ code: 'INVALID_INPUT', message: 'Nombre y apellido son obligatorios.' });
      return;
    }

    const pwError = validatePasswordStrength(body.password || '');
    if (pwError) {
      res.status(400).json({ code: 'WEAK_PASSWORD', message: pwError });
      return;
    }

    const requestedRole: UserRole = body.role || 'PASSENGER';
    if (requestedRole !== 'PASSENGER' && requestedRole !== 'DRIVER') {
      res.status(403).json({ code: 'FORBIDDEN', message: 'El registro público solo admite PASSENGER o DRIVER.' });
      return;
    }

    if (usersByEmail.has(email)) {
      res.status(409).json({ code: 'USER_ALREADY_EXISTS', message: 'Ya existe una cuenta registrada con ese correo.' });
      return;
    }

    const user: StoredUser = {
      id: crypto.randomUUID(),
      email,
      email_verified: false,
      first_name: firstName,
      last_name: lastName,
      phone: body.phone?.trim() || '',
      provider: 'EMAIL',
      password_hash: hashPasswordScrypt(body.password!),
      role: requestedRole,
      kyc_status: 'NOT_STARTED',
      is_driver_active: requestedRole === 'DRIVER',
      rating_avg: 0,
      rating_count: 0,
    };

    usersById.set(user.id, user);
    usersByEmail.set(email, user);

    const verifyToken = issueActionToken(user.id, 'EMAIL_VERIFICATION', EMAIL_VERIFY_TTL_MS);
    logPreviewTransactionalEmail('verify', email, verifyToken);

    const accessToken = issueUserSession(user);
    res.status(201).json({
      message: 'registro exitoso',
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: TOKEN_TTL_SECONDS,
      is_new_user: true,
      verification_email_sent: true,
      user: toPublicUser(user),
    });
  });

  router.post('/auth/login', (req, res) => {
    const body = (req.body || {}) as {
      email?: string;
      password?: string;
    };

    const email = normalizeEmailInput(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!isValidEmailFormat(email) || !password) {
      crypto.scryptSync(password || 'dummy', DUMMY_SCRYPT_SALT, 64);
      res.status(401).json({ code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos.' });
      return;
    }

    const user = usersByEmail.get(email);
    if (!user || !verifyPasswordScrypt(user.password_hash, password)) {
      res.status(401).json({ code: 'INVALID_CREDENTIALS', message: 'Correo o contraseña incorrectos.' });
      return;
    }

    const accessToken = issueUserSession(user);
    res.json({
      message: 'autenticación exitosa',
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: TOKEN_TTL_SECONDS,
      is_new_user: false,
      user: toPublicUser(user),
    });
  });

  router.post('/auth/verify-email', (req, res) => {
    const body = (req.body || {}) as { token?: string };
    const result = consumeActionToken('EMAIL_VERIFICATION', body.token || '');
    if (result.error || !result.record) {
      res.status(result.error?.status || 400).json({
        code: result.error?.code || 'INVALID_ACTION_TOKEN',
        message: result.error?.message || 'El enlace es inválido.',
      });
      return;
    }

    const user = usersById.get(result.record.user_id);
    if (!user) {
      res.status(404).json({ code: 'USER_NOT_FOUND', message: 'Usuario no encontrado.' });
      return;
    }

    user.email_verified = true;
    res.json({
      message: 'correo electrónico verificado exitosamente',
      user: toPublicUser(user),
    });
  });

  router.post('/auth/resend-verification', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    if (user.email_verified) {
      res.json({
        message: 'tu correo electrónico ya está verificado',
        verification_email_sent: false,
      });
      return;
    }

    const verifyToken = issueActionToken(user.id, 'EMAIL_VERIFICATION', EMAIL_VERIFY_TTL_MS);
    logPreviewTransactionalEmail('verify', user.email, verifyToken);
    res.json({
      message: 'enlace de verificación reenviado exitosamente',
      verification_email_sent: true,
    });
  });

  router.post('/auth/forgot-password', (req, res) => {
    const body = (req.body || {}) as { email?: string };
    const email = normalizeEmailInput(body.email);
    if (!isValidEmailFormat(email)) {
      res.status(400).json({ code: 'INVALID_INPUT', message: 'Ingresa un correo electrónico válido.' });
      return;
    }

    const user = usersByEmail.get(email);
    if (user) {
      const resetToken = issueActionToken(user.id, 'PASSWORD_RESET', PASSWORD_RESET_TTL_MS);
      logPreviewTransactionalEmail('reset', user.email, resetToken);
    }

    res.json({
      message: 'si el correo existe en nuestra plataforma, enviamos instrucciones para restablecer tu contraseña',
    });
  });

  router.post('/auth/reset-password', (req, res) => {
    const body = (req.body || {}) as { token?: string; new_password?: string };
    const pwError = validatePasswordStrength(body.new_password || '');
    if (pwError) {
      res.status(400).json({ code: 'WEAK_PASSWORD', message: pwError });
      return;
    }

    const result = consumeActionToken('PASSWORD_RESET', body.token || '');
    if (result.error || !result.record) {
      res.status(result.error?.status || 400).json({
        code: result.error?.code || 'INVALID_ACTION_TOKEN',
        message: result.error?.message || 'El enlace es inválido.',
      });
      return;
    }

    const user = usersById.get(result.record.user_id);
    if (!user) {
      res.status(404).json({ code: 'USER_NOT_FOUND', message: 'Usuario no encontrado.' });
      return;
    }

    user.password_hash = hashPasswordScrypt(body.new_password!);
    revokeAllUserSessions(user.id);
    res.json({ message: 'contraseña restablecida exitosamente' });
  });

  router.post('/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as { current_password?: string; new_password?: string };

    if (user.password_hash) {
      if (!body.current_password || !verifyPasswordScrypt(user.password_hash, body.current_password)) {
        res.status(400).json({ code: 'INVALID_CURRENT_PASSWORD', message: 'La contraseña actual es incorrecta.' });
        return;
      }
      if (body.current_password === body.new_password) {
        res.status(400).json({ code: 'SAME_PASSWORD', message: 'La nueva contraseña debe ser diferente a la actual.' });
        return;
      }
    }

    const pwError = validatePasswordStrength(body.new_password || '');
    if (pwError) {
      res.status(400).json({ code: 'WEAK_PASSWORD', message: pwError });
      return;
    }

    user.password_hash = hashPasswordScrypt(body.new_password!);
    res.json({ message: 'contraseña actualizada exitosamente' });
  });

  router.post('/auth/social-login', (req, res) => {
    const body = (req.body || {}) as {
      provider?: string;
      id_token?: string;
      email?: string;
      email_verified?: boolean;
      first_name?: string;
      last_name?: string;
      phone?: string;
      role?: UserRole;
    };

    const provider = (body.provider || '').trim().toUpperCase();
    if (provider !== 'GOOGLE' && provider !== 'APPLE') {
      res.status(400).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Solo se admite autenticación social con GOOGLE o APPLE.' });
      return;
    }

    const rawToken = typeof body.id_token === 'string' ? body.id_token.trim() : '';
    if (!rawToken) {
      res.status(400).json({ code: 'INVALID_INPUT', message: 'El token de identidad social es obligatorio.' });
      return;
    }

    // Seguridad estricta: tokens mock bloqueados fuera de desarrollo/preview
    if (process.env.NODE_ENV === 'production' && rawToken.startsWith('mock-')) {
      res.status(401).json({ code: 'INVALID_CREDENTIALS', message: 'Tokens de prueba no permitidos en producción.' });
      return;
    }

    const claimEmailVerified = body.email_verified !== false;
    const rawEmail = normalizeEmailInput(body.email);
    const email =
      rawEmail ||
      (rawToken.includes('@')
        ? rawToken.toLowerCase()
        : `usuario-${crypto.randomBytes(3).toString('hex')}@thumbi.app`);
    const providerUserId = `${provider.toLowerCase()}-${crypto.createHash('sha256').update(rawToken).digest('hex').slice(0, 16)}`;
    const identityKey = `${provider}:${providerUserId}`;

    let user: StoredUser | undefined;
    let isNewUser = false;

    const existingIdentity = identitiesByKey.get(identityKey);
    if (existingIdentity) {
      user = usersById.get(existingIdentity.user_id);
    }

    if (!user) {
      const existingByEmail = usersByEmail.get(email);
      if (existingByEmail) {
        if (!claimEmailVerified) {
          res.status(403).json({
            code: 'UNVERIFIED_EMAIL',
            message: 'El proveedor social no verificó el correo electrónico; vinculación bloqueada por seguridad.',
          });
          return;
        }
        user = existingByEmail;
        user.email_verified = true;
      } else {
        if (!claimEmailVerified) {
          res.status(403).json({
            code: 'UNVERIFIED_EMAIL',
            message: 'No se permite registrar una cuenta social sin correo verificado.',
          });
          return;
        }
        isNewUser = true;
        const emailPrefix = email.split('@')[0] || 'Usuario';
        const derivedFirst =
          body.first_name?.trim() ||
          emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1);
        const derivedLast = body.last_name?.trim() || '';

        const initialRole: UserRole =
          body.role === 'DRIVER' ? 'DRIVER' : 'PASSENGER';

        user = {
          id: crypto.randomUUID(),
          email,
          email_verified: true,
          first_name: derivedFirst,
          last_name: derivedLast,
          phone: body.phone?.trim() || '',
          provider,
          role: initialRole,
          kyc_status: 'NOT_STARTED',
          is_driver_active: initialRole === 'DRIVER',
          rating_avg: 0,
          rating_count: 0,
        };
        usersById.set(user.id, user);
        usersByEmail.set(email, user);
      }

      identitiesByKey.set(identityKey, {
        id: crypto.randomUUID(),
        user_id: user.id,
        provider,
        provider_user_id: providerUserId,
        email,
        email_verified: true,
        created_at: new Date().toISOString(),
      });
    }

    const accessToken = issueUserSession(user);
    res.status(isNewUser ? 201 : 200).json({
      message: 'autenticación exitosa',
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: TOKEN_TTL_SECONDS,
      is_new_user: isNewUser,
      user: toPublicUser(user),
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

    if (claims.jti) {
      revokedJtis.add(claims.jti);
    }

    const user = getOrHydrateUserFromClaims(claims);
    const nextToken = issueUserSession(user);

    res.json({
      message: 'sesión extendida exitosamente',
      access_token: nextToken,
      token_type: 'Bearer',
      expires_in: TOKEN_TTL_SECONDS,
      user: toPublicUser(user),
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
      user: toPublicUser(user),
      capabilities: {
        can_book_rides: true,
        can_publish_rides: user.role === 'DRIVER' && user.kyc_status === 'APPROVED',
      },
    });
  });

  // ==========================================
  // KYC ENDPOINTS ($0 MANUAL PILOT REVIEW)
  // ==========================================
  router.post('/kyc/verify', requireAuth, (_req, res) => {
    res.status(410).json({
      code: 'ENDPOINT_DEPRECATED',
      message: 'La auto-aprobación fue deshabilitada. Envía tu documentación mediante POST /v1/kyc/submit.',
    });
  });

  router.get('/kyc/status', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const sub = kycSubmissionsByUserId.get(user.id);
    if (!sub) {
      res.json({
        status: user.kyc_status || 'NOT_STARTED',
        can_retry: user.kyc_status !== 'APPROVED' && user.kyc_status !== 'PENDING_MANUAL_REVIEW',
      });
      return;
    }
    res.json({
      kyc_id: sub.id,
      document_type: sub.document_type,
      document_number: sub.document_number,
      status: sub.status,
      rejection_reason: sub.rejection_reason || '',
      reviewed_at: sub.reviewed_at || null,
      updated_at: sub.updated_at,
      can_retry: sub.status === 'REJECTED' || sub.status === 'NOT_STARTED',
    });
  });

  router.post('/kyc/submit', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;

    if (!user.email_verified) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Debes verificar tu correo electrónico antes de iniciar la verificación de identidad.',
      });
      return;
    }

    if (user.kyc_status === 'APPROVED') {
      res.status(409).json({
        code: 'KYC_ALREADY_APPROVED',
        message: 'La identidad del usuario ya ha sido verificada y aprobada previamente.',
        status: 'APPROVED',
      });
      return;
    }

    if (user.kyc_status === 'PENDING_MANUAL_REVIEW' || user.kyc_status === 'PENDING_VERIFICATION') {
      res.status(423).json({
        code: 'PENDING_MANUAL_REVIEW',
        message: 'Tu trámite ya se encuentra en revisión manual. Te notificaremos cuando finalice.',
        status: user.kyc_status,
      });
      return;
    }

    const body = (req.body || {}) as {
      document_type?: string;
      document_number?: string;
      front_image_base64?: string;
      back_image_base64?: string;
      selfie_3d_base64?: string;
    };

    const docType = normalizeAndValidateDocType(body.document_type);
    const docNumber = (body.document_number || '').trim();
    if (!docType || docNumber.length < 5) {
      res.status(400).json({
        code: 'BAD_REQUEST',
        message: 'Indicá un tipo de documento válido (DNI, PASAPORTE o CEDULA) y número válido.',
      });
      return;
    }

    const frontStored = validateAndStorePreviewDocument('kyc', user.id, 'front', body.front_image_base64);
    if (!frontStored.ref) {
      res.status(400).json({ code: 'INVALID_DOCUMENT', message: `Frente del documento inválido: ${frontStored.error}` });
      return;
    }
    const backStored = validateAndStorePreviewDocument('kyc', user.id, 'back', body.back_image_base64);
    if (!backStored.ref) {
      res.status(400).json({ code: 'INVALID_DOCUMENT', message: `Dorso del documento inválido: ${backStored.error}` });
      return;
    }
    const selfieStored = validateAndStorePreviewDocument('kyc', user.id, 'selfie', body.selfie_3d_base64);
    if (!selfieStored.ref) {
      res.status(400).json({ code: 'INVALID_DOCUMENT', message: `Selfie inválida: ${selfieStored.error}` });
      return;
    }

    const nowIso = new Date().toISOString();
    const existing = kycSubmissionsByUserId.get(user.id);
    const submission: StoredKYCSubmission = {
      id: existing?.id || crypto.randomUUID(),
      user_id: user.id,
      document_type: docType,
      document_number: docNumber,
      front_image_ref: frontStored.ref,
      back_image_ref: backStored.ref,
      selfie_3d_ref: selfieStored.ref,
      status: 'PENDING_MANUAL_REVIEW',
      rejection_reason: '',
      reviewed_by: undefined,
      reviewed_at: undefined,
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso,
    };

    kycSubmissionsByUserId.set(user.id, submission);
    kycSubmissionsById.set(submission.id, submission);
    user.kyc_status = 'PENDING_MANUAL_REVIEW';

    res.status(201).json({
      message: 'Documentación enviada a revisión manual. Te notificaremos cuando finalice la validación.',
      status: submission.status,
      kyc_id: submission.id,
      document_type: submission.document_type,
      document_number: submission.document_number,
      updated_at: submission.updated_at,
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
      res.json({ has_vehicle: false, status: 'NONE', vehicles: [] });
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

    if (user.kyc_status !== 'APPROVED') {
      res.status(403).json({
        code: 'DRIVER_KYC_REQUIRED',
        message: 'Debes completar y aprobar tu verificación de identidad (KYC) antes de registrar un vehículo.',
      });
      return;
    }

    const body = (req.body || {}) as {
      brand?: string;
      model?: string;
      year?: number;
      plate_number?: string;
      color?: string;
      seat_capacity?: number;
      driver_license_base64?: string;
      vehicle_cedula_base64?: string;
      insurance_base64?: string;
    };

    const brand = body.brand?.trim() || '';
    const model = body.model?.trim() || '';
    const color = body.color?.trim() || '';
    const year = Number(body.year);
    const seatCapacity = Number(body.seat_capacity);
    const maxYear = new Date().getUTCFullYear() + 1;

    if (
      !brand ||
      !model ||
      !color ||
      !Number.isFinite(year) ||
      year < 1990 ||
      year > maxYear ||
      !Number.isFinite(seatCapacity) ||
      seatCapacity < 1 ||
      seatCapacity > 8
    ) {
      res.status(400).json({
        code: 'INVALID_VEHICLE_DATA',
        message: 'Completa marca, modelo, color, año válido y cantidad de asientos (1 a 8).',
      });
      return;
    }

    const normalizedPlate = normalizeAndValidatePlate(body.plate_number);
    if (!normalizedPlate) {
      res.status(400).json({
        code: 'INVALID_VEHICLE_DATA',
        message: 'Formato de patente inválido (ej. AA123CD o ABC123).',
      });
      return;
    }

    // Evitar duplicados de patente en otros vehículos activos/pendientes
    for (const list of vehiclesByUserId.values()) {
      const dup = list.find(
        (v) => normalizeAndValidatePlate(v.plate_number) === normalizedPlate
      );
      if (dup) {
        if (dup.status === 'APPROVED') {
          res.status(409).json({
            code: 'VEHICLE_ALREADY_VERIFIED',
            message: 'Esta patente ya se encuentra registrada y verificada en la plataforma.',
          });
          return;
        }
        if (dup.status === 'PENDING_VERIFICATION' || dup.user_id !== user.id) {
          res.status(409).json({
            code: 'VEHICLE_ALREADY_EXISTS',
            message: 'Ya existe un trámite activo para esta patente.',
          });
          return;
        }
      }
    }

    const licenseStored = validateAndStorePreviewDocument('vehicles', user.id, 'license', body.driver_license_base64);
    if (!licenseStored.ref) {
      res.status(400).json({ code: 'INVALID_DOCUMENT', message: `Licencia de conducir inválida: ${licenseStored.error}` });
      return;
    }
    const cedulaStored = validateAndStorePreviewDocument('vehicles', user.id, 'cedula', body.vehicle_cedula_base64);
    if (!cedulaStored.ref) {
      res.status(400).json({ code: 'INVALID_DOCUMENT', message: `Cédula del vehículo inválida: ${cedulaStored.error}` });
      return;
    }
    const insuranceStored = validateAndStorePreviewDocument('vehicles', user.id, 'insurance', body.insurance_base64);
    if (!insuranceStored.ref) {
      res.status(400).json({ code: 'INVALID_DOCUMENT', message: `Comprobante de seguro inválido: ${insuranceStored.error}` });
      return;
    }

    const nowIso = new Date().toISOString();
    const existing = vehiclesByUserId.get(user.id) || [];

    const vehicle: StoredVehicle = {
      id: crypto.randomUUID(),
      user_id: user.id,
      brand,
      model,
      year,
      plate_number: normalizedPlate,
      color,
      seat_capacity: seatCapacity,
      driver_license_url: licenseStored.ref,
      vehicle_cedula_url: cedulaStored.ref,
      insurance_policy_url: insuranceStored.ref,
      is_active: false,
      status: 'PENDING_VERIFICATION',
      created_at: nowIso,
      updated_at: nowIso,
    };

    vehiclesByUserId.set(user.id, [vehicle, ...existing]);

    res.status(201).json({
      message: 'Solicitud de alta de vehículo registrada. La documentación ingresó a revisión.',
      status: vehicle.status,
      vehicle,
      vehicles: vehiclesByUserId.get(user.id) || [vehicle],
    });
  });

  router.post('/vehicles/:id/active', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const found = findVehicleById(req.params.id);
    if (!found) {
      res.status(404).json({ code: 'VEHICLE_NOT_FOUND', message: 'Vehículo no encontrado.' });
      return;
    }
    if (found.ownerId !== user.id) {
      res.status(403).json({ code: 'FORBIDDEN', message: 'No tienes permiso sobre este vehículo.' });
      return;
    }
    if (found.vehicle.status !== 'APPROVED') {
      res.status(400).json({
        code: 'VEHICLE_NOT_APPROVED',
        message: 'Solo podés activar un vehículo que haya sido aprobado.',
      });
      return;
    }
    const existing = vehiclesByUserId.get(user.id) || [];
    const nowIso = new Date().toISOString();
    const updated = existing.map((v) => ({
      ...v,
      is_active: v.id === req.params.id,
      updated_at: nowIso,
    }));
    vehiclesByUserId.set(user.id, updated);
    const activeVehicle = updated.find((v) => v.is_active) || null;
    res.json({ message: 'Vehículo activo actualizado.', vehicle: activeVehicle, vehicles: updated });
  });

  router.post('/vehicles/:id/resolution', requireWebhookAuth, (req, res) => {
    const body = (req.body || {}) as { approved?: boolean; reason?: string };
    const approved = Boolean(body.approved);
    const reason = body.reason || '';
    const result = applyVehicleResolution(req.params.id, approved, reason);
    if (result.statusCode) {
      res.status(result.statusCode).json({ code: result.code, message: result.message });
      return;
    }
    res.json({
      message: 'Resolución vehicular procesada y usuario notificado.',
      status: result.vehicle!.status,
      vehicle: result.vehicle,
    });
  });

  // ==========================================
  // ADMIN MANUAL REVIEW ENDPOINTS ($0 PILOT)
  // ==========================================
  router.get('/admin/kyc/pending', requireAuth, requireAdmin, (_req, res) => {
    const items = Array.from(kycSubmissionsById.values())
      .filter((k) => k.status === 'PENDING_MANUAL_REVIEW' || k.status === 'PENDING_VERIFICATION')
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    res.json({ items, count: items.length });
  });

  router.post('/admin/kyc/:id/resolve', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const admin = req.authUser!;
    const sub = kycSubmissionsById.get(req.params.id);
    if (!sub) {
      res.status(404).json({ code: 'KYC_NOT_FOUND', message: 'Verificación KYC no encontrada.' });
      return;
    }
    const targetUser = usersById.get(sub.user_id);
    if (!targetUser) {
      res.status(404).json({ code: 'USER_NOT_FOUND', message: 'Usuario asociado no encontrado.' });
      return;
    }

    const body = (req.body || {}) as { approved?: boolean; reason?: string };
    const approved = Boolean(body.approved);
    const nowIso = new Date().toISOString();

    if (approved) {
      sub.status = 'APPROVED';
      sub.rejection_reason = '';
      targetUser.kyc_status = 'APPROVED';
    } else {
      sub.status = 'REJECTED';
      sub.rejection_reason = body.reason?.trim() || 'Documentación rechazada en revisión manual.';
      targetUser.kyc_status = 'REJECTED';
    }
    sub.reviewed_by = admin.id;
    sub.reviewed_at = nowIso;
    sub.updated_at = nowIso;

    createUserNotification(
      targetUser.id,
      approved ? 'KYC_APPROVED' : 'KYC_REJECTED',
      approved ? 'Identidad verificada' : 'Verificación de identidad rechazada',
      approved
        ? 'Tu documentación KYC fue aprobada. Ya podés registrar un vehículo o viajar con verificación completa.'
        : `Tu verificación KYC fue rechazada: ${sub.rejection_reason}`,
      { kyc_id: sub.id }
    );

    res.json({
      message: 'Resolución KYC registrada y usuario notificado.',
      status: sub.status,
      kyc: sub,
    });
  });

  router.get('/admin/vehicles/pending', requireAuth, requireAdmin, (_req, res) => {
    const items: StoredVehicle[] = [];
    for (const list of vehiclesByUserId.values()) {
      for (const v of list) {
        if (v.status === 'PENDING_VERIFICATION') {
          items.push(v);
        }
      }
    }
    items.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
    res.json({ items, count: items.length });
  });

  router.post('/admin/vehicles/:id/resolve', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const admin = req.authUser!;
    const body = (req.body || {}) as { approved?: boolean; reason?: string };
    const result = applyVehicleResolution(req.params.id, Boolean(body.approved), body.reason || '', admin.id);
    if (result.statusCode) {
      res.status(result.statusCode).json({ code: result.code, message: result.message });
      return;
    }
    res.json({
      message: 'Resolución vehicular registrada y usuario notificado.',
      status: result.vehicle!.status,
      vehicle: result.vehicle,
    });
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
      last_four?: string;
      brand?: string;
      card_number?: string;
      holder?: string;
      expiry?: string;
    };
    const explicitLastFour = (body.last_four || '').replace(/\D/g, '').slice(-4);
    const cleanNum = (body.card_number || '').replace(/\D/g, '');
    const lastFour = explicitLastFour.length === 4 ? explicitLastFour : cleanNum.slice(-4);
    if (lastFour.length < 4) {
      res.status(400).json({
        code: 'INVALID_REQUEST_PAYLOAD',
        message: 'Los últimos 4 dígitos de la tarjeta son obligatorios.',
      });
      return;
    }
    const existing = savedCardsByUserId.get(user.id) || [];
    const normalizedBrand = (body.brand || '').trim().toUpperCase();
    const isMaster = normalizedBrand === 'MASTERCARD' || cleanNum.startsWith('5');
    const brand = normalizedBrand || (isMaster ? 'MASTERCARD' : 'VISA');
    const type = `${brand === 'MASTERCARD' ? 'Mastercard' : brand === 'AMEX' ? 'American Express' : 'Visa'} Crédito`;
    const card: StoredSavedCard = {
      id: `card-${crypto.randomBytes(4).toString('hex')}`,
      user_id: user.id,
      brand,
      type,
      last_four: lastFour,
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
    const unitPriceArs = trip ? trip.price_per_seat : 3500;
    const unitPriceCents = Math.round(unitPriceArs * 100);
    const baseCents = unitPriceCents * seatsRequested;
    const feeBps = Math.max(0, activePricingState.passenger_service_fee_bps);
    const pctFeeCents = Math.floor((baseCents * feeBps + 5000) / 10000);
    const fixedFeeCents = Math.max(0, activePricingState.passenger_fixed_fee_cents);
    const platformFeeCents = pctFeeCents + fixedFeeCents;
    const totalCents = baseCents + platformFeeCents;
    const currency = trip?.currency || activePricingState.currency || 'ARS';

    res.json({
      trip_id: tripId || 'trip-ba-mdp-1',
      seats_requested: seatsRequested,
      currency,
      unit_price: { amount: unitPriceCents, currency },
      base_amount: { amount: baseCents, currency },
      platform_fee: { amount: platformFeeCents, currency },
      total_price: { amount: totalCents, currency },
      driver_payout: { amount: baseCents, currency },
      service_fee_bps: feeBps,
      service_fee_percent: feeBps / 100,
      fixed_fee: { amount: fixedFeeCents, currency },
    });
  });

  // ==========================================
  // TRIPS ENDPOINTS
  // ==========================================
  router.get('/trips/search', requireAuth, (req: AuthenticatedRequest, res) => {
    const origLat = Number(req.query.orig_lat);
    const origLon = Number(req.query.orig_lon);
    const destLat = Number(req.query.dest_lat);
    const destLon = Number(req.query.dest_lon);
    const seats = Math.max(1, Number(req.query.seats || 1) || 1);
    const radiusMeters = Math.max(5000, Number(req.query.radius_meters || 25000) || 25000);
    const dateFilter = typeof req.query.date === 'string' ? req.query.date.trim() : '';

    let activeTrips = Array.from(tripsById.values()).filter(
      (t) => t.status === 'PUBLISHED' && t.available_seats >= seats
    );

    if (dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter)) {
      activeTrips = activeTrips.filter(
        (t) =>
          t.departure_time.startsWith(dateFilter) ||
          formatLocalDateKey(t.departure_time) === dateFilter
      );
    }

    const hasCoords =
      Number.isFinite(origLat) &&
      Number.isFinite(origLon) &&
      Number.isFinite(destLat) &&
      Number.isFinite(destLon);

    type MatchedResult = {
      trip: StoredTripRecord;
      pickupWalkM: number;
      dropoffWalkM: number;
    };

    let matched: MatchedResult[];
    if (hasCoords) {
      matched = [];
      for (const t of activeTrips) {
        const waypoints: Array<{ lat: number; lon: number }> = [
          { lat: t.origin_lat, lon: t.origin_lon },
          ...(t.stops || [])
            .slice()
            .sort((a, b) => a.stop_order - b.stop_order)
            .map((s) => ({ lat: s.lat, lon: s.lon })),
          { lat: t.destination_lat, lon: t.destination_lon },
        ];
        const origProj = projectPointOntoPolyline(origLat, origLon, waypoints);
        const destProj = projectPointOntoPolyline(destLat, destLon, waypoints);
        if (
          origProj.minDistanceMeters <= radiusMeters &&
          destProj.minDistanceMeters <= radiusMeters &&
          origProj.routeFraction < destProj.routeFraction
        ) {
          matched.push({
            trip: t,
            pickupWalkM: Math.round(origProj.minDistanceMeters),
            dropoffWalkM: Math.round(destProj.minDistanceMeters),
          });
        }
      }
      matched.sort((a, b) => {
        const scoreA = a.pickupWalkM + a.dropoffWalkM;
        const scoreB = b.pickupWalkM + b.dropoffWalkM;
        if (scoreA !== scoreB) return scoreA - scoreB;
        return new Date(a.trip.departure_time).getTime() - new Date(b.trip.departure_time).getTime();
      });
    } else {
      matched = activeTrips
        .slice()
        .sort((a, b) => new Date(a.departure_time).getTime() - new Date(b.departure_time).getTime())
        .map((trip) => ({ trip, pickupWalkM: 0, dropoffWalkM: 0 }));
    }

    // Spec 01 privacy masking: pre-booking search only exposes first name and vehicle make/model/color
    const results = matched.map(({ trip: t, pickupWalkM, dropoffWalkM }) => ({
      id: t.id,
      driver_id: t.driver_id,
      driver_first_name: t.driver_first_name,
      driver_name: t.driver_first_name,
      driver_rating: t.driver_rating,
      driver_reviews_count: t.driver_reviews_count,
      driver_verified: t.driver_verified,
      car_model: `${t.car_model} ${t.car_color}`.trim(),
      car_color: t.car_color,
      vehicle_brand: t.car_model.split(' ')[0] || t.car_model,
      vehicle_model: t.car_model,
      duration_minutes: t.duration_minutes,
      total_distance_km: t.total_distance_km,
      origin: t.origin_title,
      origin_title: t.origin_title,
      destination: t.destination_title,
      destination_title: t.destination_title,
      price_per_seat: t.price_per_seat,
      cap_price_per_seat: t.cap_price_per_seat,
      pickup_walk_distance_m: pickupWalkM,
      dropoff_walk_distance_m: dropoffWalkM,
      available_seats: t.available_seats,
      seats_offered: t.seats_offered,
      departure_time: t.departure_time,
      stops: t.stops || [],
      status: t.status,
    }));

    res.json({
      results,
      count: results.length,
    });
  });

  // Ruta del conductor para listar sus viajes propios (registrada ANTES de /trips/:id)
  router.get('/trips/my-trips', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const rawLimit = Number(req.query.limit || 20);
    const rawOffset = Number(req.query.offset || 0);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 20;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

    const allOwned = Array.from(tripsById.values())
      .filter((t) => t.driver_id === user.id)
      .sort((a, b) => new Date(b.departure_time).getTime() - new Date(a.departure_time).getTime());

    const paged = allOwned.slice(offset, offset + limit).map((t) => ({
      id: t.id,
      driver_id: t.driver_id,
      vehicle_id: t.vehicle_id,
      origin_title: t.origin_title,
      destination_title: t.destination_title,
      departure_time: t.departure_time,
      total_distance_km: t.total_distance_km,
      total_duration_minutes: t.duration_minutes,
      total_seats_offered: t.seats_offered,
      seats_offered: t.seats_offered,
      available_seats: t.available_seats,
      currency: t.currency,
      price_per_seat: t.price_per_seat,
      cap_price_per_seat: t.cap_price_per_seat,
      car_model: t.car_model,
      car_color: t.car_color,
      car_plate: t.car_plate,
      stops: t.stops || [],
      status: t.status,
    }));

    res.json({
      trips: paged,
      count: paged.length,
    });
  });

  router.get('/trips/:id', requireAuth, (req: AuthenticatedRequest, res) => {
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
        total_distance_km: trip.total_distance_km,
        total_duration_minutes: trip.duration_minutes,
        total_seats_offered: trip.seats_offered,
        available_seats: trip.available_seats,
        price_per_seat: trip.price_per_seat,
        cap_price_per_seat: trip.cap_price_per_seat,
        stops: trip.stops || [],
        status: trip.status,
      },
      driver: {
        id: trip.driver_id,
        first_name: trip.driver_first_name,
        rating_avg: trip.driver_rating,
        rating_count: trip.driver_reviews_count,
        is_verified: trip.driver_verified,
      },
      vehicle: {
        id: trip.vehicle_id,
        brand: trip.car_model.split(' ')[0] || trip.car_model,
        model: trip.car_model,
        color: trip.car_color,
        seat_capacity: trip.seats_offered + 1,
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
      price_per_seat?: number | string | { amount: number; currency?: string };
      stops?: Array<{
        stop_order?: number;
        location_title?: string;
        lat?: number;
        lon?: number;
        estimated_arrival_time?: string;
      }>;
    };

    if (!user.is_driver_active) {
      res.status(403).json({
        code: 'DRIVER_NOT_ACTIVE',
        message: 'Tu perfil de conductor no se encuentra activo para publicar viajes.',
      });
      return;
    }

    if (user.kyc_status !== 'APPROVED') {
      res.status(403).json({
        code: 'DRIVER_KYC_REQUIRED',
        message: 'Debes completar y aprobar tu verificación de identidad (KYC) antes de publicar un viaje.',
      });
      return;
    }

    if (!user.phone.trim()) {
      res.status(422).json({
        code: 'DRIVER_PHONE_REQUIRED',
        message: 'Debes registrar un número de teléfono válido en tu perfil antes de publicar un viaje.',
      });
      return;
    }

    const originTitle = body.origin_title?.trim();
    const destinationTitle = body.destination_title?.trim();
    if (!originTitle || !destinationTitle) {
      res.status(400).json({
        code: 'INVALID_REQUEST_PAYLOAD',
        message: 'Debes indicar origen y destino para publicar el viaje.',
      });
      return;
    }

    let priceMajorArs = NaN;
    if (
      typeof body.price_per_seat === 'object' &&
      body.price_per_seat !== null &&
      typeof body.price_per_seat.amount === 'number'
    ) {
      priceMajorArs = Math.round(body.price_per_seat.amount) / 100;
    } else if (typeof body.price_per_seat === 'number') {
      priceMajorArs = body.price_per_seat;
    } else if (typeof body.price_per_seat === 'string') {
      priceMajorArs = Number(body.price_per_seat);
    }

    if (!Number.isFinite(priceMajorArs) || priceMajorArs <= 0) {
      res.status(400).json({
        code: 'INVALID_PRICE',
        message: 'El precio por asiento debe ser mayor a 0.',
      });
      return;
    }

    const requestedVehicleId = typeof body.vehicle_id === 'string' ? body.vehicle_id.trim() : '';
    if (!requestedVehicleId || requestedVehicleId === 'veh-active-user') {
      res.status(400).json({
        code: 'INVALID_VEHICLE_ID',
        message: 'Debes indicar el identificador real de tu vehículo aprobado.',
      });
      return;
    }

    const userVehicles = vehiclesByUserId.get(user.id) || [];
    const userVehicle = userVehicles.find((v) => v.id === requestedVehicleId);
    if (!userVehicle) {
      res.status(400).json({
        code: 'VEHICLE_NOT_FOUND',
        message: 'No se encontró el vehículo seleccionado en tu perfil.',
      });
      return;
    }

    if (userVehicle.status !== 'APPROVED' || !userVehicle.is_active) {
      res.status(400).json({
        code: 'VEHICLE_NOT_APPROVED',
        message: 'El vehículo seleccionado debe estar activo y aprobado para publicar un viaje.',
      });
      return;
    }

    const seatsOffered = Math.max(1, Math.min(8, Number(body.seats_offered) || 3));
    const firstName = user.first_name.trim() || 'Conductor';
    const fullName = `${user.first_name} ${user.last_name}`.trim() || firstName;

    const origLat = typeof body.origin_lat === 'number' ? body.origin_lat : -34.5815;
    const origLon = typeof body.origin_lon === 'number' ? body.origin_lon : -58.4208;
    const destLat = typeof body.destination_lat === 'number' ? body.destination_lat : -34.4587;
    const destLon = typeof body.destination_lon === 'number' ? body.destination_lon : -58.9142;

    const normalizedStops: StoredTripStop[] = Array.isArray(body.stops)
      ? body.stops
          .filter(
            (s) =>
              s &&
              typeof s.location_title === 'string' &&
              s.location_title.trim().length > 0 &&
              typeof s.lat === 'number' &&
              Number.isFinite(s.lat) &&
              typeof s.lon === 'number' &&
              Number.isFinite(s.lon)
          )
          .map((s, idx) => ({
            stop_order: typeof s.stop_order === 'number' && s.stop_order > 0 ? s.stop_order : idx + 1,
            location_title: s.location_title!.trim(),
            lat: s.lat!,
            lon: s.lon!,
            estimated_arrival_time: s.estimated_arrival_time,
          }))
      : [];

    const waypoints: Array<{ lat: number; lon: number }> = [
      { lat: origLat, lon: origLon },
      ...normalizedStops.map((s) => ({ lat: s.lat, lon: s.lon })),
      { lat: destLat, lon: destLon },
    ];

    const { distanceKm, capPricePerSeat } = calculatePolylineCapPriceArs(waypoints, seatsOffered);

    if (priceMajorArs > capPricePerSeat) {
      res.status(422).json({
        code: 'PRICE_EXCEEDS_CAP_PRICE',
        message: `El precio por asiento ($${priceMajorArs.toLocaleString('es-AR')}) supera el tope máximo permitido ($${capPricePerSeat.toLocaleString('es-AR')}) para este corredor.`,
        details: {
          price_per_seat: priceMajorArs,
          cap_price_per_seat: capPricePerSeat,
          estimated_distance_km: distanceKm,
        },
      });
      return;
    }

    const newTrip: StoredTripRecord = {
      id: crypto.randomUUID(),
      driver_id: user.id,
      driver_first_name: firstName,
      driver_name: fullName,
      driver_rating: user.rating_avg || 0,
      driver_reviews_count: user.rating_count || 0,
      driver_verified: user.kyc_status === 'APPROVED',
      driver_phone: user.phone.trim(),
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
      stops: normalizedStops,
      departure_time: body.departure_time || new Date().toISOString(),
      duration_minutes: Math.max(25, Math.round((distanceKm / 85) * 60)),
      total_distance_km: distanceKm,
      seats_offered: seatsOffered,
      available_seats: seatsOffered,
      price_per_seat: priceMajorArs,
      cap_price_per_seat: capPricePerSeat,
      currency: 'ARS',
      status: 'PUBLISHED',
    };

    tripsById.set(newTrip.id, newTrip);

    res.status(201).json({
      message: 'Viaje publicado con éxito',
      trip: {
        id: newTrip.id,
        driver_id: newTrip.driver_id,
        vehicle_id: newTrip.vehicle_id,
        origin: newTrip.origin_title,
        origin_title: newTrip.origin_title,
        destination: newTrip.destination_title,
        destination_title: newTrip.destination_title,
        price_per_seat: newTrip.price_per_seat,
        cap_price_per_seat: capPricePerSeat,
        estimated_distance_km: distanceKm,
        total_distance_km: distanceKm,
        total_seats_offered: newTrip.seats_offered,
        available_seats: newTrip.available_seats,
        departure_time: newTrip.departure_time,
        stops: normalizedStops,
        status: newTrip.status,
      },
    });
  });

  router.post('/trips/:id/complete', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const trip = tripsById.get(req.params.id);
    if (!trip) {
      res.status(404).json({ code: 'TRIP_NOT_FOUND', message: 'El viaje indicado no existe.' });
      return;
    }
    if (trip.driver_id !== user.id && user.role !== 'ADMIN') {
      res.status(403).json({ code: 'FORBIDDEN', message: 'Solo el conductor titular puede finalizar el viaje.' });
      return;
    }
    if (trip.status === 'CANCELLED' || trip.status === 'EXPIRED') {
      res.status(409).json({
        code: 'INVALID_TRIP_STATUS',
        message: 'No se puede finalizar un viaje cancelado o expirado.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    trip.status = 'COMPLETED';

    for (const booking of bookingsById.values()) {
      if (booking.trip_id !== trip.id) continue;
      if (booking.status === 'CONFIRMED') {
        booking.status = 'COMPLETED';
        const escrow = escrowsByBookingId.get(booking.id);
        if (escrow && (escrow.status === 'HELD' || escrow.status === 'DISPUTED')) {
          escrow.status = 'RELEASED';
          escrow.released_at = nowIso;
        }
        createUserNotification(
          booking.passenger_id,
          'TRIP_COMPLETED',
          'Viaje finalizado',
          `Tu viaje de ${trip.origin_title} a ${trip.destination_title} finalizó. Ya podés calificar la experiencia.`,
          { trip_id: trip.id, booking_id: booking.id }
        );
      }
    }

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
    const user = req.authUser!;
    const trip = tripsById.get(req.params.id);
    if (!trip) {
      res.status(404).json({ code: 'TRIP_NOT_FOUND', message: 'El viaje indicado no existe.' });
      return;
    }
    if (trip.driver_id !== user.id && user.role !== 'ADMIN') {
      res.status(403).json({ code: 'FORBIDDEN', message: 'Solo el conductor titular puede actualizar el estado del viaje.' });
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

  router.delete('/trips/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const trip = tripsById.get(req.params.id);
    if (!trip) {
      res.status(404).json({ code: 'TRIP_NOT_FOUND', message: 'El viaje indicado no existe.' });
      return;
    }
    if (trip.driver_id !== user.id && user.role !== 'ADMIN') {
      res.status(403).json({ code: 'FORBIDDEN', message: 'Solo el conductor titular puede cancelar el viaje.' });
      return;
    }
    const nowIso = new Date().toISOString();
    trip.status = 'CANCELLED';

    for (const booking of bookingsById.values()) {
      if (booking.trip_id !== trip.id) continue;
      if (booking.status === 'PENDING_PAYMENT') {
        booking.status = 'CANCELLED_BY_DRIVER';
        booking.cancelled_at = nowIso;
        booking.cancellation_reason = 'Viaje cancelado por el conductor';
      } else if (booking.status === 'CONFIRMED') {
        booking.status = 'CANCELLED_BY_DRIVER';
        booking.cancelled_at = nowIso;
        booking.cancellation_reason = 'Viaje cancelado por el conductor';
        const escrow = escrowsByBookingId.get(booking.id);
        if (escrow && escrow.status === 'HELD') {
          let gatewayRefundRef = `re-drv-${Date.now()}`;
          const mpCfg = getMercadoPagoConfig();
          if (mpCfg.enabled && isLiveMercadoPagoPaymentRef(escrow.payment_gateway_ref)) {
            try {
              const mpRefund = await refundMercadoPagoPayment(
                escrow.payment_gateway_ref,
                booking.total_price,
                `thumbi-drv-cancel-${booking.id}`
              );
              gatewayRefundRef = mpRefund.refundId;
            } catch (refundErr) {
              console.warn('[WARN] Error reembolsando pago MP tras cancelación del conductor:', refundErr);
            }
          }
          escrow.status = 'REFUNDED_FULL';
          refundsByBookingId.set(booking.id, {
            id: createNumericId('ref'),
            escrow_transaction_id: escrow.id,
            booking_id: booking.id,
            passenger_refund_amount: { amount: escrow.amount_cents, currency: escrow.currency },
            driver_compensation_amount: { amount: 0, currency: escrow.currency },
            platform_retained_amount: { amount: 0, currency: escrow.currency },
            refund_type: 'DRIVER_CANCELLATION_FULL_REFUND',
            gateway_refund_ref: gatewayRefundRef,
            processed_at: nowIso,
            created_at: nowIso,
          });
        }
      }
    }

    res.json({
      message: 'Viaje cancelado exitosamente',
      status: trip.status,
    });
  });

  // ==========================================
  // BOOKINGS ENDPOINTS
  // ==========================================
  const buildBookingResponse = (booking: StoredBookingRecord, trip?: StoredTripRecord) => {
    const isConfirmedOrCompleted =
      booking.status === 'CONFIRMED' || booking.status === 'COMPLETED';
    return {
      ...booking,
      seats_requested: booking.seats_booked,
      trip_summary: trip
        ? {
            trip_id: trip.id,
            origin_title: trip.origin_title,
            destination_title: trip.destination_title,
            departure_time: trip.departure_time,
            driver_id: trip.driver_id,
            driver_full_name: isConfirmedOrCompleted
              ? trip.driver_name
              : trip.driver_first_name,
            vehicle_brand: trip.car_model.split(' ')[0] || trip.car_model,
            vehicle_model: trip.car_model,
            vehicle_plate: isConfirmedOrCompleted ? trip.car_plate : '',
          }
        : undefined,
    };
  };

  router.post('/bookings', requireAuth, async (req: AuthenticatedRequest, res) => {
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

    if (trip.driver_id === user.id) {
      res.status(400).json({
        code: 'CANNOT_BOOK_OWN_TRIP',
        message: 'No puedes reservar asientos en tu propio viaje.',
      });
      return;
    }

    if (trip.status !== 'PUBLISHED') {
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
    if (trip.available_seats === 0) {
      trip.status = 'FULL';
    }

    const unitPrice = trip.price_per_seat;
    const baseAmount = unitPrice * seatsRequested;
    const baseCents = Math.round(baseAmount * 100);
    const feeBps = Math.max(0, activePricingState.passenger_service_fee_bps);
    const pctFeeCents = Math.floor((baseCents * feeBps + 5000) / 10000);
    const fixedFeeCents = Math.max(0, activePricingState.passenger_fixed_fee_cents);
    const platformFee = (pctFeeCents + fixedFeeCents) / 100;
    const totalPrice = (baseCents + pctFeeCents + fixedFeeCents) / 100;

    const now = Date.now();
    const bookingId = createNumericId('bkg');
    const mpCfg = getMercadoPagoConfig();
    if (mpCfg.provider === 'mercadopago' && !mpCfg.enabled) {
      trip.available_seats = Math.min(trip.seats_offered, trip.available_seats + seatsRequested);
      if (trip.status === 'FULL' && trip.available_seats > 0) trip.status = 'PUBLISHED';
      res.status(503).json({
        code: 'PAYMENT_FAILED',
        message: 'Mercado Pago no está configurado correctamente (falta MERCADOPAGO_ACCESS_TOKEN).',
      });
      return;
    }

    const booking: StoredBookingRecord = {
      id: bookingId,
      trip_id: trip.id,
      passenger_id: user.id,
      seats_booked: seatsRequested,
      unit_price: unitPrice,
      base_amount: baseAmount,
      platform_fee: platformFee,
      total_price: totalPrice,
      currency: trip.currency,
      status: 'PENDING_PAYMENT',
      expires_at: new Date(now + 15 * 60 * 1000).toISOString(),
      created_at: new Date(now).toISOString(),
    };

    let paymentIntentPayload: {
      gateway_ref: string;
      checkout_url?: string;
      sandbox_init_point?: string;
      amount: number;
      currency: 'ARS' | 'USD';
      status: string;
      mode: string;
    };

    if (mpCfg.enabled) {
      try {
        const originHeader = (req.get('origin') || '').trim();
        const pref = await createMercadoPagoPreference({
          booking,
          trip,
          payerEmail: user.email,
          requestOrigin: originHeader || `${req.protocol}://${req.get('host') || 'localhost:3000'}`,
        });
        booking.payment_intent_id = pref.preferenceId;
        booking.payment_gateway_ref = pref.preferenceId;
        booking.checkout_url = pref.checkoutUrl;
        paymentIntentPayload = {
          gateway_ref: pref.preferenceId,
          checkout_url: pref.checkoutUrl,
          sandbox_init_point: pref.sandboxInitPoint || undefined,
          amount: booking.total_price,
          currency: booking.currency,
          status: 'requires_payment_method',
          mode: 'mercadopago',
        };
      } catch (mpErr) {
        trip.available_seats = Math.min(trip.seats_offered, trip.available_seats + seatsRequested);
        if (trip.status === 'FULL' && trip.available_seats > 0) trip.status = 'PUBLISHED';
        console.error('[ERROR] Fallo al crear preferencia en Mercado Pago:', mpErr);
        res.status(502).json({
          code: 'PAYMENT_FAILED',
          message: 'No se pudo iniciar el checkout en Mercado Pago. Inténtalo nuevamente.',
        });
        return;
      }
    } else {
      const mockPref = `mp-pref-${booking.id}`;
      booking.payment_intent_id = mockPref;
      booking.payment_gateway_ref = mockPref;
      paymentIntentPayload = {
        gateway_ref: mockPref,
        amount: booking.total_price,
        currency: booking.currency,
        status: 'requires_payment_method',
        mode: 'preview_sandbox',
      };
    }

    bookingsById.set(booking.id, booking);

    res.status(201).json({
      message: 'Reserva creada. Pendiente de confirmación de pago en Escrow.',
      booking: {
        ...buildBookingResponse(booking, trip),
        payment_intent: paymentIntentPayload,
      },
    });
  });

  const confirmBookingPaymentCore = async (params: {
    booking: StoredBookingRecord;
    paymentGatewayRef: string;
    requestingUser?: StoredUser;
    isWebhook: boolean;
  }): Promise<{ ok: true; booking: StoredBookingRecord; alreadyConfirmed?: boolean } | { ok: false; status: number; code: string; message: string }> => {
    const { booking, requestingUser, isWebhook } = params;
    if (!isWebhook) {
      if (!requestingUser || (booking.passenger_id !== requestingUser.id && requestingUser.role !== 'ADMIN')) {
        return {
          ok: false,
          status: 403,
          code: 'FORBIDDEN',
          message: 'No tienes permiso para confirmar el pago de esta reserva.',
        };
      }
    }

    if (booking.status === 'CONFIRMED') {
      return { ok: true, booking, alreadyConfirmed: true };
    }

    if (booking.status !== 'PENDING_PAYMENT') {
      return {
        ok: false,
        status: 409,
        code: 'INVALID_BOOKING_STATUS',
        message: 'La reserva ya no admite confirmación de pago.',
      };
    }

    if (booking.expires_at && Date.now() > new Date(booking.expires_at).getTime()) {
      booking.status = 'EXPIRED';
      const trip = tripsById.get(booking.trip_id);
      if (trip) {
        trip.available_seats = Math.min(trip.seats_offered, trip.available_seats + booking.seats_booked);
        if (trip.status === 'FULL' && trip.available_seats > 0) trip.status = 'PUBLISHED';
      }
      return {
        ok: false,
        status: 410,
        code: 'BOOKING_EXPIRED',
        message: 'El tiempo límite de 15 minutos para completar el pago expiró.',
      };
    }

    const mpCfg = getMercadoPagoConfig();
    let effectivePaymentRef = params.paymentGatewayRef.trim();

    if (mpCfg.enabled) {
      if (!isLiveMercadoPagoPaymentRef(effectivePaymentRef)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_PAYMENT_INTENT',
          message: 'Se requiere un ID de pago aprobado por Mercado Pago.',
        };
      }
      try {
        const verified = await verifyMercadoPagoPayment(effectivePaymentRef);
        if (!verified.approved) {
          return {
            ok: false,
            status: 402,
            code: 'PAYMENT_FAILED',
            message: `El pago en Mercado Pago aún no fue aprobado (estado: ${verified.status}).`,
          };
        }
        if (verified.externalReference && verified.externalReference !== booking.id) {
          return {
            ok: false,
            status: 400,
            code: 'INVALID_PAYMENT_INTENT',
            message: 'El pago informado pertenece a otra reserva.',
          };
        }
        if (verified.currencyId && verified.currencyId !== booking.currency) {
          return {
            ok: false,
            status: 400,
            code: 'CURRENCY_MISMATCH',
            message: 'La moneda del pago no coincide con la de la reserva.',
          };
        }
        if (Math.round(verified.transactionAmount * 100) < Math.round(booking.total_price * 100)) {
          return {
            ok: false,
            status: 402,
            code: 'PAYMENT_FAILED',
            message: 'El monto acreditado es inferior al total de la reserva.',
          };
        }
        effectivePaymentRef = verified.paymentId;
      } catch (verifyErr) {
        const msg = verifyErr instanceof Error && verifyErr.message === 'MP_PAYMENT_NOT_FOUND'
          ? 'Pago no encontrado en Mercado Pago.'
          : 'No se pudo verificar el pago contra Mercado Pago.';
        return {
          ok: false,
          status: 402,
          code: 'PAYMENT_FAILED',
          message: msg,
        };
      }
    } else {
      effectivePaymentRef =
        effectivePaymentRef ||
        booking.payment_gateway_ref ||
        `pay-escrow-${Date.now()}`;
    }

    const trip = tripsById.get(booking.trip_id);
    if (!trip) {
      return {
        ok: false,
        status: 404,
        code: 'TRIP_NOT_FOUND',
        message: 'El viaje asociado a la reserva no existe.',
      };
    }

    const nowIso = new Date().toISOString();
    booking.status = 'CONFIRMED';
    booking.confirmed_at = booking.confirmed_at || nowIso;
    booking.payment_intent_id = effectivePaymentRef;
    booking.payment_gateway_ref = effectivePaymentRef;

    if (!escrowsByBookingId.has(booking.id)) {
      const escrow: StoredEscrowRecord = {
        id: createNumericId('esc'),
        booking_id: booking.id,
        trip_id: trip.id,
        payer_id: booking.passenger_id,
        payee_id: trip.driver_id,
        amount_cents: Math.round(booking.total_price * 100),
        base_amount_cents: Math.round(booking.base_amount * 100),
        platform_fee_cents: Math.round(booking.platform_fee * 100),
        currency: booking.currency,
        payment_gateway_ref: effectivePaymentRef,
        status: 'HELD',
        held_at: nowIso,
      };
      escrowsByBookingId.set(booking.id, escrow);
    }

    createUserNotification(
      booking.passenger_id,
      'BOOKING_CONFIRMED',
      'Reserva confirmada',
      `Tu pago para ${trip.origin_title} -> ${trip.destination_title} fue acreditado en custodia Escrow.`,
      { booking_id: booking.id, trip_id: trip.id }
    );
    createUserNotification(
      trip.driver_id,
      'NEW_CONFIRMED_PASSENGER',
      'Nuevo pasajero confirmado',
      `Se confirmó una reserva de ${booking.seats_booked} asiento(s) para tu viaje a ${trip.destination_title}.`,
      { booking_id: booking.id, trip_id: trip.id }
    );

    return { ok: true, booking };
  };

  router.post('/bookings/:id/confirm-payment', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const booking = bookingsById.get(req.params.id);
    if (!booking) {
      res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'La reserva indicada no existe.' });
      return;
    }

    const body = (req.body || {}) as {
      payment_ref?: string;
      payment_gateway_ref?: string;
      payment_id?: string;
    };
    const rawRef = body.payment_id || body.payment_gateway_ref || body.payment_ref || booking.payment_gateway_ref || '';

    const result = await confirmBookingPaymentCore({
      booking,
      paymentGatewayRef: rawRef,
      requestingUser: user,
      isWebhook: false,
    });
    if ('code' in result) {
      res.status(result.status).json({ code: result.code, message: result.message });
      return;
    }

    const trip = tripsById.get(booking.trip_id);
    res.json({
      message: 'Pago acreditado en Escrow',
      status: booking.status,
      booking: buildBookingResponse(booking, trip),
    });
  });

  const handlePaymentWebhook = async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as {
      booking_id?: string;
      payment_gateway_ref?: string;
      type?: string;
      topic?: string;
      data?: { id?: string | number };
    };

    if (body.booking_id) {
      const booking = bookingsById.get(body.booking_id);
      if (!booking) {
        res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'La reserva indicada no existe.' });
        return;
      }
      const result = await confirmBookingPaymentCore({
        booking,
        paymentGatewayRef: body.payment_gateway_ref || booking.payment_gateway_ref || '',
        isWebhook: true,
      });
      if ('code' in result) {
        if (result.code === 'INVALID_BOOKING_STATUS') {
          res.json({
            message: 'notificación de pago recibida pero la reserva ya fue procesada',
            status: 'already_processed',
          });
          return;
        }
        res.status(result.status).json({ code: result.code, message: result.message });
        return;
      }
      const trip = tripsById.get(booking.trip_id);
      res.json({
        message: 'pago confirmado exitosamente vía webhook y fondos custodiados en Escrow',
        booking: buildBookingResponse(booking, trip),
      });
      return;
    }

    const topic = String(
      body.type || body.topic || req.query.type || req.query.topic || ''
    ).trim().toLowerCase();
    if (topic && topic !== 'payment') {
      res.json({ message: 'evento de webhook ignorado', status: 'ignored' });
      return;
    }

    const paymentId = String(
      body.data?.id || req.query['data.id'] || req.query.id || ''
    ).trim();
    if (!paymentId) {
      res.status(400).json({ code: 'BAD_REQUEST', message: 'payload de webhook de pagos inválido.' });
      return;
    }

    const mpCfg = getMercadoPagoConfig();
    if (!mpCfg.enabled) {
      res.status(503).json({
        code: 'PAYMENT_FAILED',
        message: 'Mercado Pago no está configurado en el servidor.',
      });
      return;
    }

    try {
      const verified = await verifyMercadoPagoPayment(paymentId);
      const booking =
        (verified.externalReference ? bookingsById.get(verified.externalReference) : undefined) ||
        Array.from(bookingsById.values()).find((b) => b.payment_intent_id === paymentId);
      if (!booking) {
        res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'No se encontró reserva asociada al pago.' });
        return;
      }

      const result = await confirmBookingPaymentCore({
        booking,
        paymentGatewayRef: verified.paymentId,
        isWebhook: true,
      });
      if ('code' in result) {
        if (result.code === 'INVALID_BOOKING_STATUS') {
          res.json({
            message: 'notificación de pago recibida pero la reserva ya fue procesada',
            status: 'already_processed',
          });
          return;
        }
        res.status(result.status).json({ code: result.code, message: result.message });
        return;
      }
      const trip = tripsById.get(booking.trip_id);
      res.json({
        message: 'pago confirmado exitosamente vía webhook y fondos custodiados en Escrow',
        booking: buildBookingResponse(booking, trip),
      });
    } catch (err) {
      console.error('[ERROR] Webhook Mercado Pago falló:', err);
      res.status(502).json({
        code: 'PAYMENT_FAILED',
        message: 'No se pudo consultar el estado del pago en Mercado Pago.',
      });
    }
  };

  router.post('/payments/webhook', requirePaymentWebhookAuth, handlePaymentWebhook);
  router.post('/bookings/payment-webhook', requirePaymentWebhookAuth, handlePaymentWebhook);

  router.get('/bookings/my-bookings', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;

    const passengerBookings = Array.from(bookingsById.values())
      .filter((b) => b.passenger_id === user.id)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map((b) => {
        const trip = tripsById.get(b.trip_id);
        const isConfirmed = b.status === 'CONFIRMED' || b.status === 'COMPLETED';
        return {
          ...buildBookingResponse(b, trip),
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
                driver_name: isConfirmed ? trip.driver_name : trip.driver_first_name,
                ...(isConfirmed ? { driver_phone: trip.driver_phone } : {}),
                driver_rating: trip.driver_rating,
                driver_reviews_count: trip.driver_reviews_count,
                car_model: trip.car_model,
                car_plate: isConfirmed ? trip.car_plate : '',
                vehicle: isConfirmed
                  ? `${trip.car_model} • ${trip.car_plate}`
                  : `${trip.car_model} • ${trip.car_color}`,
              }
            : undefined,
        };
      });

    res.json({
      bookings: passengerBookings,
      count: passengerBookings.length,
    });
  });

  router.get('/bookings/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const booking = bookingsById.get(req.params.id);
    if (!booking) {
      res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'La reserva indicada no existe.' });
      return;
    }
    const trip = tripsById.get(booking.trip_id);
    const isDriver = trip?.driver_id === user.id;
    if (booking.passenger_id !== user.id && !isDriver && user.role !== 'ADMIN') {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'No tienes acceso a esta reserva.',
      });
      return;
    }
    res.json({ booking: buildBookingResponse(booking, trip) });
  });

  router.get('/bookings/:id/contact-link', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const booking = bookingsById.get(req.params.id);
    if (!booking) {
      res.status(404).json({
        code: 'BOOKING_NOT_FOUND',
        message: 'La reserva indicada no existe.',
      });
      return;
    }

    const trip = tripsById.get(booking.trip_id);
    if (!trip) {
      res.status(404).json({
        code: 'TRIP_NOT_FOUND',
        message: 'El viaje asociado a la reserva no existe.',
      });
      return;
    }

    if (
      booking.passenger_id !== user.id &&
      trip.driver_id !== user.id &&
      user.role !== 'ADMIN'
    ) {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'No tienes acceso al contacto de esta reserva.',
      });
      return;
    }

    if (booking.status !== 'CONFIRMED' && booking.status !== 'COMPLETED') {
      res.status(409).json({
        code: 'BOOKING_NOT_CONFIRMED',
        message: 'El contacto del conductor se habilita una vez confirmada la reserva.',
      });
      return;
    }

    const liveDriver = usersById.get(trip.driver_id);
    const driverPhone = (liveDriver?.phone || trip.driver_phone || '').trim();
    const cleanPhone = driverPhone.replace(/[^\d]/g, '');
    if (!driverPhone || cleanPhone.length < 7) {
      res.status(422).json({
        code: 'DRIVER_PHONE_REQUIRED',
        message: 'El conductor aún no tiene un teléfono verificado para contacto directo.',
      });
      return;
    }

    const driverName =
      (liveDriver ? `${liveDriver.first_name} ${liveDriver.last_name}`.trim() : '') ||
      trip.driver_name ||
      trip.driver_first_name;
    const pin = deriveBookingPin(booking.id);

    res.json({
      driver_name: driverName,
      driver_phone: driverPhone,
      pin,
      whatsapp_url: `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
        `¡Hola ${driverName}! Te escribo por el viaje de ${trip.origin_title} a ${trip.destination_title} (Reserva #${booking.id}, PIN ${pin} en Thumbi).`
      )}`,
    });
  });

  const handleCancelBooking = async (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const booking = bookingsById.get(req.params.id);
    if (!booking) {
      res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'La reserva indicada no existe.' });
      return;
    }
    const trip = tripsById.get(booking.trip_id);
    const isDriver = trip?.driver_id === user.id;
    if (booking.passenger_id !== user.id && !isDriver && user.role !== 'ADMIN') {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'No tienes permiso para cancelar esta reserva.',
      });
      return;
    }

    if (booking.status !== 'PENDING_PAYMENT' && booking.status !== 'CONFIRMED') {
      res.status(409).json({
        code: 'INVALID_BOOKING_STATUS',
        message: 'La reserva ya fue cancelada, expirada o finalizada.',
      });
      return;
    }

    const body = (req.body || {}) as { reason?: string };
    const wasConfirmed = booking.status === 'CONFIRMED';
    const now = new Date();
    const nowIso = now.toISOString();

    let refundRecord: StoredRefundRecord | null = null;
    let escrowToUpdate: StoredEscrowRecord | null = null;
    let nextEscrowStatus: StoredEscrowRecord['status'] | null = null;

    if (wasConfirmed) {
      const escrow = escrowsByBookingId.get(booking.id);
      if (escrow && escrow.status === 'HELD') {
        const totalCents = escrow.amount_cents;
        const baseCents = escrow.base_amount_cents;
        const feeCents = escrow.platform_fee_cents;

        let passengerRefundCents = totalCents;
        let driverCompCents = 0;
        let platformRetainedCents = 0;
        let refundType = 'DRIVER_CANCELLATION_FULL_REFUND';

        if (!isDriver) {
          const departureMs = trip ? new Date(trip.departure_time).getTime() : now.getTime() + 24 * 3600 * 1000;
          const hoursUntilDeparture = (departureMs - now.getTime()) / (1000 * 3600);
          if (hoursUntilDeparture >= activePricingState.late_cancel_window_hours) {
            platformRetainedCents = Math.floor(
              (feeCents * activePricingState.early_cancel_fee_retention_bps + 5000) / 10000
            );
            passengerRefundCents = Math.max(0, totalCents - platformRetainedCents);
            refundType = 'PASSENGER_EARLY_CANCEL';
          } else {
            passengerRefundCents = Math.floor(
              (baseCents * activePricingState.late_cancel_passenger_refund_bps + 5000) / 10000
            );
            driverCompCents = Math.floor(
              (baseCents * activePricingState.late_cancel_driver_comp_bps + 5000) / 10000
            );
            const retainedFeeCents = Math.floor(
              (feeCents * activePricingState.late_cancel_fee_retention_bps + 5000) / 10000
            );
            platformRetainedCents = Math.max(
              0,
              totalCents - passengerRefundCents - driverCompCents
            ) || retainedFeeCents;
            refundType = 'PASSENGER_LATE_CANCEL';
          }
        }

        let gatewayRefundRef = `re-local-${Date.now()}`;
        const mpCfg = getMercadoPagoConfig();
        if (
          passengerRefundCents > 0 &&
          mpCfg.enabled &&
          isLiveMercadoPagoPaymentRef(escrow.payment_gateway_ref)
        ) {
          try {
            const mpRef = await refundMercadoPagoPayment(
              escrow.payment_gateway_ref,
              passengerRefundCents / 100,
              `thumbi-cancel-${booking.id}`
            );
            gatewayRefundRef = mpRef.refundId;
          } catch (mpErr) {
            console.error('[ERROR] Fallo procesando reintegro en Mercado Pago:', mpErr);
            res.status(502).json({
              code: 'PAYMENT_FAILED',
              message: 'No se pudo procesar el reembolso en Mercado Pago.',
            });
            return;
          }
        }

        escrowToUpdate = escrow;
        nextEscrowStatus = passengerRefundCents >= totalCents ? 'REFUNDED_FULL' : 'REFUNDED_PARTIAL';
        refundRecord = {
          id: createNumericId('ref'),
          escrow_transaction_id: escrow.id,
          booking_id: booking.id,
          passenger_refund_amount: { amount: passengerRefundCents, currency: escrow.currency },
          driver_compensation_amount: { amount: driverCompCents, currency: escrow.currency },
          platform_retained_amount: { amount: platformRetainedCents, currency: escrow.currency },
          refund_type: refundType,
          gateway_refund_ref: gatewayRefundRef,
          processed_at: nowIso,
          created_at: nowIso,
        };
      }
    }

    booking.status = isDriver ? 'CANCELLED_BY_DRIVER' : 'CANCELLED_BY_PASSENGER';
    booking.cancelled_at = nowIso;
    if (body.reason?.trim()) {
      booking.cancellation_reason = body.reason.trim();
    }

    if (trip) {
      trip.available_seats = Math.min(
        trip.seats_offered,
        trip.available_seats + booking.seats_booked
      );
      if (trip.status === 'FULL' && trip.available_seats > 0) {
        trip.status = 'PUBLISHED';
      }
    }

    if (escrowToUpdate && nextEscrowStatus && refundRecord) {
      escrowToUpdate.status = nextEscrowStatus;
      refundsByBookingId.set(booking.id, refundRecord);
    }

    createUserNotification(
      booking.passenger_id,
      'BOOKING_CANCELLED',
      'Reserva cancelada',
      refundRecord
        ? `Tu reserva fue cancelada y se procesó el reintegro correspondiente.`
        : `La reserva ${booking.id} fue cancelada.`,
      { booking_id: booking.id }
    );
    if (trip) {
      createUserNotification(
        trip.driver_id,
        'BOOKING_CANCELLED',
        'Reserva cancelada en tu viaje',
        `Se liberaron ${booking.seats_booked} asiento(s) en tu viaje a ${trip.destination_title}.`,
        { booking_id: booking.id, trip_id: trip.id }
      );
    }

    res.json({
      message: 'reserva cancelada exitosamente',
      status: booking.status,
      refund: refundRecord,
    });
  };

  router.delete('/bookings/:id', requireAuth, handleCancelBooking);
  router.post('/bookings/:id/cancel', requireAuth, handleCancelBooking);

  // ==========================================
  // DISPUTES ENDPOINTS (SPEC 06)
  // ==========================================
  router.get('/disputes', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;
    const rawOffset = Number(req.query.offset);
    const rawPage = Number(req.query.page);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0
      ? rawOffset
      : Number.isFinite(rawPage) && rawPage >= 1
        ? (rawPage - 1) * limit
        : 0;

    const all = Array.from(disputesById.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    const visible = user.role === 'ADMIN'
      ? all
      : all.filter((d) => {
          const trip = tripsById.get(d.trip_id);
          return d.reporter_id === user.id || d.defendant_id === user.id || trip?.driver_id === user.id;
        });

    res.json(visible.slice(offset, offset + limit));
  });

  router.get('/disputes/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const dispute = disputesById.get(req.params.id);
    if (!dispute) {
      res.status(404).json({ code: 'DISPUTE_NOT_FOUND', message: 'Disputa no encontrada.' });
      return;
    }
    const trip = tripsById.get(dispute.trip_id);
    const isParticipant =
      dispute.reporter_id === user.id ||
      dispute.defendant_id === user.id ||
      trip?.driver_id === user.id;
    if (user.role !== 'ADMIN' && !isParticipant) {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'No tenés permiso para consultar esta disputa.',
      });
      return;
    }
    res.json(dispute);
  });

  router.post('/disputes', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as {
      booking_id?: string;
      reason?: string;
      description?: string;
      evidence_urls?: string[];
    };

    const bookingId = (body.booking_id || '').trim();
    const description = (body.description || '').trim();
    if (!bookingId || !body.reason || !description) {
      res.status(400).json({
        code: 'INVALID_DISPUTE_DATA',
        message: 'booking_id, reason y description son obligatorios.',
      });
      return;
    }

    if (!CANONICAL_DISPUTE_REASONS.has(body.reason as DisputeReason)) {
      res.status(400).json({
        code: 'INVALID_DISPUTE_DATA',
        message: 'El motivo de la disputa no es válido.',
      });
      return;
    }

    const booking = bookingsById.get(bookingId);
    if (!booking) {
      res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'La reserva indicada no existe.' });
      return;
    }
    const trip = tripsById.get(booking.trip_id);
    if (!trip) {
      res.status(404).json({ code: 'TRIP_NOT_FOUND', message: 'El viaje asociado no existe.' });
      return;
    }

    let defendantId = '';
    if (user.id === booking.passenger_id) {
      defendantId = trip.driver_id;
    } else if (user.id === trip.driver_id) {
      defendantId = booking.passenger_id;
    } else {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'Solo el pasajero o conductor de la reserva pueden abrir una disputa.',
      });
      return;
    }

    if (defendantId === user.id) {
      res.status(422).json({
        code: 'DISPUTE_SELF_NOT_ALLOWED',
        message: 'No es posible abrir una disputa contra uno mismo.',
      });
      return;
    }

    const escrow = escrowsByBookingId.get(booking.id);
    if (!escrow) {
      res.status(404).json({ code: 'ESCROW_NOT_FOUND', message: 'Transacción de custodia no encontrada.' });
      return;
    }
    if (escrow.status !== 'HELD' && escrow.status !== 'DISPUTED') {
      res.status(400).json({
        code: 'ESCROW_ALREADY_SETTLED',
        message: 'Los fondos en custodia ya fueron liquidados o reembolsados.',
      });
      return;
    }

    const existingDispute = Array.from(disputesById.values()).find(
      (d) => d.escrow_transaction_id === escrow.id || d.booking_id === booking.id
    );
    if (existingDispute) {
      res.status(409).json({
        code: 'DISPUTE_ALREADY_EXISTS',
        message: 'Ya existe una disputa registrada para esta reserva.',
      });
      return;
    }

    escrow.status = 'DISPUTED';
    const nowIso = new Date().toISOString();
    const dispute: StoredDisputeRecord = {
      id: createNumericId('dsp'),
      escrow_transaction_id: escrow.id,
      booking_id: booking.id,
      trip_id: trip.id,
      reporter_id: user.id,
      defendant_id: defendantId,
      reason: body.reason as DisputeReason,
      description,
      evidence_urls: Array.isArray(body.evidence_urls)
        ? body.evidence_urls.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        : [],
      status: 'OPENED',
      created_at: nowIso,
      updated_at: nowIso,
    };
    disputesById.set(dispute.id, dispute);

    createUserNotification(
      defendantId,
      'DISPUTE_OPENED',
      'Nueva disputa abierta',
      `Se abrió un reclamo sobre la reserva ${booking.id}. Los fondos permanecen resguardados hasta su resolución.`,
      { dispute_id: dispute.id, booking_id: booking.id }
    );

    res.status(201).json(dispute);
  });

  router.post('/disputes/:id/resolve', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const admin = req.authUser!;
    const dispute = disputesById.get(req.params.id);
    if (!dispute) {
      res.status(404).json({ code: 'DISPUTE_NOT_FOUND', message: 'Disputa no encontrada.' });
      return;
    }
    if (
      dispute.status === 'RESOLVED_PASSENGER_REFUND' ||
      dispute.status === 'RESOLVED_DRIVER_PAYOUT' ||
      dispute.status === 'REJECTED'
    ) {
      res.status(409).json({
        code: 'DISPUTE_ALREADY_RESOLVED',
        message: 'La disputa ya fue resuelta previamente.',
      });
      return;
    }

    const body = (req.body || {}) as { resolution?: DisputeStatus; admin_notes?: string };
    const resolution = body.resolution;
    const adminNotes = (body.admin_notes || '').trim();
    if (
      (resolution !== 'RESOLVED_PASSENGER_REFUND' &&
        resolution !== 'RESOLVED_DRIVER_PAYOUT' &&
        resolution !== 'REJECTED') ||
      !adminNotes
    ) {
      res.status(400).json({
        code: 'INVALID_DISPUTE_DATA',
        message: 'Resolución y notas administrativas válidas son obligatorias.',
      });
      return;
    }

    const escrow = escrowsByBookingId.get(dispute.booking_id);
    const nowIso = new Date().toISOString();
    if (escrow) {
      if (resolution === 'RESOLVED_PASSENGER_REFUND') {
        escrow.status = 'REFUNDED_FULL';
        refundsByBookingId.set(dispute.booking_id, {
          id: createNumericId('ref'),
          escrow_transaction_id: escrow.id,
          booking_id: dispute.booking_id,
          passenger_refund_amount: { amount: escrow.amount_cents, currency: escrow.currency },
          driver_compensation_amount: { amount: 0, currency: escrow.currency },
          platform_retained_amount: { amount: 0, currency: escrow.currency },
          refund_type: 'ADMIN_DISPUTE',
          gateway_refund_ref: `re-disp-${Date.now()}`,
          processed_at: nowIso,
          created_at: nowIso,
        });
      } else if (resolution === 'RESOLVED_DRIVER_PAYOUT') {
        escrow.status = 'RELEASED';
        escrow.released_at = nowIso;
      } else {
        escrow.status = 'HELD';
      }
    }

    dispute.status = resolution;
    dispute.admin_notes = adminNotes;
    dispute.resolved_by = admin.id;
    dispute.resolved_at = nowIso;
    dispute.updated_at = nowIso;

    createUserNotification(
      dispute.reporter_id,
      'DISPUTE_RESOLVED',
      'Disputa resuelta',
      `Tu disputa fue resuelta con dictamen ${resolution}.`,
      { dispute_id: dispute.id }
    );
    createUserNotification(
      dispute.defendant_id,
      'DISPUTE_RESOLVED',
      'Disputa resuelta',
      `La disputa sobre la reserva ${dispute.booking_id} fue resuelta (${resolution}).`,
      { dispute_id: dispute.id }
    );

    res.json(dispute);
  });

  // ==========================================
  // REVIEWS & REPUTATION ENDPOINTS (SPEC 06)
  // ==========================================
  router.post('/reviews', requireAuth, (req: AuthenticatedRequest, res) => {
    const reviewer = req.authUser!;
    const body = (req.body || {}) as {
      booking_id?: string;
      rating?: number;
      comment?: string;
    };

    const bookingId = (body.booking_id || '').trim();
    const rating = Number(body.rating);
    if (!bookingId || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      res.status(400).json({
        code: 'INVALID_RATING',
        message: 'La calificación debe ser un entero entre 1 y 5 estrellas.',
      });
      return;
    }

    const booking = bookingsById.get(bookingId);
    if (!booking) {
      res.status(404).json({ code: 'BOOKING_NOT_FOUND', message: 'Reserva no encontrada.' });
      return;
    }
    if (booking.status !== 'COMPLETED') {
      res.status(400).json({
        code: 'TRIP_NOT_COMPLETED_FOR_REVIEW',
        message: 'Solo se pueden calificar viajes y reservas completadas.',
      });
      return;
    }

    const trip = tripsById.get(booking.trip_id);
    if (!trip || trip.status !== 'COMPLETED') {
      res.status(400).json({
        code: 'TRIP_NOT_COMPLETED_FOR_REVIEW',
        message: 'El viaje aún no ha sido marcado como completado.',
      });
      return;
    }

    let revieweeId = '';
    if (reviewer.id === booking.passenger_id) {
      revieweeId = trip.driver_id;
    } else if (reviewer.id === trip.driver_id) {
      revieweeId = booking.passenger_id;
    } else {
      res.status(403).json({
        code: 'FORBIDDEN',
        message: 'Solo los participantes de la reserva pueden emitir una reseña.',
      });
      return;
    }

    if (reviewer.id === revieweeId) {
      res.status(422).json({
        code: 'SELF_REVIEW_NOT_ALLOWED',
        message: 'No está permitido calificarse a sí mismo.',
      });
      return;
    }

    const duplicate = Array.from(reviewsById.values()).find(
      (r) => r.booking_id === booking.id && r.reviewer_id === reviewer.id
    );
    if (duplicate) {
      res.status(409).json({
        code: 'DUPLICATE_REVIEW',
        message: 'Ya has emitido una calificación para esta reserva.',
      });
      return;
    }

    const review: StoredReviewRecord = {
      id: crypto.randomUUID(),
      trip_id: trip.id,
      booking_id: booking.id,
      reviewer_id: reviewer.id,
      reviewee_id: revieweeId,
      rating,
      comment: (body.comment || '').trim(),
      created_at: new Date().toISOString(),
    };
    reviewsById.set(review.id, review);

    const reviewee = usersById.get(revieweeId);
    if (reviewee) {
      const userReviews = Array.from(reviewsById.values()).filter((r) => r.reviewee_id === revieweeId);
      const avg =
        userReviews.reduce((sum, item) => sum + item.rating, 0) / Math.max(1, userReviews.length);
      reviewee.rating_avg = Number(avg.toFixed(2));
      reviewee.rating_count = userReviews.length;

      for (const t of tripsById.values()) {
        if (t.driver_id === revieweeId) {
          t.driver_rating = reviewee.rating_avg;
          t.driver_reviews_count = reviewee.rating_count;
        }
      }
    }

    createUserNotification(
      revieweeId,
      'REVIEW_RECEIVED',
      'Recibiste una nueva calificación',
      `${reviewer.first_name || 'Un usuario'} te calificó con ${rating} estrella(s).`,
      { review_id: review.id, booking_id: booking.id }
    );

    res.status(201).json({
      ...review,
      reviewer_first_name: reviewer.first_name,
      reviewer_last_name: reviewer.last_name,
      reviewer_avatar_url: reviewer.avatar_url || '',
    });
  });

  router.get('/users/:user_id/reviews', (req, res) => {
    const userId = (req.params.user_id || '').trim();
    const targetUser = usersById.get(userId);
    if (!targetUser) {
      res.status(404).json({ code: 'USER_NOT_FOUND', message: 'Usuario no encontrado.' });
      return;
    }

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;
    const rawOffset = Number(req.query.offset);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    const matching = Array.from(reviewsById.values())
      .filter((r) => r.reviewee_id === userId)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const enriched = matching.slice(offset, offset + limit).map((r) => {
      const reviewer = usersById.get(r.reviewer_id);
      return {
        ...r,
        reviewer_first_name: reviewer?.first_name || 'Usuario',
        reviewer_last_name: reviewer?.last_name || '',
        reviewer_avatar_url: reviewer?.avatar_url || '',
      };
    });

    res.json({
      user_id: userId,
      rating_avg: targetUser.rating_avg,
      rating_count: matching.length > 0 ? matching.length : targetUser.rating_count,
      reviews: enriched,
    });
  });

  // ==========================================
  // NOTIFICATIONS & SETTINGS ENDPOINTS ($0 COST)
  // ==========================================
  router.get('/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;
    const rawOffset = Number(req.query.offset);
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    const list = (notificationsByUserId.get(user.id) || []).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    const unreadCount = list.filter((n) => !n.is_read).length;

    res.json({
      notifications: list.slice(offset, offset + limit),
      unread_count: unreadCount,
    });
  });

  router.post('/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const list = notificationsByUserId.get(user.id) || [];
    const target = list.find((n) => n.id === req.params.id);
    if (!target) {
      res.status(404).json({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notificación no encontrada.' });
      return;
    }
    if (!target.is_read) {
      target.is_read = true;
      target.read_at = new Date().toISOString();
    }
    res.json(target);
  });

  router.get('/users/me/notification-preferences', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    res.json(getOrDefaultNotificationPrefs(user.id));
  });

  router.put('/users/me/notification-preferences', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as Partial<StoredNotificationPreferences>;
    const current = getOrDefaultNotificationPrefs(user.id);
    const updated: StoredNotificationPreferences = {
      user_id: user.id,
      push_enabled: typeof body.push_enabled === 'boolean' ? body.push_enabled : current.push_enabled,
      email_enabled: typeof body.email_enabled === 'boolean' ? body.email_enabled : current.email_enabled,
      trip_updates: typeof body.trip_updates === 'boolean' ? body.trip_updates : current.trip_updates,
      payment_alerts: typeof body.payment_alerts === 'boolean' ? body.payment_alerts : current.payment_alerts,
      promo_offers: typeof body.promo_offers === 'boolean' ? body.promo_offers : current.promo_offers,
      updated_at: new Date().toISOString(),
    };
    notificationPrefsByUserId.set(user.id, updated);
    res.json(updated);
  });

  router.get('/users/me/privacy-settings', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    res.json(getOrDefaultPrivacySettings(user.id));
  });

  router.put('/users/me/privacy-settings', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const body = (req.body || {}) as {
      phone_visibility?: PhoneVisibility;
      biometric_enabled?: boolean;
    };

    const current = getOrDefaultPrivacySettings(user.id);
    const visibility = body.phone_visibility || current.phone_visibility;
    if (visibility !== 'BOOKING_ONLY' && visibility !== 'PUBLIC' && visibility !== 'HIDDEN') {
      res.status(400).json({
        code: 'INVALID_PHONE_VISIBILITY',
        message: 'Visibilidad telefónica inválida.',
      });
      return;
    }

    const updated: StoredPrivacySettings = {
      user_id: user.id,
      phone_visibility: visibility,
      biometric_enabled:
        typeof body.biometric_enabled === 'boolean'
          ? body.biometric_enabled
          : current.biometric_enabled,
      updated_at: new Date().toISOString(),
    };
    privacySettingsByUserId.set(user.id, updated);
    res.json(updated);
  });

  return router;
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(
    express.json({
      limit: '15mb',
      verify: (req: AuthenticatedRequest, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  const apiRouter = createApiRouter();
  app.use('/api/v1', apiRouter);
  app.use('/v1', apiRouter);

  const handleHealth = (_req: Request, res: Response) => {
    res.json({
      status: 'UP',
      service: 'thumbi-preview-server',
      timestamp: new Date().toISOString(),
    });
  };

  const handleReady = (_req: Request, res: Response) => {
    res.json({
      status: 'UP',
      ready: true,
      service: 'thumbi-preview-server',
      timestamp: new Date().toISOString(),
      checks: {
        database: { status: 'UP', mode: 'preview-in-memory' },
        postgis: { status: 'UP', mode: 'preview-haversine' },
      },
    });
  };

  app.get('/health', handleHealth);
  app.get('/ready', handleReady);
  app.get('/v1/health', handleHealth);
  app.get('/v1/ready', handleReady);
  app.get('/api/v1/health', handleHealth);
  app.get('/api/v1/ready', handleReady);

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

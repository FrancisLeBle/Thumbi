import { apiClient, ApiClientError } from './apiClient';
import { requireActiveSession } from './authService';
import { findCatalogLocation } from './locationService';
import { getVehicleStatus } from './userService';
import { toLocalDateString } from '../utils/dateHelpers';
import type {
  Trip as ApiTrip,
  TripStatus,
  Driver,
  StoredTrip,
  PublishTripPayload,
  CreateTripPayload,
  SearchTripsParams,
  TripSearchResult,
  MoneyAmount,
} from '../types';

function isAuthError(err: unknown): boolean {
  return (
    err instanceof ApiClientError &&
    (err.code === 'UNAUTHORIZED' || err.status === 401 || err.status === 403)
  );
}

export type {
  TripStatus,
  Driver,
  StoredTrip,
  PublishTripPayload,
  CreateTripPayload,
  SearchTripsParams,
  TripSearchResult,
};

export const INITIAL_TRIPS_DATA: StoredTrip[] = [];

function extractMajorArs(value: number | MoneyAmount | undefined, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (value && typeof value === 'object' && typeof value.amount === 'number' && Number.isFinite(value.amount)) {
    return Math.round(value.amount) / 100;
  }
  return fallback;
}

function resolveCatalogCoordinates(query?: string, defaultId = 'caba-palermo-plaza-italia') {
  const matched = query ? findCatalogLocation(query) : null;
  if (matched) {
    return { lat: matched.lat, lon: matched.lng };
  }
  const fallback = findCatalogLocation(defaultId);
  if (fallback) {
    return { lat: fallback.lat, lon: fallback.lng };
  }
  return { lat: -34.5815, lon: -58.4208 };
}

function normalizeTripStatus(status?: string): TripStatus {
  if (
    status === 'FULL' ||
    status === 'IN_PROGRESS' ||
    status === 'COMPLETED' ||
    status === 'CANCELLED' ||
    status === 'EXPIRED'
  ) {
    return status;
  }
  return 'PUBLISHED';
}

export interface SearchTripsApiResponse {
  results: Array<{
    id: string;
    driverId?: string;
    driverFirstName?: string;
    driverName?: string;
    driverRating?: number;
    driverReviewsCount?: number;
    driverVerified?: boolean;
    driverAvatarUrl?: string;
    vehicleBrand?: string;
    vehicleModel?: string;
    carModel?: string;
    carColor?: string;
    durationMinutes?: number;
    totalDurationMinutes?: number;
    totalDistanceKm?: number;
    pickupWalkDistanceM?: number;
    dropoffWalkDistanceM?: number;
    origin?: string;
    originTitle?: string;
    destination?: string;
    destinationTitle?: string;
    pricePerSeat?: number | MoneyAmount;
    capPricePerSeat?: number | MoneyAmount;
    availableSeats?: number;
    seatsOffered?: number;
    departureTime: string;
    status?: string;
  }>;
  count: number;
}

export interface MyBookingsApiResponse {
  bookings: Array<{
    id: string;
    tripId: string;
    passengerId: string;
    seatsRequested: number;
    status: string;
    paymentGatewayRef?: string;
    createdAt: string;
    role?: 'passenger' | 'driver';
    trip?: {
      id: string;
      originTitle?: string;
      destinationTitle?: string;
      origin?: string;
      destination?: string;
      departureTime?: string;
      pricePerSeat?: number | MoneyAmount;
      seatsOffered?: number;
      availableSeats?: number;
      status?: string;
      driverName?: string;
      driverPhone?: string;
      driverRating?: number;
      driverReviewsCount?: number;
      carModel?: string;
      carPlate?: string;
      vehicle?: string;
    };
    tripSummary?: {
      tripId?: string;
      originTitle?: string;
      destinationTitle?: string;
      departureTime?: string;
      driverFullName?: string;
      vehicleBrand?: string;
      vehicleModel?: string;
      vehiclePlate?: string;
    };
  }>;
  count: number;
}

export interface MyDriverTripsApiResponse {
  trips: Array<{
    id: string;
    driverId: string;
    vehicleId: string;
    originTitle: string;
    destinationTitle: string;
    departureTime: string;
    totalDistanceKm?: number;
    totalDurationMinutes?: number;
    totalSeatsOffered?: number;
    seatsOffered?: number;
    availableSeats: number;
    pricePerSeat?: number | MoneyAmount;
    capPricePerSeat?: number | MoneyAmount;
    carModel?: string;
    carColor?: string;
    carPlate?: string;
    status?: string;
  }>;
  count: number;
}

function splitLocalDateAndHour(isoTimestamp: string): { date: string; time: string } {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    const [d, t] = isoTimestamp.split('T');
    return {
      date: d || toLocalDateString(),
      time: t ? t.substring(0, 5) : '08:00',
    };
  }
  return {
    date: toLocalDateString(parsed),
    time: `${String(parsed.getHours()).padStart(2, '0')}:${String(parsed.getMinutes()).padStart(2, '0')}`,
  };
}

/**
 * Consulta los viajes publicados por el usuario autenticado como conductor.
 * Endpoint: GET /v1/trips/my-trips
 */
export async function getMyDriverTrips(limit = 20, offset = 0): Promise<StoredTrip[]> {
  requireActiveSession('Debes iniciar sesión para ver tus viajes publicados.');
  const res = await apiClient.get<MyDriverTripsApiResponse>('/v1/trips/my-trips', {
    params: { limit, offset },
  });

  if (!res?.trips || !Array.isArray(res.trips)) {
    return [];
  }

  return res.trips.map((t) => {
    const { date, time } = splitLocalDateAndHour(t.departureTime);
    const vehicleLabel =
      t.carModel && t.carPlate
        ? `${t.carModel} • ${t.carPlate}`
        : t.carModel || 'Vehículo registrado';

    return {
      id: t.id,
      origin: t.originTitle || 'Origen del viaje',
      destination: t.destinationTitle || 'Destino del viaje',
      date,
      time,
      price: extractMajorArs(t.pricePerSeat, 0),
      totalSeats: t.totalSeatsOffered || t.seatsOffered || 4,
      availableSeats: t.availableSeats ?? 0,
      driver: {
        name: 'Conductor',
        rating: 0,
        reviewsCount: 0,
        verified: true,
        vehicle: vehicleLabel,
      },
      status: normalizeTripStatus(t.status),
      role: 'driver',
    };
  });
}

/**
 * Consulta la lista unificada de viajes propios del usuario:
 * reservas como pasajero (GET /v1/bookings/my-bookings) + viajes publicados como conductor (GET /v1/trips/my-trips).
 */
export async function fetchTripsApi(): Promise<StoredTrip[]> {
  requireActiveSession('Debes iniciar sesión para ver tus viajes.');

  try {
    const [bookingsRes, driverTripsRes] = await Promise.all([
      apiClient.get<MyBookingsApiResponse>('/v1/bookings/my-bookings'),
      getMyDriverTrips(50, 0).catch((err: unknown) => {
        if (isAuthError(err)) throw err;
        return [] as StoredTrip[];
      }),
    ]);

    const passengerTrips: StoredTrip[] = [];
    if (bookingsRes?.bookings && Array.isArray(bookingsRes.bookings)) {
      for (const b of bookingsRes.bookings) {
        if (b.role === 'driver') continue;
        const tripData = b.trip;
        const summary = b.tripSummary;
        const depTime = tripData?.departureTime || summary?.departureTime || b.createdAt;
        const { date, time } = splitLocalDateAndHour(depTime);
        const vehicleLabel =
          tripData?.vehicle ||
          (tripData?.carModel && tripData?.carPlate
            ? `${tripData.carModel} • ${tripData.carPlate}`
            : tripData?.carModel) ||
          (summary?.vehicleModel && summary?.vehiclePlate
            ? `${summary.vehicleModel} • ${summary.vehiclePlate}`
            : summary?.vehicleModel) ||
          'Vehículo asignado';

        passengerTrips.push({
          id: b.id,
          origin: tripData?.originTitle || tripData?.origin || summary?.originTitle || 'Origen del viaje',
          destination:
            tripData?.destinationTitle || tripData?.destination || summary?.destinationTitle || 'Destino del viaje',
          date,
          time,
          price: extractMajorArs(tripData?.pricePerSeat, 0),
          totalSeats: tripData?.seatsOffered || 4,
          availableSeats: tripData?.availableSeats !== undefined ? tripData.availableSeats : 0,
          driver: {
            name: tripData?.driverName || summary?.driverFullName || 'Conductor',
            rating: typeof tripData?.driverRating === 'number' ? tripData.driverRating : 0,
            reviewsCount: typeof tripData?.driverReviewsCount === 'number' ? tripData.driverReviewsCount : 0,
            verified: true,
            vehicle: vehicleLabel,
            phone: tripData?.driverPhone || '',
          },
          status: b.status || 'PUBLISHED',
          role: 'passenger',
        });
      }
    }

    const seenIds = new Set<string>();
    const merged: StoredTrip[] = [];
    for (const item of [...passengerTrips, ...driverTripsRes]) {
      const key = `${item.role}:${item.id}`;
      if (seenIds.has(key)) continue;
      seenIds.add(key);
      merged.push(item);
    }
    return merged;
  } catch (err: unknown) {
    if (isAuthError(err)) {
      throw err;
    }
  }

  return [];
}

/**
 * Búsqueda geoespacial consumiendo GET /v1/trips/search con parámetros PostGIS.
 * Exige una sesión activa antes de ejecutar la consulta.
 */
export async function searchTrips(params: SearchTripsParams = {}): Promise<TripSearchResult[]> {
  requireActiveSession('Debes iniciar sesión antes de buscar viajes.');

  const origCoords =
    typeof params.originLat === 'number' && typeof params.originLng === 'number'
      ? { lat: params.originLat, lon: params.originLng }
      : resolveCatalogCoordinates(params.origin, 'caba-palermo-plaza-italia');
  const destCoords =
    typeof params.destinationLat === 'number' && typeof params.destinationLng === 'number'
      ? { lat: params.destinationLat, lon: params.destinationLng }
      : resolveCatalogCoordinates(params.destination, 'gba-pilar-palmas');

  try {
    const queryParams: Record<string, string | number> = {
      orig_lat: origCoords.lat,
      orig_lon: origCoords.lon,
      dest_lat: destCoords.lat,
      dest_lon: destCoords.lon,
      seats: params.seats || 1,
      radius_meters: 25000,
    };

    if (params.date) {
      queryParams.date = params.date;
    }

    const res = await apiClient.get<SearchTripsApiResponse>('/v1/trips/search', {
      params: queryParams,
    });

    if (res?.results && Array.isArray(res.results)) {
      return res.results.map((r) => {
        const composedVehicle = [r.vehicleBrand, r.vehicleModel].filter(Boolean).join(' ').trim();
        const normalizedStatus = normalizeTripStatus(r.status);
        const capPrice = extractMajorArs(r.capPricePerSeat, 0);

        return {
          id: r.id,
          driverId: r.driverId || `drv-${r.id}`,
          driverName: r.driverFirstName || r.driverName || 'Conductor Verificado',
          driverFirstName: r.driverFirstName || r.driverName,
          driverRating: typeof r.driverRating === 'number' ? r.driverRating : 0,
          driverReviewsCount: typeof r.driverReviewsCount === 'number' ? r.driverReviewsCount : 0,
          driverVerified: r.driverVerified !== false,
          driverAvatarUrl: r.driverAvatarUrl,
          carModel: r.carModel || composedVehicle || 'Vehículo verificado',
          carColor: r.carColor || '',
          durationMinutes: r.totalDurationMinutes || r.durationMinutes || 45,
          totalDistanceKm: r.totalDistanceKm,
          pickupWalkDistanceM: r.pickupWalkDistanceM,
          dropoffWalkDistanceM: r.dropoffWalkDistanceM,
          origin: r.originTitle || r.origin || params.origin || 'Origen',
          destination: r.destinationTitle || r.destination || params.destination || 'Destino',
          pricePerSeat: extractMajorArs(r.pricePerSeat, 0),
          ...(capPrice > 0 ? { capPricePerSeat: capPrice } : {}),
          availableSeats: r.availableSeats !== undefined ? r.availableSeats : (r.seatsOffered || 1),
          departureTime: r.departureTime || new Date().toISOString(),
          status: normalizedStatus,
        };
      });
    }
  } catch (err: unknown) {
    if (isAuthError(err)) {
      throw err;
    }
    throw err;
  }

  return [];
}

/**
 * Publica un nuevo viaje en ruta conectando con POST /v1/trips.
 * Exige una sesión activa y un UUID de vehículo aprobado antes de ejecutarse.
 */
export async function createTrip(payload: CreateTripPayload): Promise<ApiTrip> {
  requireActiveSession('Debes iniciar sesión antes de publicar un viaje.');

  let vehicleId = payload.vehicleId?.trim() || '';
  if (!vehicleId) {
    const vehiclesRes = await getVehicleStatus();
    const vehiclesList =
      Array.isArray(vehiclesRes.vehicles) && vehiclesRes.vehicles.length > 0
        ? vehiclesRes.vehicles
        : vehiclesRes.vehicle
          ? [vehiclesRes.vehicle]
          : [];
    const activeApproved =
      vehiclesList.find((v) => v.isActive && v.status === 'APPROVED') ||
      vehiclesList.find((v) => v.status === 'APPROVED');
    vehicleId = activeApproved?.id || '';
  }

  if (!vehicleId) {
    throw new ApiClientError(
      'VEHICLE_NOT_APPROVED',
      'Necesitas un vehículo aprobado y activo para publicar un viaje.',
      400
    );
  }

  const origCoords =
    typeof payload.originLat === 'number' && typeof payload.originLng === 'number'
      ? { lat: payload.originLat, lon: payload.originLng }
      : resolveCatalogCoordinates(payload.origin, 'caba-palermo-plaza-italia');
  const destCoords =
    typeof payload.destinationLat === 'number' && typeof payload.destinationLng === 'number'
      ? { lat: payload.destinationLat, lon: payload.destinationLng }
      : resolveCatalogCoordinates(payload.destination, 'gba-pilar-palmas');

  const normalizedStops = Array.isArray(payload.stops)
    ? payload.stops.map((s, idx) => ({
        stop_order: s.stopOrder && s.stopOrder > 0 ? s.stopOrder : idx + 1,
        location_title: s.locationTitle,
        lat: s.lat,
        lon: s.lon,
        ...(s.estimatedArrivalTime ? { estimated_arrival_time: s.estimatedArrivalTime } : {}),
      }))
    : [];

  const res = await apiClient.post<{
    message: string;
    trip: {
      id: string;
      driverId: string;
      origin?: string;
      originTitle?: string;
      destination?: string;
      destinationTitle?: string;
      pricePerSeat?: number | MoneyAmount;
      availableSeats: number;
      departureTime: string;
      status: TripStatus;
    };
  }>('/v1/trips', {
    vehicle_id: vehicleId,
    origin_title: payload.origin,
    origin_lat: origCoords.lat,
    origin_lon: origCoords.lon,
    destination_title: payload.destination,
    destination_lat: destCoords.lat,
    destination_lon: destCoords.lon,
    departure_time: payload.departureTime,
    seats_offered: payload.availableSeats,
    price_per_seat: {
      amount: Math.round(payload.pricePerSeat * 100),
      currency: 'ARS',
    },
    stops: normalizedStops,
  });

  if (res?.trip) {
    return {
      id: res.trip.id,
      driverId: res.trip.driverId,
      origin: res.trip.originTitle || res.trip.origin || payload.origin,
      destination: res.trip.destinationTitle || res.trip.destination || payload.destination,
      pricePerSeat: extractMajorArs(res.trip.pricePerSeat, payload.pricePerSeat),
      availableSeats: res.trip.availableSeats,
      departureTime: res.trip.departureTime || payload.departureTime,
      status: normalizeTripStatus(res.trip.status),
    };
  }

  return {
    id: `trip-${Date.now()}`,
    driverId: 'drv-current-user',
    origin: payload.origin,
    destination: payload.destination,
    pricePerSeat: payload.pricePerSeat,
    availableSeats: payload.availableSeats,
    departureTime: payload.departureTime,
    status: 'PUBLISHED',
  };
}

/**
 * Publica un viaje utilizando el payload de formulario completo.
 * Exige una sesión activa antes de ejecutarse.
 */
export async function publishTripApi(tripData: PublishTripPayload): Promise<StoredTrip> {
  requireActiveSession('Debes iniciar sesión antes de publicar un viaje.');

  const localParsed = new Date(`${tripData.date}T${tripData.time}:00`);
  const departureIso = Number.isNaN(localParsed.getTime())
    ? new Date(`${tripData.date}T${tripData.time}:00Z`).toISOString()
    : localParsed.toISOString();

  const created = await createTrip({
    vehicleId: tripData.vehicleId,
    origin: tripData.origin,
    destination: tripData.destination,
    originLat: tripData.originLat,
    originLng: tripData.originLng,
    destinationLat: tripData.destinationLat,
    destinationLng: tripData.destinationLng,
    stops: tripData.stops,
    pricePerSeat: tripData.price,
    availableSeats: tripData.totalSeats || 4,
    departureTime: departureIso,
  });

  return {
    id: created.id,
    origin: created.origin,
    destination: created.destination,
    date: tripData.date,
    time: tripData.time,
    price: created.pricePerSeat,
    totalSeats: tripData.totalSeats || 4,
    availableSeats: created.availableSeats,
    driver: tripData.driver || {
      name: 'Conductor',
      rating: 0,
      reviewsCount: 0,
      verified: false,
      vehicle: 'Vehículo registrado',
    },
    status: created.status || 'PUBLISHED',
    role: 'driver',
  };
}

/**
 * Finaliza un viaje publicado liberando las custodias asociadas.
 * Endpoint: POST /v1/trips/:id/complete
 */
export async function completeTripApi(tripId: string): Promise<ApiTrip> {
  requireActiveSession('Debes iniciar sesión para finalizar el viaje.');
  const res = await apiClient.post<{ message: string; status: string; trip: ApiTrip }>(
    `/v1/trips/${tripId}/complete`
  );
  return res.trip;
}

/**
 * Cancela un viaje publicado por el conductor titular.
 * Endpoint: DELETE /v1/trips/:id
 */
export async function cancelTripApi(tripId: string): Promise<StoredTrip> {
  requireActiveSession('Debes iniciar sesión para cancelar el viaje.');
  try {
    await apiClient.delete(`/v1/trips/${tripId}`);
  } catch (err: unknown) {
    if (isAuthError(err)) {
      throw err;
    }
    throw err;
  }

  return {
    id: tripId,
    origin: 'Origen',
    destination: 'Destino',
    date: toLocalDateString(),
    time: '12:00',
    price: 0,
    totalSeats: 4,
    availableSeats: 0,
    driver: 'Conductor',
    status: 'CANCELLED',
    role: 'driver',
  };
}

/**
 * Reserva asientos en un viaje.
 */
export async function bookTripApi(
  tripId: string,
  seatsToBook = 1
): Promise<{ success: boolean; trip: StoredTrip }> {
  requireActiveSession('Debes iniciar sesión para reservar un viaje.');
  const res = await apiClient.post<{
    booking?: {
      id?: string;
      status?: string;
      unitPrice?: number | MoneyAmount;
      tripSummary?: {
        tripId?: string;
        originTitle?: string;
        destinationTitle?: string;
        departureTime?: string;
        driverFullName?: string;
        vehicleModel?: string;
        vehiclePlate?: string;
      };
    };
  }>('/v1/bookings', {
    trip_id: tripId,
    seats_requested: seatsToBook,
  });

  const summary = res?.booking?.tripSummary;
  const dep = summary?.departureTime || new Date().toISOString();
  const { date, time } = splitLocalDateAndHour(dep);

  const mappedTrip: StoredTrip = {
    id: res?.booking?.id || tripId,
    origin: summary?.originTitle || 'Origen del viaje',
    destination: summary?.destinationTitle || 'Destino del viaje',
    date,
    time,
    price: extractMajorArs(res?.booking?.unitPrice, 0),
    totalSeats: 4,
    availableSeats: 0,
    driver: {
      name: summary?.driverFullName || 'Conductor',
      rating: 0,
      reviewsCount: 0,
      verified: true,
      vehicle: summary?.vehicleModel
        ? `${summary.vehicleModel}${summary.vehiclePlate ? ` • ${summary.vehiclePlate}` : ''}`
        : 'Vehículo verificado',
    },
    status: res?.booking?.status || 'CONFIRMED',
    role: 'passenger',
  };

  return { success: true, trip: mappedTrip };
}

/**
 * Actualiza el estado de un viaje ofertado (ej: 'IN_PROGRESS', 'CANCELLED', 'COMPLETED').
 */
export async function updateTripStatus(
  tripId: string,
  status: 'PUBLISHED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'
): Promise<ApiTrip> {
  requireActiveSession('Debes iniciar sesión para actualizar el viaje.');
  if (status === 'COMPLETED') {
    return completeTripApi(tripId);
  }
  if (status === 'CANCELLED') {
    await cancelTripApi(tripId);
  }

  return await apiClient.patch<ApiTrip>(`/v1/trips/${tripId}/status`, { status });
}

export const tripService = {
  createTrip,
  getTrips: fetchTripsApi,
  fetchTripsApi,
  getMyDriverTrips,
  searchTrips,
  searchTripsApi: searchTrips,
  publishTripApi,
  completeTripApi,
  bookTripApi,
  cancelTripApi,
  updateTripStatus,
};

export default tripService;

import { apiClient, ApiClientError } from './apiClient';
import { requireActiveSession } from './authService';
import type {
  Trip as ApiTrip,
  TripStatus,
  Driver,
  StoredTrip,
  PublishTripPayload,
  CreateTripPayload,
  SearchTripsParams,
  TripSearchResult,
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

const KNOWN_COORDINATES: Record<string, { lat: number; lon: number }> = {
  palermo: { lat: -34.5815, lon: -58.4208 },
  pilar: { lat: -34.4587, lon: -58.9142 },
  'la plata': { lat: -34.9215, lon: -57.9545 },
  laplata: { lat: -34.9215, lon: -57.9545 },
  cba: { lat: -31.4201, lon: -64.1888 },
  cordoba: { lat: -31.4201, lon: -64.1888 },
  córdoba: { lat: -31.4201, lon: -64.1888 },
  'villa carlos paz': { lat: -31.4241, lon: -64.4978 },
  carlospaz: { lat: -31.4241, lon: -64.4978 },
  belgrano: { lat: -34.5615, lon: -58.4565 },
  'san isidro': { lat: -34.4716, lon: -58.5275 },
  nuñez: { lat: -34.5458, lon: -58.4619 },
  nunez: { lat: -34.5458, lon: -58.4619 },
  centro: { lat: -34.6037, lon: -58.3816 },
  obelisco: { lat: -34.6037, lon: -58.3816 },
};

function resolveCoordinates(query?: string, defaultFallback = { lat: -34.6037, lon: -58.3816 }) {
  if (!query) return defaultFallback;
  const lower = query.toLowerCase();
  for (const [key, coords] of Object.entries(KNOWN_COORDINATES)) {
    if (lower.includes(key)) {
      return coords;
    }
  }
  return defaultFallback;
}

export interface SearchTripsApiResponse {
  results: Array<{
    id: string;
    driverId?: string;
    driverName?: string;
    driverRating?: number;
    driverReviewsCount?: number;
    driverVerified?: boolean;
    driverPhoneNumber?: string;
    driverPhone?: string;
    driverAvatarUrl?: string;
    carModel?: string;
    carColor?: string;
    durationMinutes?: number;
    origin?: string;
    originTitle?: string;
    destination?: string;
    destinationTitle?: string;
    pricePerSeat?: number;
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
      pricePerSeat?: number;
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
  }>;
  count: number;
}

/**
 * Consulta la lista de viajes propios del usuario conectando con GET /v1/bookings/my-bookings.
 * Exige una sesión activa.
 */
export async function fetchTripsApi(): Promise<StoredTrip[]> {
  requireActiveSession('Debes iniciar sesión para ver tus viajes.');

  try {
    const res = await apiClient.get<MyBookingsApiResponse>('/v1/bookings/my-bookings');
    if (res?.bookings && Array.isArray(res.bookings)) {
      return res.bookings.map((b) => {
        const tripData = b.trip;
        const depTime = tripData?.departureTime || b.createdAt;
        const [datePart, timePartWithZ] = depTime.split('T');
        const timePart = timePartWithZ ? timePartWithZ.substring(0, 5) : '08:00';
        const vehicleLabel =
          tripData?.vehicle ||
          (tripData?.carModel && tripData?.carPlate
            ? `${tripData.carModel} • ${tripData.carPlate}`
            : tripData?.carModel) ||
          'Sin vehículo asignado';

        return {
          id: b.id,
          origin: tripData?.originTitle || tripData?.origin || 'Origen del viaje',
          destination: tripData?.destinationTitle || tripData?.destination || 'Destino del viaje',
          date: datePart || new Date().toISOString().split('T')[0],
          time: timePart,
          price: tripData?.pricePerSeat || 0,
          totalSeats: tripData?.seatsOffered || 4,
          availableSeats: tripData?.availableSeats !== undefined ? tripData?.availableSeats : 0,
          driver: {
            name: tripData?.driverName || 'Conductor',
            rating: typeof tripData?.driverRating === 'number' ? tripData.driverRating : 0,
            reviewsCount: typeof tripData?.driverReviewsCount === 'number' ? tripData.driverReviewsCount : 0,
            verified: true,
            vehicle: vehicleLabel,
            phone: tripData?.driverPhone || '',
          },
          status: b.status || 'SCHEDULED',
          role: b.role === 'driver' ? 'driver' : 'passenger',
        };
      });
    }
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
      : resolveCoordinates(params.origin, { lat: -34.5815, lon: -58.4208 }); // Palermo default
  const destCoords =
    typeof params.destinationLat === 'number' && typeof params.destinationLng === 'number'
      ? { lat: params.destinationLat, lon: params.destinationLng }
      : resolveCoordinates(params.destination, { lat: -34.4587, lon: -58.9142 }); // Pilar default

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
      return res.results.map((r) => ({
        id: r.id,
        driverId: r.driverId || `drv-${r.id}`,
        driverName: r.driverName || 'Conductor Verificado',
        driverRating: typeof r.driverRating === 'number' ? r.driverRating : 0,
        driverReviewsCount: typeof r.driverReviewsCount === 'number' ? r.driverReviewsCount : 0,
        driverVerified: r.driverVerified !== false,
        driverPhoneNumber: r.driverPhoneNumber || r.driverPhone || '',
        driverAvatarUrl: r.driverAvatarUrl,
        carModel: r.carModel || 'Vehículo verificado',
        carColor: r.carColor || '',
        durationMinutes: r.durationMinutes || 45,
        origin: r.originTitle || r.origin || params.origin || 'Origen',
        destination: r.destinationTitle || r.destination || params.destination || 'Destino',
        pricePerSeat: r.pricePerSeat || 0,
        availableSeats: r.availableSeats !== undefined ? r.availableSeats : (r.seatsOffered || 1),
        departureTime: r.departureTime || new Date().toISOString(),
        status: (r.status === 'IN_PROGRESS' || r.status === 'COMPLETED' || r.status === 'CANCELLED'
          ? r.status
          : 'SCHEDULED') as TripStatus,
      }));
    }
  } catch (err: unknown) {
    if (isAuthError(err)) {
      throw err;
    }
    if (err instanceof ApiClientError && err.code !== 'NETWORK_ERROR') {
      throw err;
    }
    throw err;
  }

  return [];
}

/**
 * Publica un nuevo viaje en ruta conectando con POST /v1/trips.
 * Exige una sesión activa antes de ejecutarse.
 */
export async function createTrip(payload: CreateTripPayload): Promise<ApiTrip> {
  requireActiveSession('Debes iniciar sesión antes de publicar un viaje.');

  const origCoords =
    typeof payload.originLat === 'number' && typeof payload.originLng === 'number'
      ? { lat: payload.originLat, lon: payload.originLng }
      : resolveCoordinates(payload.origin, { lat: -34.5815, lon: -58.4208 });
  const destCoords =
    typeof payload.destinationLat === 'number' && typeof payload.destinationLng === 'number'
      ? { lat: payload.destinationLat, lon: payload.destinationLng }
      : resolveCoordinates(payload.destination, { lat: -34.4587, lon: -58.9142 });

  const res = await apiClient.post<{ message: string; trip: ApiTrip }>('/v1/trips', {
    vehicle_id: 'veh-active-user',
    origin_title: payload.origin,
    origin_lat: origCoords.lat,
    origin_lon: origCoords.lon,
    destination_title: payload.destination,
    destination_lat: destCoords.lat,
    destination_lon: destCoords.lon,
    departure_time: payload.departureTime,
    seats_offered: payload.availableSeats,
    price_per_seat: payload.pricePerSeat,
    stops: [],
  });

  return res.trip || {
    id: `trip-${Date.now()}`,
    driverId: 'drv-current-user',
    origin: payload.origin,
    destination: payload.destination,
    pricePerSeat: payload.pricePerSeat,
    availableSeats: payload.availableSeats,
    departureTime: payload.departureTime,
    status: 'SCHEDULED',
  };
}

/**
 * Publica un viaje utilizando el payload de formulario completo.
 * Exige una sesión activa antes de ejecutarse.
 */
export async function publishTripApi(tripData: PublishTripPayload): Promise<StoredTrip> {
  requireActiveSession('Debes iniciar sesión antes de publicar un viaje.');

  const departureIso = `${tripData.date}T${tripData.time}:00Z`;
  const created = await createTrip({
    origin: tripData.origin,
    destination: tripData.destination,
    originLat: tripData.originLat,
    originLng: tripData.originLng,
    destinationLat: tripData.destinationLat,
    destinationLng: tripData.destinationLng,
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
    status: created.status || 'SCHEDULED',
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
    // Tolerancia en vista previa
  }

  return {
    id: tripId,
    origin: 'Origen',
    destination: 'Destino',
    date: new Date().toISOString().split('T')[0],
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
      unitPrice?: number;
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
  const [datePart, timePart] = dep.split('T');

  const mappedTrip: StoredTrip = {
    id: res?.booking?.id || tripId,
    origin: summary?.originTitle || 'Origen del viaje',
    destination: summary?.destinationTitle || 'Destino del viaje',
    date: datePart || new Date().toISOString().split('T')[0],
    time: timePart ? timePart.substring(0, 5) : '08:00',
    price: res?.booking?.unitPrice || 0,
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
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'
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
  searchTrips,
  searchTripsApi: searchTrips,
  publishTripApi,
  completeTripApi,
  bookTripApi,
  cancelTripApi,
  updateTripStatus,
};

export default tripService;


import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';
import {
  tripService,
  StoredTrip as Trip,
  Driver,
  PublishTripPayload as PublishTripData,
} from '../services/tripService';
import { ApiClientError, hasValidAuthToken } from '../services/apiClient';
import { useUser } from './UserContext';

export type { Trip, Driver, PublishTripData };

export interface TripContextType {
  trips: Trip[];
  isLoading: boolean;
  error: string | null;
  publishTrip: (tripData: PublishTripData) => Promise<Trip>;
  bookTrip: (tripId: string, seatsToBook?: number) => Promise<boolean>;
  cancelTrip: (tripId: string) => Promise<void>;
  getTripById: (tripId: string) => Trip | undefined;
  refreshTrips: () => Promise<void>;
}

const TripContext = createContext<TripContextType | undefined>(undefined);

const TRIPS_STORAGE_KEY = 'thumbi_trips';

export const TripProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { isAuthenticated, isAuthChecking } = useUser();

  const [trips, setTrips] = useState<Trip[]>(() => {
    if (!hasValidAuthToken()) {
      return [];
    }
    try {
      const saved = localStorage.getItem(TRIPS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Trip[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Ignorar error de parsing
    }
    return [];
  });

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const refreshTrips = useCallback(async () => {
    if (!isAuthenticated || !hasValidAuthToken()) {
      setTrips([]);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const data = await tripService.fetchTripsApi();
      setTrips(Array.isArray(data) ? data : []);
      try {
        localStorage.setItem(TRIPS_STORAGE_KEY, JSON.stringify(Array.isArray(data) ? data : []));
      } catch {
        // Ignorar error de almacenamiento
      }
    } catch (err: unknown) {
      if (err instanceof ApiClientError && (err.code === 'UNAUTHORIZED' || err.status === 401)) {
        setTrips([]);
        setError(err.message);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Error al cargar los viajes';
      setError(msg);
      setTrips((prev) => (Array.isArray(prev) ? prev : []));
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthChecking) return;

    if (isAuthenticated && hasValidAuthToken()) {
      void refreshTrips();
    } else {
      setTrips([]);
      setError(null);
      try {
        localStorage.removeItem(TRIPS_STORAGE_KEY);
      } catch {
        // Ignorar error de almacenamiento
      }
    }
  }, [isAuthenticated, isAuthChecking, refreshTrips]);

  // Función para agregar un nuevo viaje como conductor (exige sesión activa)
  const publishTrip = async (tripData: PublishTripData): Promise<Trip> => {
    if (!isAuthenticated || !hasValidAuthToken()) {
      throw new ApiClientError('UNAUTHORIZED', 'Debes iniciar sesión antes de publicar un viaje.', 401);
    }

    setIsLoading(true);
    setError(null);
    try {
      const newTrip = await tripService.publishTripApi(tripData);
      setTrips((prevTrips) => {
        const next = [newTrip, ...prevTrips.filter((t) => t.id !== newTrip.id)];
        try {
          localStorage.setItem(TRIPS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignorar error de almacenamiento
        }
        return next;
      });
      return newTrip;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al publicar el viaje';
      setError(msg);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  // Función para reservar plazas en un viaje como pasajero (exige sesión activa)
  const bookTrip = async (tripId: string, seatsToBook = 1): Promise<boolean> => {
    if (!isAuthenticated || !hasValidAuthToken()) {
      throw new ApiClientError('UNAUTHORIZED', 'Debes iniciar sesión para reservar un viaje.', 401);
    }

    setIsLoading(true);
    setError(null);
    try {
      const result = await tripService.bookTripApi(tripId, seatsToBook);
      if (result.success) {
        setTrips((prevTrips) =>
          prevTrips.map((trip) => (trip.id === tripId ? result.trip : trip))
        );
        return true;
      }
      return false;
    } catch (err: unknown) {
      if (err instanceof ApiClientError && (err.code === 'UNAUTHORIZED' || err.status === 401)) {
        setError(err.message);
        throw err;
      }
      const msg = err instanceof Error ? err.message : 'Error al reservar el viaje';
      setError(msg);
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const cancelTrip = async (tripId: string): Promise<void> => {
    if (!isAuthenticated || !hasValidAuthToken()) {
      throw new ApiClientError('UNAUTHORIZED', 'Debes iniciar sesión para cancelar el viaje.', 401);
    }

    setIsLoading(true);
    setError(null);
    try {
      const updatedTrip = await tripService.cancelTripApi(tripId);
      setTrips((prevTrips) =>
        prevTrips.map((trip) => (trip.id === tripId ? updatedTrip : trip))
      );
    } catch (err: unknown) {
      if (err instanceof ApiClientError && (err.code === 'UNAUTHORIZED' || err.status === 401)) {
        setError(err.message);
        throw err;
      }
      const msg = err instanceof Error ? err.message : 'Error al cancelar el viaje';
      setError(msg);
      // Fallback local en caso de error no relacionado con autenticación
      setTrips((prevTrips) =>
        prevTrips.map((trip) =>
          trip.id === tripId ? { ...trip, status: 'CANCELLED' } : trip
        )
      );
    } finally {
      setIsLoading(false);
    }
  };

  const getTripById = (tripId: string): Trip | undefined => {
    return trips.find((t) => t.id === tripId);
  };

  return (
    <TripContext.Provider
      value={{
        trips,
        isLoading,
        error,
        publishTrip,
        bookTrip,
        cancelTrip,
        getTripById,
        refreshTrips,
      }}
    >
      {children}
    </TripContext.Provider>
  );
};

export const useTrips = (): TripContextType => {
  const context = useContext(TripContext);
  if (!context) {
    throw new Error('useTrips debe utilizarse dentro de un TripProvider');
  }
  return context;
};

export const useTripContext = useTrips;

export { TripContext };

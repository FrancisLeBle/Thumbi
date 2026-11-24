import React, { useState, useEffect, useMemo, useContext } from 'react';
import {
  ArrowLeft,
  Edit2,
  Check,
  Star,
  Loader2,
  Search,
  Car,
  PlusCircle,
  User,
  X,
} from 'lucide-react';
import { tripService } from '../services/tripService';
import { ApiClientError, hasValidAuthToken } from '../services/apiClient';
import { UserContext } from '../context/UserContext';
import { getErrorMessage } from '../utils/errorHelpers';
import { Toast } from '../components/Toast';
import { LocationAutocomplete } from '../components/LocationAutocomplete';
import {
  LocationOption,
  findCatalogLocation,
  isSameLocation,
} from '../services/locationService';
import type { TripSearchResult } from '../types';

export interface SearchResultsScreenProps {
  initialOrigin?: string;
  initialDestination?: string;
  initialOriginLat?: number;
  initialOriginLng?: number;
  initialDestinationLat?: number;
  initialDestinationLng?: number;
  initialDate?: string;
  initialSeats?: number;
  onBackToHome: () => void;
  onNavigateToHome?: () => void;
  onSelectTripToBook: (trip: TripSearchResult) => void;
  onNavigateToPublish: () => void;
  onNavigateToTrips: () => void;
  onNavigateToProfile: () => void;
  onRequireAuth?: (message?: string) => void;
}

type FilterType = 'cheapest' | 'earliest' | 'verified' | null;

export const SearchResultsScreen: React.FC<SearchResultsScreenProps> = ({
  initialOrigin = 'Palermo (Plaza Italia)',
  initialDestination = 'Pilar (Km 50 / Palmas del Pilar)',
  initialOriginLat,
  initialOriginLng,
  initialDestinationLat,
  initialDestinationLng,
  initialDate = '2026-09-17',
  initialSeats = 1,
  onBackToHome,
  onNavigateToHome,
  onSelectTripToBook,
  onNavigateToPublish,
  onNavigateToTrips,
  onNavigateToProfile,
  onRequireAuth,
}) => {
  const userCtx = useContext(UserContext);
  const hasActiveAuth = (userCtx ? userCtx.isAuthenticated : true) && hasValidAuthToken();

  // Manejador seguro para redirigir a HomeScreen
  const handleBackToHome = () => {
    if (!hasActiveAuth) {
      onRequireAuth?.('Debes iniciar sesión para buscar viajes.');
      return;
    }
    if (onBackToHome) {
      onBackToHome();
    } else if (onNavigateToHome) {
      onNavigateToHome();
    }
  };
  const [trips, setTrips] = useState<TripSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [activeFilter, setActiveFilter] = useState<FilterType>('cheapest');
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<{
    message: string;
    type: 'error' | 'success';
  } | null>(null);

  // Parámetros de búsqueda modificables
  const [origin, setOrigin] = useState<string>(initialOrigin);
  const [destination, setDestination] = useState<string>(initialDestination);
  const [originCoords, setOriginCoords] = useState<{ lat?: number; lng?: number }>({
    lat: initialOriginLat,
    lng: initialOriginLng,
  });
  const [destinationCoords, setDestinationCoords] = useState<{ lat?: number; lng?: number }>({
    lat: initialDestinationLat,
    lng: initialDestinationLng,
  });
  const [date, setDate] = useState<string>(initialDate);
  const [seats, setSeats] = useState<number>(initialSeats);

  // Estados temporales para modal de edición con autocompletado estricto
  const [editOriginLocation, setEditOriginLocation] = useState<LocationOption | null>(() =>
    findCatalogLocation(initialOrigin)
  );
  const [editDestinationLocation, setEditDestinationLocation] = useState<LocationOption | null>(() =>
    findCatalogLocation(initialDestination)
  );
  const [editOriginError, setEditOriginError] = useState<string | null>(null);
  const [editDestinationError, setEditDestinationError] = useState<string | null>(null);
  const [editDate, setEditDate] = useState<string>(initialDate);
  const [editSeats, setEditSeats] = useState<number>(initialSeats);

  // Sincronizar props entrantes si cambian
  useEffect(() => {
    setOrigin(initialOrigin);
    setDestination(initialDestination);
    setOriginCoords({ lat: initialOriginLat, lng: initialOriginLng });
    setDestinationCoords({ lat: initialDestinationLat, lng: initialDestinationLng });
    setDate(initialDate);
    setSeats(initialSeats);
    setEditOriginLocation(
      findCatalogLocation(initialOrigin) ||
        (typeof initialOriginLat === 'number' && typeof initialOriginLng === 'number'
          ? {
              id: 'custom-origin',
              label: initialOrigin,
              city: initialOrigin,
              province: 'Argentina',
              lat: initialOriginLat,
              lng: initialOriginLng,
            }
          : null)
    );
    setEditDestinationLocation(
      findCatalogLocation(initialDestination) ||
        (typeof initialDestinationLat === 'number' && typeof initialDestinationLng === 'number'
          ? {
              id: 'custom-dest',
              label: initialDestination,
              city: initialDestination,
              province: 'Argentina',
              lat: initialDestinationLat,
              lng: initialDestinationLng,
            }
          : null)
    );
    setEditOriginError(null);
    setEditDestinationError(null);
    setEditDate(initialDate);
    setEditSeats(initialSeats);
  }, [
    initialOrigin,
    initialDestination,
    initialOriginLat,
    initialOriginLng,
    initialDestinationLat,
    initialDestinationLng,
    initialDate,
    initialSeats,
  ]);

  // Carga de viajes desde tripService (solo con sesión activa)
  useEffect(() => {
    let isMounted = true;
    async function fetchTrips() {
      if (!hasActiveAuth) {
        if (isMounted) {
          setTrips([]);
          setIsLoading(false);
        }
        onRequireAuth?.('Debes iniciar sesión antes de buscar viajes.');
        return;
      }

      setIsLoading(true);
      try {
        const results = await tripService.searchTrips({
          origin,
          destination,
          originLat: originCoords.lat,
          originLng: originCoords.lng,
          destinationLat: destinationCoords.lat,
          destinationLng: destinationCoords.lng,
          date,
          seats,
        });

        if (isMounted) {
          setTrips(results);
        }
      } catch (err: unknown) {
        if (!isMounted) return;

        if (err instanceof ApiClientError && (err.code === 'UNAUTHORIZED' || err.status === 401 || err.status === 403)) {
          const msg = getErrorMessage(err.code, err.message);
          setTrips([]);
          setToast({ message: msg, type: 'error' });
          onRequireAuth?.(msg);
          return;
        }

        const msg =
          err instanceof ApiClientError
            ? getErrorMessage(err.code, err.message)
            : 'No se pudieron obtener los viajes disponibles.';
        setTrips([]);
        setToast({ message: msg, type: 'error' });
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    void fetchTrips();
    return () => {
      isMounted = false;
    };
  }, [
    origin,
    destination,
    originCoords.lat,
    originCoords.lng,
    destinationCoords.lat,
    destinationCoords.lng,
    date,
    seats,
    hasActiveAuth,
    onRequireAuth,
  ]);

  // Aplicar ordenamiento y filtros
  const sortedAndFilteredTrips = useMemo(() => {
    let result = [...trips];

    if (activeFilter === 'verified') {
      result = result.filter((t) => t.driverVerified);
    }

    if (activeFilter === 'cheapest') {
      result.sort((a, b) => a.pricePerSeat - b.pricePerSeat);
    } else if (activeFilter === 'earliest') {
      result.sort((a, b) => new Date(a.departureTime).getTime() - new Date(b.departureTime).getTime());
    }

    return result;
  }, [trips, activeFilter]);

  const handleFilterToggle = (filter: FilterType) => {
    if (activeFilter === filter) {
      setActiveFilter(null);
    } else {
      setActiveFilter(filter);
    }
  };

  const hasEditSameLocationError = isSameLocation(editOriginLocation, editDestinationLocation);
  const effectiveEditDestinationError =
    editDestinationError ||
    (hasEditSameLocationError ? 'El origen y el destino no pueden ser la misma ubicación.' : null);

  const handleApplyEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasActiveAuth) {
      setIsEditModalOpen(false);
      onRequireAuth?.('Debes iniciar sesión antes de buscar viajes.');
      return;
    }

    if (!editOriginLocation) {
      setEditOriginError('Seleccioná una ciudad o punto de la lista.');
    }
    if (!editDestinationLocation) {
      setEditDestinationError('Seleccioná una ciudad o punto de la lista.');
    }
    if (!editOriginLocation || !editDestinationLocation) {
      return;
    }
    if (isSameLocation(editOriginLocation, editDestinationLocation)) {
      setEditDestinationError('El origen y el destino no pueden ser la misma ubicación.');
      return;
    }

    setOrigin(editOriginLocation.label);
    setDestination(editDestinationLocation.label);
    setOriginCoords({ lat: editOriginLocation.lat, lng: editOriginLocation.lng });
    setDestinationCoords({ lat: editDestinationLocation.lat, lng: editDestinationLocation.lng });
    setDate(editDate);
    setSeats(editSeats);
    setIsEditModalOpen(false);
  };

  const formatHour = (isoStr: string) => {
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return '18:30';
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    } catch {
      return '18:30';
    }
  };

  const calculateArrivalHour = (isoStr: string, durationMinutes: number) => {
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return '19:15';
      const arrival = new Date(d.getTime() + durationMinutes * 60 * 1000);
      return arrival.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    } catch {
      return '19:15';
    }
  };

  const getDriverInitials = (name: string) => {
    const parts = name.trim().split(' ');
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return name.slice(0, 2).toUpperCase() || 'CM';
  };

  // Resumen de ruta simplificada para el header
  const cleanRouteName = (place: string) => {
    return place.split('(')[0].trim();
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#F7F9FA] text-[#1A1A1A] font-sans">
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
      {/* Device Viewport */}
      <div className="w-full flex-1 flex flex-col max-w-2xl mx-auto relative select-none">
        {/* BEGIN: Search Results Header */}
        <section className="w-full bg-[#F7F9FA] px-4 pt-3 pb-2 shrink-0 border-b border-gray-200" data-purpose="search-header">
          <div className="flex items-center justify-between">
            {/* Back Arrow Button - Redirige explícitamente a HomeScreen */}
            <button
              id="back-to-home-btn"
              aria-label="Volver a Inicio"
              type="button"
              onClick={handleBackToHome}
              className="w-9 h-9 flex items-center justify-start text-[#00A896] hover:opacity-80 active:opacity-60 transition cursor-pointer"
            >
              <ArrowLeft className="w-6 h-6 stroke-[2.2]" />
            </button>

            {/* Route Origin, Destination and Details */}
            <div className="text-center flex-1 px-2">
              <h1 className="text-[17px] font-bold text-[#1A1A1A] leading-tight tracking-tight truncate">
                {cleanRouteName(origin)} → {cleanRouteName(destination)}
              </h1>
              <p className="text-[13px] text-[#6B7280] font-normal mt-0.5">
                {date === '2026-09-17' ? 'Hoy, 18:30 hs' : date} • {seats}{' '}
                {seats === 1 ? 'pasajero' : 'pasajeros'}
              </p>
            </div>

            {/* Edit Parameters Button */}
            <button
              id="edit-search-btn"
              aria-label="Editar búsqueda"
              type="button"
              onClick={() => setIsEditModalOpen(true)}
              className="w-9 h-9 flex items-center justify-end text-[#00A896] hover:opacity-80 active:opacity-60 transition cursor-pointer"
            >
              <Edit2 className="w-5 h-5 stroke-[2]" />
            </button>
          </div>
        </section>
        {/* END: Search Results Header */}

        {/* BEGIN: Quick Filter Chips */}
        <nav className="w-full pb-3 shrink-0" data-purpose="filter-chips">
          <div
            className="flex space-x-2.5 overflow-x-auto px-4 items-center"
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
            {/* Chip 1: Más barato */}
            <button
              id="filter-cheapest-btn"
              type="button"
              onClick={() => handleFilterToggle('cheapest')}
              className={`whitespace-nowrap px-4 py-1.5 rounded-full text-[13px] font-medium transition cursor-pointer ${
                activeFilter === 'cheapest'
                  ? 'bg-[#00A896] text-white shadow-sm'
                  : 'bg-white border border-[#E5E7EB] text-[#1A1A1A] hover:bg-gray-50'
              }`}
            >
              Más barato
            </button>

            {/* Chip 2: Salida más cercana */}
            <button
              id="filter-earliest-btn"
              type="button"
              onClick={() => handleFilterToggle('earliest')}
              className={`whitespace-nowrap px-4 py-1.5 rounded-full text-[13px] font-medium transition cursor-pointer ${
                activeFilter === 'earliest'
                  ? 'bg-[#00A896] text-white shadow-sm'
                  : 'bg-white border border-[#E5E7EB] text-[#1A1A1A] hover:bg-gray-50'
              }`}
            >
              Salida más cercana
            </button>

            {/* Chip 3: Conductor verificado */}
            <button
              id="filter-verified-btn"
              type="button"
              onClick={() => handleFilterToggle('verified')}
              className={`whitespace-nowrap px-4 py-1.5 rounded-full text-[13px] font-medium transition cursor-pointer ${
                activeFilter === 'verified'
                  ? 'bg-[#00A896] text-white shadow-sm'
                  : 'bg-white border border-[#E5E7EB] text-[#1A1A1A] hover:bg-gray-50'
              }`}
            >
              Conductor verificado
            </button>
          </div>
        </nav>
        {/* END: Quick Filter Chips */}

        {/* BEGIN: Rides List (Scrollable Area) */}
        <main
          className="flex-1 overflow-y-auto px-4 pb-4 space-y-3.5"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          data-purpose="rides-list"
        >
          {isLoading ? (
            <div className="space-y-3 pt-2">
              <div className="py-3 flex items-center justify-center gap-2.5 text-center bg-white/80 backdrop-blur-xs rounded-xl border border-slate-100 mb-1">
                <Loader2 className="w-4 h-4 animate-spin text-[#00A896]" />
                <span className="text-xs font-medium text-[#6B7280]">
                  Buscando los mejores viajes disponibles...
                </span>
              </div>
              {[1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="bg-white rounded-[16px] p-4 shadow-[0px_2px_8px_rgba(0,0,0,0.04)] border border-gray-100 animate-pulse space-y-3.5"
                >
                  {/* Top Bar Skeleton */}
                  <div className="flex items-center justify-between pb-2 border-b border-gray-100">
                    <div className="h-4 w-28 bg-slate-200 rounded-md" />
                    <div className="h-6 w-20 bg-slate-200 rounded-full" />
                  </div>
                  {/* Route Skeleton */}
                  <div className="flex items-center space-x-3 py-1">
                    <div className="flex flex-col items-center justify-center space-y-1">
                      <div className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                      <div className="w-0.5 h-5 bg-slate-200" />
                      <div className="w-2.5 h-2.5 rounded-full bg-slate-300" />
                    </div>
                    <div className="space-y-2 flex-1">
                      <div className="h-3.5 w-3/4 bg-slate-200 rounded" />
                      <div className="h-3.5 w-1/2 bg-slate-200 rounded" />
                    </div>
                  </div>
                  {/* Driver & seats skeleton */}
                  <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                    <div className="flex items-center space-x-2.5">
                      <div className="w-9 h-9 rounded-full bg-slate-200" />
                      <div className="space-y-1">
                        <div className="h-3 w-20 bg-slate-200 rounded" />
                        <div className="h-2.5 w-28 bg-slate-100 rounded" />
                      </div>
                    </div>
                    <div className="h-6 w-24 bg-slate-100 rounded-lg" />
                  </div>
                </div>
              ))}
            </div>
          ) : sortedAndFilteredTrips.length === 0 ? (
            <div className="bg-white rounded-2xl p-6 text-center shadow-xs border border-gray-100 my-6">
              <div className="w-12 h-12 rounded-full bg-[#E6F7F5] text-[#00A896] flex items-center justify-center mx-auto mb-3">
                <Search className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-[#1A1A1A] mb-1">
                No hay viajes para este filtro
              </h3>
              <p className="text-xs text-[#6B7280] mb-4">
                Prueba desactivando los filtros aplicados o modificando el horario.
              </p>
              <button
                type="button"
                onClick={() => setActiveFilter(null)}
                className="bg-[#00A896] text-white text-xs font-semibold px-4 py-2 rounded-xl hover:bg-[#008F80] transition"
              >
                Ver todos los viajes
              </button>
            </div>
          ) : (
            sortedAndFilteredTrips.map((trip) => {
              const startHour = formatHour(trip.departureTime);
              const arrivalHour = calculateArrivalHour(
                trip.departureTime,
                trip.durationMinutes || 45
              );
              const formattedPrice = `$${trip.pricePerSeat.toLocaleString('es-AR')}`;
              const vehicleText = `${trip.carModel}${trip.carColor ? ` • ${trip.carColor}` : ''}`;
              const seatsAvailableText = `${trip.availableSeats} ${
                trip.availableSeats === 1 ? 'lugar disponible' : 'lugares disponibles'
              }`;

              return (
                <article
                  key={trip.id}
                  onClick={() => {
                    if (!hasActiveAuth) {
                      onRequireAuth?.('Debes iniciar sesión para reservar un viaje.');
                      return;
                    }
                    onSelectTripToBook(trip);
                  }}
                  className="bg-white rounded-xl p-4 shadow-[0px_2px_8px_rgba(0,0,0,0.04)] border border-gray-100/60 cursor-pointer active:scale-[0.99] transition-all hover:border-[#00A896]/40 group"
                >
                  {/* Row 1: Time, Duration & Price */}
                  <div className="flex justify-between items-baseline mb-3">
                    <div className="flex items-center space-x-2">
                      <span className="text-base font-bold text-[#1A1A1A] tracking-tight">
                        {startHour} → {arrivalHour}
                      </span>
                      <span className="text-[13px] text-[#6B7280] font-normal">
                        {trip.durationMinutes || 45} min
                      </span>
                    </div>
                    <span className="text-[18px] font-bold text-[#00A896] tracking-tight">
                      {formattedPrice}
                    </span>
                  </div>

                  {/* Row 2: Driver Info & Verification Badge */}
                  <div className="flex items-center justify-between mb-2.5">
                    <div className="flex items-center space-x-2.5">
                      {/* Driver Avatar */}
                      <div className="w-9 h-9 rounded-full bg-[#E5E7EB] text-[#4B5563] text-xs font-semibold flex items-center justify-center">
                        {getDriverInitials(trip.driverName)}
                      </div>
                      {/* Name & Rating */}
                      <div>
                        <div className="flex items-center space-x-1.5">
                          <span className="text-sm font-semibold text-[#1A1A1A] leading-none">
                            {trip.driverName}
                          </span>
                        </div>
                        <div className="flex items-center mt-1 text-[12px] text-[#1A1A1A] font-medium">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400 mr-1" />
                          <span>{trip.driverRating.toFixed(1)}</span>
                        </div>
                      </div>
                    </div>

                    {/* Verified DNI Badge */}
                    {trip.driverVerified && (
                      <div className="bg-[#E6F7F5] text-[#00A896] text-[11px] font-bold px-2.5 py-1 rounded-full flex items-center space-x-1">
                        <Check className="w-3 h-3 stroke-[3]" />
                        <span>DNI Verificado</span>
                      </div>
                    )}
                  </div>

                  {/* Row 3: Vehicle Description */}
                  <p className="text-[13px] text-[#6B7280] mb-3 font-normal">
                    {vehicleText}
                  </p>

                  {/* Row 4: Seats Availability Pill */}
                  <div className="flex items-center">
                    <span className="inline-block bg-[#E6F7F5] text-[#00A896] text-[12px] font-medium px-3 py-1 rounded-md">
                      {seatsAvailableText}
                    </span>
                  </div>
                </article>
              );
            })
          )}
        </main>
        {/* END: Rides List */}

        {/* Modal / Sheet: Editar Búsqueda In-Situ */}
        {isEditModalOpen && (
          <div className="absolute inset-0 bg-black/50 z-50 flex items-end justify-center animate-fadeIn">
            <div className="w-full bg-white rounded-t-3xl p-5 shadow-2xl border-t border-gray-100">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                <h3 className="font-bold text-base text-[#1A1A1A]">Modificar búsqueda</h3>
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="p-1 rounded-full text-gray-400 hover:text-gray-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleApplyEdit} className="space-y-3 pt-3">
                <LocationAutocomplete
                  id="edit-search-origin"
                  label="Origen"
                  placeholder="Ej: Palermo, CABA"
                  iconType="origin"
                  value={editOriginLocation}
                  onChange={(loc) => {
                    setEditOriginLocation(loc);
                    setEditOriginError(null);
                  }}
                  error={editOriginError}
                />

                <LocationAutocomplete
                  id="edit-search-destination"
                  label="Destino"
                  placeholder="Ej: Pilar, Buenos Aires"
                  iconType="destination"
                  value={editDestinationLocation}
                  onChange={(loc) => {
                    setEditDestinationLocation(loc);
                    setEditDestinationError(null);
                  }}
                  error={effectiveEditDestinationError}
                />

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-gray-500 block mb-1">
                      Fecha
                    </label>
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="w-full bg-gray-50 rounded-xl px-3 py-2 text-xs text-gray-800 border border-gray-200 focus:border-[#00A896] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-gray-500 block mb-1">
                      Asientos
                    </label>
                    <div className="flex items-center justify-between bg-gray-50 border border-gray-200 rounded-xl px-2 py-1">
                      <button
                        type="button"
                        onClick={() => setEditSeats(Math.max(1, editSeats - 1))}
                        className="w-7 h-7 rounded-lg bg-gray-200 text-gray-700 font-bold"
                      >
                        -
                      </button>
                      <span className="text-sm font-bold text-[#00A896]">{editSeats}</span>
                      <button
                        type="button"
                        onClick={() => setEditSeats(Math.min(4, editSeats + 1))}
                        className="w-7 h-7 rounded-lg bg-gray-200 text-gray-700 font-bold"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>

                <div className="pt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditModalOpen(false);
                      handleBackToHome();
                    }}
                    className="w-1/2 py-3 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                  >
                    Volver a Inicio
                  </button>
                  <button
                    type="submit"
                    disabled={!editOriginLocation || !editDestinationLocation || hasEditSameLocationError}
                    className="w-1/2 py-3 rounded-xl bg-[#00A896] hover:bg-[#008F80] text-white text-xs font-semibold shadow-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Actualizar
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* BEGIN: Bottom Navigation Bar */}
        <footer
          className="w-full bg-white shadow-[0px_-1px_0px_rgba(0,0,0,0.05)] pt-2 pb-5 px-4 shrink-0 flex flex-col z-20 border-t border-gray-100"
          data-purpose="bottom-tab-bar"
        >
          <div className="grid grid-cols-4 items-center text-center">
            {/* Tab 1: Buscar / Inicio */}
            <button
              id="results-nav-home-btn"
              type="button"
              onClick={handleBackToHome}
              aria-current="page"
              className="flex flex-col items-center justify-center group cursor-pointer focus:outline-none"
            >
              <Search className="w-5 h-5 text-[#00A896] stroke-[2.4]" />
              <span className="text-[11px] font-semibold text-[#00A896] mt-1">Buscar</span>
            </button>

            {/* Tab 2: Mis Viajes */}
            <button
              type="button"
              onClick={() => {
                if (!hasActiveAuth) {
                  onRequireAuth?.('Debes iniciar sesión para ver tus viajes.');
                  return;
                }
                onNavigateToTrips();
              }}
              className="flex flex-col items-center justify-center group cursor-pointer focus:outline-none"
            >
              <Car className="w-5 h-5 text-gray-400 group-hover:text-gray-600 transition" />
              <span className="text-[11px] font-medium text-gray-400 group-hover:text-gray-600 transition mt-1">
                Mis Viajes
              </span>
            </button>

            {/* Tab 3: Publicar */}
            <button
              type="button"
              onClick={() => {
                if (!hasActiveAuth) {
                  onRequireAuth?.('Debes iniciar sesión antes de publicar un viaje.');
                  return;
                }
                onNavigateToPublish();
              }}
              className="flex flex-col items-center justify-center group cursor-pointer focus:outline-none"
            >
              <PlusCircle className="w-5 h-5 text-gray-400 group-hover:text-gray-600 transition" />
              <span className="text-[11px] font-medium text-gray-400 group-hover:text-gray-600 transition mt-1">
                Publicar
              </span>
            </button>

            {/* Tab 4: Perfil */}
            <button
              type="button"
              onClick={() => {
                if (!hasActiveAuth) {
                  onRequireAuth?.('Debes iniciar sesión para ver tu perfil.');
                  return;
                }
                onNavigateToProfile();
              }}
              className="flex flex-col items-center justify-center group cursor-pointer focus:outline-none"
            >
              <User className="w-5 h-5 text-gray-400 group-hover:text-gray-600 transition" />
              <span className="text-[11px] font-medium text-gray-400 group-hover:text-gray-600 transition mt-1">
                Perfil
              </span>
            </button>
          </div>
        </footer>
        {/* END: Bottom Navigation Bar */}
      </div>
    </div>
  );
};

export default SearchResultsScreen;

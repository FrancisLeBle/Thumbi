import React, { useCallback, useContext, useEffect, useState } from 'react';
import {
  Bell,
  Calendar,
  Users,
  ChevronDown,
  Loader2,
} from 'lucide-react';
import { tripService } from '../services/tripService';
import { userService } from '../services/userService';
import { ApiClientError, hasValidAuthToken } from '../services/apiClient';
import { UserContext } from '../context/UserContext';
import { getErrorMessage } from '../utils/errorHelpers';
import {
  formatRelativeTripDate,
  getTodayLocalDate,
  getTomorrowLocalDate,
} from '../utils/dateHelpers';
import { Toast } from '../components/Toast';
import { LocationAutocomplete } from '../components/LocationAutocomplete';
import { NotificationsModal } from '../components/NotificationsModal';
import {
  LocationOption,
  findCatalogLocation,
  isSameLocation,
} from '../services/locationService';
import type { NotificationItem } from '../types';

export interface SearchQueryParams {
  origin: string;
  destination: string;
  originLat: number;
  originLng: number;
  destinationLat: number;
  destinationLng: number;
  date: string;
  seats: number;
}

export interface HomeScreenProps {
  userName?: string;
  isDriver?: boolean;
  onSearch?: (params: SearchQueryParams) => void;
  onNavigateToPublish?: () => void;
  onNavigateToTrips?: () => void;
  onNavigateToProfile?: () => void;
  onLogout?: () => void;
  onLoginClick?: () => void;
  onRegisterClick?: () => void;
  onRequireAuth?: (message?: string) => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  userName = 'Sofía',
  onSearch,
  onLoginClick,
  onRequireAuth,
}) => {
  const userCtx = useContext(UserContext);
  const [originLocation, setOriginLocation] = useState<LocationOption | null>(() =>
    findCatalogLocation('caba-palermo-plaza-italia')
  );
  const [destinationLocation, setDestinationLocation] = useState<LocationOption | null>(() =>
    findCatalogLocation('gba-pilar-palmas')
  );
  const [originError, setOriginError] = useState<string | null>(null);
  const [destinationError, setDestinationError] = useState<string | null>(null);
  const [date, setDate] = useState<string>(() => getTodayLocalDate());
  const [seats, setSeats] = useState<number>(1);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [showDatePicker, setShowDatePicker] = useState<boolean>(false);
  const [showSeatsPicker, setShowSeatsPicker] = useState<boolean>(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState<number>(0);
  const [isNotificationsModalOpen, setIsNotificationsModalOpen] = useState<boolean>(false);
  const [isLoadingNotifications, setIsLoadingNotifications] = useState<boolean>(false);
  const [notificationsError, setNotificationsError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: 'error' | 'success';
  } | null>(null);

  const hasActiveAuth = (userCtx ? userCtx.isAuthenticated : true) && hasValidAuthToken();
  const hasSameLocationError = isSameLocation(originLocation, destinationLocation);
  const effectiveDestinationError =
    destinationError ||
    (hasSameLocationError ? 'El origen y el destino no pueden ser la misma ubicación.' : null);
  const canSubmitSearch = Boolean(originLocation && destinationLocation && !hasSameLocationError);

  const fetchNotifications = useCallback(async () => {
    if (!hasActiveAuth) {
      setNotifications([]);
      setUnreadNotificationsCount(0);
      return;
    }
    setIsLoadingNotifications(true);
    setNotificationsError(null);
    try {
      const res = await userService.listNotifications(25, 0);
      setNotifications(res.items);
      setUnreadNotificationsCount(res.unreadCount);
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No pudimos cargar tus notificaciones.';
      setNotificationsError(msg);
    } finally {
      setIsLoadingNotifications(false);
    }
  }, [hasActiveAuth]);

  useEffect(() => {
    void fetchNotifications();
  }, [fetchNotifications]);

  const handleMarkNotificationRead = async (notificationId: string) => {
    const prevItems = notifications;
    const prevUnread = unreadNotificationsCount;
    const target = notifications.find((n) => n.id === notificationId);
    if (!target || target.isRead) return;

    setNotifications((items) =>
      items.map((item) =>
        item.id === notificationId
          ? { ...item, isRead: true, readAt: new Date().toISOString() }
          : item
      )
    );
    setUnreadNotificationsCount((count) => Math.max(0, count - 1));

    try {
      await userService.markNotificationRead(notificationId);
    } catch (err: unknown) {
      setNotifications(prevItems);
      setUnreadNotificationsCount(prevUnread);
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No se pudo marcar la notificación como leída.';
      setToast({ message: msg, type: 'error' });
    }
  };

  const redirectToLogin = (message: string) => {
    setToast({ message, type: 'error' });
    if (onRequireAuth) {
      onRequireAuth(message);
    } else if (onLoginClick) {
      onLoginClick();
    }
  };

  // Iniciales del usuario
  const initials = userName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .substring(0, 2)
    .toUpperCase() || 'SF';

  // Autocompletado de rutas frecuentes con coordenadas reales del catálogo
  const handleFrequentRouteClick = (origId: string, destId: string, label: string) => {
    const orig = findCatalogLocation(origId);
    const dest = findCatalogLocation(destId);
    if (orig) {
      setOriginLocation(orig);
      setOriginError(null);
    }
    if (dest) {
      setDestinationLocation(dest);
      setDestinationError(null);
    }
    setToast({
      message: `Ruta frecuente seleccionada: ${label}`,
      type: 'success',
    });
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;

    if (!hasActiveAuth) {
      redirectToLogin('Debes iniciar sesión antes de buscar viajes.');
      return;
    }

    if (!originLocation) {
      setOriginError('Seleccioná una ciudad o punto de la lista.');
    }
    if (!destinationLocation) {
      setDestinationError('Seleccioná una ciudad o punto de la lista.');
    }

    if (!originLocation || !destinationLocation) {
      setToast({
        message: 'Seleccioná un origen y un destino válidos de la lista.',
        type: 'error',
      });
      return;
    }

    if (isSameLocation(originLocation, destinationLocation)) {
      setDestinationError('El origen y el destino no pueden ser la misma ubicación.');
      setToast({
        message: 'El origen y el destino deben ser lugares diferentes.',
        type: 'error',
      });
      return;
    }

    setIsLoading(true);

    try {
      // Invocamos la búsqueda en el servicio enviando las coordenadas seleccionadas
      await tripService.searchTrips({
        origin: originLocation.label,
        destination: destinationLocation.label,
        originLat: originLocation.lat,
        originLng: originLocation.lng,
        destinationLat: destinationLocation.lat,
        destinationLng: destinationLocation.lng,
        date,
        seats,
      });

      if (onSearch) {
        onSearch({
          origin: originLocation.label,
          destination: destinationLocation.label,
          originLat: originLocation.lat,
          originLng: originLocation.lng,
          destinationLat: destinationLocation.lat,
          destinationLng: destinationLocation.lng,
          date,
          seats,
        });
      }
    } catch (err: unknown) {
      if (err instanceof ApiClientError && (err.code === 'UNAUTHORIZED' || err.status === 401 || err.status === 403)) {
        redirectToLogin(getErrorMessage(err.code, err.message));
        return;
      }

      const errorMsg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : err instanceof Error
            ? err.message
            : 'No se pudo completar la búsqueda. Inténtalo nuevamente.';

      setToast({
        message: errorMsg,
        type: 'error',
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#F7F9FA] text-[#1A1A1A] font-sans">
      {/* Toast de Notificaciones */}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}

      {/* Main App Container */}
      <div className="w-full flex-1 flex flex-col max-w-2xl mx-auto relative select-none">
        {/* Scrollable Content Area */}
        <main
          className="flex-1 overflow-y-auto px-4 sm:px-6 pt-4 pb-28"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          data-purpose="main-content"
        >
          {/* BEGIN: HeaderGreeting */}
          <section className="flex items-center justify-between mb-5" data-purpose="user-greeting">
            <div className="flex items-center space-x-3.5">
              {/* Avatar SF with Teal Background */}
              <div className="w-12 h-12 rounded-full bg-[#00A896] flex items-center justify-center text-white font-bold text-lg shadow-sm shrink-0">
                {initials}
              </div>
              {/* Title & Subtitle */}
              <div className="flex flex-col">
                <h1 className="text-xl font-bold text-gray-900 leading-tight tracking-tight">
                  ¡Hola, {userName}!
                </h1>
                <p className="text-sm text-gray-500 mt-0.5">
                  ¿A dónde quieres ir hoy?
                </p>
              </div>
            </div>

            {/* Notification Bell Button */}
            <button
              aria-label="Notificaciones"
              type="button"
              onClick={() => {
                if (!hasActiveAuth) {
                  redirectToLogin('Debes iniciar sesión para ver tus notificaciones.');
                  return;
                }
                setIsNotificationsModalOpen(true);
                void fetchNotifications();
              }}
              className="relative w-11 h-11 rounded-full bg-white flex items-center justify-center text-gray-700 shadow-sm border border-gray-100 hover:bg-gray-50 active:scale-95 transition-all cursor-pointer"
            >
              <Bell className="w-5 h-5 text-gray-700" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#00A896] text-white text-[10px] font-bold flex items-center justify-center shadow-xs">
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              )}
            </button>
          </section>
          {/* END: HeaderGreeting */}

          <NotificationsModal
            isOpen={isNotificationsModalOpen}
            onClose={() => setIsNotificationsModalOpen(false)}
            notifications={notifications}
            unreadCount={unreadNotificationsCount}
            isLoading={isLoadingNotifications}
            errorMessage={notificationsError}
            onMarkAsRead={handleMarkNotificationRead}
            onRefresh={() => void fetchNotifications()}
          />

          {/* BEGIN: SearchFormCard */}
          <section
            className="bg-white rounded-2xl p-4 shadow-[0px_4px_20px_rgba(0,0,0,0.05)] border border-gray-100/70 mb-6"
            data-purpose="search-card"
          >
            <form onSubmit={handleSearchSubmit} className="space-y-3.5">
              {/* Field: Origen */}
              <LocationAutocomplete
                id="home-origin-autocomplete"
                label="Origen"
                aria-label="Origen del viaje"
                placeholder="Ej: Palermo, CABA"
                iconType="origin"
                value={originLocation}
                onChange={(loc) => {
                  setOriginLocation(loc);
                  setOriginError(null);
                }}
                error={originError}
              />

              {/* Field: Destino */}
              <LocationAutocomplete
                id="home-destination-autocomplete"
                label="Destino"
                aria-label="Destino del viaje"
                placeholder="Ej: Pilar, Buenos Aires"
                iconType="destination"
                value={destinationLocation}
                onChange={(loc) => {
                  setDestinationLocation(loc);
                  setDestinationError(null);
                }}
                error={effectiveDestinationError}
              />

              {/* 2 Columns Grid: Fecha & Asientos */}
              <div className="grid grid-cols-2 gap-3 pt-0.5">
                {/* Column 1: Fecha */}
                <div className="space-y-1 relative">
                  <label className="text-xs font-semibold text-gray-500 tracking-wide ml-0.5 block">
                    Fecha
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowDatePicker(!showDatePicker)}
                    className="w-full flex items-center justify-between bg-[#F7F9FA] rounded-xl px-3 py-3 cursor-pointer hover:bg-gray-100 transition-colors text-left"
                  >
                    <div className="flex items-center min-w-0">
                      <Calendar className="w-4 h-4 text-gray-500 mr-2 shrink-0" />
                      <span className="text-xs font-medium text-gray-800 truncate">
                        {formatRelativeTripDate(date)}
                      </span>
                    </div>
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  </button>

                  {/* Inline Date Selector */}
                  {showDatePicker && (
                    <div className="absolute top-full left-0 mt-1 z-30 bg-white border border-gray-200 rounded-xl p-3 shadow-lg w-52 space-y-2">
                      <span className="text-[11px] font-semibold text-gray-600">Seleccionar fecha:</span>
                      <input
                        type="date"
                        value={date}
                        onChange={(e) => {
                          setDate(e.target.value);
                          setShowDatePicker(false);
                        }}
                        className="w-full text-xs p-1.5 border border-gray-200 rounded-lg bg-gray-50"
                      />
                      <div className="flex gap-1 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setDate(getTodayLocalDate());
                            setShowDatePicker(false);
                          }}
                          className="text-[10px] bg-[#E6F6F4] text-[#00A896] px-2 py-1 rounded font-medium hover:bg-[#00A896] hover:text-white transition"
                        >
                          Hoy
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDate(getTomorrowLocalDate());
                            setShowDatePicker(false);
                          }}
                          className="text-[10px] bg-gray-100 text-gray-700 px-2 py-1 rounded font-medium hover:bg-gray-200 transition"
                        >
                          Mañana
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Column 2: Asientos */}
                <div className="space-y-1 relative">
                  <label className="text-xs font-semibold text-gray-500 tracking-wide ml-0.5 block">
                    Asientos
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowSeatsPicker(!showSeatsPicker)}
                    className="w-full flex items-center justify-between bg-[#F7F9FA] rounded-xl px-3 py-3 cursor-pointer hover:bg-gray-100 transition-colors text-left"
                  >
                    <div className="flex items-center min-w-0">
                      <Users className="w-4 h-4 text-gray-500 mr-2 shrink-0" />
                      <span className="text-xs font-medium text-gray-800 truncate">
                        {seats} {seats === 1 ? 'pasajero' : 'pasajeros'}
                      </span>
                    </div>
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  </button>

                  {/* Inline Seats Counter Popover */}
                  {showSeatsPicker && (
                    <div className="absolute top-full right-0 mt-1 z-30 bg-white border border-gray-200 rounded-xl p-3 shadow-lg w-44">
                      <span className="text-[11px] font-semibold text-gray-600 block mb-2">
                        Plazas a reservar:
                      </span>
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          disabled={seats <= 1}
                          onClick={() => setSeats(Math.max(1, seats - 1))}
                          className="w-7 h-7 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold disabled:opacity-40 transition"
                        >
                          -
                        </button>
                        <span className="font-bold text-sm text-[#00A896]">{seats}</span>
                        <button
                          type="button"
                          disabled={seats >= 4}
                          onClick={() => setSeats(Math.min(4, seats + 1))}
                          className="w-7 h-7 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold disabled:opacity-40 transition"
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowSeatsPicker(false)}
                        className="w-full mt-2 text-[11px] text-center text-[#00A896] font-semibold hover:underline"
                      >
                        Aceptar
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Primary Action Button */}
              <div className="pt-2">
                <button
                  id="search-trips-submit-btn"
                  type="submit"
                  disabled={isLoading || !canSubmitSearch}
                  className="w-full bg-[#00A896] hover:bg-[#009081] active:scale-[0.99] text-white font-semibold text-[15px] py-3.5 rounded-xl shadow-[0px_4px_12px_rgba(0,168,150,0.25)] transition-all duration-150 flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isLoading ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Buscando viajes...</span>
                    </span>
                  ) : (
                    'Buscar viajes'
                  )}
                </button>
              </div>
            </form>
          </section>
          {/* END: SearchFormCard */}

          {/* BEGIN: FrequentRoutesSection */}
          <section className="space-y-3" data-purpose="frequent-routes">
            <h2 className="text-base font-bold text-gray-900 tracking-tight">
              Tus rutas frecuentes
            </h2>

            {/* Horizontal scrollable chips row */}
            <div
              className="flex space-x-2.5 overflow-x-auto pb-1 -mx-5 px-5"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
            >
              {/* Chip 1: Buenos Aires -> Mar del Plata */}
              <button
                type="button"
                onClick={() =>
                  handleFrequentRouteClick(
                    'caba-retiro-terminal',
                    'pba-mar-del-plata',
                    'Buenos Aires → Mar del Plata'
                  )
                }
                className="shrink-0 bg-white border border-gray-200/80 hover:border-[#00A896] px-3.5 py-2.5 rounded-xl flex items-center space-x-2 shadow-xs active:scale-95 transition-all cursor-pointer group"
              >
                <svg
                  className="w-4 h-4 text-[#00A896] -rotate-45 group-hover:scale-110 transition-transform"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="text-xs font-medium text-gray-800 whitespace-nowrap">
                  Buenos Aires → Mar del Plata
                </span>
              </button>

              {/* Chip 2: Buenos Aires -> Rosario */}
              <button
                type="button"
                onClick={() =>
                  handleFrequentRouteClick(
                    'caba-palermo-plaza-italia',
                    'sf-rosario-terminal',
                    'Buenos Aires → Rosario'
                  )
                }
                className="shrink-0 bg-white border border-gray-200/80 hover:border-[#00A896] px-3.5 py-2.5 rounded-xl flex items-center space-x-2 shadow-xs active:scale-95 transition-all cursor-pointer group"
              >
                <svg
                  className="w-4 h-4 text-[#00A896] -rotate-45 group-hover:scale-110 transition-transform"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="text-xs font-medium text-gray-800 whitespace-nowrap">
                  Buenos Aires → Rosario
                </span>
              </button>

              {/* Chip 3: Buenos Aires -> Gualeguaychú */}
              <button
                type="button"
                onClick={() =>
                  handleFrequentRouteClick(
                    'caba-retiro-terminal',
                    'er-gualeguaychu',
                    'Buenos Aires → Gualeguaychú'
                  )
                }
                className="shrink-0 bg-white border border-gray-200/80 hover:border-[#00A896] px-3.5 py-2.5 rounded-xl flex items-center space-x-2 shadow-xs active:scale-95 transition-all cursor-pointer group"
              >
                <svg
                  className="w-4 h-4 text-[#00A896] -rotate-45 group-hover:scale-110 transition-transform"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="text-xs font-medium text-gray-800 whitespace-nowrap">
                  Buenos Aires → Gualeguaychú
                </span>
              </button>

              {/* Chip 4: Córdoba -> Rosario */}
              <button
                type="button"
                onClick={() =>
                  handleFrequentRouteClick(
                    'cba-capital-terminal',
                    'sf-rosario-terminal',
                    'Córdoba → Rosario'
                  )
                }
                className="shrink-0 bg-white border border-gray-200/80 hover:border-[#00A896] px-3.5 py-2.5 rounded-xl flex items-center space-x-2 shadow-xs active:scale-95 transition-all cursor-pointer group"
              >
                <svg
                  className="w-4 h-4 text-[#00A896] -rotate-45 group-hover:scale-110 transition-transform"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="text-xs font-medium text-gray-800 whitespace-nowrap">
                  Córdoba → Rosario
                </span>
              </button>
            </div>
          </section>
          {/* END: FrequentRoutesSection */}
        </main>
      </div>
    </div>
  );
};

export default HomeScreen;

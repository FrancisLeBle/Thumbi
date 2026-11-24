import React, { useContext, useEffect, useState } from 'react';
import {
  ChevronLeft,
  Share2,
  Car,
  Star,
  Check,
  Loader2,
  Search,
  PlusCircle,
  User,
  MessageCircle,
} from 'lucide-react';
import { Trip, Booking, TripSearchResult, PlatformPricingConfig } from '../types';
import { bookingService } from '../services/bookingService';
import { ApiClientError, hasValidAuthToken } from '../services/apiClient';
import { getErrorMessage } from '../utils/errorHelpers';
import { Toast } from '../components/Toast';
import { ContactDriverModal } from '../components/ContactDriverModal';
import { useTripContext } from '../context/TripContext';
import { useToast } from '../context/ToastContext';
import { UserContext } from '../context/UserContext';

export interface BookingTripDetails extends Partial<TripSearchResult>, Partial<Trip> {
  id: string;
  driverId: string;
  origin: string;
  destination: string;
  pricePerSeat: number;
  availableSeats: number;
  departureTime: string;
  status: Trip['status'];
  driverName?: string;
  driverRating?: number;
  driverReviewsCount?: number;
  driverVerified?: boolean;
  driverPhoneNumber?: string;
  driverPhone?: string;
  carModel?: string;
  carColor?: string;
  carPlate?: string;
  originAddress?: string;
  destinationAddress?: string;
  durationMinutes?: number;
}

export interface BookingScreenProps {
  trip?: BookingTripDetails;
  onBookingSuccess?: (booking: Booking) => void;
  onBack?: () => void;
  onNavigateToTrips?: () => void;
  onNavigateToHome?: () => void;
  onRequireAuth?: (message?: string) => void;
}

const defaultMockTrip: BookingTripDetails = {
  id: 'trip-carlos-1',
  driverId: 'drv-carlos-101',
  driverName: 'Carlos M.',
  driverRating: 4.9,
  driverReviewsCount: 24,
  driverVerified: true,
  driverPhoneNumber: '+5491148291123',
  carModel: 'Toyota Corolla',
  carColor: 'Blanco',
  carPlate: 'AA 123 CD',
  durationMinutes: 45,
  origin: 'Palermo, CABA',
  destination: 'Pilar, Buenos Aires',
  originAddress: 'Av. Santa Fe y Cnel. Díaz, Palermo',
  destinationAddress: 'Las Palmas del Pilar, Pilar',
  pricePerSeat: 3500,
  availableSeats: 2,
  departureTime: '2026-09-17T18:30:00Z',
  status: 'SCHEDULED',
};

export const BookingScreen: React.FC<BookingScreenProps> = ({
  trip = defaultMockTrip,
  onBookingSuccess,
  onBack,
  onNavigateToTrips,
  onRequireAuth,
}) => {
  const { refreshTrips, isLoading: isTripLoading } = useTripContext();
  const { showToast: showGlobalToast } = useToast();
  const userCtx = useContext(UserContext);
  const hasActiveAuth = (userCtx ? userCtx.isAuthenticated : true) && hasValidAuthToken();

  const [seatsRequested, setSeatsRequested] = useState<number>(1);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isConfirmed, setIsConfirmed] = useState<boolean>(false);
  const [confirmedBooking, setConfirmedBooking] = useState<Booking | null>(null);
  const [tripPinCode, setTripPinCode] = useState<string>('4829');
  const [isContactModalOpen, setIsContactModalOpen] = useState<boolean>(false);
  const [pricingConfig, setPricingConfig] = useState<Pick<
    PlatformPricingConfig,
    'passenger_service_fee_bps' | 'passenger_service_fee_percent' | 'passenger_fixed_fee'
  >>({
    passenger_service_fee_bps: 1500,
    passenger_service_fee_percent: 15,
    passenger_fixed_fee: { amount: 0, currency: 'ARS' },
  });
  const [toast, setToast] = useState<{
    message: string;
    type: 'error' | 'success';
  } | null>(null);

  useEffect(() => {
    let active = true;
    bookingService
      .getPricingConfig()
      .then((cfg) => {
        if (active && cfg && typeof cfg.passenger_service_fee_bps === 'number') {
          setPricingConfig(cfg);
        }
      })
      .catch(() => {
        // Fallback offline/demo: mantiene el 15% estándar (1500 bps)
      });
    return () => {
      active = false;
    };
  }, []);

  const isBusy = isLoading || isTripLoading;

  const driverName = trip.driverName || 'Carlos M.';
  const driverRating = trip.driverRating ? trip.driverRating.toFixed(1) : '4.9';
  const driverTripsCount = trip.driverReviewsCount || 24;
  const isDriverVerified = trip.driverVerified !== false;
  const carDescription = `${trip.carModel || 'Toyota Corolla'} • ${trip.carColor || 'Blanco'} • ${
    trip.carPlate || 'AA 123 CD'
  }`;

  // Formato de horarios
  const formatDepartureHour = (isoStr: string) => {
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return '18:30 hs';
      return `${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })} hs`;
    } catch {
      return '18:30 hs';
    }
  };

  const calculateArrivalHour = (isoStr: string, durationMinutes: number) => {
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return '19:15 hs';
      const arrival = new Date(d.getTime() + durationMinutes * 60 * 1000);
      return `${arrival.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })} hs`;
    } catch {
      return '19:15 hs';
    }
  };

  const departureTimeFormatted = formatDepartureHour(trip.departureTime);
  const arrivalTimeFormatted = calculateArrivalHour(
    trip.departureTime,
    trip.durationMinutes || 45
  );

  // Ciudades limpias para visualizador de ruta
  const cleanCity = (place: string) => {
    return place.split(',')[0].split('(')[0].trim();
  };

  const originCity = cleanCity(trip.origin);
  const destinationCity = cleanCity(trip.destination);

  // Iniciales del conductor
  const driverInitials = driverName
    .trim()
    .split(' ')
    .map((n) => n[0])
    .join('')
    .substring(0, 2)
    .toUpperCase() || 'CM';

  // Cálculos de costo con desglose transparente (Base para el conductor + Service Fee parametrizable)
  const seatPrice = trip.pricePerSeat || 3500;
  const baseAmount = seatPrice * seatsRequested;
  const baseCents = Math.round(baseAmount * 100);
  const feeBps = Math.max(0, pricingConfig.passenger_service_fee_bps);
  const pctFeeCents = Math.floor((baseCents * feeBps + 5000) / 10000);
  const fixedFeeCents = Math.max(0, pricingConfig.passenger_fixed_fee?.amount ?? 0);
  const serviceFee = (pctFeeCents + fixedFeeCents) / 100;
  const totalPrice = (baseCents + pctFeeCents + fixedFeeCents) / 100;
  const serviceFeePercentLabel = Number.isInteger(pricingConfig.passenger_service_fee_percent)
    ? pricingConfig.passenger_service_fee_percent.toFixed(0)
    : pricingConfig.passenger_service_fee_percent.toFixed(1);

  const handleShare = async () => {
    const shareText = `Viaje en Thumbi con ${driverName}: ${trip.origin} → ${trip.destination} a las ${departureTimeFormatted}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Detalle del viaje - Thumbi',
          text: shareText,
          url: window.location.href,
        });
        return;
      } catch {
        // usuario canceló o fallback
      }
    }

    if (navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(
          `${shareText} - ${window.location.href}`
        );
        setToast({
          message: 'Enlace del viaje copiado al portapapeles.',
          type: 'success',
        });
        return;
      } catch {
        // ignore
      }
    }

    setToast({
      message: 'Enlace del viaje listo para compartir.',
      type: 'success',
    });
  };

  const handleConfirmBooking = async () => {
    if (isBusy) return;
    if (!hasActiveAuth) {
      const authMsg = 'Debes iniciar sesión antes de reservar un viaje.';
      setToast({ message: authMsg, type: 'error' });
      showGlobalToast(authMsg, 'error');
      onRequireAuth?.(authMsg);
      return;
    }

    setIsLoading(true);

    try {
      const created = await bookingService.createBooking({
        tripId: trip.id,
        seatsRequested,
      });

      await refreshTrips().catch(() => {});

      // Extraemos o generamos un código PIN de viaje de 4 dígitos
      const derivedPin = created.id.replace(/\D/g, '').slice(-4) || '4829';
      const finalPin = derivedPin.length === 4 ? derivedPin : '4829';

      setTripPinCode(finalPin);
      setConfirmedBooking(created);
      setIsConfirmed(true);

      const msg = '¡Reserva confirmada con éxito! Fondos asegurados en Escrow.';
      setToast({
        message: msg,
        type: 'success',
      });
      showGlobalToast(msg, 'success');
    } catch (err: unknown) {
      if (
        err instanceof ApiClientError &&
        (err.code === 'UNAUTHORIZED' || err.status === 401 || err.status === 403)
      ) {
        const msg = getErrorMessage(err.code, err.message);
        setToast({ message: msg, type: 'error' });
        showGlobalToast(msg, 'error');
        onRequireAuth?.(msg);
        return;
      }

      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : err instanceof Error
            ? err.message
            : 'No se pudo confirmar la reserva. Inténtalo nuevamente.';

      setToast({
        message: msg,
        type: 'error',
      });
      showGlobalToast(msg, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoToMyTrips = () => {
    if (onBookingSuccess && confirmedBooking) {
      onBookingSuccess(confirmedBooking);
    } else if (onNavigateToTrips) {
      onNavigateToTrips();
    }
  };

  const handleContactDriver = () => {
    setIsContactModalOpen(true);
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#F8FAFC] text-[#1A1A1A] font-sans">
      {/* Toast Notificaciones */}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}

      {/* Main Container */}
      <div
        className="relative w-full flex-1 flex flex-col max-w-2xl mx-auto bg-[#F8FAFC] select-none"
        data-purpose="booking-container"
      >
        {/* ========================================================================= */}
        {/* VISTA 1: CONFIRMACIÓN EXITOSA (isConfirmed === true)                       */}
        {/* ========================================================================= */}
        {isConfirmed ? (
          <div className="w-full flex-1 flex flex-col justify-between" data-purpose="screen-wrapper">
            {/* BEGIN: MainContent Confirmation */}
            <main
              className="flex-1 overflow-y-auto px-4 sm:px-6 pt-6 pb-24 flex flex-col justify-between"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
              data-purpose="confirmation-content"
            >
              <div>
                {/* BEGIN: HeroConfirmation */}
                <section className="flex flex-col items-center text-center mt-3 mb-6" data-purpose="hero-section">
                  {/* Circular Success Badge with Teal Checkmark */}
                  <div className="w-20 h-20 rounded-full bg-[#E6F7F5] flex items-center justify-center mb-5 shadow-sm animate-bounce-short">
                    <svg
                      className="w-9 h-9 text-[#00A896] stroke-[3]"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        d="M4.5 12.75l6 6 9-13.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>

                  {/* Confirmation Title */}
                  <h1 className="text-2xl font-bold text-[#1A1A1A] tracking-tight mb-2">
                    ¡Reserva Confirmada!
                  </h1>

                  {/* Confirmation Details */}
                  <p className="text-sm text-[#6B7280] leading-relaxed max-w-[280px]">
                    Tu lugar ha sido reservado. {driverName} ya fue notificado.
                  </p>
                </section>
                {/* END: HeroConfirmation */}

                {/* BEGIN: TripSummaryCard */}
                <section
                  className="bg-white rounded-2xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] border border-gray-100 p-5 mb-6"
                  data-purpose="trip-receipt-card"
                >
                  {/* Row 1: Date & Time */}
                  <div className="flex items-start space-x-3 mb-4">
                    <div className="mt-0.5 text-[#00A896] bg-[#E6F7F5] p-2 rounded-lg">
                      <svg
                        className="w-4 h-4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        viewBox="0 0 24 24"
                      >
                        <rect height="18" rx="2" ry="2" width="18" x="3" y="4" />
                        <line x1="16" x2="16" y1="2" y2="6" />
                        <line x1="8" x2="8" y1="2" y2="6" />
                        <line x1="3" x2="21" y1="10" y2="10" />
                      </svg>
                    </div>
                    <div>
                      <span className="block text-[11px] font-medium tracking-wide text-[#6B7280] uppercase">
                        Fecha y Hora
                      </span>
                      <span className="text-[15px] font-semibold text-[#1A1A1A]">
                        Hoy, {departureTimeFormatted}
                      </span>
                    </div>
                  </div>

                  {/* Row 2: Route Visualizer */}
                  <div className="flex items-center justify-between py-3 border-t border-b border-gray-100/80">
                    {/* Origin */}
                    <div className="flex items-center space-x-2">
                      <div className="w-2.5 h-2.5 rounded-full bg-[#10B981] ring-4 ring-[#E6F7F5]" />
                      <span className="text-[14px] font-semibold text-[#1A1A1A]">
                        {originCity}
                      </span>
                    </div>

                    {/* Route Dash Connector with Arrow */}
                    <div className="flex-1 mx-3 flex items-center justify-center relative">
                      <div className="w-full border-t-2 border-dashed border-gray-300" />
                      <svg
                        className="w-3.5 h-3.5 text-gray-400 absolute right-0 -mr-1"
                        fill="currentColor"
                        viewBox="0 0 20 20"
                      >
                        <path
                          clipRule="evenodd"
                          d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z"
                          fillRule="evenodd"
                        />
                      </svg>
                    </div>

                    {/* Destination */}
                    <div className="flex items-center space-x-2">
                      <span className="text-[14px] font-semibold text-[#1A1A1A]">
                        {destinationCity}
                      </span>
                      <div className="w-2.5 h-2.5 rounded-full bg-[#EF4444] ring-4 ring-red-50" />
                    </div>
                  </div>

                  {/* Row 3: Driver Details */}
                  <div className="flex items-center space-x-3.5 py-4">
                    {/* Driver Avatar */}
                    <div className="w-11 h-11 rounded-full bg-[#00A896] flex items-center justify-center text-white font-semibold text-sm shrink-0">
                      {driverInitials}
                    </div>
                    {/* Driver Info */}
                    <div className="flex-1 min-w-0">
                      <div className="text-[15px] font-bold text-[#1A1A1A]">
                        {driverName}
                      </div>
                      <div className="text-[13px] text-[#6B7280] truncate">
                        {trip.carModel || 'Toyota Corolla'} • {trip.carPlate || 'AA 123 CD'}
                      </div>
                    </div>
                  </div>

                  {/* Row 4: Trip Booking Code */}
                  <div className="pt-3 border-t border-gray-100 flex items-center justify-between">
                    <span className="text-[14px] font-medium text-[#1A1A1A]">
                      Código de viaje:
                    </span>
                    <span className="bg-[#E6F7F5] text-[#00A896] text-[15px] font-bold tracking-wider px-3.5 py-1 rounded-lg">
                      {tripPinCode}
                    </span>
                  </div>
                </section>
                {/* END: TripSummaryCard */}
              </div>

              {/* BEGIN: ActionButtonsGroup */}
              <section className="space-y-3 pt-2" data-purpose="bottom-actions">
                {/* Primary Button: Go to My Trips */}
                <button
                  id="view-in-my-trips-btn"
                  type="button"
                  onClick={handleGoToMyTrips}
                  className="w-full h-12 bg-[#00A896] hover:bg-[#028090] active:scale-[0.99] text-white font-semibold text-[15px] rounded-xl flex items-center justify-center transition-all shadow-sm cursor-pointer"
                >
                  Ver en Mis Viajes
                </button>

                {/* Secondary Button: Contact Driver */}
                <button
                  id="contact-driver-btn"
                  type="button"
                  onClick={handleContactDriver}
                  className="w-full h-12 bg-white border border-[#00A896] hover:bg-[#E6F7F5]/50 active:scale-[0.99] text-[#00A896] font-semibold text-[15px] rounded-xl flex items-center justify-center transition-all cursor-pointer"
                >
                  Contactar conductor
                </button>
              </section>
              {/* END: ActionButtonsGroup */}
            </main>
            {/* END: MainContent Confirmation */}

            {/* BEGIN: BottomNavigation */}
            <nav
              className="bg-white border-t border-gray-100 px-6 pt-2 pb-5 flex justify-between items-center z-20 shrink-0"
              data-purpose="tab-navigation"
            >
              {/* Tab 1: Buscar */}
              <button
                type="button"
                onClick={onBack}
                className="flex flex-col items-center group py-1 cursor-pointer focus:outline-none"
              >
                <Search className="w-5 h-5 text-gray-400 group-hover:text-gray-600" />
                <span className="text-[10px] font-medium text-gray-400 mt-1">
                  Buscar
                </span>
              </button>

              {/* Tab 2: Mis Viajes (Active) */}
              <button
                type="button"
                onClick={handleGoToMyTrips}
                className="flex flex-col items-center py-1 cursor-pointer focus:outline-none"
              >
                <div className="relative">
                  <Car className="w-5 h-5 text-[#00A896]" />
                </div>
                <span className="text-[10px] font-semibold text-[#00A896] mt-1">
                  Mis Viajes
                </span>
              </button>

              {/* Tab 3: Publicar */}
              <button
                type="button"
                onClick={onBack}
                className="flex flex-col items-center group py-1 cursor-pointer focus:outline-none"
              >
                <PlusCircle className="w-5 h-5 text-gray-400 group-hover:text-gray-600" />
                <span className="text-[10px] font-medium text-gray-400 mt-1">
                  Publicar
                </span>
              </button>

              {/* Tab 4: Perfil */}
              <button
                type="button"
                onClick={handleGoToMyTrips}
                className="flex flex-col items-center group py-1 cursor-pointer focus:outline-none"
              >
                <User className="w-5 h-5 text-gray-400 group-hover:text-gray-600" />
                <span className="text-[10px] font-medium text-gray-400 mt-1">
                  Perfil
                </span>
              </button>
            </nav>
            {/* END: BottomNavigation */}
          </div>
        ) : (
          /* ========================================================================= */
          /* VISTA 2: FORMULARIO DE CHECKOUT / DETALLE DEL VIAJE (isConfirmed === false)*/
          /* ========================================================================= */
          <>
            {/* BEGIN: NavigationHeader */}
            <nav
              aria-label="Navegación secundaria"
              className="w-full px-4 pt-4 pb-2 flex items-center justify-between z-20 shrink-0"
            >
              {/* Back Chevron Button */}
              <button
                id="back-to-results-btn"
                aria-label="Volver atrás"
                type="button"
                onClick={onBack}
                className="w-10 h-10 -ml-1 flex items-center justify-center text-[#1A1A1A] hover:bg-gray-100 rounded-full active:opacity-60 transition cursor-pointer"
              >
                <ChevronLeft className="w-6 h-6 stroke-[2.5]" />
              </button>

              {/* Center Title */}
              <h1 className="text-[17px] font-bold text-[#1A1A1A] tracking-tight">
                Detalle del viaje
              </h1>

              {/* Share Button */}
              <button
                id="share-trip-btn"
                aria-label="Compartir viaje"
                type="button"
                onClick={handleShare}
                className="w-10 h-10 -mr-1 flex items-center justify-center text-[#1A1A1A] hover:bg-gray-100 rounded-full active:opacity-60 transition cursor-pointer"
              >
                <Share2 className="w-5 h-5 stroke-2" />
              </button>
            </nav>
            {/* END: NavigationHeader */}

            {/* BEGIN: MainContent */}
            <main
              className="flex-1 overflow-y-auto px-4 pt-1 pb-28 space-y-3.5"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
              data-purpose="screen-content"
            >
              {/* BEGIN: DriverCard */}
              <section
                className="bg-white rounded-[14px] p-4 shadow-[0px_2px_8px_rgba(0,0,0,0.04)] border border-gray-100/80"
                data-purpose="driver-profile-card"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center space-x-3">
                    {/* Driver Avatar initials */}
                    <div className="w-12 h-12 rounded-full bg-[#00A896] flex items-center justify-center text-white font-bold text-base shadow-sm shrink-0">
                      {driverInitials}
                    </div>
                    {/* Driver Details */}
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="text-[17px] font-bold text-[#1A1A1A] leading-snug">
                          {driverName}
                        </span>
                      </div>
                      <div className="flex items-center text-[13px] text-[#6B7280] mt-0.5">
                        <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500 mr-1" />
                        <span className="font-medium text-[#1A1A1A] mr-1">
                          {driverRating}
                        </span>
                        <span>• ({driverTripsCount} viajes)</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {/* Verified Badge */}
                    {isDriverVerified && (
                      <div className="bg-[#E6F7F5] px-2.5 py-1 rounded-full flex items-center space-x-1 shrink-0">
                        <Check className="w-3 h-3 text-[#00A896] stroke-[3]" />
                        <span className="text-[11px] font-semibold text-[#00A896] tracking-wide">
                          DNI Verificado
                        </span>
                      </div>
                    )}
                    {/* Quick contact driver button */}
                    <button
                      id="driver-card-contact-btn"
                      type="button"
                      onClick={handleContactDriver}
                      aria-label="Contactar al conductor"
                      className="p-1.5 rounded-lg bg-[#E6F7F5] text-[#00A896] hover:bg-[#00A896] hover:text-white transition-colors cursor-pointer"
                      title="Contactar al conductor"
                    >
                      <MessageCircle className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Vehicle Details Divider & Row */}
                <div className="mt-3.5 pt-3 border-t border-gray-100 flex items-center text-[13px] text-[#6B7280]">
                  <Car className="w-4 h-4 mr-2 text-[#6B7280] shrink-0" />
                  <span className="font-normal truncate">{carDescription}</span>
                </div>
              </section>
              {/* END: DriverCard */}

              {/* BEGIN: RouteItinerarySection */}
              <section
                className="bg-white rounded-[14px] p-4 shadow-[0px_2px_8px_rgba(0,0,0,0.04)] border border-gray-100/80"
                data-purpose="route-details-card"
              >
                {/* Route Itinerary Points (Origin & Destination) */}
                <div className="relative pl-1 pr-0.5 pt-1 space-y-4">
                  {/* Continuous Vertical Dotted Line Indicator */}
                  <div className="absolute left-[8px] top-[14px] bottom-[18px] w-0.5 border-l-2 border-dotted border-gray-300" />

                  {/* ORIGIN STOP */}
                  <div className="relative flex items-start justify-between">
                    <div className="flex items-start space-x-3">
                      <div className="w-3 h-3 rounded-full bg-[#00A896] ring-4 ring-[#E6F7F5] mt-1 shrink-0 z-10" />
                      <div>
                        <span className="block text-[11px] font-bold text-[#00A896] tracking-wider uppercase">
                          ORIGEN
                        </span>
                        <p className="text-[14px] font-semibold text-[#1A1A1A] mt-0.5 leading-tight">
                          {trip.originAddress || trip.origin || 'Av. Santa Fe y Cnel. Díaz, Palermo'}
                        </p>
                      </div>
                    </div>
                    <span className="text-[14px] font-bold text-[#1A1A1A] whitespace-nowrap pt-0.5">
                      {departureTimeFormatted}
                    </span>
                  </div>

                  {/* DESTINATION STOP */}
                  <div className="relative flex items-start justify-between">
                    <div className="flex items-start space-x-3">
                      <div className="w-3 h-3 rounded-full bg-[#E63946] ring-4 ring-red-100 mt-1 shrink-0 z-10" />
                      <div>
                        <span className="block text-[11px] font-bold text-[#E63946] tracking-wider uppercase">
                          DESTINO
                        </span>
                        <p className="text-[14px] font-semibold text-[#1A1A1A] mt-0.5 leading-tight">
                          {trip.destinationAddress || trip.destination || 'Las Palmas del Pilar, Pilar'}
                        </p>
                      </div>
                    </div>
                    <span className="text-[14px] font-bold text-[#1A1A1A] whitespace-nowrap pt-0.5">
                      {arrivalTimeFormatted}
                    </span>
                  </div>
                </div>
              </section>
              {/* END: RouteMapSection */}

              {/* BEGIN: PricingCard */}
              <section
                className="bg-white rounded-[14px] p-4 shadow-[0px_2px_8px_rgba(0,0,0,0.04)] border border-gray-100/80 space-y-2.5"
                data-purpose="pricing-summary-card"
              >
                {/* Row 1: Seat price & selector */}
                <div className="flex items-center justify-between text-[14px]">
                  <span className="text-[#6B7280]">
                    Precio por {seatsRequested} {seatsRequested === 1 ? 'asiento' : 'asientos'}
                  </span>
                  <span className="font-semibold text-[#1A1A1A]">
                    ${(seatPrice * seatsRequested).toLocaleString('es-AR')}
                  </span>
                </div>

                {/* Asientos disponibles selector interactivo */}
                {trip.availableSeats > 1 && (
                  <div className="flex items-center justify-between text-[13px] pt-1 pb-1">
                    <span className="text-[#6B7280]">Cantidad de asientos:</span>
                    <div className="flex items-center space-x-2 bg-gray-50 border border-gray-200 rounded-lg px-2 py-0.5">
                      <button
                        type="button"
                        disabled={seatsRequested <= 1}
                        onClick={() => setSeatsRequested((prev) => Math.max(1, prev - 1))}
                        className="w-6 h-6 rounded flex items-center justify-center font-bold text-gray-600 disabled:opacity-30 cursor-pointer"
                      >
                        -
                      </button>
                      <span className="font-bold text-sm text-[#00A896] min-w-4 text-center">
                        {seatsRequested}
                      </span>
                      <button
                        type="button"
                        disabled={seatsRequested >= trip.availableSeats}
                        onClick={() =>
                          setSeatsRequested((prev) => Math.min(trip.availableSeats, prev + 1))
                        }
                        className="w-6 h-6 rounded flex items-center justify-center font-bold text-gray-600 disabled:opacity-30 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                )}

                {/* Row 2: Service fee parametrizable */}
                <div className="flex items-center justify-between text-[14px]">
                  <span className="text-[#6B7280]">
                    Tarifa de servicio ({serviceFeePercentLabel}%)
                  </span>
                  <span className="font-semibold text-[#1A1A1A]">
                    ${serviceFee.toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                  </span>
                </div>

                {/* Divider */}
                <div className="border-t border-gray-100 pt-1.5 mt-1" />

                {/* Row 3: Total */}
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-[16px] font-bold text-[#1A1A1A]">Total a pagar</span>
                  <span className="text-[20px] font-extrabold text-[#00A896]">
                    ${totalPrice.toLocaleString('es-AR')}
                  </span>
                </div>
              </section>
              {/* END: PricingCard */}
            </main>
            {/* END: MainContent */}

            {/* BEGIN: BottomActionFooter */}
            <footer
              className="absolute bottom-0 inset-x-0 bg-white/95 backdrop-blur-md border-t border-gray-100 px-5 pt-3.5 pb-6 z-30 flex flex-col items-center"
              data-purpose="action-bar"
            >
              {/* Main CTA Button */}
              <button
                id="confirm-booking-btn"
                aria-label="Reservar Viaje"
                type="button"
                disabled={isBusy}
                onClick={handleConfirmBooking}
                className="w-full h-[52px] bg-[#00A896] hover:bg-[#008f80] active:scale-[0.99] transition-all duration-150 rounded-[12px] text-white font-bold text-[16px] tracking-tight shadow-[0px_4px_12px_rgba(0,168,150,0.25)] flex items-center justify-center select-none cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isBusy ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>Reservando...</span>
                  </span>
                ) : (
                  'Reservar'
                )}
              </button>
            </footer>
            {/* END: BottomActionFooter */}
          </>
        )}

        {/* Contact Driver Bottom Sheet Modal */}
        <ContactDriverModal
          isOpen={isContactModalOpen}
          onClose={() => setIsContactModalOpen(false)}
          driverName={driverName}
          driverPhoneNumber={trip.driverPhoneNumber || trip.driverPhone || '+5491148291123'}
          destinationCity={destinationCity}
        />
      </div>
    </div>
  );
};

export default BookingScreen;

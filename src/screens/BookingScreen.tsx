import React, { useCallback, useContext, useEffect, useState } from 'react';
import {
  ChevronLeft,
  Share2,
  Car,
  Star,
  Check,
  Loader2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  Trip,
  Booking,
  TripSearchResult,
  PlatformPricingConfig,
  BookingPricingQuote,
} from '../types';
import { bookingService } from '../services/bookingService';
import { ApiClientError, hasValidAuthToken } from '../services/apiClient';
import { getErrorMessage } from '../utils/errorHelpers';
import {
  formatArrivalHour,
  formatIsoHour,
  formatRelativeDateTimeFromIso,
  getDefaultDepartureDateTime,
} from '../utils/dateHelpers';
import { Toast } from '../components/Toast';
import { ContactDriverModal } from '../components/ContactDriverModal';
import { BottomNav, BottomNavTab } from '../components/BottomNav';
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

export const PENDING_MP_BOOKING_STORAGE_KEY = 'thumbi_pending_mp_booking';

export interface StoredPendingMpBookingContext {
  bookingId: string;
  trip: BookingTripDetails;
}

export interface BookingScreenProps {
  trip?: BookingTripDetails;
  restoredBooking?: Booking | null;
  initialMpReturnStatus?: 'approved' | 'pending' | 'failure' | null;
  onRestoredBookingConsumed?: () => void;
  onBookingSuccess?: (booking: Booking) => void;
  onBack?: () => void;
  onNavigateToTrips?: () => void;
  onNavigateToHome?: () => void;
  onNavigateToPublish?: () => void;
  onNavigateToProfile?: () => void;
  onRequireAuth?: (message?: string) => void;
}

const defaultMockTrip: BookingTripDetails = {
  id: 'trip-carlos-1',
  driverId: 'drv-carlos-101',
  driverName: 'Carlos',
  driverRating: 4.9,
  driverReviewsCount: 24,
  driverVerified: true,
  carModel: 'Toyota Corolla',
  carColor: 'Blanco',
  durationMinutes: 45,
  origin: 'Palermo, CABA',
  destination: 'Pilar, Buenos Aires',
  originAddress: 'Av. Santa Fe y Cnel. Díaz, Palermo',
  destinationAddress: 'Las Palmas del Pilar, Pilar',
  pricePerSeat: 3500,
  availableSeats: 2,
  departureTime: new Date(`${getDefaultDepartureDateTime(18, 30)}:00`).toISOString(),
  status: 'PUBLISHED',
};

export const BookingScreen: React.FC<BookingScreenProps> = ({
  trip = defaultMockTrip,
  restoredBooking = null,
  initialMpReturnStatus = null,
  onRestoredBookingConsumed,
  onBookingSuccess,
  onBack,
  onNavigateToTrips,
  onNavigateToHome,
  onNavigateToPublish,
  onNavigateToProfile,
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
  const [pendingMpBooking, setPendingMpBooking] = useState<Booking | null>(null);
  const [manualPaymentId, setManualPaymentId] = useState<string>('');
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);
  const [isCancellingPending, setIsCancellingPending] = useState<boolean>(false);
  const [confirmedDriverPhone, setConfirmedDriverPhone] = useState<string>('');
  const [confirmedWhatsappUrl, setConfirmedWhatsappUrl] = useState<string>('');
  const [tripPinCode, setTripPinCode] = useState<string>('');
  const [isContactModalOpen, setIsContactModalOpen] = useState<boolean>(false);
  const [isContactLoading, setIsContactLoading] = useState<boolean>(false);
  const [contactErrorMessage, setContactErrorMessage] = useState<string | null>(null);
  const [liveQuote, setLiveQuote] = useState<BookingPricingQuote | null>(null);
  const [pricingConfig, setPricingConfig] = useState<Pick<
    PlatformPricingConfig,
    'passengerServiceFeeBps' | 'passengerServiceFeePercent' | 'passengerFixedFee'
  >>({
    passengerServiceFeeBps: 1500,
    passengerServiceFeePercent: 15,
    passengerFixedFee: { amount: 0, currency: 'ARS' },
  });
  const [toast, setToast] = useState<{
    message: string;
    type: 'error' | 'success' | 'info';
  } | null>(null);

  useEffect(() => {
    let active = true;
    bookingService
      .getPricingConfig()
      .then((cfg) => {
        if (active && cfg && typeof cfg.passengerServiceFeeBps === 'number') {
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

  useEffect(() => {
    let active = true;
    if (!trip.id) return undefined;
    bookingService
      .quoteBookingPrice(trip.id, seatsRequested)
      .then((quote) => {
        if (active && quote && quote.totalPrice) {
          setLiveQuote(quote);
        }
      })
      .catch(() => {
        if (active) {
          setLiveQuote(null);
        }
      });
    return () => {
      active = false;
    };
  }, [trip.id, seatsRequested]);

  const clearPendingMpStorage = useCallback(() => {
    try {
      sessionStorage.removeItem(PENDING_MP_BOOKING_STORAGE_KEY);
    } catch {
      // ignore storage failures
    }
  }, []);

  const finalizeConfirmedBooking = useCallback(
    async (finalBooking: Booking, toastMessage?: string) => {
      clearPendingMpStorage();
      setPendingMpBooking(null);

      let resolvedPin = '';
      setContactErrorMessage(null);
      try {
        const contactLink = await bookingService.getContactLink(finalBooking.id);
        if (contactLink?.driverPhone) {
          setConfirmedDriverPhone(contactLink.driverPhone);
        } else {
          setConfirmedDriverPhone('');
        }
        if (contactLink?.whatsappUrl) {
          setConfirmedWhatsappUrl(contactLink.whatsappUrl);
        } else {
          setConfirmedWhatsappUrl('');
        }
        if (contactLink?.pin) {
          resolvedPin = contactLink.pin;
        }
      } catch (err: unknown) {
        setConfirmedDriverPhone('');
        setConfirmedWhatsappUrl('');
        if (err instanceof ApiClientError) {
          setContactErrorMessage(getErrorMessage(err.code, err.message));
        }
      }

      await refreshTrips().catch(() => {});

      setTripPinCode(resolvedPin);
      setConfirmedBooking(finalBooking);
      setIsConfirmed(true);

      const msg =
        toastMessage || '¡Reserva confirmada con éxito! Fondos asegurados en Escrow.';
      setToast({ message: msg, type: 'success' });
      showGlobalToast(msg, 'success');
    },
    [clearPendingMpStorage, refreshTrips, showGlobalToast]
  );

  useEffect(() => {
    if (!restoredBooking) return;
    onRestoredBookingConsumed?.();

    if (restoredBooking.status === 'CONFIRMED' || restoredBooking.status === 'COMPLETED') {
      void finalizeConfirmedBooking(restoredBooking);
      return;
    }

    if (restoredBooking.status === 'PENDING_PAYMENT') {
      setPendingMpBooking(restoredBooking);
      if (initialMpReturnStatus === 'failure') {
        const msg =
          'El pago en Mercado Pago no se completó. Puedes reintentar o cancelar la reserva.';
        setToast({ message: msg, type: 'error' });
        showGlobalToast(msg, 'error');
      } else if (initialMpReturnStatus === 'pending') {
        const msg =
          'Tu pago está pendiente de acreditación en Mercado Pago. Verifica nuevamente en unos segundos.';
        setToast({ message: msg, type: 'info' });
        showGlobalToast(msg, 'info');
      }
      return;
    }

    clearPendingMpStorage();
    setPendingMpBooking(null);
    const statusMsg =
      restoredBooking.status === 'EXPIRED'
        ? 'La reserva expiró antes de acreditarse el pago.'
        : 'La reserva ya no se encuentra pendiente de pago.';
    setToast({ message: statusMsg, type: 'error' });
    showGlobalToast(statusMsg, 'error');
  }, [
    restoredBooking,
    initialMpReturnStatus,
    onRestoredBookingConsumed,
    finalizeConfirmedBooking,
    clearPendingMpStorage,
    showGlobalToast,
  ]);

  const isBusy = isLoading || isTripLoading || isCheckingStatus || isCancellingPending;

  const driverName =
    (isConfirmed ? confirmedBooking?.tripSummary?.driverFullName : undefined) ||
    trip.driverFirstName ||
    trip.driverName ||
    'Conductor';
  const driverRating = trip.driverRating ? trip.driverRating.toFixed(1) : '4.9';
  const driverTripsCount = trip.driverReviewsCount || 24;
  const isDriverVerified = trip.driverVerified !== false;
  const confirmedPlate = isConfirmed
    ? confirmedBooking?.tripSummary?.vehiclePlate || trip.carPlate || ''
    : '';
  const carDescription = [
    trip.carModel || 'Vehículo verificado',
    trip.carColor || '',
    confirmedPlate,
  ]
    .filter(Boolean)
    .join(' • ');

  // Formato de horarios
  const departureHourOnly = formatIsoHour(trip.departureTime);
  const departureTimeFormatted = departureHourOnly === '--:--' ? departureHourOnly : `${departureHourOnly} hs`;
  const arrivalHourOnly = formatArrivalHour(trip.departureTime, trip.durationMinutes || 45);
  const arrivalTimeFormatted = arrivalHourOnly === '--:--' ? arrivalHourOnly : `${arrivalHourOnly} hs`;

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

  // Cálculos de costo con desglose transparente desde GET /v1/pricing/quote (fallback a config activa)
  const seatPrice = trip.pricePerSeat || 3500;
  const fallbackBaseCents = Math.round(seatPrice * seatsRequested * 100);
  const feeBps = Math.max(0, pricingConfig.passengerServiceFeeBps);
  const fallbackPctFeeCents = Math.floor((fallbackBaseCents * feeBps + 5000) / 10000);
  const fallbackFixedFeeCents = Math.max(0, pricingConfig.passengerFixedFee?.amount ?? 0);

  const baseAmount = liveQuote ? liveQuote.baseAmount.amount / 100 : fallbackBaseCents / 100;
  const serviceFee = liveQuote
    ? liveQuote.platformFee.amount / 100
    : (fallbackPctFeeCents + fallbackFixedFeeCents) / 100;
  const totalPrice = liveQuote
    ? liveQuote.totalPrice.amount / 100
    : (fallbackBaseCents + fallbackPctFeeCents + fallbackFixedFeeCents) / 100;
  const activeFeePercent = liveQuote
    ? liveQuote.serviceFeePercent
    : pricingConfig.passengerServiceFeePercent;
  const serviceFeePercentLabel = Number.isInteger(activeFeePercent)
    ? activeFeePercent.toFixed(0)
    : activeFeePercent.toFixed(1);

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

      const checkoutUrl =
        created.paymentIntent?.checkoutUrl ||
        created.checkoutUrl ||
        created.paymentIntent?.sandboxInitPoint;

      if (created.status === 'PENDING_PAYMENT' && checkoutUrl) {
        try {
          const pendingCtx: StoredPendingMpBookingContext = {
            bookingId: created.id,
            trip,
          };
          sessionStorage.setItem(PENDING_MP_BOOKING_STORAGE_KEY, JSON.stringify(pendingCtx));
        } catch {
          // ignore storage failures
        }
        setPendingMpBooking(created);
        const msg =
          'Reserva creada por 15 minutos. Completa el pago en Mercado Pago para confirmarla.';
        setToast({ message: msg, type: 'info' });
        showGlobalToast(msg, 'info');
        return;
      }

      let finalBooking = created;
      if (created.status === 'PENDING_PAYMENT') {
        const paymentRes = await bookingService.confirmPayment(
          created.id,
          created.paymentIntent?.gatewayRef || created.paymentGatewayRef
        );
        finalBooking = paymentRes?.booking
          ? paymentRes.booking
          : { ...created, status: 'CONFIRMED' };
      }

      await finalizeConfirmedBooking(finalBooking);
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

  const handleVerifyPendingPayment = async () => {
    if (!pendingMpBooking || isBusy) return;
    setIsCheckingStatus(true);
    try {
      const updated = await bookingService.getBookingById(pendingMpBooking.id);
      if (updated.status === 'CONFIRMED' || updated.status === 'COMPLETED') {
        await finalizeConfirmedBooking(updated);
        return;
      }
      if (updated.status !== 'PENDING_PAYMENT') {
        clearPendingMpStorage();
        setPendingMpBooking(null);
        const msg =
          updated.status === 'EXPIRED'
            ? 'El tiempo de 15 minutos de la reserva expiró.'
            : 'La reserva ya fue cancelada o rechazada.';
        setToast({ message: msg, type: 'error' });
        showGlobalToast(msg, 'error');
        return;
      }
      setPendingMpBooking((prev) => (prev ? { ...prev, ...updated } : updated));
      const infoMsg =
        'El pago todavía figura pendiente. Si ya abonaste, aguarda unos segundos o ingresa el ID de pago.';
      setToast({ message: infoMsg, type: 'info' });
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No se pudo consultar el estado de la reserva.';
      setToast({ message: msg, type: 'error' });
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleConfirmManualPaymentId = async () => {
    if (!pendingMpBooking || isBusy) return;
    const trimmed = manualPaymentId.trim();
    if (!trimmed) {
      setToast({ message: 'Ingresa el ID de operación de Mercado Pago.', type: 'error' });
      return;
    }

    setIsCheckingStatus(true);
    try {
      const paymentRes = await bookingService.confirmPayment(pendingMpBooking.id, trimmed);
      const finalBooking: Booking = paymentRes?.booking
        ? paymentRes.booking
        : { ...pendingMpBooking, status: 'CONFIRMED', paymentGatewayRef: trimmed };
      setManualPaymentId('');
      await finalizeConfirmedBooking(finalBooking);
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No pudimos validar ese ID de pago en Mercado Pago.';
      setToast({ message: msg, type: 'error' });
      showGlobalToast(msg, 'error');
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleCancelPendingBooking = async () => {
    if (!pendingMpBooking || isBusy) return;
    setIsCancellingPending(true);
    try {
      await bookingService.cancelBooking(
        pendingMpBooking.id,
        'Cancelado antes de finalizar el pago en Mercado Pago'
      );
      clearPendingMpStorage();
      setPendingMpBooking(null);
      setManualPaymentId('');
      await refreshTrips().catch(() => {});
      const msg = 'Reserva pendiente cancelada y asiento liberado.';
      setToast({ message: msg, type: 'info' });
      showGlobalToast(msg, 'info');
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No se pudo cancelar la reserva pendiente.';
      setToast({ message: msg, type: 'error' });
    } finally {
      setIsCancellingPending(false);
    }
  };

  const handleGoToMyTrips = () => {
    if (onBookingSuccess && confirmedBooking) {
      onBookingSuccess(confirmedBooking);
    } else if (onNavigateToTrips) {
      onNavigateToTrips();
    }
  };

  const handleContactDriver = async () => {
    setIsContactModalOpen(true);
    if (!confirmedBooking?.id) {
      setContactErrorMessage('La reserva debe estar confirmada para contactar al conductor.');
      return;
    }
    if (confirmedWhatsappUrl && confirmedDriverPhone) {
      setContactErrorMessage(null);
      return;
    }
    setIsContactLoading(true);
    setContactErrorMessage(null);
    try {
      const contactLink = await bookingService.getContactLink(confirmedBooking.id);
      setConfirmedDriverPhone(contactLink.driverPhone || '');
      setConfirmedWhatsappUrl(contactLink.whatsappUrl || '');
      if (contactLink.pin) {
        setTripPinCode(contactLink.pin);
      }
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No pudimos obtener el enlace de contacto del conductor.';
      setContactErrorMessage(msg);
      setToast({ message: msg, type: 'error' });
    } finally {
      setIsContactLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#F7F9FA] text-[#1A1A1A] font-sans">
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
        className="relative w-full flex-1 flex flex-col max-w-2xl mx-auto bg-[#F7F9FA] select-none"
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
                        {formatRelativeDateTimeFromIso(trip.departureTime)}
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
                        {[
                          confirmedBooking?.tripSummary?.vehicleModel || trip.carModel || 'Vehículo verificado',
                          confirmedPlate,
                        ]
                          .filter(Boolean)
                          .join(' • ')}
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

            <BottomNav
              activeTab="trips"
              isAuthenticated={hasActiveAuth}
              onUnauthorizedNavigation={() => {
                onRequireAuth?.('Debes iniciar sesión para continuar.');
              }}
              onTabChange={(tab: BottomNavTab) => {
                if (tab === 'publish') {
                  if (onNavigateToPublish) {
                    onNavigateToPublish();
                  } else {
                    onBack?.();
                  }
                } else if (tab === 'trips') {
                  handleGoToMyTrips();
                } else if (tab === 'profile') {
                  if (onNavigateToProfile) {
                    onNavigateToProfile();
                  } else {
                    handleGoToMyTrips();
                  }
                } else if (onNavigateToHome) {
                  onNavigateToHome();
                } else {
                  onBack?.();
                }
              }}
            />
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
                    ${baseAmount.toLocaleString('es-AR')}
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

              {/* BEGIN: MercadoPagoCheckoutCard */}
              {pendingMpBooking && (() => {
                const checkoutUrl =
                  pendingMpBooking.paymentIntent?.checkoutUrl ||
                  pendingMpBooking.checkoutUrl ||
                  pendingMpBooking.paymentIntent?.sandboxInitPoint ||
                  '';
                const pendingAmountRaw = pendingMpBooking.totalPrice;
                const pendingAmountDisplay =
                  typeof pendingAmountRaw === 'number'
                    ? pendingAmountRaw
                    : pendingAmountRaw && typeof pendingAmountRaw.amount === 'number'
                      ? pendingAmountRaw.amount / 100
                      : totalPrice;

                return (
                  <section
                    className="bg-white rounded-[14px] p-4 shadow-[0px_2px_8px_rgba(0,0,0,0.04)] border border-[#00A896]/30 space-y-3.5"
                    data-purpose="mercadopago-checkout-card"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-[#E6F7F5] text-[#00A896] flex items-center justify-center shrink-0">
                          <ShieldCheck className="w-5 h-5" />
                        </div>
                        <div>
                          <h2 className="text-[15px] font-bold text-[#1A1A1A]">
                            Completa tu pago en Mercado Pago
                          </h2>
                          <p className="text-[12px] text-[#6B7280] mt-0.5">
                            Tu asiento está reservado por 15 minutos. Total: $
                            {pendingAmountDisplay.toLocaleString('es-AR')} ARS en garantía Escrow.
                          </p>
                        </div>
                      </div>
                    </div>

                    {checkoutUrl && (
                      <a
                        id="mp-checkout-link-btn"
                        href={checkoutUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full h-12 bg-[#00A896] hover:bg-[#028090] text-white font-bold text-[15px] rounded-xl flex items-center justify-center gap-2 transition-all shadow-sm"
                      >
                        <span>Ir a pagar con Mercado Pago</span>
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        id="verify-mp-status-btn"
                        type="button"
                        disabled={isBusy}
                        onClick={handleVerifyPendingPayment}
                        className="h-11 bg-[#E6F7F5] hover:bg-[#d3f2ee] text-[#028090] font-semibold text-[13px] rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                      >
                        {isCheckingStatus ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <RefreshCw className="w-4 h-4" />
                        )}
                        <span>Verificar estado del pago</span>
                      </button>

                      <button
                        id="cancel-pending-mp-btn"
                        type="button"
                        disabled={isBusy}
                        onClick={handleCancelPendingBooking}
                        className="h-11 bg-white border border-red-200 hover:bg-red-50 text-[#E63946] font-semibold text-[13px] rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                      >
                        {isCancellingPending ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <XCircle className="w-4 h-4" />
                        )}
                        <span>Cancelar reserva</span>
                      </button>
                    </div>

                    <div className="pt-2 border-t border-gray-100 space-y-2">
                      <label
                        htmlFor="mp-manual-payment-id"
                        className="block text-[12px] font-medium text-[#6B7280]"
                      >
                        ¿Ya pagaste y tienes el número de operación?
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="mp-manual-payment-id"
                          type="text"
                          value={manualPaymentId}
                          onChange={(e) => setManualPaymentId(e.target.value)}
                          placeholder="Ej: 1234567890"
                          className="flex-1 h-10 px-3 rounded-xl border border-gray-200 text-[13px] text-[#1A1A1A] bg-[#F7F9FA] focus:outline-none focus:border-[#00A896]"
                        />
                        <button
                          id="confirm-manual-mp-id-btn"
                          type="button"
                          disabled={isBusy || !manualPaymentId.trim()}
                          onClick={handleConfirmManualPaymentId}
                          className="px-3.5 h-10 rounded-xl bg-[#1A1A1A] hover:bg-black text-white font-semibold text-[12px] transition cursor-pointer disabled:opacity-40"
                        >
                          Confirmar
                        </button>
                      </div>
                    </div>
                  </section>
                );
              })()}
              {/* END: MercadoPagoCheckoutCard */}
            </main>
            {/* END: MainContent */}

            {/* BEGIN: BottomActionFooter */}
            {!pendingMpBooking && (
              <footer
                className="fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-[#E5E9EB] z-30"
                data-purpose="action-bar"
              >
                <div className="max-w-2xl mx-auto px-5 pt-3.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col items-center">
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
                </div>
              </footer>
            )}
            {/* END: BottomActionFooter */}
          </>
        )}

        {/* Contact Driver Bottom Sheet Modal */}
        <ContactDriverModal
          isOpen={isContactModalOpen}
          onClose={() => setIsContactModalOpen(false)}
          driverName={driverName}
          driverPhoneNumber={isConfirmed ? confirmedDriverPhone : ''}
          whatsappUrl={isConfirmed ? confirmedWhatsappUrl : ''}
          bookingPin={isConfirmed ? tripPinCode : ''}
          destinationCity={destinationCity}
          isLoading={isContactLoading}
          errorMessage={contactErrorMessage}
        />
      </div>
    </div>
  );
};

export default BookingScreen;

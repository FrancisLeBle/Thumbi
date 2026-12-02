import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { WelcomeScreen } from './screens/WelcomeScreen';
import { LoginScreen } from './screens/LoginScreen';
import { RegisterScreen } from './screens/RegisterScreen';
import { IdentityVerificationScreen } from './screens/IdentityVerificationScreen';
import { HomeScreen, SearchQueryParams } from './screens/HomeScreen';
import { SearchResultsScreen } from './screens/SearchResultsScreen';
import {
  BookingScreen,
  BookingTripDetails,
  PENDING_MP_BOOKING_STORAGE_KEY,
  StoredPendingMpBookingContext,
} from './screens/BookingScreen';
import { PublishTripScreen } from './screens/PublishTripScreen';
import { MyTripsScreen } from './screens/MyTripsScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { HelpSupportScreen } from './screens/HelpSupportScreen';
import { SecurityPrivacyScreen } from './screens/SecurityPrivacyScreen';
import { PaymentMethodsScreen } from './screens/PaymentMethodsScreen';
import { NotificationsSettingsScreen } from './screens/NotificationsSettingsScreen';
import { AddVehicleScreen } from './screens/AddVehicleScreen';
import { Booking, TripSearchResult } from './types';
import { UserProvider, useUser } from './context/UserContext';
import { TripProvider } from './context/TripContext';
import { ToastProvider, useToast } from './context/ToastContext';
import { ApiClientError, hasValidAuthToken } from './services/apiClient';
import { authService } from './services/authService';
import { bookingService } from './services/bookingService';
import { getErrorMessage } from './utils/errorHelpers';
import { getTodayLocalDate } from './utils/dateHelpers';
import { BottomNav, BottomNavTab } from './components/BottomNav';

export type AppView =
  | 'home'
  | 'welcome'
  | 'login'
  | 'register'
  | 'identity-verification'
  | 'search-results'
  | 'booking'
  | 'publish'
  | 'trips'
  | 'profile'
  | 'help-support'
  | 'security-privacy'
  | 'payment-methods'
  | 'notifications-settings'
  | 'add-vehicle';

const PUBLIC_VIEWS: ReadonlySet<AppView> = new Set([
  'welcome',
  'login',
  'register',
  'identity-verification',
]);

function mapTripSearchResultToBookingDetails(result: TripSearchResult): BookingTripDetails {
  return {
    id: result.id,
    driverId: result.driverId,
    driverName: result.driverFirstName || result.driverName,
    driverRating: result.driverRating,
    driverReviewsCount: result.driverReviewsCount,
    driverVerified: result.driverVerified,
    carModel: result.carModel,
    carColor: result.carColor,
    durationMinutes: result.durationMinutes,
    origin: result.origin,
    destination: result.destination,
    pricePerSeat: result.pricePerSeat,
    availableSeats: result.availableSeats,
    departureTime: result.departureTime,
    status: result.status,
  };
}

function AppContent() {
  const {
    user,
    isAuthenticated,
    isAuthChecking,
    updateProfile,
    refreshProfile,
    loginFromAuthResponse,
    logout,
  } = useUser();
  const { showToast } = useToast();

  const [currentAppView, setCurrentAppView] = useState<AppView>(() =>
    hasValidAuthToken() ? 'home' : 'welcome'
  );
  const [pendingProtectedView, setPendingProtectedView] = useState<AppView | null>(null);
  const [initialResetToken, setInitialResetToken] = useState<string | null>(null);
  const handledUrlActionRef = useRef<boolean>(false);
  const [searchParams, setSearchParams] = useState<SearchQueryParams>(() => ({
    origin: 'Palermo (Plaza Italia)',
    destination: 'Pilar (Km 50 / Palmas del Pilar)',
    originLat: -34.5815,
    originLng: -58.4208,
    destinationLat: -34.4587,
    destinationLng: -58.9142,
    date: getTodayLocalDate(),
    seats: 1,
  }));
  const [selectedTrip, setSelectedTrip] = useState<BookingTripDetails | null>(null);
  const [mpReturnParams, setMpReturnParams] = useState<{
    status: 'approved' | 'pending' | 'failure';
    bookingId: string;
    paymentId?: string;
  } | null>(null);
  const [restoredMpBooking, setRestoredMpBooking] = useState<Booking | null>(null);
  const [restoredMpStatus, setRestoredMpStatus] = useState<
    'approved' | 'pending' | 'failure' | null
  >(null);
  const [isManagingCreatedTrip, setIsManagingCreatedTrip] = useState<boolean>(false);
  const [isOnboardingFlow, setIsOnboardingFlow] = useState<boolean>(false);
  const [addVehicleReturnView, setAddVehicleReturnView] = useState<AppView>('profile');

  const hasActiveSession = isAuthenticated && hasValidAuthToken();

  useEffect(() => {
    if (handledUrlActionRef.current || typeof window === 'undefined') return;
    handledUrlActionRef.current = true;

    const url = new URL(window.location.href);
    const verifyToken = url.searchParams.get('verify_token')?.trim();
    const resetToken = url.searchParams.get('reset_token')?.trim();
    const mpStatusRaw = url.searchParams.get('mp_status')?.trim();
    const mpBookingId = (
      url.searchParams.get('booking_id') || url.searchParams.get('external_reference')
    )?.trim();
    const rawPaymentId = (
      url.searchParams.get('payment_id') || url.searchParams.get('collection_id')
    )?.trim();
    const mpPaymentId =
      rawPaymentId && rawPaymentId !== 'null' && rawPaymentId !== 'undefined'
        ? rawPaymentId
        : undefined;
    const normalizedMpStatus: 'approved' | 'pending' | 'failure' | null =
      mpStatusRaw === 'approved' || mpStatusRaw === 'pending' || mpStatusRaw === 'failure'
        ? mpStatusRaw
        : null;

    if (!verifyToken && !resetToken && !(normalizedMpStatus && mpBookingId)) return;

    [
      'verify_token',
      'reset_token',
      'mp_status',
      'booking_id',
      'payment_id',
      'collection_id',
      'collection_status',
      'status',
      'external_reference',
      'preference_id',
      'payment_type',
      'merchant_order_id',
      'processing_mode',
      'site_id',
    ].forEach((param) => url.searchParams.delete(param));

    const cleanRelative = `${url.pathname}${url.searchParams.toString() ? `?${url.searchParams.toString()}` : ''}${url.hash}`;
    window.history.replaceState({}, '', cleanRelative || '/');

    if (verifyToken) {
      void (async () => {
        try {
          await authService.verifyEmail(verifyToken);
          if (hasValidAuthToken()) {
            await refreshProfile();
          }
          showToast('¡Tu correo electrónico fue verificado con éxito!', 'success');
        } catch (err: unknown) {
          const msg =
            err instanceof ApiClientError
              ? getErrorMessage(err.code, err.message)
              : 'No se pudo verificar el enlace de correo.';
          showToast(msg, 'error');
        }
      })();
      return;
    }

    if (resetToken) {
      setInitialResetToken(resetToken);
      setCurrentAppView('login');
      return;
    }

    if (normalizedMpStatus && mpBookingId) {
      setMpReturnParams({
        status: normalizedMpStatus,
        bookingId: mpBookingId,
        paymentId: mpPaymentId,
      });
    }
  }, [refreshProfile, showToast]);

  useEffect(() => {
    if (isAuthChecking || !hasActiveSession || !mpReturnParams) return;

    const currentReturn = mpReturnParams;
    setMpReturnParams(null);

    let storedTrip: BookingTripDetails | null = null;
    try {
      const rawStored = sessionStorage.getItem(PENDING_MP_BOOKING_STORAGE_KEY);
      if (rawStored) {
        const parsed = JSON.parse(rawStored) as Partial<StoredPendingMpBookingContext>;
        if (parsed.bookingId === currentReturn.bookingId && parsed.trip) {
          storedTrip = parsed.trip;
        }
      }
    } catch {
      // ignore malformed storage
    }

    void (async () => {
      try {
        let resolvedBooking: Booking;
        if (currentReturn.status === 'approved' && currentReturn.paymentId) {
          try {
            const confirmRes = await bookingService.confirmPayment(
              currentReturn.bookingId,
              currentReturn.paymentId
            );
            resolvedBooking = confirmRes.booking;
          } catch {
            resolvedBooking = await bookingService.getBookingById(currentReturn.bookingId);
          }
        } else {
          resolvedBooking = await bookingService.getBookingById(currentReturn.bookingId);
        }

        if (storedTrip) {
          setSelectedTrip(storedTrip);
        } else if (resolvedBooking.tripSummary) {
          const seatsCount = Math.max(
            1,
            resolvedBooking.seatsRequested || resolvedBooking.seatsBooked || 1
          );
          const baseTotal =
            typeof resolvedBooking.baseAmount === 'number'
              ? resolvedBooking.baseAmount
              : resolvedBooking.baseAmount?.amount
                ? resolvedBooking.baseAmount.amount / 100
                : 0;
          setSelectedTrip({
            id: resolvedBooking.tripSummary.tripId || resolvedBooking.tripId,
            driverId: resolvedBooking.tripSummary.driverId,
            driverName: resolvedBooking.tripSummary.driverFullName,
            carModel:
              [
                resolvedBooking.tripSummary.vehicleBrand,
                resolvedBooking.tripSummary.vehicleModel,
              ]
                .filter(Boolean)
                .join(' ') || 'Vehículo verificado',
            carPlate: resolvedBooking.tripSummary.vehiclePlate,
            origin: resolvedBooking.tripSummary.originTitle,
            destination: resolvedBooking.tripSummary.destinationTitle,
            departureTime: resolvedBooking.tripSummary.departureTime,
            pricePerSeat: baseTotal > 0 ? Math.round(baseTotal / seatsCount) : 0,
            availableSeats: seatsCount,
            status: 'PUBLISHED',
          });
        }

        if (resolvedBooking.status === 'CONFIRMED' || resolvedBooking.status === 'COMPLETED') {
          try {
            sessionStorage.removeItem(PENDING_MP_BOOKING_STORAGE_KEY);
          } catch {
            // ignore storage errors
          }
        }

        setRestoredMpStatus(currentReturn.status);
        setRestoredMpBooking(resolvedBooking);
        setCurrentAppView('booking');
      } catch (err: unknown) {
        const msg =
          err instanceof ApiClientError
            ? getErrorMessage(err.code, err.message)
            : 'No pudimos recuperar tu reserva luego del pago en Mercado Pago.';
        showToast(msg, 'error');
        setCurrentAppView('trips');
      }
    })();
  }, [isAuthChecking, hasActiveSession, mpReturnParams, showToast]);

  const redirectToLogin = useCallback(
    (intendedView?: AppView, message?: string) => {
      if (intendedView && !PUBLIC_VIEWS.has(intendedView)) {
        setPendingProtectedView(intendedView);
      }
      setCurrentAppView('login');
      showToast(
        message || 'Inicia sesión para acceder a la búsqueda y publicación de viajes.',
        'info'
      );
    },
    [showToast]
  );

  const navigateTo = useCallback(
    (targetView: AppView, authMessage?: string) => {
      if (PUBLIC_VIEWS.has(targetView)) {
        setCurrentAppView(targetView);
        return;
      }

      if (!hasActiveSession) {
        redirectToLogin(
          targetView,
          authMessage || 'Debes iniciar sesión antes de buscar o publicar viajes.'
        );
        return;
      }

      setCurrentAppView(targetView);
    },
    [hasActiveSession, redirectToLogin]
  );

  // Guarda reactiva: si el usuario pierde la sesión o intenta entrar a una vista protegida sin token,
  // lo redirige automáticamente al inicio de sesión con un aviso claro.
  useEffect(() => {
    if (isAuthChecking) return;

    if (!hasActiveSession && !PUBLIC_VIEWS.has(currentAppView)) {
      setPendingProtectedView(currentAppView);
      setCurrentAppView('login');
      showToast(
        'Inicia sesión para acceder a la búsqueda y publicación de viajes.',
        'info'
      );
    }
  }, [isAuthChecking, hasActiveSession, currentAppView, showToast]);

  const handleLogout = useCallback(async () => {
    await logout();
    try {
      sessionStorage.removeItem(PENDING_MP_BOOKING_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    setPendingProtectedView(null);
    setSelectedTrip(null);
    setMpReturnParams(null);
    setRestoredMpBooking(null);
    setRestoredMpStatus(null);
    setIsManagingCreatedTrip(false);
    setIsOnboardingFlow(false);
    setAddVehicleReturnView('profile');
    setCurrentAppView('welcome');
  }, [logout]);

  if (isAuthChecking) {
    return (
      <div className="min-h-screen w-full bg-[#F7F9FA] text-[#1A1A1A] flex flex-col items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-[#00A896]" />
          <p className="text-sm font-medium text-[#6B7280]">Verificando tu sesión...</p>
        </div>
      </div>
    );
  }

  // Guarda de renderizado: evita renderizar vistas protegidas si no hay sesión activa válida
  const effectiveView: AppView =
    !hasActiveSession && !PUBLIC_VIEWS.has(currentAppView) ? 'login' : currentAppView;

  const isMainTabbedView =
    effectiveView === 'home' ||
    effectiveView === 'search-results' ||
    effectiveView === 'trips' ||
    effectiveView === 'publish' ||
    effectiveView === 'profile';

  const activeBottomTab: BottomNavTab =
    effectiveView === 'trips'
      ? 'trips'
      : effectiveView === 'publish'
        ? 'publish'
        : effectiveView === 'profile'
          ? 'profile'
          : 'search';

  const handleBottomTabChange = (tab: BottomNavTab) => {
    setIsManagingCreatedTrip(false);
    if (tab === 'publish') {
      navigateTo('publish', 'Debes iniciar sesión antes de publicar un viaje.');
    } else if (tab === 'trips') {
      navigateTo('trips');
    } else if (tab === 'profile') {
      navigateTo('profile');
    } else {
      navigateTo('home');
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#F7F9FA] text-[#1A1A1A] flex flex-col font-sans selection:bg-[#00A896] selection:text-white antialiased overflow-x-hidden">
      {/* Contenedor adaptativo: 100% full-screen en celulares, fluido y elegante en tablets y pantallas grandes */}
      <div className="w-full flex-1 flex flex-col items-center justify-start bg-[#F7F9FA]">
        <div className="w-full min-h-screen flex flex-col bg-[#F7F9FA]">
          {effectiveView === 'welcome' && (
            <WelcomeScreen
              onLoginClick={() => navigateTo('login')}
              onRegisterClick={() => navigateTo('register')}
              onNavigateToLogin={() => navigateTo('login')}
              onNavigateToRegister={() => navigateTo('register')}
            />
          )}

          {effectiveView === 'home' && hasActiveSession && (
            <HomeScreen
              userName={user?.name ? user.name.split(' ')[0] : 'Usuario'}
              isDriver={user?.role === 'DRIVER'}
              onSearch={(params) => {
                if (!hasActiveSession) {
                  redirectToLogin('home', 'Debes iniciar sesión antes de buscar viajes.');
                  return;
                }
                setSearchParams(params);
                navigateTo('search-results');
              }}
              onNavigateToPublish={() =>
                navigateTo('publish', 'Debes iniciar sesión antes de publicar un viaje.')
              }
              onNavigateToTrips={() => navigateTo('trips')}
              onNavigateToProfile={() => navigateTo('profile')}
              onLogout={() => void handleLogout()}
              onLoginClick={() => navigateTo('login')}
              onRegisterClick={() => navigateTo('register')}
              onRequireAuth={(msg) => redirectToLogin('home', msg)}
            />
          )}

          {effectiveView === 'login' && (
            <LoginScreen
              initialResetToken={initialResetToken}
              onResetTokenConsumed={() => setInitialResetToken(null)}
              onNavigateToRegister={() => navigateTo('register')}
              onNavigateToWelcome={() => navigateTo('welcome')}
              onLoginSuccess={async (authData) => {
                await loginFromAuthResponse(authData);
                const destination =
                  pendingProtectedView && !PUBLIC_VIEWS.has(pendingProtectedView)
                    ? pendingProtectedView
                    : 'home';
                setPendingProtectedView(null);
                setCurrentAppView(destination);
              }}
            />
          )}

          {effectiveView === 'register' && (
            <RegisterScreen
              onNavigateToLogin={() => navigateTo('login')}
              onNavigateToWelcome={() => navigateTo('welcome')}
              onRegisterSuccess={async (authData) => {
                await loginFromAuthResponse(authData);
                setIsOnboardingFlow(true);
                setCurrentAppView('identity-verification');
              }}
            />
          )}

          {effectiveView === 'identity-verification' && (
            <IdentityVerificationScreen
              userEmail={user?.email || ''}
              userName={user?.name || 'Usuario'}
              totalSteps={isOnboardingFlow && user?.role === 'DRIVER' ? 3 : 2}
              onBack={() => navigateTo(isOnboardingFlow ? 'register' : 'profile')}
              onVerificationSuccess={() => {
                if (
                  isOnboardingFlow &&
                  user?.role === 'DRIVER' &&
                  user?.kycStatus === 'APPROVED'
                ) {
                  setAddVehicleReturnView('identity-verification');
                  navigateTo('add-vehicle');
                  return;
                }
                setIsOnboardingFlow(false);
                const destination =
                  pendingProtectedView && !PUBLIC_VIEWS.has(pendingProtectedView)
                    ? pendingProtectedView
                    : 'home';
                setPendingProtectedView(null);
                navigateTo(destination);
              }}
              onSkip={() => {
                setIsOnboardingFlow(false);
                const destination =
                  pendingProtectedView && !PUBLIC_VIEWS.has(pendingProtectedView)
                    ? pendingProtectedView
                    : 'home';
                setPendingProtectedView(null);
                navigateTo(destination);
              }}
            />
          )}

          {effectiveView === 'search-results' && hasActiveSession && (
            <SearchResultsScreen
              initialOrigin={searchParams.origin}
              initialDestination={searchParams.destination}
              initialOriginLat={searchParams.originLat}
              initialOriginLng={searchParams.originLng}
              initialDestinationLat={searchParams.destinationLat}
              initialDestinationLng={searchParams.destinationLng}
              initialDate={searchParams.date}
              initialSeats={searchParams.seats}
              onBackToHome={() => navigateTo('home')}
              onSelectTripToBook={(trip: TripSearchResult) => {
                setSelectedTrip(mapTripSearchResultToBookingDetails(trip));
                navigateTo('booking');
              }}
              onNavigateToPublish={() =>
                navigateTo('publish', 'Debes iniciar sesión antes de publicar un viaje.')
              }
              onNavigateToTrips={() => navigateTo('trips')}
              onNavigateToProfile={() => navigateTo('profile')}
              onRequireAuth={(msg) => redirectToLogin('search-results', msg)}
            />
          )}

          {effectiveView === 'booking' && hasActiveSession && (
            <BookingScreen
              trip={selectedTrip || undefined}
              restoredBooking={restoredMpBooking}
              initialMpReturnStatus={restoredMpStatus}
              onRestoredBookingConsumed={() => {
                setRestoredMpBooking(null);
                setRestoredMpStatus(null);
              }}
              onBack={() => navigateTo('search-results')}
              onNavigateToTrips={() => navigateTo('trips')}
              onNavigateToHome={() => navigateTo('home')}
              onNavigateToPublish={() =>
                navigateTo('publish', 'Debes iniciar sesión antes de publicar un viaje.')
              }
              onNavigateToProfile={() => navigateTo('profile')}
              onBookingSuccess={(_newBooking: Booking) => {
                navigateTo('trips');
              }}
              onRequireAuth={(msg) => redirectToLogin('booking', msg)}
            />
          )}

          {effectiveView === 'publish' && hasActiveSession && (() => {
            const activeVehicle =
              user?.vehicles?.find((v) => v.isActive && v.status === 'APPROVED') ||
              user?.vehicles?.find((v) => v.status === 'APPROVED');
            const hasUnapprovedVehicle = Boolean(user?.vehicles?.length) && !activeVehicle;
            return (
              <PublishTripScreen
                onBack={() => navigateTo('home')}
                onNavigateToHome={() => navigateTo('home')}
                onNavigateToSearch={() =>
                  navigateTo('home', 'Debes iniciar sesión antes de buscar viajes.')
                }
                onNavigateToTrips={() => navigateTo('trips')}
                onNavigateToProfile={() => navigateTo('profile')}
                onNavigateToAddVehicle={() => {
                  setIsOnboardingFlow(false);
                  setAddVehicleReturnView('publish');
                  navigateTo('add-vehicle');
                }}
                onNavigateToIdentityVerification={() => {
                  setIsOnboardingFlow(false);
                  navigateTo('identity-verification');
                }}
                onRequireAuth={(msg) => redirectToLogin('publish', msg)}
                kycStatus={user?.kycStatus}
                userPhone={user?.phone}
                hasUnapprovedVehicle={hasUnapprovedVehicle}
                userVehicle={
                  activeVehicle
                    ? {
                        id: activeVehicle.id,
                        model: `${activeVehicle.brand} ${activeVehicle.model}`,
                        plate: activeVehicle.plate,
                        color: activeVehicle.color,
                      }
                    : undefined
                }
                onTripCreated={() => {
                  setIsManagingCreatedTrip(true);
                  navigateTo('trips');
                }}
              />
            );
          })()}

          {effectiveView === 'trips' && hasActiveSession && (
            <MyTripsScreen
              initialManageTrip={isManagingCreatedTrip}
              onNavigateToHome={() => {
                setIsManagingCreatedTrip(false);
                navigateTo('home');
              }}
              onNavigateToSearch={() => {
                setIsManagingCreatedTrip(false);
                navigateTo('search-results');
              }}
              onNavigateToPublish={() => {
                setIsManagingCreatedTrip(false);
                navigateTo('publish');
              }}
              onNavigateToProfile={() => {
                setIsManagingCreatedTrip(false);
                navigateTo('profile');
              }}
              onRequireAuth={(msg) => redirectToLogin('trips', msg)}
            />
          )}

          {effectiveView === 'profile' && hasActiveSession && (
            <ProfileScreen
              userName={user?.name || 'Usuario'}
              userEmail={user?.email || ''}
              role={user?.role || 'PASSENGER'}
              onNavigateToHome={() => navigateTo('home')}
              onNavigateToSearch={() => navigateTo('search-results')}
              onNavigateToPublish={() => navigateTo('publish')}
              onNavigateToTrips={() => navigateTo('trips')}
              onLogout={() => void handleLogout()}
              onNavigateToWelcome={() => void handleLogout()}
              onToggleRole={async () => {
                const nextRole = user?.role === 'DRIVER' ? 'PASSENGER' : 'DRIVER';
                await updateProfile({ role: nextRole });
              }}
              onNavigateToHelpSupport={() => navigateTo('help-support')}
              onNavigateToSecurityPrivacy={() => navigateTo('security-privacy')}
              onNavigateToPaymentMethods={() => navigateTo('payment-methods')}
              onNavigateToNotifications={() => navigateTo('notifications-settings')}
              onNavigateToAddVehicle={() => {
                setIsOnboardingFlow(false);
                setAddVehicleReturnView('profile');
                navigateTo('add-vehicle');
              }}
              onNavigateToIdentityVerification={() => {
                setIsOnboardingFlow(false);
                navigateTo('identity-verification');
              }}
            />
          )}

          {effectiveView === 'help-support' && hasActiveSession && (
            <HelpSupportScreen
              onBack={() => navigateTo('profile')}
              onNavigateToTrips={() => navigateTo('trips')}
            />
          )}

          {effectiveView === 'security-privacy' && hasActiveSession && (
            <SecurityPrivacyScreen
              onBack={() => navigateTo('profile')}
              onLogout={() => void handleLogout()}
            />
          )}

          {effectiveView === 'payment-methods' && hasActiveSession && (
            <PaymentMethodsScreen onBack={() => navigateTo('profile')} />
          )}

          {effectiveView === 'notifications-settings' && hasActiveSession && (
            <NotificationsSettingsScreen onBack={() => navigateTo('profile')} />
          )}

          {effectiveView === 'add-vehicle' && hasActiveSession && (
            <AddVehicleScreen
              isOnboarding={isOnboardingFlow}
              onNavigateToIdentityVerification={() => {
                setIsOnboardingFlow(false);
                navigateTo('identity-verification');
              }}
              onBack={() => {
                if (isOnboardingFlow) {
                  navigateTo('identity-verification');
                } else {
                  navigateTo(addVehicleReturnView);
                }
              }}
              onVehicleAdded={() => {
                if (isOnboardingFlow) {
                  setIsOnboardingFlow(false);
                  const destination =
                    pendingProtectedView && !PUBLIC_VIEWS.has(pendingProtectedView)
                      ? pendingProtectedView
                      : 'home';
                  setPendingProtectedView(null);
                  navigateTo(destination);
                  return;
                }
                navigateTo(addVehicleReturnView);
              }}
              onSkip={
                isOnboardingFlow
                  ? () => {
                      setIsOnboardingFlow(false);
                      const destination =
                        pendingProtectedView && !PUBLIC_VIEWS.has(pendingProtectedView)
                          ? pendingProtectedView
                          : 'home';
                      setPendingProtectedView(null);
                      navigateTo(destination);
                    }
                  : undefined
              }
            />
          )}
        </div>
      </div>

      {hasActiveSession && isMainTabbedView && (
        <BottomNav
          activeTab={activeBottomTab}
          onTabChange={handleBottomTabChange}
          isDriver={user?.role === 'DRIVER'}
          isAuthenticated={hasActiveSession}
          onUnauthorizedNavigation={(tab) => {
            const target: AppView =
              tab === 'publish'
                ? 'publish'
                : tab === 'trips'
                  ? 'trips'
                  : tab === 'profile'
                    ? 'profile'
                    : 'home';
            redirectToLogin(target, 'Debes iniciar sesión para continuar.');
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <UserProvider>
        <TripProvider>
          <AppContent />
        </TripProvider>
      </UserProvider>
    </ToastProvider>
  );
}

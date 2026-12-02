import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  Info,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { userService } from '../services/userService';
import { ApiClientError } from '../services/apiClient';
import { getErrorMessage } from '../utils/errorHelpers';
import type { NotificationPreferences } from '../types';

export interface NotificationsSettingsScreenProps {
  onBack: () => void;
}

export interface PushNotificationSettings {
  pushEnabled: boolean;
  requestsAndBookings: boolean;
  messagesAndAlerts: boolean;
}

export interface EmailNotificationSettings {
  receiptsAndInvoices: boolean;
  newsAndPromotions: boolean;
}

const DEFAULT_PREFS: Omit<NotificationPreferences, 'userId' | 'updatedAt'> = {
  pushEnabled: true,
  tripUpdatesEnabled: true,
  messagesEnabled: true,
  promotionsEnabled: false,
  emailReceiptsEnabled: true,
};

export const NotificationsSettingsScreen: React.FC<NotificationsSettingsScreenProps> = ({
  onBack,
}) => {
  const [pushSettings, setPushSettings] = useState<PushNotificationSettings>({
    pushEnabled: DEFAULT_PREFS.pushEnabled,
    requestsAndBookings: DEFAULT_PREFS.tripUpdatesEnabled,
    messagesAndAlerts: DEFAULT_PREFS.messagesEnabled,
  });

  const [emailSettings, setEmailSettings] = useState<EmailNotificationSettings>({
    receiptsAndInvoices: DEFAULT_PREFS.emailReceiptsEnabled,
    newsAndPromotions: DEFAULT_PREFS.promotionsEnabled,
  });

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [toastState, setToastState] = useState<{
    message: string;
    type: 'success' | 'error';
  } | null>(null);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToastState({ message: msg, type });
    setTimeout(() => {
      setToastState(null);
    }, 3000);
  };

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    userService
      .getNotificationPreferences()
      .then((prefs) => {
        if (!active) return;
        setPushSettings({
          pushEnabled: Boolean(prefs.pushEnabled),
          requestsAndBookings: Boolean(prefs.tripUpdatesEnabled),
          messagesAndAlerts: Boolean(prefs.messagesEnabled),
        });
        setEmailSettings({
          receiptsAndInvoices: Boolean(prefs.emailReceiptsEnabled),
          newsAndPromotions: Boolean(prefs.promotionsEnabled),
        });
      })
      .catch((err: unknown) => {
        if (!active) return;
        const msg =
          err instanceof ApiClientError
            ? getErrorMessage(err.code, err.message)
            : 'No pudimos cargar tus preferencias de notificaciones.';
        showToast(msg, 'error');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const persistPreferences = async (
    nextPush: PushNotificationSettings,
    nextEmail: EmailNotificationSettings,
    prevPush: PushNotificationSettings,
    prevEmail: EmailNotificationSettings,
    successMsg: string
  ) => {
    setIsSaving(true);
    try {
      const updated = await userService.updateNotificationPreferences({
        pushEnabled: nextPush.pushEnabled,
        tripUpdatesEnabled: nextPush.requestsAndBookings,
        messagesEnabled: nextPush.messagesAndAlerts,
        emailReceiptsEnabled: nextEmail.receiptsAndInvoices,
        promotionsEnabled: nextEmail.newsAndPromotions,
      });
      setPushSettings({
        pushEnabled: Boolean(updated.pushEnabled),
        requestsAndBookings: Boolean(updated.tripUpdatesEnabled),
        messagesAndAlerts: Boolean(updated.messagesEnabled),
      });
      setEmailSettings({
        receiptsAndInvoices: Boolean(updated.emailReceiptsEnabled),
        newsAndPromotions: Boolean(updated.promotionsEnabled),
      });
      showToast(successMsg, 'success');
    } catch (err: unknown) {
      setPushSettings(prevPush);
      setEmailSettings(prevEmail);
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No pudimos guardar el cambio. Inténtalo nuevamente.';
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTogglePush = (key: keyof PushNotificationSettings, label: string) => {
    if (isLoading || isSaving) return;
    const prevPush = pushSettings;
    const nextVal = !prevPush[key];
    const nextPush = { ...prevPush, [key]: nextVal };
    setPushSettings(nextPush);
    void persistPreferences(
      nextPush,
      emailSettings,
      prevPush,
      emailSettings,
      `${label}: ${nextVal ? 'Activado' : 'Desactivado'}`
    );
  };

  const handleToggleEmail = (key: keyof EmailNotificationSettings, label: string) => {
    if (isLoading || isSaving) return;
    const prevEmail = emailSettings;
    const nextVal = !prevEmail[key];
    const nextEmail = { ...prevEmail, [key]: nextVal };
    setEmailSettings(nextEmail);
    void persistPreferences(
      pushSettings,
      nextEmail,
      pushSettings,
      prevEmail,
      `${label}: ${nextVal ? 'Activado' : 'Desactivado'}`
    );
  };

  return (
    <div
      id="notifications-settings-screen"
      className="w-full max-w-md mx-auto min-h-screen bg-[#F7F9FA] px-5 pt-4 pb-28 space-y-4 select-none relative"
      style={{
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Plus Jakarta Sans", "Inter", "SF Pro Text", "Segoe UI", Roboto, sans-serif',
      }}
    >
      {/* Toast Notification */}
      {toastState && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-50 bg-[#1A1A1A] text-white px-4 py-2.5 rounded-full text-xs font-medium shadow-lg flex items-center space-x-2 animate-in fade-in slide-in-from-top-2 duration-200">
          {toastState.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-[#E63946]" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-[#00A896]" />
          )}
          <span>{toastState.message}</span>
        </div>
      )}

      {/* Header */}
      <header className="relative pt-1 pb-1 flex items-center justify-between z-20">
        <button
          id="notifications-back-btn"
          type="button"
          onClick={onBack}
          className="w-10 h-10 -ml-2 rounded-full flex items-center justify-center text-[#1A1A1A] hover:bg-[#EFF5F2] active:scale-95 transition-all cursor-pointer"
          aria-label="Volver a Perfil"
        >
          <ChevronLeft className="w-6 h-6 stroke-[2.4] text-[#1A1A1A]" />
        </button>
        <h1
          id="notifications-header-title"
          className="text-[18px] font-bold text-[#1A1A1A] text-center tracking-tight flex-1 mr-8"
        >
          Notificaciones
        </h1>
      </header>

      {isLoading ? (
        <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[#6B7280]">
          <Loader2 className="w-6 h-6 animate-spin text-[#00A896]" />
          <span>Cargando preferencias guardadas...</span>
        </div>
      ) : (
        <main className="space-y-6 pt-1">
          {/* Section 1: Push Notifications */}
          <section id="push-notifications-section" aria-labelledby="push-notifications-heading">
            <div className="flex items-center justify-between px-1 mb-2.5">
              <h2
                id="push-notifications-heading"
                className="text-[11px] font-bold tracking-wider text-[#6B7280] uppercase flex items-center space-x-1.5"
              >
                <span>NOTIFICACIONES PUSH</span>
              </h2>
              {isSaving && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#00A896]">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Guardando
                </span>
              )}
            </div>

            <div className="bg-white rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-slate-100/80 overflow-hidden divide-y divide-slate-100">
              {/* Master Push Toggle */}
              <div
                id="row-push-master"
                className="p-4 flex items-center justify-between transition-colors hover:bg-[#F9FBFC]"
              >
                <div className="pr-3 flex-1">
                  <p className="text-[15px] font-semibold text-[#1A1A1A] leading-tight mb-1">
                    Alertas en el dispositivo
                  </p>
                  <p className="text-[13px] text-[#6B7280] leading-snug">
                    Activar o silenciar avisos en tiempo real
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={isSaving}
                  aria-checked={pushSettings.pushEnabled}
                  onClick={() =>
                    handleTogglePush('pushEnabled', 'Alertas en el dispositivo')
                  }
                  className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors duration-200 cursor-pointer focus:outline-none flex-shrink-0 disabled:opacity-60 ${
                    pushSettings.pushEnabled ? 'bg-[#00A896]' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform duration-200 ${
                      pushSettings.pushEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Row 1: Solicitudes y Reservas */}
              <div
                id="row-push-requests"
                className="p-4 flex items-center justify-between transition-colors hover:bg-[#F9FBFC]"
              >
                <div className="pr-3 flex-1">
                  <p className="text-[15px] font-semibold text-[#1A1A1A] leading-tight mb-1">
                    Solicitudes y Reservas
                  </p>
                  <p className="text-[13px] text-[#6B7280] leading-snug">
                    Alertas sobre el estado de tus viajes
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  disabled={isSaving}
                  aria-checked={pushSettings.requestsAndBookings}
                  onClick={() =>
                    handleTogglePush('requestsAndBookings', 'Solicitudes y Reservas')
                  }
                  className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors duration-200 cursor-pointer focus:outline-none flex-shrink-0 disabled:opacity-60 ${
                    pushSettings.requestsAndBookings ? 'bg-[#00A896]' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform duration-200 ${
                      pushSettings.requestsAndBookings ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Row 2: Mensajes y Avisos */}
              <div
                id="row-push-messages"
                className="p-4 flex items-center justify-between transition-colors hover:bg-[#F9FBFC]"
              >
                <div className="pr-3 flex-1">
                  <p className="text-[15px] font-semibold text-[#1A1A1A] leading-tight mb-1">
                    Mensajes y Avisos
                  </p>
                  <p className="text-[13px] text-[#6B7280] leading-snug">
                    Recordatorios de salida y novedades
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  disabled={isSaving}
                  aria-checked={pushSettings.messagesAndAlerts}
                  onClick={() =>
                    handleTogglePush('messagesAndAlerts', 'Mensajes y Avisos')
                  }
                  className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors duration-200 cursor-pointer focus:outline-none flex-shrink-0 disabled:opacity-60 ${
                    pushSettings.messagesAndAlerts ? 'bg-[#00A896]' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform duration-200 ${
                      pushSettings.messagesAndAlerts ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* Section 2: Email Notifications */}
          <section id="email-notifications-section" aria-labelledby="email-notifications-heading">
            <div className="flex items-center justify-between px-1 mb-2.5">
              <h2
                id="email-notifications-heading"
                className="text-[11px] font-bold tracking-wider text-[#6B7280] uppercase flex items-center space-x-1.5"
              >
                <span>CORREO ELECTRÓNICO</span>
              </h2>
            </div>

            <div className="bg-white rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-slate-100/80 overflow-hidden divide-y divide-slate-100">
              {/* Row 1: Comprobantes y Recibos */}
              <div
                id="row-email-receipts"
                className="p-4 flex items-center justify-between transition-colors hover:bg-[#F9FBFC]"
              >
                <div className="pr-3 flex-1">
                  <p className="text-[15px] font-semibold text-[#1A1A1A] leading-tight mb-1">
                    Comprobantes y Recibos
                  </p>
                  <p className="text-[13px] text-[#6B7280] leading-snug">
                    Resumen de pago al finalizar cada viaje
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  disabled={isSaving}
                  aria-checked={emailSettings.receiptsAndInvoices}
                  onClick={() =>
                    handleToggleEmail('receiptsAndInvoices', 'Comprobantes y Recibos')
                  }
                  className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors duration-200 cursor-pointer focus:outline-none flex-shrink-0 disabled:opacity-60 ${
                    emailSettings.receiptsAndInvoices ? 'bg-[#00A896]' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform duration-200 ${
                      emailSettings.receiptsAndInvoices ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Row 2: Novedades y Promociones */}
              <div
                id="row-email-news"
                className="p-4 flex items-center justify-between transition-colors hover:bg-[#F9FBFC]"
              >
                <div className="pr-3 flex-1">
                  <p className="text-[15px] font-semibold text-[#1A1A1A] leading-tight mb-1">
                    Novedades y Promociones
                  </p>
                  <p className="text-[13px] text-[#6B7280] leading-snug">
                    Ofertas y descuentos especiales
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  disabled={isSaving}
                  aria-checked={emailSettings.newsAndPromotions}
                  onClick={() =>
                    handleToggleEmail('newsAndPromotions', 'Novedades y Promociones')
                  }
                  className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors duration-200 cursor-pointer focus:outline-none flex-shrink-0 disabled:opacity-60 ${
                    emailSettings.newsAndPromotions ? 'bg-[#00A896]' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform duration-200 ${
                      emailSettings.newsAndPromotions ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* Section 3: Info Helper Tip Card */}
          <section id="info-helper-section">
            <div className="bg-[#E6F7F5] rounded-2xl p-4 flex items-start space-x-3 border border-[#00A896]/15 shadow-xs">
              <div className="w-6 h-6 rounded-full bg-[#00A896]/15 flex items-center justify-center flex-shrink-0 mt-0.5">
                <Info className="w-4 h-4 text-[#00A896] stroke-[2.2]" />
              </div>
              <p className="text-[13px] text-[#026c60] leading-relaxed">
                Las notificaciones sobre cambios críticos en el punto de encuentro o cancelaciones de último momento se enviarán siempre por seguridad de la comunidad.
              </p>
            </div>
          </section>

          {/* Footer Note */}
          <div className="pt-2 text-center">
            <p className="text-[12px] text-[#9CA3AF] font-medium">
              Thumbi Centro de Notificaciones y Alertas • v1.4.2
            </p>
          </div>
        </main>
      )}
    </div>
  );
};

export default NotificationsSettingsScreen;

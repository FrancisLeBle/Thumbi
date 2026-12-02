import React, { useState, useEffect, useCallback } from 'react';
import {
  Car,
  Bell,
  CreditCard,
  Lock,
  HelpCircle,
  ChevronRight,
  LogOut,
  Plus,
  X,
  Check,
  ShieldCheck,
  Smartphone,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Clock,
  RefreshCw,
  Shield,
  Star,
  Mail,
} from 'lucide-react';
import { authService } from '../services/authService';
import { userService } from '../services/userService';
import { disputeService } from '../services/disputeService';
import { ApiClientError, hasValidAuthToken } from '../services/apiClient';
import { getErrorMessage } from '../utils/errorHelpers';
import { useUserContext } from '../context/UserContext';
import { useToast } from '../context/ToastContext';
import type { AdminKYCItem, AdminVehicleItem, UserReputation } from '../types';

export interface ProfileScreenProps {
  userName?: string;
  userEmail?: string;
  role?: 'PASSENGER' | 'DRIVER' | 'ADMIN';
  onNavigateToHome: () => void;
  onNavigateToSearch: () => void;
  onNavigateToPublish: () => void;
  onNavigateToTrips: () => void;
  onLogout: () => void;
  onNavigateToWelcome?: () => void;
  onToggleRole?: () => void;
  onNavigateToHelpSupport?: () => void;
  onNavigateToSecurityPrivacy?: () => void;
  onNavigateToPaymentMethods?: () => void;
  onNavigateToNotifications?: () => void;
  onNavigateToAddVehicle?: () => void;
  onNavigateToIdentityVerification?: () => void;
}

type ConfigModalType = 'notifications' | 'payments' | 'security' | 'help' | null;

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  userName: propUserName,
  onLogout,
  onNavigateToWelcome,
  onNavigateToHelpSupport,
  onNavigateToSecurityPrivacy,
  onNavigateToPaymentMethods,
  onNavigateToNotifications,
  onNavigateToAddVehicle,
  onNavigateToIdentityVerification,
}) => {
  const { user, setActiveVehicle, refreshProfile, logout } = useUserContext();
  const { showToast } = useToast();

  const [activeConfigModal, setActiveConfigModal] = useState<ConfigModalType>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const [pushEnabled, setPushEnabled] = useState<boolean>(true);
  const [whatsappAlerts, setWhatsappAlerts] = useState<boolean>(true);
  const [escrowAlerts, setEscrowAlerts] = useState<boolean>(true);
  const [isSavingNotifPref, setIsSavingNotifPref] = useState<boolean>(false);

  const [userReputation, setUserReputation] = useState<UserReputation | null>(null);
  const [isReviewsModalOpen, setIsReviewsModalOpen] = useState<boolean>(false);

  // Estados para panel ADMIN ($0 revisión manual piloto)
  const isAdmin = user.role === 'ADMIN';
  const [pendingKyc, setPendingKyc] = useState<AdminKYCItem[]>([]);
  const [pendingVehicles, setPendingVehicles] = useState<AdminVehicleItem[]>([]);
  const [isLoadingAdminQueues, setIsLoadingAdminQueues] = useState<boolean>(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});

  const showFeedbackToast = useCallback(
    (msg: string, type: 'success' | 'error' = 'success') => {
      setActionFeedback(msg);
      showToast(msg, type);
      setTimeout(() => {
        setActionFeedback(null);
      }, 3200);
    },
    [showToast]
  );

  const loadAdminQueues = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoadingAdminQueues(true);
    try {
      const [kycItems, vehicleItems] = await Promise.all([
        userService.listPendingKycApi(),
        userService.listPendingVehiclesApi(),
      ]);
      setPendingKyc(kycItems);
      setPendingVehicles(vehicleItems);
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No se pudieron cargar las colas de revisión.';
      showFeedbackToast(msg, 'error');
    } finally {
      setIsLoadingAdminQueues(false);
    }
  }, [isAdmin, showFeedbackToast]);

  useEffect(() => {
    if (isAdmin) {
      void loadAdminQueues();
    }
  }, [isAdmin, loadAdminQueues]);

  useEffect(() => {
    if (!hasValidAuthToken()) return;
    let active = true;
    userService
      .getNotificationPreferences()
      .then((prefs) => {
        if (!active) return;
        setPushEnabled(Boolean(prefs.pushEnabled));
        setWhatsappAlerts(Boolean(prefs.messagesEnabled));
        setEscrowAlerts(Boolean(prefs.tripUpdatesEnabled));
      })
      .catch(() => {
        // Mantiene estado inicial si falla la carga en segundo plano
      });

    if (user.id) {
      disputeService
        .getUserReviews(user.id, 20, 0)
        .then((rep) => {
          if (active) setUserReputation(rep);
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [user.id]);

  const handleToggleProfileNotifPref = async (
    key: 'pushEnabled' | 'messagesEnabled' | 'tripUpdatesEnabled',
    nextValue: boolean
  ) => {
    if (isSavingNotifPref) return;
    const prevPush = pushEnabled;
    const prevMessages = whatsappAlerts;
    const prevTrips = escrowAlerts;

    if (key === 'pushEnabled') setPushEnabled(nextValue);
    if (key === 'messagesEnabled') setWhatsappAlerts(nextValue);
    if (key === 'tripUpdatesEnabled') setEscrowAlerts(nextValue);

    setIsSavingNotifPref(true);
    try {
      const updated = await userService.updateNotificationPreferences({
        pushEnabled: key === 'pushEnabled' ? nextValue : prevPush,
        messagesEnabled: key === 'messagesEnabled' ? nextValue : prevMessages,
        tripUpdatesEnabled: key === 'tripUpdatesEnabled' ? nextValue : prevTrips,
      });
      setPushEnabled(Boolean(updated.pushEnabled));
      setWhatsappAlerts(Boolean(updated.messagesEnabled));
      setEscrowAlerts(Boolean(updated.tripUpdatesEnabled));
    } catch (err: unknown) {
      setPushEnabled(prevPush);
      setWhatsappAlerts(prevMessages);
      setEscrowAlerts(prevTrips);
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No pudimos guardar tus preferencias.';
      showFeedbackToast(msg, 'error');
    } finally {
      setIsSavingNotifPref(false);
    }
  };

  const getInitials = (name: string): string => {
    if (!name) return 'US';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  };

  const displayName = user.name || propUserName || 'Usuario';
  const displayReviews = userReputation ? userReputation.ratingCount : (user.reviewsCount ?? 0);
  const rawRatingAvg = userReputation && userReputation.ratingAvg > 0
    ? userReputation.ratingAvg
    : user.rating;
  const displayRating =
    typeof rawRatingAvg === 'number' && rawRatingAvg > 0 ? rawRatingAvg.toFixed(1) : 'Nuevo';
  const kycStatus = user.kycStatus || (user.isVerified ? 'APPROVED' : 'NOT_STARTED');
  const initials = getInitials(displayName);

  const handleSelectActiveVehicle = async (id: string) => {
    try {
      await setActiveVehicle(id);
      showFeedbackToast('Vehículo activo actualizado para tus viajes', 'success');
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No se pudo actualizar el vehículo activo';
      showFeedbackToast(msg, 'error');
    }
  };

  const handleResolveKyc = async (kycId: string, approved: boolean) => {
    if (resolvingId) return;
    const reason = rejectReasons[kycId]?.trim() || '';
    setResolvingId(kycId);
    try {
      await userService.resolveKycApi(kycId, approved, reason);
      setPendingKyc((prev) => prev.filter((item) => item.id !== kycId));
      await refreshProfile().catch(() => {});
      showFeedbackToast(
        approved ? 'KYC aprobado correctamente.' : 'KYC rechazado con motivo registrado.',
        'success'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'Error al resolver el trámite KYC.';
      showFeedbackToast(msg, 'error');
    } finally {
      setResolvingId(null);
    }
  };

  const handleResolveVehicle = async (vehicleId: string, approved: boolean) => {
    if (resolvingId) return;
    const reason = rejectReasons[vehicleId]?.trim() || '';
    setResolvingId(vehicleId);
    try {
      await userService.resolveVehicleApi(vehicleId, approved, reason);
      setPendingVehicles((prev) => prev.filter((item) => item.id !== vehicleId));
      await refreshProfile().catch(() => {});
      showFeedbackToast(
        approved
          ? 'Vehículo aprobado correctamente.'
          : 'Vehículo rechazado con motivo registrado.',
        'success'
      );
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'Error al resolver la solicitud del vehículo.';
      showFeedbackToast(msg, 'error');
    } finally {
      setResolvingId(null);
    }
  };

  const handleLogoutClick = async () => {
    await logout();
    if (onLogout) {
      onLogout();
    } else if (onNavigateToWelcome) {
      onNavigateToWelcome();
    } else {
      await authService.logout();
    }
  };

  const kycModalSummary =
    kycStatus === 'APPROVED'
      ? 'Identidad verificada y aprobada'
      : kycStatus === 'PENDING_MANUAL_REVIEW' || kycStatus === 'PENDING_VERIFICATION'
        ? 'Documentación en revisión manual'
        : kycStatus === 'REJECTED'
          ? 'Documentación rechazada (requiere reenvío)'
          : 'Pendiente de carga documental';

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#F7F9FA] text-[#1A1A1A] font-sans">
      <div
        id="profile-screen"
        className="w-full flex-1 flex flex-col max-w-2xl mx-auto bg-[#F7F9FA] relative select-none text-[#1A1A1A]"
        data-purpose="profile-container"
      >
        {actionFeedback && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-[#1A1A1A] text-white px-4 py-2.5 rounded-full text-xs font-medium shadow-lg flex items-center space-x-2 transition-all">
            <CheckCircle2 className="w-4 h-4 text-[#00A896]" />
            <span>{actionFeedback}</span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 pt-4 pb-28 space-y-4">
          <header className="pt-2 pb-1 text-center relative flex items-center justify-center">
            <h1
              id="profile-title"
              className="text-[20px] font-bold text-[#1A1A1A] tracking-tight"
            >
              Mi Perfil
            </h1>
          </header>

          {/* Tarjeta de Identidad del Usuario */}
          <div
            id="user-identity-card"
            className="bg-white rounded-2xl p-4 shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-[#F0F2F4] flex items-center space-x-4 transition-all"
          >
            <div
              id="user-avatar-badge"
              className="w-16 h-16 rounded-full bg-gradient-to-tr from-[#00A896] to-[#2EC4B6] flex items-center justify-center text-white text-xl font-bold tracking-tight shadow-sm flex-shrink-0"
            >
              {initials}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="user-full-name"
                  className="text-[17px] font-bold text-[#1A1A1A] truncate"
                >
                  {displayName}
                </h2>
                {isAdmin && (
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#028090]/10 text-[#028090] border border-[#028090]/20 shrink-0">
                    ADMIN
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIsReviewsModalOpen(true)}
                className="flex items-center space-x-1 mt-0.5 hover:underline cursor-pointer"
              >
                <span className="text-[13px] font-semibold text-[#F59E0B]">
                  {displayRating} ★
                </span>
                <span className="text-[13px] text-[#6B7280]">
                  ({displayReviews} opiniones)
                </span>
              </button>

              {/* Estado detallado de KYC */}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {kycStatus === 'APPROVED' && (
                  <div
                    id="dni-verification-badge"
                    className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#E6F7F5] border border-[#BCEEE6]"
                  >
                    <Check className="w-3.5 h-3.5 text-[#00A896] stroke-[3] mr-1 flex-shrink-0" />
                    <span className="text-[11px] font-semibold text-[#00A896] tracking-wide">
                      Identidad Verificada
                    </span>
                  </div>
                )}

                {(kycStatus === 'PENDING_MANUAL_REVIEW' ||
                  kycStatus === 'PENDING_VERIFICATION') && (
                  <button
                    id="kyc-pending-badge-btn"
                    type="button"
                    onClick={() => onNavigateToIdentityVerification?.()}
                    className="inline-flex items-center px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 cursor-pointer hover:bg-amber-100/70 transition"
                  >
                    <Clock className="w-3.5 h-3.5 text-amber-600 mr-1 flex-shrink-0" />
                    <span className="text-[11px] font-semibold text-amber-800 tracking-wide">
                      KYC en revisión manual
                    </span>
                  </button>
                )}

                {kycStatus === 'REJECTED' && (
                  <button
                    id="kyc-rejected-badge-btn"
                    type="button"
                    onClick={() => onNavigateToIdentityVerification?.()}
                    className="inline-flex items-center px-2.5 py-1 rounded-full bg-red-50 border border-red-200 cursor-pointer hover:bg-red-100/70 transition"
                  >
                    <AlertCircle className="w-3.5 h-3.5 text-[#E63946] mr-1 flex-shrink-0" />
                    <span className="text-[11px] font-semibold text-[#E63946] tracking-wide">
                      KYC rechazado · Reenviar
                    </span>
                  </button>
                )}

                {kycStatus === 'NOT_STARTED' && (
                  <button
                    id="kyc-start-badge-btn"
                    type="button"
                    onClick={() => onNavigateToIdentityVerification?.()}
                    className="inline-flex items-center px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 cursor-pointer hover:bg-amber-100/70 transition"
                  >
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 mr-1 flex-shrink-0" />
                    <span className="text-[11px] font-semibold text-amber-700 tracking-wide">
                      Verificar identidad
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Sección de Vehículos */}
          <section id="vehicles-section" aria-labelledby="vehicles-heading">
            <div className="px-1 mb-1.5 flex justify-between items-center">
              <span
                id="vehicles-heading"
                className="text-[11px] font-bold tracking-wider text-[#6B7280] uppercase"
              >
                MIS VEHÍCULOS
              </span>
            </div>

            <div className="bg-white rounded-2xl p-4 shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-[#F0F2F4] space-y-3">
              {user.vehicles.length === 0 ? (
                <div className="text-center py-4">
                  <Car className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                  <p className="text-xs text-[#6B7280]">Aún no tienes vehículos registrados</p>
                </div>
              ) : (
                user.vehicles.map((veh) => {
                  const status = veh.status || 'PENDING_VERIFICATION';
                  const isApproved = status === 'APPROVED';
                  const isPending = status === 'PENDING_VERIFICATION';
                  const isRejected = status === 'REJECTED';

                  return (
                    <div
                      key={veh.id}
                      id={`vehicle-card-${veh.id}`}
                      className={`p-3 rounded-xl border transition ${
                        veh.isActive && isApproved
                          ? 'bg-[#F0FDFB] border-[#BCEEE6]'
                          : 'bg-white border-gray-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center space-x-3.5 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                              veh.isActive && isApproved
                                ? 'bg-[#00A896] text-white'
                                : 'bg-[#E6F7F5] text-[#00A896]'
                            }`}
                          >
                            <Car className="w-5 h-5 stroke-[2]" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-[14px] font-bold text-[#1A1A1A] truncate">
                              {veh.brand} {veh.model} {veh.color ? `• ${veh.color}` : ''}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <span className="inline-block bg-[#F0F4F6] text-[#475569] font-mono text-[11px] font-semibold px-2 py-0.5 rounded border border-[#E2E8F0]">
                                {veh.plate}
                              </span>
                              {isApproved && (
                                <span className="text-[10.5px] font-semibold text-[#00A896] bg-[#E6F7F5] px-2 py-0.5 rounded-full">
                                  Aprobado
                                </span>
                              )}
                              {isPending && (
                                <span className="text-[10.5px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                                  En revisión
                                </span>
                              )}
                              {isRejected && (
                                <span className="text-[10.5px] font-semibold text-[#E63946] bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
                                  Rechazado
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="shrink-0">
                          {isApproved ? (
                            veh.isActive ? (
                              <span className="text-[11px] font-bold text-[#00A896] bg-white border border-[#00A896]/30 px-2.5 py-1 rounded-full inline-flex items-center gap-1 shadow-2xs">
                                <Check className="w-3 h-3 stroke-[3]" />
                                Activo
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleSelectActiveVehicle(veh.id)}
                                className="min-h-[36px] text-[11.5px] font-semibold text-[#028090] bg-[#E6F7F5] hover:bg-[#d1f2ed] px-3 py-1 rounded-full transition-colors cursor-pointer"
                              >
                                Activar
                              </button>
                            )
                          ) : null}
                        </div>
                      </div>

                      {isRejected && veh.rejectionReason && (
                        <p className="mt-2 text-[11.5px] text-red-700 bg-red-50 rounded-lg px-2.5 py-1.5 border border-red-100">
                          Motivo: {veh.rejectionReason}
                        </p>
                      )}
                    </div>
                  );
                })
              )}

              <div className="pt-3 border-t border-[#F5F7F8] flex justify-end">
                <button
                  id="add-vehicle-btn"
                  type="button"
                  onClick={() => {
                    if (kycStatus !== 'APPROVED') {
                      showFeedbackToast(
                        'Primero debes aprobar tu verificación de identidad (KYC).',
                        'error'
                      );
                      onNavigateToIdentityVerification?.();
                      return;
                    }
                    onNavigateToAddVehicle?.();
                  }}
                  className="text-[13px] font-semibold text-[#00A896] hover:text-[#028090] transition-colors flex items-center space-x-1 cursor-pointer min-h-[36px]"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Agregar vehículo</span>
                </button>
              </div>
            </div>
          </section>

          {/* Panel ADMIN de revisión manual ($0 piloto) */}
          {isAdmin && (
            <section id="admin-review-section" aria-labelledby="admin-review-heading">
              <div className="px-1 mb-1.5 flex justify-between items-center">
                <span
                  id="admin-review-heading"
                  className="text-[11px] font-bold tracking-wider text-[#028090] uppercase flex items-center gap-1.5"
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span>ADMINISTRACIÓN · REVISIÓN MANUAL</span>
                </span>
                <button
                  type="button"
                  onClick={() => void loadAdminQueues()}
                  disabled={isLoadingAdminQueues}
                  className="text-[11.5px] font-semibold text-[#00A896] hover:text-[#028090] flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isLoadingAdminQueues ? 'animate-spin' : ''}`}
                  />
                  <span>Actualizar</span>
                </button>
              </div>

              <div className="bg-white rounded-2xl p-4 shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-[#BCEEE6] space-y-4">
                {isLoadingAdminQueues ? (
                  <div className="flex items-center justify-center py-4 text-xs text-[#6B7280] gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-[#00A896]" />
                    <span>Cargando solicitudes pendientes...</span>
                  </div>
                ) : (
                  <>
                    {/* Cola KYC */}
                    <div className="space-y-2.5">
                      <h3 className="text-[12.5px] font-bold text-[#1A1A1A]">
                        Verificaciones KYC pendientes ({pendingKyc.length})
                      </h3>
                      {pendingKyc.length === 0 ? (
                        <p className="text-xs text-[#6B7280] bg-[#F7F9FA] rounded-xl p-3">
                          No hay verificaciones KYC pendientes.
                        </p>
                      ) : (
                        pendingKyc.map((item) => (
                          <div
                            key={item.id}
                            className="p-3 rounded-xl bg-[#F7F9FA] border border-gray-200 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#1A1A1A]">
                                {item.documentType} • {item.documentNumber}
                              </span>
                              <span className="text-[10.5px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                                {item.status}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#6B7280] break-all">
                              Usuario: {item.userId}
                            </p>
                            <input
                              type="text"
                              value={rejectReasons[item.id] || ''}
                              onChange={(e) =>
                                setRejectReasons((p) => ({ ...p, [item.id]: e.target.value }))
                              }
                              placeholder="Motivo de rechazo (opcional si apruebas)"
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:border-[#00A896]"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={resolvingId === item.id}
                                onClick={() => void handleResolveKyc(item.id, true)}
                                className="flex-1 min-h-[38px] text-xs font-semibold text-white bg-[#00A896] hover:bg-[#028090] rounded-lg cursor-pointer disabled:opacity-50"
                              >
                                Aprobar KYC
                              </button>
                              <button
                                type="button"
                                disabled={resolvingId === item.id}
                                onClick={() => void handleResolveKyc(item.id, false)}
                                className="flex-1 min-h-[38px] text-xs font-semibold text-[#E63946] bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer disabled:opacity-50"
                              >
                                Rechazar
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {/* Cola Vehículos */}
                    <div className="space-y-2.5 pt-2 border-t border-gray-100">
                      <h3 className="text-[12.5px] font-bold text-[#1A1A1A]">
                        Vehículos pendientes ({pendingVehicles.length})
                      </h3>
                      {pendingVehicles.length === 0 ? (
                        <p className="text-xs text-[#6B7280] bg-[#F7F9FA] rounded-xl p-3">
                          No hay vehículos pendientes de revisión.
                        </p>
                      ) : (
                        pendingVehicles.map((veh) => (
                          <div
                            key={veh.id}
                            className="p-3 rounded-xl bg-[#F7F9FA] border border-gray-200 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#1A1A1A]">
                                {veh.brand} {veh.model} ({veh.year}) • {veh.plateNumber}
                              </span>
                              <span className="text-[10.5px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                                {veh.seatCapacity} asientos
                              </span>
                            </div>
                            <p className="text-[11px] text-[#6B7280] break-all">
                              Propietario: {veh.userId}
                            </p>
                            <input
                              type="text"
                              value={rejectReasons[veh.id] || ''}
                              onChange={(e) =>
                                setRejectReasons((p) => ({ ...p, [veh.id]: e.target.value }))
                              }
                              placeholder="Motivo de rechazo (opcional si apruebas)"
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:border-[#00A896]"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={resolvingId === veh.id}
                                onClick={() => void handleResolveVehicle(veh.id, true)}
                                className="flex-1 min-h-[38px] text-xs font-semibold text-white bg-[#00A896] hover:bg-[#028090] rounded-lg cursor-pointer disabled:opacity-50"
                              >
                                Aprobar Vehículo
                              </button>
                              <button
                                type="button"
                                disabled={resolvingId === veh.id}
                                onClick={() => void handleResolveVehicle(veh.id, false)}
                                className="flex-1 min-h-[38px] text-xs font-semibold text-[#E63946] bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer disabled:opacity-50"
                              >
                                Rechazar
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </>
                )}
              </div>
            </section>
          )}

          {/* Sección Menú de Configuración */}
          <section id="settings-section" aria-labelledby="settings-heading">
            <div className="px-1 mb-1.5 flex justify-between items-center">
              <span
                id="settings-heading"
                className="text-[11px] font-bold tracking-wider text-[#6B7280] uppercase"
              >
                CONFIGURACIÓN
              </span>
            </div>

            <div className="bg-white rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-[#F0F2F4] divide-y divide-[#F5F7F8] overflow-hidden">
              <div
                id="setting-notifications-item"
                onClick={() => {
                  if (onNavigateToNotifications) {
                    onNavigateToNotifications();
                  } else {
                    setActiveConfigModal('notifications');
                  }
                }}
                className="px-4 py-3.5 flex items-center justify-between active:bg-[#FAFAFA] hover:bg-[#F9FBFC] cursor-pointer transition-colors"
              >
                <div className="flex items-center space-x-3.5">
                  <div className="w-8 h-8 rounded-lg bg-[#F3F4F6] flex items-center justify-center text-[#6B7280]">
                    <Bell className="w-4 h-4 text-[#6B7280] stroke-[2]" />
                  </div>
                  <span className="text-[14px] font-medium text-[#1A1A1A]">Notificaciones</span>
                </div>
                <ChevronRight className="w-4 h-4 text-[#6B7280] opacity-60 stroke-[2.5]" />
              </div>

              <div
                id="setting-payments-item"
                onClick={() => {
                  if (onNavigateToPaymentMethods) {
                    onNavigateToPaymentMethods();
                  } else {
                    setActiveConfigModal('payments');
                  }
                }}
                className="px-4 py-3.5 flex items-center justify-between active:bg-[#FAFAFA] hover:bg-[#F9FBFC] cursor-pointer transition-colors"
              >
                <div className="flex items-center space-x-3.5">
                  <div className="w-8 h-8 rounded-lg bg-[#F3F4F6] flex items-center justify-center text-[#6B7280]">
                    <CreditCard className="w-4 h-4 text-[#6B7280] stroke-[2]" />
                  </div>
                  <span className="text-[14px] font-medium text-[#1A1A1A]">
                    Métodos de pago y cobro
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-[#6B7280] opacity-60 stroke-[2.5]" />
              </div>

              <div
                id="setting-security-item"
                onClick={() => {
                  if (onNavigateToSecurityPrivacy) {
                    onNavigateToSecurityPrivacy();
                  } else {
                    setActiveConfigModal('security');
                  }
                }}
                className="px-4 py-3.5 flex items-center justify-between active:bg-[#FAFAFA] hover:bg-[#F9FBFC] cursor-pointer transition-colors"
              >
                <div className="flex items-center space-x-3.5">
                  <div className="w-8 h-8 rounded-lg bg-[#F3F4F6] flex items-center justify-center text-[#6B7280]">
                    <Lock className="w-4 h-4 text-[#6B7280] stroke-[2]" />
                  </div>
                  <span className="text-[14px] font-medium text-[#1A1A1A]">
                    Seguridad y Privacidad
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-[#6B7280] opacity-60 stroke-[2.5]" />
              </div>

              <div
                id="setting-help-item"
                onClick={() => {
                  if (onNavigateToHelpSupport) {
                    onNavigateToHelpSupport();
                  } else {
                    setActiveConfigModal('help');
                  }
                }}
                className="px-4 py-3.5 flex items-center justify-between active:bg-[#FAFAFA] hover:bg-[#F9FBFC] cursor-pointer transition-colors"
              >
                <div className="flex items-center space-x-3.5">
                  <div className="w-8 h-8 rounded-lg bg-[#F3F4F6] flex items-center justify-center text-[#6B7280]">
                    <HelpCircle className="w-4 h-4 text-[#6B7280] stroke-[2]" />
                  </div>
                  <span className="text-[14px] font-medium text-[#1A1A1A]">
                    Ayuda y Soporte
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-[#6B7280] opacity-60 stroke-[2.5]" />
              </div>
            </div>
          </section>

          <div className="pt-2 pb-3">
            <button
              id="logout-btn"
              type="button"
              onClick={handleLogoutClick}
              className="w-full py-3.5 px-4 rounded-2xl bg-white border border-[#FEE2E2] hover:bg-[#FEF2F2] active:bg-[#FDE8E8] flex items-center justify-center space-x-2 text-[#E63946] font-semibold text-[14px] transition-all shadow-[0_2px_8px_rgba(0,0,0,0.02)] cursor-pointer"
            >
              <LogOut className="w-4 h-4 text-[#E63946] stroke-[2]" />
              <span>Cerrar sesión</span>
            </button>
            <p className="text-center text-[11px] text-[#6B7280] opacity-70 mt-3 font-medium">
              Thumbi v1.4.2 • Build 2024
            </p>
          </div>
        </div>
      </div>

      {/* Modales Interactivos para Configuración */}
      {activeConfigModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-end sm:items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl p-5 shadow-xl border border-gray-100 animate-in fade-in slide-in-from-bottom-4 duration-200">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center space-x-2">
                <div className="w-8 h-8 rounded-lg bg-[#E6F7F5] text-[#00A896] flex items-center justify-center">
                  {activeConfigModal === 'notifications' && <Bell className="w-4 h-4" />}
                  {activeConfigModal === 'payments' && <CreditCard className="w-4 h-4" />}
                  {activeConfigModal === 'security' && <Lock className="w-4 h-4" />}
                  {activeConfigModal === 'help' && <HelpCircle className="w-4 h-4" />}
                </div>
                <h3 className="text-base font-bold text-[#1A1A1A]">
                  {activeConfigModal === 'notifications' && 'Notificaciones'}
                  {activeConfigModal === 'payments' && 'Métodos de Pago y Cobro'}
                  {activeConfigModal === 'security' && 'Seguridad y Privacidad'}
                  {activeConfigModal === 'help' && 'Ayuda y Soporte'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveConfigModal(null)}
                className="w-8 h-8 rounded-full text-gray-400 hover:bg-gray-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="py-4 space-y-3">
              {activeConfigModal === 'notifications' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div>
                      <p className="text-xs font-semibold text-gray-800">
                        Alertas de viajes y reservas
                      </p>
                      <p className="text-[11px] text-gray-500">
                        Notificaciones push instantáneas
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      disabled={isSavingNotifPref}
                      checked={pushEnabled}
                      onChange={(e) =>
                        void handleToggleProfileNotifPref('pushEnabled', e.target.checked)
                      }
                      className="w-4 h-4 accent-[#00A896] cursor-pointer"
                    />
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div>
                      <p className="text-xs font-semibold text-gray-800">
                        Mensajes y avisos de encuentro
                      </p>
                      <p className="text-[11px] text-gray-500">
                        Alertas directas de coordinación del viaje
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      disabled={isSavingNotifPref}
                      checked={whatsappAlerts}
                      onChange={(e) =>
                        void handleToggleProfileNotifPref('messagesEnabled', e.target.checked)
                      }
                      className="w-4 h-4 accent-[#00A896] cursor-pointer"
                    />
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div>
                      <p className="text-xs font-semibold text-gray-800">
                        Actualizaciones de viajes y Escrow
                      </p>
                      <p className="text-[11px] text-gray-500">
                        Confirmaciones de reserva, pagos y liberaciones
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      disabled={isSavingNotifPref}
                      checked={escrowAlerts}
                      onChange={(e) =>
                        void handleToggleProfileNotifPref(
                          'tripUpdatesEnabled',
                          e.target.checked
                        )
                      }
                      className="w-4 h-4 accent-[#00A896] cursor-pointer"
                    />
                  </div>
                </div>
              )}

              {activeConfigModal === 'payments' && (
                <div className="space-y-3">
                  <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 text-center space-y-1">
                    <CreditCard className="w-6 h-6 text-gray-300 mx-auto" />
                    <p className="text-xs font-semibold text-gray-700">
                      No tienes métodos de pago ni cuentas de cobro vinculadas aún.
                    </p>
                    <p className="text-[11px] text-gray-500">
                      Agrega una tarjeta o CBU/CVU desde la sección Métodos de pago y cobro.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-[#E6F7F5] border border-[#BCEEE6] text-xs text-[#028090]">
                    <p className="font-semibold mb-0.5">Custodia Escrow Activa</p>
                    <p className="text-[11px] text-gray-600">
                      Tus fondos permanecen bloqueados en un contrato de custodia seguro hasta la finalización del trayecto.
                    </p>
                  </div>
                </div>
              )}

              {activeConfigModal === 'security' && (
                <div className="space-y-3">
                  <div className="flex items-center space-x-3 p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <ShieldCheck className="w-5 h-5 text-[#00A896]" />
                    <div className="flex-1">
                      <p className="text-xs font-semibold text-gray-800">
                        Validación de Identidad KYC
                      </p>
                      <p className="text-[11px] text-gray-600 font-medium">
                        {kycModalSummary}
                      </p>
                    </div>
                    <span className="text-[11px] text-gray-400 font-medium">
                      {kycStatus === 'APPROVED' ? 'Aprobado' : 'Estado'}
                    </span>
                  </div>

                  <div className="flex items-center space-x-3 p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <Lock className="w-5 h-5 text-[#00A896]" />
                    <div className="flex-1">
                      <p className="text-xs font-semibold text-gray-800">
                        Cifrado de Sesión JWT
                      </p>
                      <p className="text-[11px] text-gray-500">
                        Tokens de acceso firmados con expiración estricta de 20 min
                      </p>
                    </div>
                    <span className="text-[11px] text-emerald-600 font-bold">Vigente</span>
                  </div>

                  <div className="flex items-center space-x-3 p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <Smartphone className="w-5 h-5 text-[#00A896]" />
                    <div className="flex-1">
                      <p className="text-xs font-semibold text-gray-800">
                        Autenticación Biométrica
                      </p>
                      <p className="text-[11px] text-gray-500">
                        Habilitada en este dispositivo
                      </p>
                    </div>
                    <span className="text-[11px] text-emerald-600 font-bold">Activa</span>
                  </div>
                </div>
              )}

              {activeConfigModal === 'help' && (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <p className="text-xs font-semibold text-gray-800">
                      ¿Cómo funciona la reserva?
                    </p>
                    <p className="text-[11px] text-gray-600 mt-0.5">
                      Busca tu trayecto, selecciona el asiento y abona con Escrow. Tu chofer te contactará para coordinar el punto de encuentro.
                    </p>
                  </div>

                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <p className="text-xs font-semibold text-gray-800">
                      ¿Cómo resolver una disputa?
                    </p>
                    <p className="text-[11px] text-gray-600 mt-0.5">
                      Si un viaje se canceló o no se completó, puedes abrir una disputa desde &apos;Mis Viajes&apos; para reembolso inmediato.
                    </p>
                  </div>

                  <a
                    href="mailto:soporte@thumbi.app?subject=Asistencia%20Thumbi"
                    className="flex items-center justify-center space-x-2 py-2.5 px-3 rounded-xl bg-[#00A896] text-white text-xs font-semibold hover:bg-[#028090] transition cursor-pointer"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Escribir a soporte@thumbi.app</span>
                  </a>
                </div>
              )}
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setActiveConfigModal(null);
                  showFeedbackToast('Configuración guardada correctamente', 'success');
                }}
                className="w-full py-2.5 text-xs font-semibold text-white bg-[#00A896] hover:bg-[#028090] rounded-xl shadow-sm transition cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Opiniones Recibidas */}
      {isReviewsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl p-5 shadow-xl border border-gray-100 max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-500 flex items-center justify-center">
                  <Star className="w-4 h-4 fill-amber-400" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#1A1A1A]">Opiniones recibidas</h3>
                  <p className="text-[11px] text-[#6B7280]">
                    {displayRating} ★ • {displayReviews} reseñas verificadas
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsReviewsModalOpen(false)}
                className="w-8 h-8 rounded-full text-gray-400 hover:bg-gray-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-3 space-y-2.5">
              {!userReputation || userReputation.reviews.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#6B7280] bg-[#F7F9FA] rounded-xl">
                  Todavía no tienes reseñas registradas de viajes completados.
                </div>
              ) : (
                userReputation.reviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="p-3 rounded-xl bg-[#F7F9FA] border border-gray-100 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#1A1A1A]">
                        {rev.reviewerName || 'Usuario Thumbi'}
                      </span>
                      <span className="text-xs font-semibold text-amber-500">
                        {'★'.repeat(Math.max(1, Math.min(5, rev.rating)))}
                      </span>
                    </div>
                    {rev.comment && (
                      <p className="text-xs text-[#4B5563] leading-relaxed">
                        {rev.comment}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProfileScreen;

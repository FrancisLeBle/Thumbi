import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Loader2,
  Check,
  RefreshCw,
  Mail,
  Clock,
  AlertTriangle,
  ShieldCheck,
  Camera,
  UserCheck,
} from 'lucide-react';
import { Toast } from '../components/Toast';
import { useUserContext } from '../context/UserContext';
import { userService } from '../services/userService';
import { authService } from '../services/authService';
import { ApiClientError } from '../services/apiClient';
import { getErrorMessage } from '../utils/errorHelpers';
import type { KYCDocumentType, KYCStatus, KYCStatusResponse } from '../types';

export interface IdentityVerificationScreenProps {
  userEmail?: string;
  userName?: string;
  totalSteps?: 2 | 3;
  onVerificationSuccess: () => void;
  onBack?: () => void;
  onSkip?: () => void;
}

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!ALLOWED_IMAGE_MIMES.includes(file.type.toLowerCase())) {
      reject(new Error('Formato no válido. Usa una imagen JPG, PNG o WEBP.'));
      return;
    }
    if (file.size <= 0 || file.size > MAX_DOCUMENT_BYTES) {
      reject(new Error('La imagen debe pesar menos de 5 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer la imagen seleccionada.'));
      }
    };
    reader.onerror = () => reject(new Error('Error al leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

export const IdentityVerificationScreen: React.FC<IdentityVerificationScreenProps> = ({
  userEmail = '',
  totalSteps = 2,
  onVerificationSuccess,
  onBack,
  onSkip,
}) => {
  const { user, refreshProfile } = useUserContext();
  const [kycInfo, setKycInfo] = useState<KYCStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState<boolean>(false);

  const [documentType, setDocumentType] = useState<KYCDocumentType>('DNI');
  const [documentNumber, setDocumentNumber] = useState<string>('');

  const [frontFile, setFrontFile] = useState<File | null>(null);
  const [frontDataUrl, setFrontDataUrl] = useState<string | null>(null);
  const [backFile, setBackFile] = useState<File | null>(null);
  const [backDataUrl, setBackDataUrl] = useState<string | null>(null);
  const [selfieFile, setSelfieFile] = useState<File | null>(null);
  const [selfieDataUrl, setSelfieDataUrl] = useState<string | null>(null);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isResendingEmail, setIsResendingEmail] = useState<boolean>(false);
  const [isCheckingEmail, setIsCheckingEmail] = useState<boolean>(false);
  const [toast, setToast] = useState<{
    message: string;
    type: 'error' | 'success';
  } | null>(null);

  const frontInputRef = useRef<HTMLInputElement>(null);
  const backInputRef = useRef<HTMLInputElement>(null);
  const selfieInputRef = useRef<HTMLInputElement>(null);

  const loadKycStatus = useCallback(async () => {
    setIsLoadingStatus(true);
    try {
      const status = await userService.getKycStatusApi();
      setKycInfo(status);
      if (
        status.documentType === 'DNI' ||
        status.documentType === 'PASAPORTE' ||
        status.documentType === 'CEDULA'
      ) {
        setDocumentType(status.documentType);
      }
      if (status.documentNumber) {
        setDocumentNumber(status.documentNumber);
      }
    } catch {
      // Mantiene el estado de UserContext si no está autenticado o falla transitoriamente
    } finally {
      setIsLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadKycStatus();
  }, [loadKycStatus]);

  const effectiveKycStatus: KYCStatus = kycInfo?.status || user.kycStatus || 'NOT_STARTED';
  const effectiveEmail = user.email || userEmail;
  const isEmailVerified = Boolean(user.emailVerified);
  const rejectionReason = kycInfo?.rejectionReason?.trim() || '';

  const handleImageSelection = async (
    e: React.ChangeEvent<HTMLInputElement>,
    slotLabel: string,
    setFile: React.Dispatch<React.SetStateAction<File | null>>,
    setDataUrl: React.Dispatch<React.SetStateAction<string | null>>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      setFile(file);
      setDataUrl(dataUrl);
      setToast({
        message: `${slotLabel} cargado correctamente.`,
        type: 'success',
      });
    } catch (err: unknown) {
      e.target.value = '';
      setToast({
        message: err instanceof Error ? err.message : 'Archivo inválido.',
        type: 'error',
      });
    }
  };

  const handleResendVerification = async () => {
    if (isResendingEmail) return;
    setIsResendingEmail(true);
    try {
      const res = await authService.resendVerificationEmail();
      setToast({
        message: res.message || 'Te enviamos un nuevo correo de verificación.',
        type: 'success',
      });
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No se pudo reenviar el correo de verificación.';
      setToast({ message: msg, type: 'error' });
    } finally {
      setIsResendingEmail(false);
    }
  };

  const handleRefreshVerificationState = async () => {
    if (isCheckingEmail) return;
    setIsCheckingEmail(true);
    try {
      await refreshProfile();
      await loadKycStatus();
    } finally {
      setIsCheckingEmail(false);
    }
  };

  const isFormReady =
    isEmailVerified &&
    documentNumber.trim().length >= 5 &&
    Boolean(frontDataUrl && backDataUrl && selfieDataUrl);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!isEmailVerified) {
      setToast({
        message: 'Debes verificar tu correo electrónico antes de enviar tu documentación.',
        type: 'error',
      });
      return;
    }

    const cleanDocNumber = documentNumber.trim();
    if (cleanDocNumber.length < 5) {
      setToast({
        message: 'Ingresa un número de documento válido (mínimo 5 caracteres).',
        type: 'error',
      });
      return;
    }

    if (!frontDataUrl || !backDataUrl || !selfieDataUrl) {
      setToast({
        message: 'Adjunta el frente, el dorso del documento y tu selfie para revisión.',
        type: 'error',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await userService.submitKycApi({
        documentType,
        documentNumber: cleanDocNumber,
        frontImageBase64: frontDataUrl,
        backImageBase64: backDataUrl,
        selfie3dBase64: selfieDataUrl,
      });

      setKycInfo({
        kycId: res.kycId,
        documentType: res.documentType,
        documentNumber: res.documentNumber,
        status: res.status,
        updatedAt: res.updatedAt,
        canRetry: false,
      });
      await refreshProfile().catch(() => {});

      setToast({
        message:
          res.message ||
          'Documentación enviada a revisión manual. Te notificaremos cuando finalice.',
        type: 'success',
      });
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No pudimos enviar la documentación. Inténtalo nuevamente.';
      setToast({ message: msg, type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSkipLater = () => {
    if (onSkip) {
      onSkip();
    } else {
      onVerificationSuccess();
    }
  };

  const renderUploadSlot = (
    id: string,
    title: string,
    subtitle: string,
    previewUrl: string | null,
    file: File | null,
    inputRef: React.RefObject<HTMLInputElement | null>,
    onClear: () => void,
    icon: React.ReactNode
  ) => (
    <div
      id={id}
      onClick={() => inputRef.current?.click()}
      className={`w-full min-h-[118px] p-3.5 rounded-2xl flex flex-col items-center justify-center cursor-pointer shadow-xs transition-all relative ${
        previewUrl
          ? 'bg-[#F0F9F8] border-[1.5px] border-[#00A896]'
          : 'bg-[#F7F9FA] border-[1.5px] border-dashed border-gray-300 hover:bg-gray-100/80 active:scale-[0.99]'
      }`}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
    >
      {previewUrl ? (
        <div className="w-full flex items-center gap-3.5 text-left">
          <img
            src={previewUrl}
            alt={title}
            className="w-16 h-16 rounded-xl object-cover border border-[#BCEEE6] shrink-0 bg-white"
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-[#00A896] text-white flex items-center justify-center shrink-0">
                <Check className="w-3 h-3 stroke-[3]" />
              </span>
              <span className="text-[14px] font-bold text-gray-900 truncate">{title}</span>
            </div>
            <span className="text-[12px] text-[#00A896] font-medium mt-0.5 block truncate">
              {file ? file.name : 'Imagen lista para enviar'}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClear();
                if (inputRef.current) inputRef.current.value = '';
              }}
              className="mt-1.5 text-[11.5px] text-gray-600 hover:text-gray-900 underline inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Reemplazar imagen
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center text-center">
          <div className="text-[#00A896] mb-1.5">{icon}</div>
          <span className="text-[14.5px] font-bold text-gray-900 tracking-tight">{title}</span>
          <span className="text-[12px] text-gray-500 mt-0.5">{subtitle}</span>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen w-full flex flex-col justify-between bg-white text-gray-900 font-sans">
      {toast && (
        <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />
      )}

      {/* Hidden File Inputs */}
      <input
        type="file"
        ref={frontInputRef}
        onChange={(e) =>
          void handleImageSelection(e, 'Frente del documento', setFrontFile, setFrontDataUrl)
        }
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
      />
      <input
        type="file"
        ref={backInputRef}
        onChange={(e) =>
          void handleImageSelection(e, 'Dorso del documento', setBackFile, setBackDataUrl)
        }
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
      />
      <input
        type="file"
        ref={selfieInputRef}
        onChange={(e) =>
          void handleImageSelection(e, 'Selfie', setSelfieFile, setSelfieDataUrl)
        }
        accept="image/jpeg,image/png,image/webp"
        capture="user"
        className="hidden"
      />

      <main className="w-full flex-1 flex flex-col justify-between max-w-xl mx-auto px-4 sm:px-6 py-4">
        <div className="w-full flex flex-col">
          {/* Header & Step Progress */}
          <section className="pt-2 pb-2 shrink-0" data-purpose="navigation-header">
            <div className="relative flex items-center justify-center h-11">
              {onBack && (
                <button
                  aria-label="Volver atrás"
                  onClick={onBack}
                  className="absolute left-0 p-2 -ml-2 text-gray-900 hover:opacity-70 transition-opacity cursor-pointer"
                  type="button"
                >
                  <svg className="w-6 h-6 stroke-current stroke-[2.2] fill-none" viewBox="0 0 24 24">
                    <path d="M15 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
              <h1 className="text-[17px] font-bold tracking-tight text-gray-900">
                Verificación de identidad
              </h1>
            </div>

            <div className="flex items-center justify-between text-[13px] mt-3 mb-2">
              <span className="text-[#00A896] font-semibold">Paso 2 de {totalSteps}</span>
              <span className="text-gray-500 font-normal">Revisión manual piloto ($0)</span>
            </div>

            <div className="w-full h-1 bg-gray-200 rounded-full overflow-hidden">
              <div
                className={`h-full bg-[#00A896] ${
                  totalSteps === 3 ? 'w-2/3' : 'w-full'
                } rounded-full transition-all duration-300`}
              />
            </div>
          </section>

          <section className="flex-1 pt-4 flex flex-col justify-start space-y-4">
            <div>
              <h2 className="text-[22px] font-bold text-gray-900 tracking-tight leading-tight">
                Verifica tu Identidad
              </h2>
              <p className="text-[13.5px] leading-snug text-gray-500 mt-1.5">
                Sube fotos nítidas de tu documento y una selfie. Nuestro equipo validará tu perfil manualmente para cuidar a toda la comunidad.
              </p>
            </div>

            {isLoadingStatus && (
              <div className="p-4 rounded-2xl bg-[#F7F9FA] border border-gray-200 flex items-center gap-2.5 text-sm text-gray-600">
                <Loader2 className="w-4 h-4 animate-spin text-[#00A896]" />
                <span>Consultando estado actual de verificación...</span>
              </div>
            )}

            {/* Estado APPROVED */}
            {effectiveKycStatus === 'APPROVED' && (
              <div
                id="kyc-approved-card"
                className="p-5 rounded-2xl bg-[#F0FDFB] border border-[#BCEEE6] space-y-3"
              >
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-full bg-[#00A896] text-white flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-[16px] font-bold text-[#1A1A1A]">
                      Identidad verificada
                    </h3>
                    <p className="text-[13px] text-[#028090]">
                      Tu verificación fue aprobada. Ya podés operar normalmente y registrar un vehículo.
                    </p>
                  </div>
                </div>
                {kycInfo?.documentType && kycInfo?.documentNumber && (
                  <p className="text-[12px] text-gray-600 bg-white/80 rounded-xl px-3 py-2 border border-[#BCEEE6]">
                    Documento validado: <strong>{kycInfo.documentType}</strong> •{' '}
                    <span className="font-mono">{kycInfo.documentNumber}</span>
                  </p>
                )}
                <button
                  type="button"
                  onClick={onVerificationSuccess}
                  className="w-full h-[48px] bg-[#00A896] hover:bg-[#028090] text-white font-semibold text-[15px] rounded-xl cursor-pointer transition"
                >
                  Continuar
                </button>
              </div>
            )}

            {/* Estado PENDING_MANUAL_REVIEW */}
            {(effectiveKycStatus === 'PENDING_MANUAL_REVIEW' ||
              effectiveKycStatus === 'PENDING_VERIFICATION') && (
              <div
                id="kyc-pending-review-card"
                className="p-5 rounded-2xl bg-amber-50 border border-amber-200 space-y-3"
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-[16px] font-bold text-[#1A1A1A]">
                      Documentación en revisión manual
                    </h3>
                    <p className="text-[13px] text-amber-900 mt-1 leading-relaxed">
                      Recibimos tu frente, dorso y selfie. Un revisor de Thumbi verificará tus datos y te notificaremos apenas se apruebe.
                    </p>
                  </div>
                </div>
                {kycInfo?.documentType && kycInfo?.documentNumber && (
                  <p className="text-[12px] text-amber-900 bg-white/80 rounded-xl px-3 py-2 border border-amber-200">
                    Trámite enviado: <strong>{kycInfo.documentType}</strong> •{' '}
                    <span className="font-mono">{kycInfo.documentNumber}</span>
                  </p>
                )}
                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleRefreshVerificationState()}
                    disabled={isCheckingEmail}
                    className="flex-1 h-[44px] bg-white border border-amber-300 text-amber-900 font-semibold text-[13.5px] rounded-xl flex items-center justify-center gap-1.5 hover:bg-amber-100/50 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {isCheckingEmail ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <RefreshCw className="w-4 h-4" />
                    )}
                    <span>Actualizar estado</span>
                  </button>
                  <button
                    type="button"
                    onClick={onVerificationSuccess}
                    className="flex-1 h-[44px] bg-[#00A896] hover:bg-[#028090] text-white font-semibold text-[14px] rounded-xl cursor-pointer transition whitespace-nowrap"
                  >
                    Ir al inicio
                  </button>
                </div>
              </div>
            )}

            {/* Formulario de envío (NOT_STARTED o REJECTED) */}
            {effectiveKycStatus !== 'APPROVED' &&
              effectiveKycStatus !== 'PENDING_MANUAL_REVIEW' &&
              effectiveKycStatus !== 'PENDING_VERIFICATION' && (
                <form id="kyc-submit-form" onSubmit={handleSubmit} className="space-y-4">
                  {/* Gate de correo electrónico verificado */}
                  {!isEmailVerified && (
                    <div
                      id="kyc-email-unverified-banner"
                      className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2.5"
                    >
                      <div className="flex items-start gap-2.5">
                        <Mail className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[13.5px] font-bold text-amber-950">
                            Verifica tu correo electrónico primero
                          </p>
                          <p className="text-[12.5px] text-amber-900 mt-0.5 leading-snug">
                            Antes de enviar tu DNI, confirma el enlace enviado a{' '}
                            <span className="font-semibold">{effectiveEmail || 'tu correo'}</span>.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleResendVerification()}
                          disabled={isResendingEmail}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-amber-950 text-[12.5px] font-semibold flex items-center gap-1.5 hover:bg-amber-100/60 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        >
                          {isResendingEmail ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Mail className="w-3.5 h-3.5" />
                          )}
                          <span>Reenviar correo</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRefreshVerificationState()}
                          disabled={isCheckingEmail}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#00A896] text-white text-[12.5px] font-semibold flex items-center gap-1.5 hover:bg-[#028090] cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        >
                          {isCheckingEmail ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          <span>Ya lo verifiqué</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Aviso de rechazo previo si corresponde */}
                  {effectiveKycStatus === 'REJECTED' && (
                    <div
                      id="kyc-rejected-banner"
                      className="p-4 rounded-2xl bg-red-50 border border-red-200 flex items-start gap-2.5"
                    >
                      <AlertTriangle className="w-5 h-5 text-[#E63946] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-[13.5px] font-bold text-red-900">
                          Tu verificación anterior fue rechazada
                        </p>
                        <p className="text-[12.5px] text-red-800 mt-0.5">
                          {rejectionReason ||
                            'Las imágenes no resultaron legibles. Por favor vuelve a subirlas.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Tipo y Número de Documento */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="kyc-doc-type"
                        className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7280] mb-1"
                      >
                        Tipo de documento
                      </label>
                      <select
                        id="kyc-doc-type"
                        value={documentType}
                        onChange={(e) => setDocumentType(e.target.value as KYCDocumentType)}
                        className="w-full h-[46px] px-3.5 rounded-xl border border-gray-200 bg-[#F7F9FA] text-[14.5px] font-semibold text-[#1A1A1A] focus:outline-none focus:ring-2 focus:ring-[#00A896]/30 focus:border-[#00A896]"
                      >
                        <option value="DNI">DNI</option>
                        <option value="PASAPORTE">Pasaporte</option>
                        <option value="CEDULA">Cédula de identidad</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="kyc-doc-number"
                        className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7280] mb-1"
                      >
                        Número de documento
                      </label>
                      <input
                        id="kyc-doc-number"
                        type="text"
                        required
                        minLength={5}
                        value={documentNumber}
                        onChange={(e) => setDocumentNumber(e.target.value)}
                        placeholder="Ej: 38451920"
                        className="w-full h-[46px] px-3.5 rounded-xl border border-gray-200 bg-[#F7F9FA] text-[14.5px] font-medium text-[#1A1A1A] font-mono focus:outline-none focus:ring-2 focus:ring-[#00A896]/30 focus:border-[#00A896]"
                      />
                    </div>
                  </div>

                  {/* 3 Slots de Documentos Reales */}
                  <div className="space-y-3">
                    {renderUploadSlot(
                      'dni-front-card',
                      'Frente del documento',
                      'JPG, PNG o WEBP (máx. 5 MB)',
                      frontDataUrl,
                      frontFile,
                      frontInputRef,
                      () => {
                        setFrontDataUrl(null);
                        setFrontFile(null);
                      },
                      <Camera className="w-7 h-7 stroke-[1.8]" />
                    )}

                    {renderUploadSlot(
                      'dni-back-card',
                      'Dorso del documento',
                      'JPG, PNG o WEBP (máx. 5 MB)',
                      backDataUrl,
                      backFile,
                      backInputRef,
                      () => {
                        setBackDataUrl(null);
                        setBackFile(null);
                      },
                      <Camera className="w-7 h-7 stroke-[1.8]" />
                    )}

                    {renderUploadSlot(
                      'kyc-selfie-card',
                      'Selfie sosteniendo tu documento',
                      'Foto clara de tu rostro con buena luz (máx. 5 MB)',
                      selfieDataUrl,
                      selfieFile,
                      selfieInputRef,
                      () => {
                        setSelfieDataUrl(null);
                        setSelfieFile(null);
                      },
                      <UserCheck className="w-7 h-7 stroke-[1.8]" />
                    )}
                  </div>

                  <div className="pt-2 flex flex-col items-center">
                    <button
                      id="validate-dni-submit-btn"
                      type="submit"
                      disabled={isSubmitting || !isFormReady}
                      className="w-full h-[52px] bg-[#00A896] hover:bg-[#028090] active:scale-[0.98] transition-all text-white font-semibold text-[15.5px] rounded-xl flex items-center justify-center shadow-md cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                    >
                      {isSubmitting ? (
                        <span className="flex items-center gap-2">
                          <Loader2 className="w-5 h-5 animate-spin" />
                          <span>Enviando documentación...</span>
                        </span>
                      ) : effectiveKycStatus === 'REJECTED' ? (
                        'Reenviar para revisión manual'
                      ) : (
                        'Enviar para revisión manual'
                      )}
                    </button>
                  </div>
                </form>
              )}
          </section>
        </div>

        <footer
          className="pt-4 pb-2 shrink-0 flex flex-col items-center bg-white border-t border-gray-100 mt-4"
          data-purpose="actions-and-security"
        >
          {effectiveKycStatus !== 'APPROVED' &&
            effectiveKycStatus !== 'PENDING_MANUAL_REVIEW' &&
            effectiveKycStatus !== 'PENDING_VERIFICATION' && (
              <button
                id="skip-verification-btn"
                onClick={handleSkipLater}
                className="mb-3 text-[#00A896] hover:underline text-[14px] font-medium transition cursor-pointer"
                type="button"
              >
                Hacer este paso más tarde
              </button>
            )}

          <div className="flex items-center justify-center space-x-1.5 text-gray-500">
            <ShieldCheck className="w-4 h-4 text-gray-400 shrink-0" />
            <span className="text-[11.5px] text-gray-500 leading-none text-center">
              Tus documentos se almacenan de forma segura solo para verificación.
            </span>
          </div>
        </footer>
      </main>
    </div>
  );
};

export default IdentityVerificationScreen;

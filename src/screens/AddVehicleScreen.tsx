import React, { useState, useRef } from 'react';
import {
  ChevronLeft,
  Info,
  CheckCircle2,
  Loader2,
  Upload,
  Check,
  RefreshCw,
  FileText,
  ShieldAlert,
} from 'lucide-react';
import { useUserContext } from '../context/UserContext';
import { useToast } from '../context/ToastContext';
import { ApiClientError } from '../services/apiClient';
import { getErrorMessage } from '../utils/errorHelpers';
import type { VehicleFormData } from '../types';

export interface AddVehicleScreenProps {
  onBack: () => void;
  onVehicleAdded?: () => void;
  onNavigateToIdentityVerification?: () => void;
  isOnboarding?: boolean;
  onSkip?: () => void;
}

export type { VehicleFormData };

const MAX_DOC_BYTES = 5 * 1024 * 1024;
const ALLOWED_DOC_MIMES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
];

function readVehicleDocAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!ALLOWED_DOC_MIMES.includes(file.type.toLowerCase())) {
      reject(new Error('Formato no válido. Sube una imagen JPG/PNG/WEBP o archivo PDF.'));
      return;
    }
    if (file.size <= 0 || file.size > MAX_DOC_BYTES) {
      reject(new Error('El archivo debe pesar menos de 5 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer el archivo seleccionado.'));
      }
    };
    reader.onerror = () => reject(new Error('Error al leer el documento.'));
    reader.readAsDataURL(file);
  });
}

function isPlateFormatValid(raw: string): boolean {
  const cleaned = raw.trim().toUpperCase().replace(/[\s-]+/g, '');
  return /^[A-Z0-9]{6,8}$/.test(cleaned) && /[A-Z]/.test(cleaned) && /[0-9]/.test(cleaned);
}

export const AddVehicleScreen: React.FC<AddVehicleScreenProps> = ({
  onBack,
  onVehicleAdded,
  onNavigateToIdentityVerification,
  isOnboarding = false,
  onSkip,
}) => {
  const currentYear = new Date().getFullYear();
  const { user, addVehicle, isLoading } = useUserContext();
  const { showToast: showGlobalToast } = useToast();

  const [vehicleData, setVehicleData] = useState<VehicleFormData>({
    brand: '',
    model: '',
    year: currentYear,
    color: '',
    plate: '',
    seatCapacity: 4,
    driverLicenseBase64: '',
    vehicleCedulaBase64: '',
    insuranceBase64: '',
  });

  const [docNames, setDocNames] = useState<{
    license: string;
    cedula: string;
    insurance: string;
  }>({
    license: '',
    cedula: '',
    insurance: '',
  });

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const licenseInputRef = useRef<HTMLInputElement>(null);
  const cedulaInputRef = useRef<HTMLInputElement>(null);
  const insuranceInputRef = useRef<HTMLInputElement>(null);

  const isKycApproved = user.kycStatus === 'APPROVED';
  const isBusy = isSubmitting || isLoading;

  const isValid =
    isKycApproved &&
    vehicleData.brand.trim().length > 0 &&
    vehicleData.model.trim().length > 0 &&
    vehicleData.color.trim().length > 0 &&
    vehicleData.year >= 1990 &&
    vehicleData.year <= currentYear + 1 &&
    vehicleData.seatCapacity >= 1 &&
    vehicleData.seatCapacity <= 8 &&
    isPlateFormatValid(vehicleData.plate) &&
    Boolean(vehicleData.driverLicenseBase64) &&
    Boolean(vehicleData.vehicleCedulaBase64) &&
    Boolean(vehicleData.insuranceBase64);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToastMessage(msg);
    showGlobalToast(msg, type);
    setTimeout(() => {
      setToastMessage(null);
    }, 3200);
  };

  const handleDocChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'driverLicenseBase64' | 'vehicleCedulaBase64' | 'insuranceBase64',
    nameKey: 'license' | 'cedula' | 'insurance',
    label: string
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readVehicleDocAsDataUrl(file);
      setVehicleData((prev) => ({ ...prev, [field]: dataUrl }));
      setDocNames((prev) => ({ ...prev, [nameKey]: file.name }));
      showToast(`${label} adjuntada correctamente.`, 'success');
    } catch (err: unknown) {
      e.target.value = '';
      showToast(err instanceof Error ? err.message : 'Documento inválido.', 'error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid || isBusy) return;

    setIsSubmitting(true);
    try {
      await addVehicle({
        brand: vehicleData.brand.trim(),
        model: vehicleData.model.trim(),
        year: Number(vehicleData.year),
        color: vehicleData.color.trim(),
        plate: vehicleData.plate.trim().toUpperCase(),
        seatCapacity: Number(vehicleData.seatCapacity),
        driverLicenseBase64: vehicleData.driverLicenseBase64,
        vehicleCedulaBase64: vehicleData.vehicleCedulaBase64,
        insuranceBase64: vehicleData.insuranceBase64,
      });

      showToast(
        '¡Solicitud enviada! Tu vehículo ingresó a revisión manual.',
        'success'
      );
      setTimeout(() => {
        if (onVehicleAdded) {
          onVehicleAdded();
        } else {
          onBack();
        }
      }, 500);
    } catch (err: unknown) {
      const msg =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'Error al registrar el vehículo. Intente nuevamente.';
      showToast(msg, 'error');
      setIsSubmitting(false);
    }
  };

  const renderDocSlot = (
    id: string,
    title: string,
    subtitle: string,
    dataUrl: string,
    fileName: string,
    inputRef: React.RefObject<HTMLInputElement | null>,
    onClear: () => void
  ) => {
    const isPdf = dataUrl.startsWith('data:application/pdf');
    return (
      <div
        id={id}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`p-3.5 rounded-2xl border transition cursor-pointer ${
          dataUrl
            ? 'bg-[#F0F9F8] border-[#00A896]'
            : 'bg-white border-dashed border-gray-300 hover:bg-gray-50'
        }`}
      >
        {dataUrl ? (
          <div className="flex items-center gap-3">
            {isPdf ? (
              <div className="w-12 h-12 rounded-xl bg-[#E6F7F5] text-[#00A896] flex items-center justify-center shrink-0">
                <FileText className="w-6 h-6" />
              </div>
            ) : (
              <img
                src={dataUrl}
                alt={title}
                className="w-12 h-12 rounded-xl object-cover border border-[#BCEEE6] shrink-0 bg-white"
              />
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-[#00A896] text-white flex items-center justify-center shrink-0">
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
                <span className="text-[13.5px] font-bold text-[#1A1A1A] truncate">{title}</span>
              </div>
              <span className="text-[11.5px] text-[#00A896] font-medium block truncate">
                {fileName || 'Documento adjunto'}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClear();
                  if (inputRef.current) inputRef.current.value = '';
                }}
                className="mt-1 text-[11px] text-gray-600 hover:text-gray-900 underline inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> Reemplazar
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E6F7F5] text-[#00A896] flex items-center justify-center shrink-0">
              <Upload className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[13.5px] font-bold text-[#1A1A1A]">{title}</p>
              <p className="text-[11.5px] text-[#6B7280]">{subtitle}</p>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      id="add-vehicle-screen"
      className="w-full max-w-md mx-auto min-h-screen bg-[#F7F9FA] px-5 pt-4 pb-28 space-y-4 flex flex-col justify-between select-none relative"
      style={{
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Plus Jakarta Sans", "Inter", "SF Pro Text", "Segoe UI", Roboto, sans-serif',
      }}
    >
      {toastMessage && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-50 bg-[#1A1A1A] text-white px-4 py-2.5 rounded-full text-xs font-medium shadow-lg flex items-center space-x-2">
          <CheckCircle2 className="w-4 h-4 text-[#00A896]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Hidden inputs */}
      <input
        ref={licenseInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={(e) =>
          void handleDocChange(e, 'driverLicenseBase64', 'license', 'Licencia de conducir')
        }
      />
      <input
        ref={cedulaInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={(e) =>
          void handleDocChange(e, 'vehicleCedulaBase64', 'cedula', 'Cédula del vehículo')
        }
      />
      <input
        ref={insuranceInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={(e) =>
          void handleDocChange(e, 'insuranceBase64', 'insurance', 'Comprobante de seguro')
        }
      />

      <form onSubmit={handleSubmit} className="flex-1 flex flex-col justify-between space-y-4">
        <div className="space-y-4">
          {/* Header */}
          <header className="relative pt-1 pb-1 flex items-center justify-between z-20">
            <button
              id="add-vehicle-back-btn"
              type="button"
              onClick={onBack}
              className="w-10 h-10 -ml-2 rounded-full flex items-center justify-center text-[#1A1A1A] hover:bg-[#EFF5F2] active:scale-95 transition-all cursor-pointer"
              aria-label={isOnboarding ? 'Volver atrás' : 'Volver a Perfil'}
            >
              <ChevronLeft className="w-6 h-6 stroke-[2.4] text-[#1A1A1A]" />
            </button>
            <h1
              id="add-vehicle-header-title"
              className="text-[18px] font-bold text-[#1A1A1A] text-center tracking-tight flex-1 mr-8"
            >
              {isOnboarding ? 'Crea tu cuenta' : 'Registrar vehículo'}
            </h1>
          </header>

          {isOnboarding && (
            <section className="pt-0.5 pb-1" data-purpose="onboarding-step-3-progress">
              <div className="flex items-center justify-between text-[13px] mb-2">
                <span className="text-[#00A896] font-semibold">Paso 3 de 3</span>
                <span className="text-gray-500 font-normal">Datos del vehículo</span>
              </div>
              <div className="w-full h-1 bg-gray-200 rounded-full overflow-hidden">
                <div className="h-full bg-[#00A896] w-full rounded-full transition-all duration-300" />
              </div>
              <div className="mt-4">
                <h2 className="text-[22px] font-bold text-[#1A1A1A] tracking-tight leading-tight">
                  Registra tu vehículo
                </h2>
                <p className="text-[13.5px] leading-snug text-[#6B7280] mt-1">
                  Completa los datos y adjunta la documentación vigente para revisión manual.
                </p>
              </div>
            </section>
          )}

          {/* Blocker si KYC no está aprobado */}
          {!isKycApproved && (
            <section
              id="vehicle-kyc-required-banner"
              className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2.5"
            >
              <div className="flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-[13.5px] font-bold text-amber-950">
                    Requiere verificación de identidad aprobada
                  </p>
                  <p className="text-[12.5px] text-amber-900 mt-0.5 leading-snug">
                    {user.kycStatus === 'PENDING_MANUAL_REVIEW' ||
                    user.kycStatus === 'PENDING_VERIFICATION'
                      ? 'Tu KYC está en revisión manual. Apenas sea aprobado podrás enviar el alta de tu vehículo.'
                      : 'Debes completar y aprobar tu verificación KYC antes de registrar un vehículo.'}
                  </p>
                </div>
              </div>
              {onNavigateToIdentityVerification && (
                <button
                  type="button"
                  onClick={onNavigateToIdentityVerification}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#00A896] hover:bg-[#028090] text-white text-[13px] font-semibold cursor-pointer transition whitespace-nowrap"
                >
                  Ir a verificación de identidad
                </button>
              )}
            </section>
          )}

          {/* Main Form Area */}
          <main className="space-y-4 pt-1">
            <section
              id="vehicle-form-card"
              className="bg-white rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-neutral-100 overflow-hidden divide-y divide-[#EEF2F6]"
            >
              <div className="px-4 py-3">
                <label
                  htmlFor="car-brand"
                  className="block text-[11px] font-bold tracking-wider text-[#6B7280] uppercase"
                >
                  Marca
                </label>
                <input
                  id="car-brand"
                  type="text"
                  required
                  value={vehicleData.brand}
                  onChange={(e) =>
                    setVehicleData((prev) => ({ ...prev, brand: e.target.value }))
                  }
                  placeholder="Ej: Toyota"
                  className="w-full mt-0.5 p-0 bg-transparent border-0 text-[15px] font-medium text-[#1A1A1A] placeholder:text-neutral-400 focus:ring-0 focus:outline-none"
                />
              </div>

              <div className="px-4 py-3">
                <label
                  htmlFor="car-model"
                  className="block text-[11px] font-bold tracking-wider text-[#6B7280] uppercase"
                >
                  Modelo
                </label>
                <input
                  id="car-model"
                  type="text"
                  required
                  value={vehicleData.model}
                  onChange={(e) =>
                    setVehicleData((prev) => ({ ...prev, model: e.target.value }))
                  }
                  placeholder="Ej: Corolla"
                  className="w-full mt-0.5 p-0 bg-transparent border-0 text-[15px] font-medium text-[#1A1A1A] placeholder:text-neutral-400 focus:ring-0 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 divide-x divide-[#EEF2F6]">
                <div className="px-4 py-3">
                  <label
                    htmlFor="car-year"
                    className="block text-[11px] font-bold tracking-wider text-[#6B7280] uppercase"
                  >
                    Año
                  </label>
                  <input
                    id="car-year"
                    type="number"
                    required
                    min={1990}
                    max={currentYear + 1}
                    value={vehicleData.year}
                    onChange={(e) =>
                      setVehicleData((prev) => ({
                        ...prev,
                        year: Number(e.target.value) || currentYear,
                      }))
                    }
                    className="w-full mt-0.5 p-0 bg-transparent border-0 text-[15px] font-medium text-[#1A1A1A] focus:ring-0 focus:outline-none"
                  />
                </div>

                <div className="px-4 py-3">
                  <label
                    htmlFor="car-seats"
                    className="block text-[11px] font-bold tracking-wider text-[#6B7280] uppercase"
                  >
                    Asientos
                  </label>
                  <select
                    id="car-seats"
                    value={vehicleData.seatCapacity}
                    onChange={(e) =>
                      setVehicleData((prev) => ({
                        ...prev,
                        seatCapacity: Number(e.target.value),
                      }))
                    }
                    className="w-full mt-0.5 p-0 bg-transparent border-0 text-[15px] font-medium text-[#1A1A1A] focus:ring-0 focus:outline-none"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'asiento' : 'asientos'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 divide-x divide-[#EEF2F6]">
                <div className="px-4 py-3">
                  <label
                    htmlFor="car-color"
                    className="block text-[11px] font-bold tracking-wider text-[#6B7280] uppercase"
                  >
                    Color
                  </label>
                  <input
                    id="car-color"
                    type="text"
                    required
                    value={vehicleData.color}
                    onChange={(e) =>
                      setVehicleData((prev) => ({ ...prev, color: e.target.value }))
                    }
                    placeholder="Ej: Blanco"
                    className="w-full mt-0.5 p-0 bg-transparent border-0 text-[15px] font-medium text-[#1A1A1A] placeholder:text-neutral-400 focus:ring-0 focus:outline-none"
                  />
                </div>

                <div className="px-4 py-3">
                  <label
                    htmlFor="car-plate"
                    className="block text-[11px] font-bold tracking-wider text-[#6B7280] uppercase"
                  >
                    Patente
                  </label>
                  <input
                    id="car-plate"
                    type="text"
                    required
                    value={vehicleData.plate}
                    onChange={(e) =>
                      setVehicleData((prev) => ({
                        ...prev,
                        plate: e.target.value.toUpperCase(),
                      }))
                    }
                    placeholder="AA123CD"
                    className="w-full mt-0.5 p-0 bg-transparent border-0 text-[15px] font-medium text-[#1A1A1A] uppercase placeholder:normal-case placeholder:text-neutral-400 focus:ring-0 focus:outline-none font-mono"
                  />
                </div>
              </div>
            </section>

            {/* Documentación obligatoria */}
            <section className="space-y-2.5">
              <p className="text-[11px] font-bold tracking-wider text-[#6B7280] uppercase px-1">
                Documentación del vehículo (máx. 5 MB c/u)
              </p>

              {renderDocSlot(
                'vehicle-license-upload',
                'Licencia de conducir vigente',
                'Imagen JPG/PNG/WEBP o PDF',
                vehicleData.driverLicenseBase64,
                docNames.license,
                licenseInputRef,
                () => {
                  setVehicleData((p) => ({ ...p, driverLicenseBase64: '' }));
                  setDocNames((p) => ({ ...p, license: '' }));
                }
              )}

              {renderDocSlot(
                'vehicle-cedula-upload',
                'Cédula del vehículo',
                'Cédula verde o azul (imagen o PDF)',
                vehicleData.vehicleCedulaBase64,
                docNames.cedula,
                cedulaInputRef,
                () => {
                  setVehicleData((p) => ({ ...p, vehicleCedulaBase64: '' }));
                  setDocNames((p) => ({ ...p, cedula: '' }));
                }
              )}

              {renderDocSlot(
                'vehicle-insurance-upload',
                'Comprobante de seguro',
                'Póliza o tarjeta de seguro vigente (imagen o PDF)',
                vehicleData.insuranceBase64,
                docNames.insurance,
                insuranceInputRef,
                () => {
                  setVehicleData((p) => ({ ...p, insuranceBase64: '' }));
                  setDocNames((p) => ({ ...p, insurance: '' }));
                }
              )}
            </section>

            <section
              id="vehicle-info-banner"
              className="bg-[#E6F7F5] rounded-2xl p-4 flex items-start gap-3.5 border border-[#BCEEE6] shadow-xs"
            >
              <div className="shrink-0 mt-0.5 text-[#00A896]">
                <Info className="w-5 h-5 stroke-[2.2]" />
              </div>
              <p className="text-[13px] leading-[1.45] text-[#028090] font-normal">
                Tu vehículo quedará en estado <strong>En revisión</strong> hasta que validemos la documentación. Una vez aprobado, podrás activarlo para publicar viajes.
              </p>
            </section>
          </main>
        </div>

        <div id="save-vehicle-container" className="pt-4 flex flex-col items-center">
          <button
            id="btn-save-vehicle"
            type="submit"
            disabled={!isValid || isBusy}
            className={`w-full py-3.5 rounded-2xl font-semibold text-[16px] flex items-center justify-center shadow-sm transition-all duration-150 cursor-pointer ${
              isValid && !isBusy
                ? 'bg-[#00A896] hover:bg-[#028090] active:scale-[0.99] text-white'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed opacity-80'
            }`}
          >
            {isBusy ? (
              <span className="flex items-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Enviando documentación...</span>
              </span>
            ) : (
              'Enviar vehículo a revisión'
            )}
          </button>

          {isOnboarding && onSkip && (
            <button
              id="skip-vehicle-onboarding-btn"
              type="button"
              onClick={onSkip}
              className="mt-3 text-[#00A896] hover:underline text-[14px] font-medium transition cursor-pointer"
            >
              Hacer este paso más tarde
            </button>
          )}
        </div>
      </form>
    </div>
  );
};

export default AddVehicleScreen;

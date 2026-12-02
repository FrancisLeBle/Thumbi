import { apiClient, ApiClientError, hasValidAuthToken } from './apiClient';
import type {
  Vehicle,
  UserVehicle,
  UserProfile,
  KYCStatus,
  KYCStatusResponse,
  KYCSubmissionPayload,
  KYCSubmissionResponse,
  AdminKYCItem,
  AdminVehicleItem,
  VehicleStatus,
  NotificationItem,
  NotificationsListResponse,
  NotificationPreferences,
  PrivacySettings,
} from '../types';

export type { Vehicle, UserVehicle, UserProfile };

export const GUEST_USER_PROFILE: UserProfile = {
  id: undefined,
  name: '',
  firstName: '',
  lastName: '',
  fullName: '',
  email: '',
  emailVerified: false,
  phone: '',
  rating: 0,
  reviewsCount: 0,
  reviewCount: 0,
  isVerified: false,
  isIdentityVerified: false,
  kycStatus: 'NOT_STARTED',
  role: 'PASSENGER',
  vehicles: [],
};

export interface RegisterVehiclePayload {
  brand: string;
  model: string;
  year: number;
  color: string;
  plate: string;
  seatCapacity: number;
  driverLicenseBase64: string;
  vehicleCedulaBase64: string;
  insuranceBase64: string;
}

export interface ApiVehicleItem {
  id: string;
  userId?: string;
  brand: string;
  model: string;
  year: number;
  plateNumber: string;
  color?: string;
  seatCapacity: number;
  driverLicenseUrl?: string;
  vehicleCedulaUrl?: string;
  insurancePolicyUrl?: string;
  isActive?: boolean;
  status: VehicleStatus;
  rejectionReason?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface VehicleStatusApiResponse {
  hasVehicle: boolean;
  status?: string;
  vehicle?: ApiVehicleItem;
  vehicles?: ApiVehicleItem[];
}

export interface VehicleRegisterApiResponse {
  message: string;
  status: string;
  vehicle: ApiVehicleItem;
  vehicles?: ApiVehicleItem[];
}

export interface AuthMeApiResponse {
  user: {
    id: string;
    email: string;
    emailVerified?: boolean;
    firstName: string;
    lastName: string;
    avatarUrl?: string;
    phone?: string;
    role: 'PASSENGER' | 'DRIVER' | 'ADMIN';
    kycStatus: KYCStatus;
    isDriverActive: boolean;
    ratingAvg?: number;
    ratingCount?: number;
  };
  capabilities: {
    canBookRides: boolean;
    canPublishRides: boolean;
  };
}

function mapApiVehicle(v: ApiVehicleItem): Vehicle {
  return {
    id: v.id,
    brand: v.brand,
    model: v.model,
    year: v.year,
    color: v.color || 'Blanco',
    plate: v.plateNumber,
    seatCapacity: v.seatCapacity,
    isActive: Boolean(v.isActive),
    status: v.status || 'PENDING_VERIFICATION',
    rejectionReason: v.rejectionReason,
  };
}

/**
 * Obtiene el perfil de usuario consolidado consumiendo GET /v1/auth/me y GET /v1/vehicles/status.
 * Exige una sesión activa con token válido.
 */
export async function fetchUserProfile(): Promise<UserProfile> {
  if (!hasValidAuthToken()) {
    throw new ApiClientError('UNAUTHORIZED', 'No hay una sesión activa.', 401);
  }

  const [meData, vehicleData] = await Promise.allSettled([
    apiClient.get<AuthMeApiResponse>('/v1/auth/me'),
    apiClient.get<VehicleStatusApiResponse>('/v1/vehicles/status'),
  ]);

  if (meData.status === 'fulfilled' && meData.value?.user) {
    const u = meData.value.user;
    const firstName = u.firstName || 'Usuario';
    const lastName = u.lastName || '';
    const fullName = `${firstName} ${lastName}`.trim();

    const vehiclesList: Vehicle[] = [];
    if (vehicleData.status === 'fulfilled' && vehicleData.value?.hasVehicle) {
      const rawVehicles =
        Array.isArray(vehicleData.value.vehicles) && vehicleData.value.vehicles.length > 0
          ? vehicleData.value.vehicles
          : vehicleData.value.vehicle
            ? [vehicleData.value.vehicle]
            : [];

      rawVehicles.forEach((v) => {
        vehiclesList.push(mapApiVehicle(v));
      });
    }

    const rating = typeof u.ratingAvg === 'number' && u.ratingAvg > 0 ? u.ratingAvg : 0;
    const reviewsCount = typeof u.ratingCount === 'number' ? u.ratingCount : 0;

    return {
      id: u.id,
      name: fullName || u.email,
      firstName,
      lastName,
      fullName,
      email: u.email,
      emailVerified: Boolean(u.emailVerified),
      phone: u.phone || '',
      rating,
      reviewsCount,
      reviewCount: reviewsCount,
      isVerified: u.kycStatus === 'APPROVED',
      isIdentityVerified: u.kycStatus === 'APPROVED',
      kycStatus: u.kycStatus,
      role: u.role,
      vehicles: vehiclesList,
    };
  }

  if (meData.status === 'rejected') {
    throw meData.reason;
  }

  throw new ApiClientError('UNAUTHORIZED', 'No se pudo verificar la sesión del usuario.', 401);
}

/**
 * Consulta el estado de la verificación de identidad KYC del usuario autenticado.
 * Endpoint: GET /v1/kyc/status
 */
export async function getKycStatusApi(): Promise<KYCStatusResponse> {
  return apiClient.get<KYCStatusResponse>('/v1/kyc/status');
}

/**
 * Envía documentación de identidad (frente, dorso y selfie) para revisión manual ($0).
 * Endpoint: POST /v1/kyc/submit
 */
export async function submitKycApi(payload: KYCSubmissionPayload): Promise<KYCSubmissionResponse> {
  const docNumber = payload.documentNumber.trim();
  if (
    !payload.documentType ||
    docNumber.length < 5 ||
    !payload.frontImageBase64.trim() ||
    !payload.backImageBase64.trim() ||
    !payload.selfie3dBase64.trim()
  ) {
    throw new ApiClientError(
      'INVALID_KYC_PAYLOAD',
      'Completa el tipo y número de documento junto con frente, dorso y selfie.',
      400
    );
  }

  return apiClient.post<KYCSubmissionResponse>('/v1/kyc/submit', {
    document_type: payload.documentType,
    document_number: docNumber,
    front_image_base64: payload.frontImageBase64,
    back_image_base64: payload.backImageBase64,
    selfie_3d_base64: payload.selfie3dBase64,
  });
}

/**
 * Consulta el estado de verificación del vehículo en el backend.
 * Endpoint: GET /v1/vehicles/status
 */
export async function getVehicleStatus(): Promise<VehicleStatusApiResponse> {
  return apiClient.get<VehicleStatusApiResponse>('/v1/vehicles/status');
}

/**
 * Registra un nuevo vehículo con su documentación real para revisión manual.
 * Endpoint: POST /v1/vehicles/register
 */
export async function registerVehicleApi(payload: RegisterVehiclePayload): Promise<Vehicle> {
  if (
    !payload.brand.trim() ||
    !payload.model.trim() ||
    !payload.color.trim() ||
    !payload.plate.trim() ||
    !payload.year ||
    !payload.seatCapacity ||
    !payload.driverLicenseBase64.trim() ||
    !payload.vehicleCedulaBase64.trim() ||
    !payload.insuranceBase64.trim()
  ) {
    throw new ApiClientError(
      'INVALID_VEHICLE_PAYLOAD',
      'Completa todos los campos y adjunta licencia de conducir, cédula del vehículo y seguro.',
      400
    );
  }

  const res = await apiClient.post<VehicleRegisterApiResponse>('/v1/vehicles/register', {
    brand: payload.brand.trim(),
    model: payload.model.trim(),
    year: payload.year,
    plate_number: payload.plate.trim().toUpperCase(),
    color: payload.color.trim(),
    seat_capacity: payload.seatCapacity,
    driver_license_base64: payload.driverLicenseBase64,
    vehicle_cedula_base64: payload.vehicleCedulaBase64,
    insurance_base64: payload.insuranceBase64,
  });

  return mapApiVehicle(res.vehicle);
}

/**
 * Establece el vehículo activo del usuario (únicamente vehículos APPROVED).
 * Endpoint: POST /v1/vehicles/:id/active
 */
export async function setActiveVehicleApi(vehicleId: string): Promise<Vehicle[]> {
  const res = await apiClient.post<{ vehicles?: ApiVehicleItem[] }>(
    `/v1/vehicles/${vehicleId}/active`,
    {}
  );
  if (Array.isArray(res?.vehicles)) {
    return res.vehicles.map(mapApiVehicle);
  }
  const profile = await fetchUserProfile();
  return profile.vehicles;
}

/**
 * Lista las solicitudes de KYC pendientes de revisión manual (solo ADMIN).
 * Endpoint: GET /v1/admin/kyc/pending
 */
export async function listPendingKycApi(): Promise<AdminKYCItem[]> {
  const res = await apiClient.get<{ items?: AdminKYCItem[] }>('/v1/admin/kyc/pending');
  return Array.isArray(res?.items) ? res.items : [];
}

/**
 * Aprueba o rechaza manualmente una verificación KYC pendiente (solo ADMIN).
 * Endpoint: POST /v1/admin/kyc/:id/resolve
 */
export async function resolveKycApi(
  kycId: string,
  approved: boolean,
  reason = ''
): Promise<{ message: string; status: KYCStatus; kyc?: AdminKYCItem }> {
  return apiClient.post<{ message: string; status: KYCStatus; kyc?: AdminKYCItem }>(
    `/v1/admin/kyc/${kycId}/resolve`,
    {
      approved,
      reason: reason.trim(),
    }
  );
}

/**
 * Lista los vehículos pendientes de verificación manual (solo ADMIN).
 * Endpoint: GET /v1/admin/vehicles/pending
 */
export async function listPendingVehiclesApi(): Promise<AdminVehicleItem[]> {
  const res = await apiClient.get<{ items?: AdminVehicleItem[] }>('/v1/admin/vehicles/pending');
  return Array.isArray(res?.items) ? res.items : [];
}

/**
 * Aprueba o rechaza manualmente un vehículo pendiente (solo ADMIN).
 * Endpoint: POST /v1/admin/vehicles/:id/resolve
 */
export async function resolveVehicleApi(
  vehicleId: string,
  approved: boolean,
  reason = ''
): Promise<{ message: string; status: VehicleStatus; vehicle?: AdminVehicleItem }> {
  return apiClient.post<{ message: string; status: VehicleStatus; vehicle?: AdminVehicleItem }>(
    `/v1/admin/vehicles/${vehicleId}/resolve`,
    {
      approved,
      reason: reason.trim(),
    }
  );
}

/**
 * Lista las notificaciones in-app del usuario autenticado.
 * Endpoint: GET /v1/notifications
 */
export async function listNotifications(
  limit = 20,
  offset = 0
): Promise<NotificationsListResponse> {
  const res = await apiClient.get<NotificationsListResponse>(
    `/v1/notifications?limit=${limit}&offset=${offset}`
  );
  return {
    items: Array.isArray(res?.items) ? res.items : [],
    unreadCount: typeof res?.unreadCount === 'number' ? res.unreadCount : 0,
  };
}

/**
 * Marca una notificación in-app como leída.
 * Endpoint: POST /v1/notifications/:id/read
 */
export async function markNotificationRead(
  notificationId: string
): Promise<{ message?: string; notification?: NotificationItem }> {
  return apiClient.post<{ message?: string; notification?: NotificationItem }>(
    `/v1/notifications/${notificationId}/read`,
    {}
  );
}

/**
 * Obtiene las preferencias de notificaciones del usuario autenticado.
 * Endpoint: GET /v1/users/me/notification-preferences
 */
export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  return apiClient.get<NotificationPreferences>('/v1/users/me/notification-preferences');
}

/**
 * Actualiza las preferencias de notificaciones del usuario autenticado.
 * Endpoint: PUT /v1/users/me/notification-preferences
 */
export async function updateNotificationPreferences(
  prefs: Partial<Omit<NotificationPreferences, 'userId' | 'updatedAt'>>
): Promise<NotificationPreferences> {
  return apiClient.put<NotificationPreferences>('/v1/users/me/notification-preferences', {
    push_enabled: prefs.pushEnabled,
    trip_updates_enabled: prefs.tripUpdatesEnabled,
    messages_enabled: prefs.messagesEnabled,
    promotions_enabled: prefs.promotionsEnabled,
    email_receipts_enabled: prefs.emailReceiptsEnabled,
  });
}

/**
 * Obtiene la configuración de privacidad y seguridad del usuario autenticado.
 * Endpoint: GET /v1/users/me/privacy-settings
 */
export async function getPrivacySettings(): Promise<PrivacySettings> {
  return apiClient.get<PrivacySettings>('/v1/users/me/privacy-settings');
}

/**
 * Actualiza la configuración de privacidad y seguridad del usuario autenticado.
 * Endpoint: PUT /v1/users/me/privacy-settings
 */
export async function updatePrivacySettings(
  settings: Partial<Omit<PrivacySettings, 'userId' | 'updatedAt'>>
): Promise<PrivacySettings> {
  return apiClient.put<PrivacySettings>('/v1/users/me/privacy-settings', {
    phone_visibility: settings.phoneVisibility,
    biometric_enabled: settings.biometricEnabled,
  });
}

/**
 * Servicio de Usuario y Perfil para Thumbi
 */
export const userService = {
  fetchUserProfile,
  getKycStatusApi,
  submitKycApi,
  getVehicleStatus,
  registerVehicleApi,
  setActiveVehicleApi,
  listPendingKycApi,
  resolveKycApi,
  listPendingVehiclesApi,
  resolveVehicleApi,
  listNotifications,
  markNotificationRead,
  getNotificationPreferences,
  updateNotificationPreferences,
  getPrivacySettings,
  updatePrivacySettings,

  async getProfile(): Promise<UserProfile> {
    return fetchUserProfile();
  },

  async getVehicles(): Promise<Vehicle[]> {
    const profile = await fetchUserProfile();
    return profile.vehicles;
  },

  async addVehicle(vehicle: RegisterVehiclePayload): Promise<Vehicle> {
    return registerVehicleApi(vehicle);
  },

  async setActiveVehicle(vehicleId: string): Promise<Vehicle[]> {
    return setActiveVehicleApi(vehicleId);
  },
};

export default userService;


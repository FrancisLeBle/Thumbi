import { apiClient, ApiClientError, hasValidAuthToken } from './apiClient';
import type { Vehicle, UserVehicle, UserProfile } from '../types';

export type { Vehicle, UserVehicle, UserProfile };

export const GUEST_USER_PROFILE: UserProfile = {
  id: undefined,
  name: '',
  firstName: '',
  lastName: '',
  fullName: '',
  email: '',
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
  year?: number;
  color?: string;
  plate: string;
  seatCapacity?: number;
  driverLicenseBase64?: string;
  vehicleCedulaBase64?: string;
  insuranceBase64?: string;
  isActive?: boolean;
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
  isActive?: boolean;
  status: 'APPROVED' | 'PENDING_VERIFICATION' | 'REJECTED';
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
  vehicle: {
    id: string;
    brand: string;
    model: string;
    year: number;
    plateNumber: string;
    seatCapacity: number;
    status: 'APPROVED' | 'PENDING_VERIFICATION' | 'REJECTED';
  };
}

export interface AuthMeApiResponse {
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    avatarUrl?: string;
    phone?: string;
    role: 'PASSENGER' | 'DRIVER';
    kycStatus: 'APPROVED' | 'PENDING_VERIFICATION' | 'REJECTED' | 'NOT_STARTED';
    isDriverActive: boolean;
    ratingAvg?: number;
    ratingCount?: number;
  };
  capabilities: {
    canBookRides: boolean;
    canPublishRides: boolean;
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
      const rawVehicles = Array.isArray(vehicleData.value.vehicles) && vehicleData.value.vehicles.length > 0
        ? vehicleData.value.vehicles
        : vehicleData.value.vehicle
          ? [vehicleData.value.vehicle]
          : [];

      rawVehicles.forEach((v, idx) => {
        vehiclesList.push({
          id: v.id,
          brand: v.brand,
          model: v.model,
          color: v.color || 'Blanco',
          plate: v.plateNumber,
          isActive: typeof v.isActive === 'boolean' ? v.isActive : idx === 0,
          status: v.status || 'APPROVED',
        });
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
 * Consulta el estado de verificación del vehículo en el backend.
 * Endpoint: GET /v1/vehicles/status
 */
export async function getVehicleStatus(): Promise<VehicleStatusApiResponse> {
  return apiClient.get<VehicleStatusApiResponse>('/v1/vehicles/status');
}

/**
 * Registra un nuevo vehículo con su documentación en el backend en Go.
 * Endpoint: POST /v1/vehicles/register
 */
export async function registerVehicleApi(payload: RegisterVehiclePayload): Promise<Vehicle> {
  const currentYear = new Date().getFullYear();
  const year = payload.year || currentYear;
  const seatCapacity = payload.seatCapacity || 4;

  const res = await apiClient.post<VehicleRegisterApiResponse>('/v1/vehicles/register', {
    brand: payload.brand.trim(),
    model: payload.model.trim(),
    year,
    plate_number: payload.plate.trim().toUpperCase(),
    color: payload.color?.trim() || 'Blanco',
    seat_capacity: seatCapacity,
    driver_license_base64: payload.driverLicenseBase64 || 'data:image/jpeg;base64,placeholderLicense',
    vehicle_cedula_base64: payload.vehicleCedulaBase64 || 'data:image/jpeg;base64,placeholderCedula',
    insurance_base64: payload.insuranceBase64 || 'data:image/jpeg;base64,placeholderInsurance',
  });

  return {
    id: res.vehicle.id,
    brand: res.vehicle.brand,
    model: res.vehicle.model,
    color: payload.color?.trim() || 'Blanco',
    plate: res.vehicle.plateNumber,
    isActive: payload.isActive ?? true,
    status: res.vehicle.status || 'PENDING_VERIFICATION',
  };
}

/**
 * Agrega un nuevo vehículo invocando la API de registro.
 */
export async function addVehicleApi(vehicle: {
  brand: string;
  model: string;
  color?: string;
  plate: string;
  isActive?: boolean;
}): Promise<Vehicle> {
  return registerVehicleApi(vehicle);
}

/**
 * Confirma la verificación de identidad KYC del usuario autenticado.
 * Endpoint: POST /v1/kyc/verify
 */
export async function verifyIdentityApi(): Promise<void> {
  await apiClient.post('/v1/kyc/verify', {});
}

/**
 * Establece el vehículo activo del usuario.
 */
export async function setActiveVehicleApi(vehicleId: string): Promise<Vehicle[]> {
  try {
    const res = await apiClient.post<{ vehicles?: ApiVehicleItem[] }>(`/v1/vehicles/${vehicleId}/active`, {});
    if (Array.isArray(res?.vehicles)) {
      return res.vehicles.map((v) => ({
        id: v.id,
        brand: v.brand,
        model: v.model,
        color: v.color || 'Blanco',
        plate: v.plateNumber,
        isActive: Boolean(v.isActive),
        status: v.status || 'APPROVED',
      }));
    }
  } catch (err: unknown) {
    if (err instanceof ApiClientError && (err.code === 'UNAUTHORIZED' || err.status === 401)) {
      throw err;
    }
  }

  const profile = await fetchUserProfile();
  return profile.vehicles.map((v) => ({
    ...v,
    isActive: v.id === vehicleId,
  }));
}

/**
 * Servicio de Usuario y Perfil para Thumbi
 */
export const userService = {
  fetchUserProfile,
  getVehicleStatus,
  registerVehicleApi,
  addVehicleApi,
  setActiveVehicleApi,
  verifyIdentityApi,

  async getProfile(): Promise<UserProfile> {
    return fetchUserProfile();
  },

  async getVehicles(): Promise<Vehicle[]> {
    const profile = await fetchUserProfile();
    return profile.vehicles;
  },

  async addVehicle(vehicle: {
    brand: string;
    model: string;
    color?: string;
    plate: string;
    isActive?: boolean;
  }): Promise<Vehicle> {
    return addVehicleApi(vehicle);
  },

  async setActiveVehicle(vehicleId: string): Promise<Vehicle[]> {
    return setActiveVehicleApi(vehicleId);
  },
};

export default userService;


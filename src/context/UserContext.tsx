import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  ReactNode,
  useCallback,
} from 'react';
import {
  userService,
  UserProfile,
  Vehicle,
  GUEST_USER_PROFILE,
} from '../services/userService';
import {
  ApiClientError,
  hasValidAuthToken,
  UNAUTHORIZED_EVENT,
  AUTH_CHANGED_EVENT,
} from '../services/apiClient';
import { authService, AuthResponse } from '../services/authService';

export type { UserProfile, Vehicle };

const PROFILE_STORAGE_KEY = 'thumbi_user_profile';

export interface UserContextType {
  user: UserProfile;
  isAuthenticated: boolean;
  isAuthChecking: boolean;
  isLoading: boolean;
  error: string | null;
  addVehicle: (
    vehicle:
      | Omit<Vehicle, 'id'>
      | { brand: string; model: string; color?: string; plate: string; isActive?: boolean }
  ) => Promise<Vehicle>;
  setActiveVehicle: (id: string) => Promise<void>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<void>;
  refreshProfile: () => Promise<void>;
  loginFromAuthResponse: (authData: AuthResponse) => Promise<void>;
  logout: () => Promise<void>;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

function readCachedProfile(): UserProfile | null {
  try {
    const saved = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved) as Partial<UserProfile>;
    if (parsed && typeof parsed === 'object' && typeof parsed.name === 'string' && parsed.name.trim()) {
      return {
        ...GUEST_USER_PROFILE,
        ...parsed,
        vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : [],
      };
    }
  } catch {
    // Ignorar cache corrupto
  }
  return null;
}

function saveCachedProfile(profile: UserProfile): void {
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignorar error de almacenamiento
  }
}

export const UserProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const initialHasToken = hasValidAuthToken();
  const initialCached = initialHasToken ? readCachedProfile() : null;

  const [user, setUser] = useState<UserProfile>(() => {
    if (initialHasToken && initialCached) {
      return initialCached;
    }
    return GUEST_USER_PROFILE;
  });

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(initialHasToken);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const clearSessionState = useCallback(() => {
    try {
      localStorage.removeItem(PROFILE_STORAGE_KEY);
    } catch {
      // Ignorar error de almacenamiento
    }
    setUser(GUEST_USER_PROFILE);
    setIsAuthenticated(false);
    setIsAuthChecking(false);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!hasValidAuthToken()) {
      clearSessionState();
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const profile = await userService.fetchUserProfile();
      if (profile && profile.name) {
        setUser(profile);
        saveCachedProfile(profile);
        setIsAuthenticated(true);
      } else {
        clearSessionState();
      }
    } catch (err: unknown) {
      if (err instanceof ApiClientError && (err.code === 'UNAUTHORIZED' || err.status === 401)) {
        clearSessionState();
        setError(err.message);
        return;
      }

      // Si hay error de red transitorio pero existe un token y perfil cacheado, mantenemos la sesión local
      const cached = readCachedProfile();
      if (
        err instanceof ApiClientError &&
        err.code === 'NETWORK_ERROR' &&
        hasValidAuthToken() &&
        cached
      ) {
        setUser(cached);
        setIsAuthenticated(true);
      } else {
        const msg = err instanceof Error ? err.message : 'Error al verificar la sesión de usuario';
        setError(msg);
        clearSessionState();
      }
    } finally {
      setIsLoading(false);
      setIsAuthChecking(false);
    }
  }, [clearSessionState]);

  useEffect(() => {
    if (hasValidAuthToken()) {
      void refreshProfile();
    } else {
      clearSessionState();
    }
  }, [refreshProfile, clearSessionState]);

  useEffect(() => {
    const handleUnauthorizedEvent = () => {
      clearSessionState();
    };

    const handleAuthChangedEvent = (event: Event) => {
      const customEvent = event as CustomEvent<{ authenticated?: boolean }>;
      if (customEvent.detail?.authenticated === false || !hasValidAuthToken()) {
        clearSessionState();
      }
    };

    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorizedEvent);
    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChangedEvent);

    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorizedEvent);
      window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChangedEvent);
    };
  }, [clearSessionState]);

  const loginFromAuthResponse = useCallback(async (authData: AuthResponse): Promise<void> => {
    if (!authData?.accessToken && !hasValidAuthToken()) {
      clearSessionState();
      throw new ApiClientError('UNAUTHORIZED', 'No se recibió un token de sesión válido.', 401);
    }

    const u = authData.user;
    const firstName = u?.firstName || 'Usuario';
    const lastName = u?.lastName || '';
    const fullName = `${firstName} ${lastName}`.trim() || u?.email || 'Usuario Thumbi';

    const hydratedUser: UserProfile = {
      id: u?.id,
      name: fullName,
      firstName,
      lastName,
      fullName,
      email: u?.email || '',
      phone: u?.phone || '',
      rating: 0,
      reviewsCount: 0,
      reviewCount: 0,
      isVerified: u?.kycStatus === 'APPROVED',
      isIdentityVerified: u?.kycStatus === 'APPROVED',
      kycStatus: u?.kycStatus || 'NOT_STARTED',
      role: u?.role === 'DRIVER' ? 'DRIVER' : 'PASSENGER',
      vehicles: [],
    };

    setUser(hydratedUser);
    saveCachedProfile(hydratedUser);
    setIsAuthenticated(true);
    setIsAuthChecking(false);
    setError(null);

    // Enriquecemos datos del perfil (vehículos, reputación) en segundo plano
    try {
      const fullProfile = await userService.fetchUserProfile();
      if (fullProfile && fullProfile.name) {
        setUser(fullProfile);
        saveCachedProfile(fullProfile);
      }
    } catch {
      // Mantenemos el perfil hidratado desde el AuthResponse si /me o /vehicles falla transitoriamente
    }
  }, [clearSessionState]);

  const logout = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      await authService.logout();
    } finally {
      clearSessionState();
      setIsLoading(false);
    }
  }, [clearSessionState]);

  const addVehicle = async (
    vehicleData:
      | Omit<Vehicle, 'id'>
      | { brand: string; model: string; color?: string; plate: string; isActive?: boolean }
  ): Promise<Vehicle> => {
    if (!isAuthenticated || !hasValidAuthToken()) {
      throw new ApiClientError('UNAUTHORIZED', 'Debes iniciar sesión para registrar un vehículo.', 401);
    }

    setIsLoading(true);
    setError(null);
    try {
      const newVehicle = await userService.addVehicleApi(vehicleData);
      setUser((prev) => {
        const updatedVehicles = newVehicle.isActive
          ? prev.vehicles.map((v) => ({ ...v, isActive: false }))
          : [...prev.vehicles];

        const updated: UserProfile = {
          ...prev,
          vehicles: [newVehicle, ...updatedVehicles],
        };
        saveCachedProfile(updated);
        return updated;
      });
      return newVehicle;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al registrar el nuevo vehículo';
      setError(msg);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const setActiveVehicle = async (id: string): Promise<void> => {
    if (!isAuthenticated || !hasValidAuthToken()) {
      throw new ApiClientError('UNAUTHORIZED', 'Debes iniciar sesión para modificar tu vehículo.', 401);
    }

    setIsLoading(true);
    setError(null);
    try {
      const updatedVehicles = await userService.setActiveVehicleApi(id);
      setUser((prev) => {
        const updated: UserProfile = {
          ...prev,
          vehicles: updatedVehicles,
        };
        saveCachedProfile(updated);
        return updated;
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al actualizar el vehículo activo';
      setError(msg);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const updateProfile = async (updates: Partial<UserProfile>): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      setUser((prev) => {
        const updated: UserProfile = { ...prev, ...updates };
        if (isAuthenticated && hasValidAuthToken()) {
          saveCachedProfile(updated);
        }
        return updated;
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al actualizar los datos de perfil';
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <UserContext.Provider
      value={{
        user,
        isAuthenticated,
        isAuthChecking,
        isLoading,
        error,
        addVehicle,
        setActiveVehicle,
        updateProfile,
        refreshProfile,
        loginFromAuthResponse,
        logout,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

export const useUser = (): UserContextType => {
  const context = useContext(UserContext);
  if (!context) {
    throw new Error('useUser debe utilizarse dentro de un UserProvider');
  }
  return context;
};

export const useUserContext = useUser;

export { UserContext };

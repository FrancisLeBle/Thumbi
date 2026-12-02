import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  ReactNode,
  useCallback,
} from 'react';
import {
  userService,
  UserProfile,
  Vehicle,
  RegisterVehiclePayload,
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

export interface UserContextType {
  user: UserProfile;
  isAuthenticated: boolean;
  isAuthChecking: boolean;
  isLoading: boolean;
  error: string | null;
  addVehicle: (vehicle: RegisterVehiclePayload) => Promise<Vehicle>;
  setActiveVehicle: (id: string) => Promise<void>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<void>;
  refreshProfile: () => Promise<void>;
  loginFromAuthResponse: (authData: AuthResponse) => Promise<void>;
  logout: () => Promise<void>;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export const UserProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const initialHasToken = hasValidAuthToken();

  const [user, setUser] = useState<UserProfile>(GUEST_USER_PROFILE);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(initialHasToken);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const hasHydratedProfileRef = useRef<boolean>(false);

  const clearSessionState = useCallback(() => {
    hasHydratedProfileRef.current = false;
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
        hasHydratedProfileRef.current = true;
        setUser(profile);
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

      const msg = err instanceof Error ? err.message : 'Error al verificar la sesión de usuario';
      setError(msg);
      if (
        !(
          err instanceof ApiClientError &&
          err.code === 'NETWORK_ERROR' &&
          hasValidAuthToken() &&
          hasHydratedProfileRef.current
        )
      ) {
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

  const loginFromAuthResponse = useCallback(
    async (authData: AuthResponse): Promise<void> => {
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
        emailVerified: Boolean(u?.emailVerified),
        phone: u?.phone || '',
        rating: 0,
        reviewsCount: 0,
        reviewCount: 0,
        isVerified: u?.kycStatus === 'APPROVED',
        isIdentityVerified: u?.kycStatus === 'APPROVED',
        kycStatus: u?.kycStatus || 'NOT_STARTED',
        role: u?.role === 'ADMIN' ? 'ADMIN' : u?.role === 'DRIVER' ? 'DRIVER' : 'PASSENGER',
        vehicles: [],
      };

      hasHydratedProfileRef.current = true;
      setUser(hydratedUser);
      setIsAuthenticated(true);
      setIsAuthChecking(false);
      setError(null);

      // Enriquecemos datos del perfil (vehículos, reputación) desde el backend
      try {
        const fullProfile = await userService.fetchUserProfile();
        if (fullProfile && fullProfile.name) {
          hasHydratedProfileRef.current = true;
          setUser(fullProfile);
        }
      } catch {
        // Mantenemos el perfil hidratado en memoria desde el AuthResponse si /me o /vehicles falla transitoriamente
      }
    },
    [clearSessionState]
  );

  const logout = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      await authService.logout();
    } finally {
      clearSessionState();
      setIsLoading(false);
    }
  }, [clearSessionState]);

  const addVehicle = async (vehicleData: RegisterVehiclePayload): Promise<Vehicle> => {
    if (!isAuthenticated || !hasValidAuthToken()) {
      throw new ApiClientError('UNAUTHORIZED', 'Debes iniciar sesión para registrar un vehículo.', 401);
    }

    setIsLoading(true);
    setError(null);
    try {
      const newVehicle = await userService.registerVehicleApi(vehicleData);
      setUser((prev) => {
        const updatedVehicles = newVehicle.isActive
          ? prev.vehicles.map((v) => ({ ...v, isActive: false }))
          : [...prev.vehicles];

        return {
          ...prev,
          vehicles: [newVehicle, ...updatedVehicles],
        };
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
      setUser((prev) => ({
        ...prev,
        vehicles: updatedVehicles,
      }));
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
      setUser((prev) => ({ ...prev, ...updates }));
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

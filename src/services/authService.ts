import {
  apiClient,
  ApiClientError,
  setAuthToken,
  clearAuthToken,
  getAuthToken,
  hasValidAuthToken,
  AUTH_CHANGED_EVENT,
} from './apiClient';

import type { KYCStatus } from '../types/api';

export type AuthProviderType = 'GOOGLE' | 'APPLE';

export interface SocialLoginPayload {
  provider: AuthProviderType;
  idToken: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  role?: 'PASSENGER' | 'DRIVER';
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone?: string;
  role?: 'PASSENGER' | 'DRIVER';
}

export interface AuthUser {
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
}

export interface AuthResponse {
  message?: string;
  accessToken: string;
  tokenType: string;
  expiresIn: number;
  isNewUser?: boolean;
  verificationEmailSent?: boolean;
  user: AuthUser;
}

export interface AuthMeResponse {
  user: AuthUser;
  capabilities: {
    canBookRides: boolean;
    canPublishRides: boolean;
  };
}

/**
 * Autentica al usuario mediante proveedor OAuth social (Google / Apple).
 * Endpoint: POST /v1/auth/social-login
 */
export async function socialLogin(payload: SocialLoginPayload): Promise<AuthResponse> {
  const res = await apiClient.post<AuthResponse>('/v1/auth/social-login', {
    provider: payload.provider,
    id_token: payload.idToken,
    ...(payload.email ? { email: payload.email } : {}),
    ...(payload.firstName ? { first_name: payload.firstName } : {}),
    ...(payload.lastName ? { last_name: payload.lastName } : {}),
    ...(payload.phone ? { phone: payload.phone } : {}),
    ...(payload.role ? { role: payload.role } : {}),
  });

  if (res?.accessToken) {
    setAuthToken(res.accessToken);
  }

  return res;
}

/**
 * Obtiene la sesión activa y el perfil del usuario autenticado.
 * Endpoint: GET /v1/auth/me
 */
export async function getMe(): Promise<AuthMeResponse> {
  return apiClient.get<AuthMeResponse>('/v1/auth/me');
}

/**
 * Renueva el token de sesión JWT activo.
 * Endpoint: POST /v1/auth/refresh
 */
export async function refreshSession(token?: string): Promise<AuthResponse> {
  const tokenToRefresh = token || getAuthToken() || undefined;
  const res = await apiClient.post<AuthResponse>('/v1/auth/refresh', {
    token: tokenToRefresh,
  });

  if (res?.accessToken) {
    setAuthToken(res.accessToken);
  }

  return res;
}

/**
 * Inicia sesión con correo electrónico y contraseña contra el backend.
 * Endpoint: POST /v1/auth/login
 */
export async function loginWithEmail(payload: LoginPayload): Promise<AuthResponse> {
  const res = await apiClient.post<AuthResponse>('/v1/auth/login', {
    email: payload.email.trim(),
    password: payload.password,
  });

  if (res?.accessToken) {
    setAuthToken(res.accessToken);
  }

  return res;
}

/**
 * Registra una nueva cuenta de usuario con correo electrónico y contraseña.
 * Endpoint: POST /v1/auth/register
 */
export async function registerWithEmail(payload: RegisterPayload): Promise<AuthResponse> {
  const res = await apiClient.post<AuthResponse>('/v1/auth/register', {
    email: payload.email.trim(),
    password: payload.password,
    first_name: payload.firstName.trim(),
    last_name: payload.lastName.trim(),
    ...(payload.phone ? { phone: payload.phone.trim() } : {}),
    ...(payload.role ? { role: payload.role } : {}),
  });

  if (res?.accessToken) {
    setAuthToken(res.accessToken);
  }

  return res;
}

/**
 * Verifica el correo electrónico consumiendo un token de un solo uso.
 * Endpoint: POST /v1/auth/verify-email
 */
export async function verifyEmail(token: string): Promise<{ message: string; user: AuthUser }> {
  return apiClient.post<{ message: string; user: AuthUser }>('/v1/auth/verify-email', {
    token: token.trim(),
  });
}

/**
 * Reenvía el correo de verificación de cuenta al usuario autenticado.
 * Endpoint: POST /v1/auth/resend-verification
 */
export async function resendVerificationEmail(): Promise<{
  message: string;
  verificationEmailSent?: boolean;
}> {
  requireActiveSession('Debes iniciar sesión para reenviar la verificación de tu correo.');
  return apiClient.post<{ message: string; verificationEmailSent?: boolean }>(
    '/v1/auth/resend-verification',
    {}
  );
}

/**
 * Solicita instrucciones para restablecer la contraseña (respuesta uniforme anti-enumeración).
 * Endpoint: POST /v1/auth/forgot-password
 */
export async function forgotPassword(email: string): Promise<{ message: string }> {
  return apiClient.post<{ message: string }>('/v1/auth/forgot-password', {
    email: email.trim(),
  });
}

/**
 * Restablece la contraseña utilizando el token de un solo uso recibido por correo.
 * Endpoint: POST /v1/auth/reset-password
 */
export async function resetPassword(
  token: string,
  newPassword: string
): Promise<{ message: string }> {
  return apiClient.post<{ message: string }>('/v1/auth/reset-password', {
    token: token.trim(),
    new_password: newPassword,
  });
}

/**
 * Cambia la contraseña del usuario autenticado validando su contraseña vigente.
 * Endpoint: POST /v1/auth/change-password
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ message: string }> {
  requireActiveSession('Debes iniciar sesión para cambiar tu contraseña.');
  return apiClient.post<{ message: string }>('/v1/auth/change-password', {
    current_password: currentPassword,
    new_password: newPassword,
  });
}

/**
 * Verifica si el usuario cuenta con un token/sesión activa válida.
 */
export function hasActiveSession(): boolean {
  return hasValidAuthToken();
}

/**
 * Exige una sesión activa y retorna el token; en caso contrario lanza un error UNAUTHORIZED (401).
 */
export function requireActiveSession(
  message = 'Debes iniciar sesión antes de continuar.'
): string {
  const token = getAuthToken();
  if (!token || !hasValidAuthToken()) {
    throw new ApiClientError('UNAUTHORIZED', message, 401);
  }
  return token;
}

/**
 * Cierra la sesión activa en el servidor y limpia el almacenamiento local de credenciales.
 * Endpoint: POST /v1/auth/logout
 */
export async function logout(): Promise<void> {
  try {
    if (hasValidAuthToken()) {
      await apiClient.post('/v1/auth/logout');
    }
  } catch {
    // Continuar con la limpieza local incluso si la red falla
  } finally {
    clearAuthToken();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent<{ authenticated: boolean }>(AUTH_CHANGED_EVENT, {
          detail: { authenticated: false },
        })
      );
    }
  }
}

export const authService = {
  socialLogin,
  getMe,
  refreshSession,
  login: loginWithEmail,
  loginWithEmail,
  registerWithEmail,
  verifyEmail,
  resendVerificationEmail,
  forgotPassword,
  resetPassword,
  changePassword,
  hasActiveSession,
  requireActiveSession,
  logout,
};

export default authService;


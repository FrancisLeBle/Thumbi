import React, { useEffect, useState } from 'react';
import { Loader2, KeyRound, X } from 'lucide-react';
import { authService, AuthResponse } from '../services/authService';
import { ApiClientError } from '../services/apiClient';
import { getErrorMessage } from '../utils/errorHelpers';
import { Toast } from '../components/Toast';

export interface LoginScreenProps {
  initialResetToken?: string | null;
  onResetTokenConsumed?: () => void;
  onLoginSuccess?: (authData: AuthResponse) => void;
  onNavigateToRegister?: () => void;
  onNavigateToWelcome?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  initialResetToken,
  onResetTokenConsumed,
  onLoginSuccess,
  onNavigateToRegister,
  onNavigateToWelcome,
}) => {
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isRecoveryOpen, setIsRecoveryOpen] = useState<boolean>(Boolean(initialResetToken));
  const [recoveryStep, setRecoveryStep] = useState<'request' | 'reset'>(
    initialResetToken ? 'reset' : 'request'
  );
  const [recoveryEmail, setRecoveryEmail] = useState<string>('');
  const [resetToken, setResetToken] = useState<string>(initialResetToken || '');
  const [newResetPassword, setNewResetPassword] = useState<string>('');
  const [confirmResetPassword, setConfirmResetPassword] = useState<string>('');
  const [isRecoverySubmitting, setIsRecoverySubmitting] = useState<boolean>(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: 'error' | 'success';
  } | null>(null);

  useEffect(() => {
    if (initialResetToken) {
      setResetToken(initialResetToken);
      setRecoveryStep('reset');
      setIsRecoveryOpen(true);
    }
  }, [initialResetToken]);

  const handleBack = () => {
    if (onNavigateToWelcome) {
      onNavigateToWelcome();
    } else if (onNavigateToRegister) {
      onNavigateToRegister();
    }
  };

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isLoading) return;

    if (!email.trim() || !password) {
      setToast({
        message: 'Por favor ingresa tu correo electrónico y contraseña.',
        type: 'error',
      });
      return;
    }

    setIsLoading(true);

    try {
      const response = await authService.login({
        email: email.trim(),
        password,
      });

      setToast({
        message: '¡Bienvenido de nuevo! Sesión iniciada con éxito.',
        type: 'success',
      });

      if (onLoginSuccess) {
        onLoginSuccess(response);
      }
    } catch (err: unknown) {
      let message = 'No se pudo iniciar sesión. Verifica tus credenciales.';

      if (err instanceof ApiClientError) {
        message = getErrorMessage(err.code, err.message);
      } else if (err instanceof Error) {
        message = err.message;
      }

      setToast({
        message,
        type: 'error',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleOpenForgotPassword = (e: React.MouseEvent) => {
    e.preventDefault();
    setRecoveryEmail(email.trim());
    setRecoveryError(null);
    setRecoveryStep('request');
    setIsRecoveryOpen(true);
  };

  const handleCloseRecovery = () => {
    setIsRecoveryOpen(false);
    setRecoveryError(null);
    if (initialResetToken && onResetTokenConsumed) {
      onResetTokenConsumed();
    }
  };

  const handleRequestPasswordReset = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isRecoverySubmitting) return;
    if (!recoveryEmail.trim()) {
      setRecoveryError('Ingresa el correo electrónico de tu cuenta.');
      return;
    }

    setIsRecoverySubmitting(true);
    setRecoveryError(null);
    try {
      await authService.forgotPassword(recoveryEmail.trim());
      setToast({
        message: 'Si el correo está registrado, enviamos instrucciones para restablecer tu contraseña.',
        type: 'success',
      });
      setRecoveryStep('reset');
    } catch (err: unknown) {
      const message =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No pudimos procesar la solicitud. Inténtalo nuevamente.';
      setRecoveryError(message);
    } finally {
      setIsRecoverySubmitting(false);
    }
  };

  const handleConfirmPasswordReset = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isRecoverySubmitting) return;

    if (!resetToken.trim()) {
      setRecoveryError('Ingresa el código o token recibido por correo.');
      return;
    }
    if (newResetPassword.length < 8) {
      setRecoveryError('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (newResetPassword !== confirmResetPassword) {
      setRecoveryError('Las contraseñas ingresadas no coinciden.');
      return;
    }

    setIsRecoverySubmitting(true);
    setRecoveryError(null);
    try {
      await authService.resetPassword(resetToken.trim(), newResetPassword);
      setIsRecoveryOpen(false);
      setResetToken('');
      setNewResetPassword('');
      setConfirmResetPassword('');
      onResetTokenConsumed?.();
      setToast({
        message: 'Contraseña restablecida con éxito. Ya puedes iniciar sesión.',
        type: 'success',
      });
    } catch (err: unknown) {
      const message =
        err instanceof ApiClientError
          ? getErrorMessage(err.code, err.message)
          : 'No se pudo restablecer la contraseña.';
      setRecoveryError(message);
    } finally {
      setIsRecoverySubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col justify-between bg-white text-[#1A1A1A] font-sans">
      {/* Toast de Notificaciones */}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}

      {/* Main App Container */}
      <main className="w-full flex-1 flex flex-col justify-between max-w-xl mx-auto px-4 sm:px-6 py-4">
        {/* Top Scrollable Container */}
        <div className="w-full flex flex-col">
          {/* Header Bar with Back Arrow */}
          <div className="pt-2 pb-2 flex items-center shrink-0">
            <button
              aria-label="Volver"
              onClick={handleBack}
              className="w-10 h-10 -ml-2 rounded-full flex items-center justify-center text-[#1A1A1A] hover:bg-gray-100 active:scale-95 transition-all cursor-pointer"
              type="button"
            >
              <svg
                className="w-6 h-6"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.2"
                viewBox="0 0 24 24"
              >
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
          </div>

          {/* Form Content */}
          <div className="px-6 pt-1 flex flex-col">
            {/* Header Text */}
            <div className="mt-1 mb-6">
              <h1 className="text-[28px] font-bold text-[#1A1A1A] tracking-tight leading-tight mb-2">
                ¡Bienvenido de nuevo!
              </h1>
              <p className="text-[15px] text-[#6B7280] leading-relaxed">
                Ingresa tus credenciales para acceder a tu cuenta.
              </p>
            </div>

            {/* Form Fields wrapped in native <form> */}
            <form onSubmit={handleLogin} className="space-y-4">
              {/* Campo 1: Correo electrónico */}
              <div>
                <label
                  className="block text-[14px] font-semibold text-[#1A1A1A] mb-1.5"
                  htmlFor="email"
                >
                  Correo electrónico
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-4 text-[#9CA3AF] flex items-center pointer-events-none">
                    <svg
                      className="w-5 h-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      viewBox="0 0 24 24"
                    >
                      <path
                        d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="sofia.f@email.com"
                    className="w-full h-[52px] pl-11 pr-4 bg-[#F7F9FA] text-[#1A1A1A] text-[15px] font-medium rounded-xl border border-transparent focus:border-[#00A896] focus:bg-white focus:outline-none transition-colors placeholder:text-[#9CA3AF]"
                  />
                </div>
              </div>

              {/* Campo 2: Contraseña */}
              <div>
                <label
                  className="block text-[14px] font-semibold text-[#1A1A1A] mb-1.5"
                  htmlFor="password"
                >
                  Contraseña
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-4 text-[#9CA3AF] flex items-center pointer-events-none">
                    <svg
                      className="w-5 h-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      viewBox="0 0 24 24"
                    >
                      <path
                        d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-[52px] pl-11 pr-12 bg-[#F7F9FA] text-[#1A1A1A] text-[15px] font-medium rounded-xl border border-transparent focus:border-[#00A896] focus:bg-white focus:outline-none transition-colors placeholder:text-[#9CA3AF]"
                  />
                  <button
                    aria-label="Mostrar u ocultar contraseña"
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 text-[#9CA3AF] hover:text-[#4B5563] p-1 flex items-center focus:outline-none cursor-pointer"
                  >
                    {showPassword ? (
                      <svg
                        className="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        viewBox="0 0 24 24"
                      >
                        <path
                          d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-10-8-10-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 10 8 10 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <line x1="1" y1="1" x2="23" y2="23" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    ) : (
                      <svg
                        className="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        viewBox="0 0 24 24"
                      >
                        <path
                          d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                  </button>
                </div>

                {/* Link: ¿Olvidaste tu contraseña? */}
                <div className="flex justify-end mt-2">
                  <button
                    type="button"
                    onClick={handleOpenForgotPassword}
                    className="text-[13px] font-semibold text-[#00A896] hover:text-[#028090] transition-colors cursor-pointer"
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </div>
              </div>

              {/* Botón de Acción Principal (type="submit") */}
              <div className="pt-2">
                <button
                  id="login-submit-button"
                  type="submit"
                  disabled={isLoading}
                  className="w-full h-[52px] bg-[#00A896] hover:bg-[#028090] active:scale-[0.99] text-white font-bold text-[16px] rounded-xl flex items-center justify-center shadow-[0_4px_14px_rgba(0,168,150,0.3)] transition-all cursor-pointer disabled:opacity-50"
                >
                  {isLoading ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Iniciando sesión...</span>
                    </span>
                  ) : (
                    'Iniciar Sesión'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* Footer: Acceso Directo a Registro */}
        <footer className="w-full px-6 pb-3 pt-4 shrink-0 bg-white flex flex-col items-center">
          <p className="text-[14px] text-[#6B7280]">
            ¿No tienes una cuenta?{' '}
            <button
              id="goto-register-btn"
              type="button"
              onClick={onNavigateToRegister}
              className="font-bold text-[#00A896] hover:text-[#028090] transition-colors ml-1 cursor-pointer"
            >
              Registrate
            </button>
          </p>
        </footer>
      </main>

      {/* Modal: Recuperar / Restablecer Contraseña */}
      {isRecoveryOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-end sm:items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl p-5 shadow-xl border border-gray-100">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#E6F7F5] text-[#00A896] flex items-center justify-center">
                  <KeyRound className="w-4 h-4" />
                </div>
                <h2 className="text-base font-bold text-[#1A1A1A]">
                  {recoveryStep === 'request' ? 'Recuperar contraseña' : 'Establecer nueva contraseña'}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={handleCloseRecovery}
                className="w-8 h-8 rounded-full text-gray-400 hover:bg-gray-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {recoveryError && (
              <div className="mt-3 p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 font-medium">
                {recoveryError}
              </div>
            )}

            {recoveryStep === 'request' ? (
              <form onSubmit={handleRequestPasswordReset} className="space-y-3.5 mt-4">
                <p className="text-xs text-[#6B7280] leading-relaxed">
                  Ingresa tu correo electrónico y te enviaremos un enlace o código temporal para restablecer tu contraseña.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-[#1A1A1A] mb-1" htmlFor="recovery-email">
                    Correo electrónico
                  </label>
                  <input
                    id="recovery-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={recoveryEmail}
                    onChange={(e) => setRecoveryEmail(e.target.value)}
                    placeholder="tu@correo.com"
                    className="w-full h-11 px-3.5 text-sm bg-[#F7F9FA] border border-gray-200 rounded-xl focus:outline-none focus:border-[#00A896] focus:bg-white"
                  />
                </div>
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryError(null);
                      setRecoveryStep('reset');
                    }}
                    className="text-xs font-semibold text-[#00A896] hover:text-[#028090] cursor-pointer"
                  >
                    Ya tengo un código
                  </button>
                  <button
                    type="submit"
                    disabled={isRecoverySubmitting}
                    className="px-4 h-10 bg-[#00A896] hover:bg-[#028090] text-white text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isRecoverySubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Enviando...</span>
                      </>
                    ) : (
                      'Enviar enlace'
                    )}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleConfirmPasswordReset} className="space-y-3 mt-4">
                <div>
                  <label className="block text-xs font-semibold text-[#1A1A1A] mb-1" htmlFor="reset-token">
                    Código / Token de recuperación
                  </label>
                  <input
                    id="reset-token"
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Pega el código del correo"
                    className="w-full h-11 px-3.5 text-sm bg-[#F7F9FA] border border-gray-200 rounded-xl focus:outline-none focus:border-[#00A896] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1A1A1A] mb-1" htmlFor="reset-new-password">
                    Nueva contraseña
                  </label>
                  <input
                    id="reset-new-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={newResetPassword}
                    onChange={(e) => setNewResetPassword(e.target.value)}
                    placeholder="Mínimo 8 caracteres"
                    className="w-full h-11 px-3.5 text-sm bg-[#F7F9FA] border border-gray-200 rounded-xl focus:outline-none focus:border-[#00A896] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1A1A1A] mb-1" htmlFor="reset-confirm-password">
                    Confirmar nueva contraseña
                  </label>
                  <input
                    id="reset-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={confirmResetPassword}
                    onChange={(e) => setConfirmResetPassword(e.target.value)}
                    placeholder="Repetir contraseña"
                    className="w-full h-11 px-3.5 text-sm bg-[#F7F9FA] border border-gray-200 rounded-xl focus:outline-none focus:border-[#00A896] focus:bg-white"
                  />
                </div>
                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryError(null);
                      setRecoveryStep('request');
                    }}
                    className="text-xs font-semibold text-[#6B7280] hover:text-[#1A1A1A] cursor-pointer"
                  >
                    Solicitar otro correo
                  </button>
                  <button
                    type="submit"
                    disabled={isRecoverySubmitting}
                    className="px-4 h-10 bg-[#00A896] hover:bg-[#028090] text-white text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isRecoverySubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Guardando...</span>
                      </>
                    ) : (
                      'Restablecer contraseña'
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default LoginScreen;

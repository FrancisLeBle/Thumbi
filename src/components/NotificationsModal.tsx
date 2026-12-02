import React from 'react';
import { Bell, CheckCheck, Clock, Loader2, RefreshCw, X } from 'lucide-react';
import type { NotificationItem } from '../types';

export interface NotificationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: NotificationItem[];
  unreadCount: number;
  isLoading: boolean;
  errorMessage?: string | null;
  onMarkAsRead: (notificationId: string) => Promise<void>;
  onRefresh: () => void;
}

function formatNotificationTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('es-AR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  isOpen,
  onClose,
  notifications,
  unreadCount,
  isLoading,
  errorMessage = null,
  onMarkAsRead,
  onRefresh,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-4">
      <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-gray-100 max-h-[82vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#E6F7F5] text-[#00A896] flex items-center justify-center">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#1A1A1A]">Notificaciones</h3>
              <p className="text-[11px] text-[#6B7280]">
                {unreadCount > 0
                  ? `${unreadCount} sin leer`
                  : 'Todo al día'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              aria-label="Actualizar notificaciones"
              className="w-8 h-8 rounded-full text-gray-500 hover:bg-gray-100 flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar notificaciones"
              className="w-8 h-8 rounded-full text-gray-400 hover:bg-gray-100 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#F7F9FA]">
          {isLoading && notifications.length === 0 ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-[#6B7280]">
              <Loader2 className="w-6 h-6 animate-spin text-[#00A896]" />
              <span>Cargando notificaciones...</span>
            </div>
          ) : errorMessage ? (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-800 text-center">
              {errorMessage}
            </div>
          ) : notifications.length === 0 ? (
            <div className="bg-white border border-gray-100 rounded-xl p-6 text-center space-y-1.5">
              <Bell className="w-8 h-8 text-gray-300 mx-auto" />
              <p className="text-sm font-semibold text-[#1A1A1A]">
                No tienes notificaciones
              </p>
              <p className="text-xs text-[#6B7280]">
                Aquí verás avisos sobre tus reservas, pagos y verificaciones.
              </p>
            </div>
          ) : (
            notifications.map((item) => (
              <div
                key={item.id}
                onClick={() => {
                  if (!item.isRead) {
                    void onMarkAsRead(item.id);
                  }
                }}
                className={`rounded-xl p-3.5 border transition-colors ${
                  item.isRead
                    ? 'bg-white border-gray-100 opacity-80'
                    : 'bg-white border-[#00A896]/35 shadow-xs cursor-pointer hover:bg-[#F0FDFB]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {!item.isRead && (
                      <span className="w-2 h-2 rounded-full bg-[#00A896] shrink-0" />
                    )}
                    <p className="text-xs font-bold text-[#1A1A1A] truncate">
                      {item.title}
                    </p>
                  </div>
                  <span className="text-[10px] text-[#6B7280] shrink-0 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {formatNotificationTime(item.createdAt)}
                  </span>
                </div>
                <p className="text-xs text-[#4B5563] mt-1 leading-relaxed">
                  {item.message}
                </p>
                {!item.isRead && (
                  <div className="mt-2 flex justify-end">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#00A896]">
                      <CheckCheck className="w-3.5 h-3.5" />
                      Marcar como leída
                    </span>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export default NotificationsModal;

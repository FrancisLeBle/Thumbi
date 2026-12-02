/**
 * Diccionario centralizado de códigos de error de la API y sus mensajes descriptivos en español.
 */
export const ERROR_MESSAGES: Record<string, string> = {
  PRICE_EXCEEDS_CAP_PRICE: 'El precio por asiento supera el límite máximo permitido.',
  INVALID_SEATS_REQUESTED: 'La cantidad de asientos solicitados no es válida o excede la capacidad.',
  SEATS_EXCEED_CAPACITY: 'La cantidad de asientos solicitados supera los asientos disponibles.',
  ESCROW_NOT_FOUND: 'No se encontró la transacción de custodia/pago para este viaje.',
  ESCROW_ALREADY_SETTLED: 'El pago en custodia ya fue liquidado y no admite nuevas disputas.',
  BOOKING_NOT_FOUND: 'La reserva indicada no existe o fue cancelada.',
  BOOKING_NOT_CONFIRMED: 'La reserva debe estar confirmada para acceder a esta opción.',
  INVALID_BOOKING_STATUS: 'El estado actual de la reserva no permite esta acción.',
  DISPUTE_ALREADY_EXISTS: 'Ya existe una disputa abierta para esta reserva.',
  DISPUTE_NOT_FOUND: 'No se encontró la disputa solicitada.',
  DISPUTE_SELF_NOT_ALLOWED: 'No puedes abrir una disputa contra ti mismo.',
  DISPUTE_ALREADY_RESOLVED: 'Esta disputa ya fue resuelta.',
  INVALID_DISPUTE_DATA: 'Completa el motivo y una descripción válida para abrir la disputa.',
  INVALID_DISPUTE_REASON: 'El motivo de disputa seleccionado no es válido.',
  DUPLICATE_REVIEW: 'Ya enviaste una calificación para este viaje.',
  SELF_REVIEW_NOT_ALLOWED: 'No puedes calificarte a ti mismo.',
  INVALID_RATING: 'La calificación debe ser entre 1 y 5 estrellas.',
  TRIP_NOT_COMPLETED_FOR_REVIEW: 'Solo puedes calificar reservas confirmadas o viajes completados.',
  NOTIFICATION_NOT_FOUND: 'No se encontró la notificación solicitada.',
  INVALID_PHONE_VISIBILITY: 'La opción de privacidad del teléfono no es válida.',
  UNAUTHORIZED: 'Tu sesión ha expirado. Por favor, vuelve a iniciar sesión.',
  INVALID_CREDENTIALS: 'El correo electrónico o la contraseña son incorrectos.',
  USER_ALREADY_EXISTS: 'Ya existe una cuenta registrada con este correo electrónico.',
  WEAK_PASSWORD: 'La contraseña debe tener al menos 8 caracteres.',
  SAME_PASSWORD: 'La nueva contraseña debe ser diferente a la actual.',
  INVALID_CURRENT_PASSWORD: 'La contraseña actual ingresada es incorrecta.',
  INVALID_ACTION_TOKEN: 'El enlace o código no es válido.',
  ACTION_TOKEN_EXPIRED: 'El enlace ha expirado. Solicita uno nuevo.',
  TOKEN_ALREADY_USED: 'Este enlace ya fue utilizado.',
  EMAIL_NOT_VERIFIED: 'Debes verificar tu correo electrónico para continuar.',
  UNVERIFIED_EMAIL: 'El proveedor no verificó tu correo electrónico.',
  KYC_ALREADY_APPROVED: 'Tu identidad ya fue verificada y aprobada previamente.',
  PENDING_MANUAL_REVIEW: 'Tu verificación de identidad ya está en revisión manual.',
  INVALID_DOCUMENT: 'El documento cargado no es válido o supera el tamaño permitido (máx. 5 MB).',
  INVALID_KYC_PAYLOAD: 'Completa tipo de documento, número, frente, dorso y selfie para enviar.',
  INVALID_KYC_ID: 'El identificador de verificación KYC no es válido.',
  INVALID_KYC_RESOLUTION_PAYLOAD: 'Los datos de resolución KYC son inválidos.',
  KYC_NOT_FOUND: 'No se encontró la solicitud de verificación de identidad.',
  INVALID_VEHICLE_DATA: 'Revisa los datos del vehículo (marca, modelo, año, color, asientos y patente).',
  INVALID_VEHICLE_PAYLOAD: 'Completa todos los datos del vehículo y adjunta licencia, cédula y seguro.',
  INVALID_VEHICLE_ID: 'El identificador del vehículo no es válido.',
  VEHICLE_NOT_FOUND: 'No se encontró el vehículo seleccionado.',
  VEHICLE_NOT_APPROVED: 'Solo podés activar un vehículo que haya sido aprobado.',
  VEHICLE_ALREADY_VERIFIED: 'Esta patente ya se encuentra registrada y verificada en la plataforma.',
  VEHICLE_ALREADY_EXISTS: 'Ya existe un trámite activo para esta patente.',
  DRIVER_KYC_REQUIRED: 'Debes completar y aprobar tu verificación de identidad (KYC) antes de continuar.',
  DRIVER_PHONE_REQUIRED: 'Se requiere un número de teléfono válido registrado para habilitar esta función.',
  DRIVER_NOT_ACTIVE: 'Necesitas un vehículo aprobado y activo para publicar un viaje.',
  FORBIDDEN: 'No tienes permisos suficientes para realizar esta acción.',
  ENDPOINT_DEPRECATED: 'Este flujo fue reemplazado por la carga documental para revisión manual.',
  INVALID_RESOLUTION_PAYLOAD: 'Los datos de resolución del vehículo son inválidos.',
  INTERNAL_SERVER_ERROR: 'Ocurrió un problema en nuestros servidores. Inténtalo de nuevo.',
};

/**
 * Obtiene el mensaje legible para un código de error de la API.
 * Si el código no está mapeado, retorna el fallback provisto o un mensaje estándar.
 */
export function getErrorMessage(
  code: string,
  fallback: string = 'Ha ocurrido un error inesperado. Por favor, inténtalo nuevamente.'
): string {
  if (!code) {
    return fallback;
  }
  return ERROR_MESSAGES[code] || fallback;
}

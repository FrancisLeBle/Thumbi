package domain

import (
	"strings"
	"time"

	"github.com/google/uuid"
)

// PhoneVisibility define quién puede visualizar el teléfono del usuario antes/después de confirmar una reserva.
type PhoneVisibility string

const (
	PhoneVisibilityBookingOnly PhoneVisibility = "BOOKING_ONLY"
	PhoneVisibilityPublic      PhoneVisibility = "PUBLIC"
	PhoneVisibilityHidden      PhoneVisibility = "HIDDEN"
)

// IsValid verifica que el modo de visibilidad telefónica pertenezca a los valores válidos del dominio.
func (p PhoneVisibility) IsValid() bool {
	return p == PhoneVisibilityBookingOnly ||
		p == PhoneVisibilityPublic ||
		p == PhoneVisibilityHidden
}

// String retorna la representación textual del modo de visibilidad telefónica.
func (p PhoneVisibility) String() string {
	return string(p)
}

// UserNotification representa una notificación in-app persistida para un usuario ($0 costo).
type UserNotification struct {
	ID        uuid.UUID         `json:"id"`
	UserID    uuid.UUID         `json:"user_id"`
	Type      string            `json:"type"`
	Title     string            `json:"title"`
	Message   string            `json:"message"`
	Metadata  map[string]string `json:"metadata,omitempty"`
	IsRead    bool              `json:"is_read"`
	ReadAt    *time.Time        `json:"read_at,omitempty"`
	CreatedAt time.Time         `json:"created_at"`
}

// NewUserNotification instancia una notificación in-app válida.
func NewUserNotification(userID uuid.UUID, notifType, title, message string, metadata map[string]string, now time.Time) (*UserNotification, error) {
	if userID == uuid.Nil || strings.TrimSpace(title) == "" || strings.TrimSpace(message) == "" {
		return nil, ErrInvalidInput
	}
	cleanType := strings.TrimSpace(notifType)
	if cleanType == "" {
		cleanType = "GENERAL"
	}
	if metadata == nil {
		metadata = map[string]string{}
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return &UserNotification{
		ID:        NewUUIDv7(),
		UserID:    userID,
		Type:      cleanType,
		Title:     strings.TrimSpace(title),
		Message:   strings.TrimSpace(message),
		Metadata:  metadata,
		IsRead:    false,
		CreatedAt: now.UTC(),
	}, nil
}

// NotificationPreferences almacena los canales y categorías de notificación preferidos por el usuario.
type NotificationPreferences struct {
	UserID        uuid.UUID `json:"user_id"`
	PushEnabled   bool      `json:"push_enabled"`
	EmailEnabled  bool      `json:"email_enabled"`
	TripUpdates   bool      `json:"trip_updates"`
	PaymentAlerts bool      `json:"payment_alerts"`
	PromoOffers   bool      `json:"promo_offers"`
	UpdatedAt     time.Time `json:"updated_at"`
}

// DefaultNotificationPreferences retorna las preferencias iniciales seguras para un usuario sin fila previa.
func DefaultNotificationPreferences(userID uuid.UUID, now time.Time) *NotificationPreferences {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return &NotificationPreferences{
		UserID:        userID,
		PushEnabled:   true,
		EmailEnabled:  true,
		TripUpdates:   true,
		PaymentAlerts: true,
		PromoOffers:   false,
		UpdatedAt:     now.UTC(),
	}
}

// PrivacySettings almacena las preferencias de privacidad y seguridad biométrica del usuario.
type PrivacySettings struct {
	UserID           uuid.UUID       `json:"user_id"`
	PhoneVisibility  PhoneVisibility `json:"phone_visibility"`
	BiometricEnabled bool            `json:"biometric_enabled"`
	UpdatedAt        time.Time       `json:"updated_at"`
}

// DefaultPrivacySettings retorna los ajustes iniciales seguros de privacidad (teléfono solo tras reserva confirmada).
func DefaultPrivacySettings(userID uuid.UUID, now time.Time) *PrivacySettings {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return &PrivacySettings{
		UserID:           userID,
		PhoneVisibility:  PhoneVisibilityBookingOnly,
		BiometricEnabled: false,
		UpdatedAt:        now.UTC(),
	}
}

package http

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/adapters/handlers/http/middleware"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

// NotificationSettingsService define el contrato mínimo para notificaciones in-app, preferencias y privacidad.
type NotificationSettingsService interface {
	ListNotifications(ctx context.Context, userID uuid.UUID, limit, offset int) (*ports.NotificationsListDTO, error)
	MarkNotificationRead(ctx context.Context, notificationID, userID uuid.UUID) (*ports.UserNotificationDTO, error)
	GetNotificationPreferences(ctx context.Context, userID uuid.UUID) (*ports.NotificationPreferencesDTO, error)
	UpdateNotificationPreferences(ctx context.Context, input ports.UpdateNotificationPreferencesInput) (*ports.NotificationPreferencesDTO, error)
	GetPrivacySettings(ctx context.Context, userID uuid.UUID) (*ports.PrivacySettingsDTO, error)
	UpdatePrivacySettings(ctx context.Context, input ports.UpdatePrivacySettingsInput) (*ports.PrivacySettingsDTO, error)
}

// UserSettingsHandler gestiona las rutas de notificaciones in-app y preferencias del usuario autenticado.
type UserSettingsHandler struct {
	service NotificationSettingsService
}

// NewUserSettingsHandler instancia el handler HTTP para notificaciones, preferencias y privacidad.
func NewUserSettingsHandler(service NotificationSettingsService) *UserSettingsHandler {
	return &UserSettingsHandler{service: service}
}

type UserNotificationResponse struct {
	ID        uuid.UUID         `json:"id"`
	UserID    uuid.UUID         `json:"user_id"`
	Type      string            `json:"type"`
	Title     string            `json:"title"`
	Message   string            `json:"message"`
	Metadata  map[string]string `json:"metadata,omitempty"`
	IsRead    bool              `json:"is_read"`
	ReadAt    *string           `json:"read_at,omitempty"`
	CreatedAt string            `json:"created_at"`
}

type NotificationsListResponse struct {
	Notifications []*UserNotificationResponse `json:"notifications"`
	UnreadCount   int                         `json:"unread_count"`
}

type NotificationPreferencesResponse struct {
	UserID        uuid.UUID `json:"user_id"`
	PushEnabled   bool      `json:"push_enabled"`
	EmailEnabled  bool      `json:"email_enabled"`
	TripUpdates   bool      `json:"trip_updates"`
	PaymentAlerts bool      `json:"payment_alerts"`
	PromoOffers   bool      `json:"promo_offers"`
	UpdatedAt     string    `json:"updated_at"`
}

type UpdateNotificationPreferencesRequest struct {
	PushEnabled   bool `json:"push_enabled"`
	EmailEnabled  bool `json:"email_enabled"`
	TripUpdates   bool `json:"trip_updates"`
	PaymentAlerts bool `json:"payment_alerts"`
	PromoOffers   bool `json:"promo_offers"`
}

type PrivacySettingsResponse struct {
	UserID           uuid.UUID              `json:"user_id"`
	PhoneVisibility  domain.PhoneVisibility `json:"phone_visibility"`
	BiometricEnabled bool                   `json:"biometric_enabled"`
	UpdatedAt        string                 `json:"updated_at"`
}

type UpdatePrivacySettingsRequest struct {
	PhoneVisibility  domain.PhoneVisibility `json:"phone_visibility" binding:"required"`
	BiometricEnabled bool                   `json:"biometric_enabled"`
}

func toUserNotificationResponse(dto *ports.UserNotificationDTO) *UserNotificationResponse {
	if dto == nil {
		return nil
	}
	return &UserNotificationResponse{
		ID:        dto.ID,
		UserID:    dto.UserID,
		Type:      dto.Type,
		Title:     dto.Title,
		Message:   dto.Message,
		Metadata:  dto.Metadata,
		IsRead:    dto.IsRead,
		ReadAt:    dto.ReadAt,
		CreatedAt: dto.CreatedAt,
	}
}

func toNotificationPreferencesResponse(dto *ports.NotificationPreferencesDTO) *NotificationPreferencesResponse {
	if dto == nil {
		return nil
	}
	return &NotificationPreferencesResponse{
		UserID:        dto.UserID,
		PushEnabled:   dto.PushEnabled,
		EmailEnabled:  dto.EmailEnabled,
		TripUpdates:   dto.TripUpdates,
		PaymentAlerts: dto.PaymentAlerts,
		PromoOffers:   dto.PromoOffers,
		UpdatedAt:     dto.UpdatedAt,
	}
}

func toPrivacySettingsResponse(dto *ports.PrivacySettingsDTO) *PrivacySettingsResponse {
	if dto == nil {
		return nil
	}
	return &PrivacySettingsResponse{
		UserID:           dto.UserID,
		PhoneVisibility:  dto.PhoneVisibility,
		BiometricEnabled: dto.BiometricEnabled,
		UpdatedAt:        dto.UpdatedAt,
	}
}

// ListNotifications retorna las notificaciones in-app del usuario autenticado.
// GET /v1/notifications
func (h *UserSettingsHandler) ListNotifications(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}
	if h.service == nil {
		RespondInternalError(c, "servicio de notificaciones no disponible")
		return
	}

	limit := 20
	offset := 0
	if l := c.Query("limit"); l != "" {
		if val, err := strconv.Atoi(l); err == nil && val > 0 && val <= 100 {
			limit = val
		}
	}
	if o := c.Query("offset"); o != "" {
		if val, err := strconv.Atoi(o); err == nil && val >= 0 {
			offset = val
		}
	}

	res, err := h.service.ListNotifications(c.Request.Context(), userID, limit, offset)
	if err != nil {
		respondError(c, err)
		return
	}

	items := make([]*UserNotificationResponse, 0, len(res.Notifications))
	for _, n := range res.Notifications {
		items = append(items, toUserNotificationResponse(n))
	}

	c.JSON(http.StatusOK, NotificationsListResponse{
		Notifications: items,
		UnreadCount:   res.UnreadCount,
	})
}

// MarkNotificationRead marca como leída una notificación del usuario autenticado.
// POST /v1/notifications/:id/read
func (h *UserSettingsHandler) MarkNotificationRead(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}
	if h.service == nil {
		RespondInternalError(c, "servicio de notificaciones no disponible")
		return
	}

	notifID, err := domain.ParseUUID(strings.TrimSpace(c.Param("id")))
	if err != nil {
		RespondBadRequest(c, "ID de notificación con formato UUID inválido", "INVALID_NOTIFICATION_ID")
		return
	}

	updated, err := h.service.MarkNotificationRead(c.Request.Context(), notifID, userID)
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, toUserNotificationResponse(updated))
}

// GetNotificationPreferences retorna las preferencias de notificación del usuario autenticado.
// GET /v1/users/me/notification-preferences
func (h *UserSettingsHandler) GetNotificationPreferences(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}
	if h.service == nil {
		RespondInternalError(c, "servicio de preferencias no disponible")
		return
	}

	prefs, err := h.service.GetNotificationPreferences(c.Request.Context(), userID)
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, toNotificationPreferencesResponse(prefs))
}

// UpdateNotificationPreferences actualiza las preferencias de notificación del usuario autenticado.
// PUT /v1/users/me/notification-preferences
func (h *UserSettingsHandler) UpdateNotificationPreferences(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}
	if h.service == nil {
		RespondInternalError(c, "servicio de preferencias no disponible")
		return
	}

	var req UpdateNotificationPreferencesRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "cuerpo de solicitud inválido", "INVALID_REQUEST_BODY")
		return
	}

	prefs, err := h.service.UpdateNotificationPreferences(c.Request.Context(), ports.UpdateNotificationPreferencesInput{
		UserID:        userID,
		PushEnabled:   req.PushEnabled,
		EmailEnabled:  req.EmailEnabled,
		TripUpdates:   req.TripUpdates,
		PaymentAlerts: req.PaymentAlerts,
		PromoOffers:   req.PromoOffers,
	})
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, toNotificationPreferencesResponse(prefs))
}

// GetPrivacySettings retorna la configuración de privacidad del usuario autenticado.
// GET /v1/users/me/privacy-settings
func (h *UserSettingsHandler) GetPrivacySettings(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}
	if h.service == nil {
		RespondInternalError(c, "servicio de privacidad no disponible")
		return
	}

	settings, err := h.service.GetPrivacySettings(c.Request.Context(), userID)
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, toPrivacySettingsResponse(settings))
}

// UpdatePrivacySettings actualiza la configuración de privacidad y biometría del usuario autenticado.
// PUT /v1/users/me/privacy-settings
func (h *UserSettingsHandler) UpdatePrivacySettings(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}
	if h.service == nil {
		RespondInternalError(c, "servicio de privacidad no disponible")
		return
	}

	var req UpdatePrivacySettingsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "cuerpo de solicitud inválido", "INVALID_REQUEST_BODY")
		return
	}
	if !req.PhoneVisibility.IsValid() {
		RespondBadRequest(c, "visibilidad telefónica inválida", "INVALID_PHONE_VISIBILITY")
		return
	}

	settings, err := h.service.UpdatePrivacySettings(c.Request.Context(), ports.UpdatePrivacySettingsInput{
		UserID:           userID,
		PhoneVisibility:  req.PhoneVisibility,
		BiometricEnabled: req.BiometricEnabled,
	})
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, toPrivacySettingsResponse(settings))
}

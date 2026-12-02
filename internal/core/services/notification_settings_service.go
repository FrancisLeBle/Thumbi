package services

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

// NotificationSettingsService gestiona notificaciones in-app ($0 costo), preferencias de notificación y privacidad del usuario.
type NotificationSettingsService struct {
	notifRepo    ports.NotificationRepository
	settingsRepo ports.UserSettingsRepository
	userRepo     ports.UserRepository
	clock        func() time.Time
}

// NewNotificationSettingsService crea una nueva instancia del servicio de notificaciones y preferencias.
func NewNotificationSettingsService(
	notifRepo ports.NotificationRepository,
	settingsRepo ports.UserSettingsRepository,
	userRepo ports.UserRepository,
) *NotificationSettingsService {
	return &NotificationSettingsService{
		notifRepo:    notifRepo,
		settingsRepo: settingsRepo,
		userRepo:     userRepo,
		clock:        time.Now,
	}
}

// CreateNotification crea y persiste una notificación in-app para un usuario.
func (s *NotificationSettingsService) CreateNotification(ctx context.Context, userID uuid.UUID, notifType, title, message string, metadata map[string]string) (*ports.UserNotificationDTO, error) {
	if s.notifRepo == nil {
		return nil, domain.ErrInternal
	}
	notif, err := domain.NewUserNotification(userID, notifType, title, message, metadata, s.clock().UTC())
	if err != nil {
		return nil, err
	}
	if err := s.notifRepo.Create(ctx, notif); err != nil {
		return nil, err
	}
	return toNotificationDTO(notif), nil
}

// ListNotifications lista las notificaciones del usuario autenticado y el total de no leídas.
func (s *NotificationSettingsService) ListNotifications(ctx context.Context, userID uuid.UUID, limit, offset int) (*ports.NotificationsListDTO, error) {
	if userID == uuid.Nil {
		return nil, domain.ErrUnauthorized
	}
	if s.notifRepo == nil {
		return &ports.NotificationsListDTO{Notifications: []*ports.UserNotificationDTO{}, UnreadCount: 0}, nil
	}
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}

	items, unread, err := s.notifRepo.ListByUserID(ctx, userID, limit, offset)
	if err != nil {
		return nil, err
	}

	dtos := make([]*ports.UserNotificationDTO, 0, len(items))
	for _, item := range items {
		dtos = append(dtos, toNotificationDTO(item))
	}

	return &ports.NotificationsListDTO{
		Notifications: dtos,
		UnreadCount:   unread,
	}, nil
}

// MarkNotificationRead marca como leída una notificación perteneciente al usuario autenticado.
func (s *NotificationSettingsService) MarkNotificationRead(ctx context.Context, notificationID, userID uuid.UUID) (*ports.UserNotificationDTO, error) {
	if userID == uuid.Nil {
		return nil, domain.ErrUnauthorized
	}
	if notificationID == uuid.Nil {
		return nil, domain.ErrNotificationNotFound
	}
	if s.notifRepo == nil {
		return nil, domain.ErrNotificationNotFound
	}

	updated, err := s.notifRepo.MarkAsRead(ctx, notificationID, userID, s.clock().UTC())
	if err != nil {
		return nil, err
	}
	return toNotificationDTO(updated), nil
}

// GetNotificationPreferences retorna las preferencias actuales o valores por defecto seguros.
func (s *NotificationSettingsService) GetNotificationPreferences(ctx context.Context, userID uuid.UUID) (*ports.NotificationPreferencesDTO, error) {
	if userID == uuid.Nil {
		return nil, domain.ErrUnauthorized
	}
	if s.settingsRepo == nil {
		return toNotificationPreferencesDTO(domain.DefaultNotificationPreferences(userID, s.clock().UTC())), nil
	}
	prefs, err := s.settingsRepo.GetNotificationPreferences(ctx, userID)
	if err != nil {
		return nil, err
	}
	return toNotificationPreferencesDTO(prefs), nil
}

// UpdateNotificationPreferences persiste las preferencias de canales y alertas del usuario.
func (s *NotificationSettingsService) UpdateNotificationPreferences(ctx context.Context, input ports.UpdateNotificationPreferencesInput) (*ports.NotificationPreferencesDTO, error) {
	if input.UserID == uuid.Nil {
		return nil, domain.ErrUnauthorized
	}
	prefs := &domain.NotificationPreferences{
		UserID:        input.UserID,
		PushEnabled:   input.PushEnabled,
		EmailEnabled:  input.EmailEnabled,
		TripUpdates:   input.TripUpdates,
		PaymentAlerts: input.PaymentAlerts,
		PromoOffers:   input.PromoOffers,
		UpdatedAt:     s.clock().UTC(),
	}
	if s.settingsRepo != nil {
		if err := s.settingsRepo.UpsertNotificationPreferences(ctx, prefs); err != nil {
			return nil, err
		}
	}
	return toNotificationPreferencesDTO(prefs), nil
}

// GetPrivacySettings retorna la configuración de privacidad y biometría del usuario.
func (s *NotificationSettingsService) GetPrivacySettings(ctx context.Context, userID uuid.UUID) (*ports.PrivacySettingsDTO, error) {
	if userID == uuid.Nil {
		return nil, domain.ErrUnauthorized
	}
	if s.settingsRepo == nil {
		return toPrivacySettingsDTO(domain.DefaultPrivacySettings(userID, s.clock().UTC())), nil
	}
	settings, err := s.settingsRepo.GetPrivacySettings(ctx, userID)
	if err != nil {
		return nil, err
	}
	return toPrivacySettingsDTO(settings), nil
}

// UpdatePrivacySettings valida y persiste las preferencias de visibilidad de teléfono y seguridad biométrica.
func (s *NotificationSettingsService) UpdatePrivacySettings(ctx context.Context, input ports.UpdatePrivacySettingsInput) (*ports.PrivacySettingsDTO, error) {
	if input.UserID == uuid.Nil {
		return nil, domain.ErrUnauthorized
	}
	if !input.PhoneVisibility.IsValid() {
		return nil, domain.ErrInvalidInput
	}

	settings := &domain.PrivacySettings{
		UserID:           input.UserID,
		PhoneVisibility:  input.PhoneVisibility,
		BiometricEnabled: input.BiometricEnabled,
		UpdatedAt:        s.clock().UTC(),
	}
	if s.settingsRepo != nil {
		if err := s.settingsRepo.UpsertPrivacySettings(ctx, settings); err != nil {
			return nil, err
		}
	}
	return toPrivacySettingsDTO(settings), nil
}

func toNotificationDTO(n *domain.UserNotification) *ports.UserNotificationDTO {
	if n == nil {
		return nil
	}
	var readAt *string
	if n.ReadAt != nil {
		s := n.ReadAt.UTC().Format(time.RFC3339)
		readAt = &s
	}
	meta := n.Metadata
	if meta == nil {
		meta = map[string]string{}
	}
	return &ports.UserNotificationDTO{
		ID:        n.ID,
		UserID:    n.UserID,
		Type:      n.Type,
		Title:     n.Title,
		Message:   n.Message,
		Metadata:  meta,
		IsRead:    n.IsRead,
		ReadAt:    readAt,
		CreatedAt: n.CreatedAt.UTC().Format(time.RFC3339),
	}
}

func toNotificationPreferencesDTO(p *domain.NotificationPreferences) *ports.NotificationPreferencesDTO {
	if p == nil {
		return nil
	}
	return &ports.NotificationPreferencesDTO{
		UserID:        p.UserID,
		PushEnabled:   p.PushEnabled,
		EmailEnabled:  p.EmailEnabled,
		TripUpdates:   p.TripUpdates,
		PaymentAlerts: p.PaymentAlerts,
		PromoOffers:   p.PromoOffers,
		UpdatedAt:     p.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

func toPrivacySettingsDTO(s *domain.PrivacySettings) *ports.PrivacySettingsDTO {
	if s == nil {
		return nil
	}
	return &ports.PrivacySettingsDTO{
		UserID:           s.UserID,
		PhoneVisibility:  s.PhoneVisibility,
		BiometricEnabled: s.BiometricEnabled,
		UpdatedAt:        s.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

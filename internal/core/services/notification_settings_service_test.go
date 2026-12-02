package services_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
	"github.com/thumbi/backend/internal/core/services"
)

type MockNotificationRepository struct {
	mock.Mock
}

func (m *MockNotificationRepository) Create(ctx context.Context, notif *domain.UserNotification) error {
	args := m.Called(ctx, notif)
	return args.Error(0)
}

func (m *MockNotificationRepository) ListByUserID(ctx context.Context, userID uuid.UUID, limit, offset int) ([]*domain.UserNotification, int, error) {
	args := m.Called(ctx, userID, limit, offset)
	if args.Get(0) == nil {
		return nil, args.Int(1), args.Error(2)
	}
	return args.Get(0).([]*domain.UserNotification), args.Int(1), args.Error(2)
}

func (m *MockNotificationRepository) MarkAsRead(ctx context.Context, notificationID, userID uuid.UUID, readAt time.Time) (*domain.UserNotification, error) {
	args := m.Called(ctx, notificationID, userID, readAt)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*domain.UserNotification), args.Error(1)
}

type MockUserSettingsRepository struct {
	mock.Mock
}

func (m *MockUserSettingsRepository) GetNotificationPreferences(ctx context.Context, userID uuid.UUID) (*domain.NotificationPreferences, error) {
	args := m.Called(ctx, userID)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*domain.NotificationPreferences), args.Error(1)
}

func (m *MockUserSettingsRepository) UpsertNotificationPreferences(ctx context.Context, prefs *domain.NotificationPreferences) error {
	args := m.Called(ctx, prefs)
	return args.Error(0)
}

func (m *MockUserSettingsRepository) GetPrivacySettings(ctx context.Context, userID uuid.UUID) (*domain.PrivacySettings, error) {
	args := m.Called(ctx, userID)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*domain.PrivacySettings), args.Error(1)
}

func (m *MockUserSettingsRepository) UpsertPrivacySettings(ctx context.Context, settings *domain.PrivacySettings) error {
	args := m.Called(ctx, settings)
	return args.Error(0)
}

func TestNotificationSettingsService(t *testing.T) {
	ctx := context.Background()
	userID := uuid.MustParse("01960000-0000-7000-8000-000000000311")
	notifID := uuid.MustParse("01960000-0000-7000-8000-000000000312")

	t.Run("lista notificaciones con conteo de no leídas y marca como leída", func(t *testing.T) {
		notifRepo := new(MockNotificationRepository)
		settingsRepo := new(MockUserSettingsRepository)
		userRepo := new(MockUserRepository)

		now := time.Now().UTC()
		notifRepo.On("ListByUserID", ctx, userID, 20, 0).Return([]*domain.UserNotification{
			{
				ID:        notifID,
				UserID:    userID,
				Type:      "BOOKING_CONFIRMED",
				Title:     "Reserva confirmada",
				Message:   "Tu asiento está reservado",
				IsRead:    false,
				CreatedAt: now,
			},
		}, 1, nil)

		notifRepo.On("MarkAsRead", ctx, notifID, userID, mock.AnythingOfType("time.Time")).Return(&domain.UserNotification{
			ID:        notifID,
			UserID:    userID,
			Type:      "BOOKING_CONFIRMED",
			Title:     "Reserva confirmada",
			Message:   "Tu asiento está reservado",
			IsRead:    true,
			ReadAt:    &now,
			CreatedAt: now,
		}, nil)

		svc := services.NewNotificationSettingsService(notifRepo, settingsRepo, userRepo)
		listRes, err := svc.ListNotifications(ctx, userID, 0, -1)
		require.NoError(t, err)
		assert.Equal(t, 1, listRes.UnreadCount)
		require.Len(t, listRes.Notifications, 1)
		assert.False(t, listRes.Notifications[0].IsRead)

		marked, err := svc.MarkNotificationRead(ctx, notifID, userID)
		require.NoError(t, err)
		assert.True(t, marked.IsRead)
		notifRepo.AssertExpectations(t)
	})

	t.Run("persiste preferencias de notificación y privacidad validando PhoneVisibility", func(t *testing.T) {
		notifRepo := new(MockNotificationRepository)
		settingsRepo := new(MockUserSettingsRepository)
		userRepo := new(MockUserRepository)

		settingsRepo.On("UpsertNotificationPreferences", ctx, mock.MatchedBy(func(p *domain.NotificationPreferences) bool {
			return p.UserID == userID && !p.PromoOffers && p.PushEnabled
		})).Return(nil)

		settingsRepo.On("UpsertPrivacySettings", ctx, mock.MatchedBy(func(s *domain.PrivacySettings) bool {
			return s.UserID == userID && s.PhoneVisibility == domain.PhoneVisibilityHidden && s.BiometricEnabled
		})).Return(nil)

		svc := services.NewNotificationSettingsService(notifRepo, settingsRepo, userRepo)

		prefs, err := svc.UpdateNotificationPreferences(ctx, ports.UpdateNotificationPreferencesInput{
			UserID:        userID,
			PushEnabled:   true,
			EmailEnabled:  true,
			TripUpdates:   true,
			PaymentAlerts: true,
			PromoOffers:   false,
		})
		require.NoError(t, err)
		assert.True(t, prefs.PushEnabled)
		assert.False(t, prefs.PromoOffers)

		invalidPrivacy, err := svc.UpdatePrivacySettings(ctx, ports.UpdatePrivacySettingsInput{
			UserID:           userID,
			PhoneVisibility:  domain.PhoneVisibility("INVALID_MODE"),
			BiometricEnabled: false,
		})
		assert.ErrorIs(t, err, domain.ErrInvalidInput)
		assert.Nil(t, invalidPrivacy)

		privacy, err := svc.UpdatePrivacySettings(ctx, ports.UpdatePrivacySettingsInput{
			UserID:           userID,
			PhoneVisibility:  domain.PhoneVisibilityHidden,
			BiometricEnabled: true,
		})
		require.NoError(t, err)
		assert.Equal(t, domain.PhoneVisibilityHidden, privacy.PhoneVisibility)
		assert.True(t, privacy.BiometricEnabled)
		settingsRepo.AssertExpectations(t)
	})
}

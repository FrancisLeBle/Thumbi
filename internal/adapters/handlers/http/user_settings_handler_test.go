package http_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
	adapterHttp "github.com/thumbi/backend/internal/adapters/handlers/http"
	"github.com/thumbi/backend/internal/adapters/handlers/http/middleware"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

type MockNotificationSettingsServiceForHandlers struct {
	mock.Mock
}

func (m *MockNotificationSettingsServiceForHandlers) ListNotifications(ctx context.Context, userID uuid.UUID, limit, offset int) (*ports.NotificationsListDTO, error) {
	args := m.Called(ctx, userID, limit, offset)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*ports.NotificationsListDTO), args.Error(1)
}

func (m *MockNotificationSettingsServiceForHandlers) MarkNotificationRead(ctx context.Context, notificationID, userID uuid.UUID) (*ports.UserNotificationDTO, error) {
	args := m.Called(ctx, notificationID, userID)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*ports.UserNotificationDTO), args.Error(1)
}

func (m *MockNotificationSettingsServiceForHandlers) GetNotificationPreferences(ctx context.Context, userID uuid.UUID) (*ports.NotificationPreferencesDTO, error) {
	args := m.Called(ctx, userID)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*ports.NotificationPreferencesDTO), args.Error(1)
}

func (m *MockNotificationSettingsServiceForHandlers) UpdateNotificationPreferences(ctx context.Context, input ports.UpdateNotificationPreferencesInput) (*ports.NotificationPreferencesDTO, error) {
	args := m.Called(ctx, input)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*ports.NotificationPreferencesDTO), args.Error(1)
}

func (m *MockNotificationSettingsServiceForHandlers) GetPrivacySettings(ctx context.Context, userID uuid.UUID) (*ports.PrivacySettingsDTO, error) {
	args := m.Called(ctx, userID)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*ports.PrivacySettingsDTO), args.Error(1)
}

func (m *MockNotificationSettingsServiceForHandlers) UpdatePrivacySettings(ctx context.Context, input ports.UpdatePrivacySettingsInput) (*ports.PrivacySettingsDTO, error) {
	args := m.Called(ctx, input)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*ports.PrivacySettingsDTO), args.Error(1)
}

func setupUserSettingsRouter(svc *MockNotificationSettingsServiceForHandlers, userID uuid.UUID) *gin.Engine {
	gin.SetMode(gin.TestMode)
	cfg := baseTestRouterConfig()
	cfg.UserSettingsHandler = adapterHttp.NewUserSettingsHandler(svc)
	cfg.AuthMiddleware = func(c *gin.Context) {
		if userID == uuid.Nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"code": "UNAUTHORIZED"})
			return
		}
		c.Set(middleware.UserIDKey, userID)
		c.Set(middleware.CtxUserIDKey, userID)
		c.Set(middleware.UserRoleKey, domain.RolePassenger)
		c.Set(middleware.CtxUserRoleKey, domain.RolePassenger)
		c.Next()
	}
	return mustSetupTestRouter(cfg)
}

func TestUserSettingsHandler(t *testing.T) {
	userID := uuid.MustParse("01960000-0000-7000-8000-000000000411")
	notifID := uuid.MustParse("01960000-0000-7000-8000-000000000412")

	t.Run("GET /v1/notifications y POST /v1/notifications/:id/read", func(t *testing.T) {
		svc := new(MockNotificationSettingsServiceForHandlers)
		router := setupUserSettingsRouter(svc, userID)

		svc.On("ListNotifications", mock.Anything, userID, 20, 0).Return(&ports.NotificationsListDTO{
			Notifications: []*ports.UserNotificationDTO{
				{ID: notifID, UserID: userID, Type: "PAYMENT_RECEIVED", Title: "Pago confirmado", Message: "Acreditado", IsRead: false, CreatedAt: "2026-10-01T10:00:00Z"},
			},
			UnreadCount: 1,
		}, nil)

		w := httptest.NewRecorder()
		req, _ := http.NewRequest(http.MethodGet, "/v1/notifications", nil)
		router.ServeHTTP(w, req)
		assert.Equal(t, http.StatusOK, w.Code)

		var listResp adapterHttp.NotificationsListResponse
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &listResp))
		assert.Equal(t, 1, listResp.UnreadCount)
		require.Len(t, listResp.Notifications, 1)

		svc.On("MarkNotificationRead", mock.Anything, notifID, userID).Return(&ports.UserNotificationDTO{
			ID:        notifID,
			UserID:    userID,
			Type:      "PAYMENT_RECEIVED",
			Title:     "Pago confirmado",
			Message:   "Acreditado",
			IsRead:    true,
			CreatedAt: "2026-10-01T10:00:00Z",
		}, nil)

		w2 := httptest.NewRecorder()
		req2, _ := http.NewRequest(http.MethodPost, "/v1/notifications/"+notifID.String()+"/read", nil)
		router.ServeHTTP(w2, req2)
		assert.Equal(t, http.StatusOK, w2.Code)
		svc.AssertExpectations(t)
	})

	t.Run("PUT /v1/users/me/notification-preferences y PUT /v1/users/me/privacy-settings", func(t *testing.T) {
		svc := new(MockNotificationSettingsServiceForHandlers)
		router := setupUserSettingsRouter(svc, userID)

		svc.On("UpdateNotificationPreferences", mock.Anything, ports.UpdateNotificationPreferencesInput{
			UserID:        userID,
			PushEnabled:   true,
			EmailEnabled:  false,
			TripUpdates:   true,
			PaymentAlerts: true,
			PromoOffers:   false,
		}).Return(&ports.NotificationPreferencesDTO{
			UserID:        userID,
			PushEnabled:   true,
			EmailEnabled:  false,
			TripUpdates:   true,
			PaymentAlerts: true,
			PromoOffers:   false,
			UpdatedAt:     "2026-10-01T10:00:00Z",
		}, nil)

		bodyPrefs, _ := json.Marshal(map[string]any{
			"push_enabled":   true,
			"email_enabled":  false,
			"trip_updates":   true,
			"payment_alerts": true,
			"promo_offers":   false,
		})
		w := httptest.NewRecorder()
		req, _ := http.NewRequest(http.MethodPut, "/v1/users/me/notification-preferences", bytes.NewBuffer(bodyPrefs))
		req.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(w, req)
		assert.Equal(t, http.StatusOK, w.Code)

		svc.On("UpdatePrivacySettings", mock.Anything, ports.UpdatePrivacySettingsInput{
			UserID:           userID,
			PhoneVisibility:  domain.PhoneVisibilityBookingOnly,
			BiometricEnabled: true,
		}).Return(&ports.PrivacySettingsDTO{
			UserID:           userID,
			PhoneVisibility:  domain.PhoneVisibilityBookingOnly,
			BiometricEnabled: true,
			UpdatedAt:        "2026-10-01T10:00:00Z",
		}, nil)

		bodyPrivacy, _ := json.Marshal(map[string]any{
			"phone_visibility":  "BOOKING_ONLY",
			"biometric_enabled": true,
		})
		w2 := httptest.NewRecorder()
		req2, _ := http.NewRequest(http.MethodPut, "/v1/users/me/privacy-settings", bytes.NewBuffer(bodyPrivacy))
		req2.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(w2, req2)
		assert.Equal(t, http.StatusOK, w2.Code)
		svc.AssertExpectations(t)
	})
}

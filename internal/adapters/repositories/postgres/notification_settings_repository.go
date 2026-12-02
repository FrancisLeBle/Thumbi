package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

type notificationRepository struct {
	db DBExecutor
}

// NewNotificationRepository crea un repositorio PostgreSQL para notificaciones in-app ($0 costo).
func NewNotificationRepository(db DBExecutor) ports.NotificationRepository {
	return &notificationRepository{db: db}
}

func (r *notificationRepository) Create(ctx context.Context, notif *domain.UserNotification) error {
	if notif == nil || notif.UserID == uuid.Nil {
		return domain.ErrInvalidInput
	}
	meta := notif.Metadata
	if meta == nil {
		meta = map[string]string{}
	}
	metaJSON, err := json.Marshal(meta)
	if err != nil {
		return fmt.Errorf("error serializando metadata de notificación: %w", err)
	}

	query := `
		INSERT INTO user_notifications (
			id, user_id, type, title, message, metadata, is_read, read_at, created_at
		) VALUES (
			$1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9
		)
	`

	exec := executor(ctx, r.db)
	_, err = exec.Exec(
		ctx,
		query,
		notif.ID,
		notif.UserID,
		notif.Type,
		notif.Title,
		notif.Message,
		string(metaJSON),
		notif.IsRead,
		notif.ReadAt,
		notif.CreatedAt,
	)
	if err != nil {
		return fmt.Errorf("error insertando notificación: %w", err)
	}
	return nil
}

func (r *notificationRepository) ListByUserID(ctx context.Context, userID uuid.UUID, limit, offset int) ([]*domain.UserNotification, int, error) {
	if userID == uuid.Nil {
		return []*domain.UserNotification{}, 0, nil
	}

	exec := executor(ctx, r.db)

	var unreadCount int
	if err := exec.QueryRow(
		ctx,
		`SELECT COUNT(*) FROM user_notifications WHERE user_id = $1 AND is_read = FALSE`,
		userID,
	).Scan(&unreadCount); err != nil {
		return nil, 0, fmt.Errorf("error contando notificaciones no leídas: %w", err)
	}

	query := `
		SELECT id, user_id, type, title, message, metadata, is_read, read_at, created_at
		FROM user_notifications
		WHERE user_id = $1
		ORDER BY created_at DESC
		LIMIT $2 OFFSET $3
	`

	rows, err := exec.Query(ctx, query, userID, limit, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("error listando notificaciones: %w", err)
	}
	defer rows.Close()

	out := make([]*domain.UserNotification, 0)
	for rows.Next() {
		var item domain.UserNotification
		var rawMeta []byte
		if err := rows.Scan(
			&item.ID,
			&item.UserID,
			&item.Type,
			&item.Title,
			&item.Message,
			&rawMeta,
			&item.IsRead,
			&item.ReadAt,
			&item.CreatedAt,
		); err != nil {
			return nil, 0, fmt.Errorf("error escaneando notificación: %w", err)
		}
		item.Metadata = map[string]string{}
		if len(rawMeta) > 0 {
			_ = json.Unmarshal(rawMeta, &item.Metadata)
		}
		out = append(out, &item)
	}

	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("error iterando notificaciones: %w", err)
	}

	return out, unreadCount, nil
}

func (r *notificationRepository) MarkAsRead(ctx context.Context, notificationID, userID uuid.UUID, readAt time.Time) (*domain.UserNotification, error) {
	if notificationID == uuid.Nil || userID == uuid.Nil {
		return nil, domain.ErrNotificationNotFound
	}
	if readAt.IsZero() {
		readAt = time.Now().UTC()
	}

	query := `
		UPDATE user_notifications
		SET is_read = TRUE,
		    read_at = COALESCE(read_at, $3)
		WHERE id = $1 AND user_id = $2
		RETURNING id, user_id, type, title, message, metadata, is_read, read_at, created_at
	`

	var item domain.UserNotification
	var rawMeta []byte
	exec := executor(ctx, r.db)
	err := exec.QueryRow(ctx, query, notificationID, userID, readAt.UTC()).Scan(
		&item.ID,
		&item.UserID,
		&item.Type,
		&item.Title,
		&item.Message,
		&rawMeta,
		&item.IsRead,
		&item.ReadAt,
		&item.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrNotificationNotFound
		}
		return nil, fmt.Errorf("error marcando notificación como leída: %w", err)
	}

	item.Metadata = map[string]string{}
	if len(rawMeta) > 0 {
		_ = json.Unmarshal(rawMeta, &item.Metadata)
	}
	return &item, nil
}

type userSettingsRepository struct {
	db DBExecutor
}

// NewUserSettingsRepository crea un repositorio PostgreSQL para preferencias de notificación y privacidad.
func NewUserSettingsRepository(db DBExecutor) ports.UserSettingsRepository {
	return &userSettingsRepository{db: db}
}

func (r *userSettingsRepository) GetNotificationPreferences(ctx context.Context, userID uuid.UUID) (*domain.NotificationPreferences, error) {
	if userID == uuid.Nil {
		return nil, domain.ErrUserNotFound
	}

	query := `
		SELECT user_id, push_enabled, email_enabled, trip_updates, payment_alerts, promo_offers, updated_at
		FROM user_notification_preferences
		WHERE user_id = $1
	`
	var prefs domain.NotificationPreferences
	exec := executor(ctx, r.db)
	err := exec.QueryRow(ctx, query, userID).Scan(
		&prefs.UserID,
		&prefs.PushEnabled,
		&prefs.EmailEnabled,
		&prefs.TripUpdates,
		&prefs.PaymentAlerts,
		&prefs.PromoOffers,
		&prefs.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.DefaultNotificationPreferences(userID, time.Now().UTC()), nil
		}
		return nil, fmt.Errorf("error consultando preferencias de notificación: %w", err)
	}
	return &prefs, nil
}

func (r *userSettingsRepository) UpsertNotificationPreferences(ctx context.Context, prefs *domain.NotificationPreferences) error {
	if prefs == nil || prefs.UserID == uuid.Nil {
		return domain.ErrInvalidInput
	}
	if prefs.UpdatedAt.IsZero() {
		prefs.UpdatedAt = time.Now().UTC()
	}

	query := `
		INSERT INTO user_notification_preferences (
			user_id, push_enabled, email_enabled, trip_updates, payment_alerts, promo_offers, updated_at
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7
		)
		ON CONFLICT (user_id) DO UPDATE SET
			push_enabled = EXCLUDED.push_enabled,
			email_enabled = EXCLUDED.email_enabled,
			trip_updates = EXCLUDED.trip_updates,
			payment_alerts = EXCLUDED.payment_alerts,
			promo_offers = EXCLUDED.promo_offers,
			updated_at = EXCLUDED.updated_at
	`

	exec := executor(ctx, r.db)
	_, err := exec.Exec(
		ctx,
		query,
		prefs.UserID,
		prefs.PushEnabled,
		prefs.EmailEnabled,
		prefs.TripUpdates,
		prefs.PaymentAlerts,
		prefs.PromoOffers,
		prefs.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("error guardando preferencias de notificación: %w", err)
	}
	return nil
}

func (r *userSettingsRepository) GetPrivacySettings(ctx context.Context, userID uuid.UUID) (*domain.PrivacySettings, error) {
	if userID == uuid.Nil {
		return nil, domain.ErrUserNotFound
	}

	query := `
		SELECT user_id, phone_visibility, biometric_enabled, updated_at
		FROM user_privacy_settings
		WHERE user_id = $1
	`
	var settings domain.PrivacySettings
	var visibilityStr string
	exec := executor(ctx, r.db)
	err := exec.QueryRow(ctx, query, userID).Scan(
		&settings.UserID,
		&visibilityStr,
		&settings.BiometricEnabled,
		&settings.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.DefaultPrivacySettings(userID, time.Now().UTC()), nil
		}
		return nil, fmt.Errorf("error consultando ajustes de privacidad: %w", err)
	}

	settings.PhoneVisibility = domain.PhoneVisibility(visibilityStr)
	if !settings.PhoneVisibility.IsValid() {
		settings.PhoneVisibility = domain.PhoneVisibilityBookingOnly
	}
	return &settings, nil
}

func (r *userSettingsRepository) UpsertPrivacySettings(ctx context.Context, settings *domain.PrivacySettings) error {
	if settings == nil || settings.UserID == uuid.Nil || !settings.PhoneVisibility.IsValid() {
		return domain.ErrInvalidInput
	}
	if settings.UpdatedAt.IsZero() {
		settings.UpdatedAt = time.Now().UTC()
	}

	query := `
		INSERT INTO user_privacy_settings (
			user_id, phone_visibility, biometric_enabled, updated_at
		) VALUES (
			$1, $2, $3, $4
		)
		ON CONFLICT (user_id) DO UPDATE SET
			phone_visibility = EXCLUDED.phone_visibility,
			biometric_enabled = EXCLUDED.biometric_enabled,
			updated_at = EXCLUDED.updated_at
	`

	exec := executor(ctx, r.db)
	_, err := exec.Exec(
		ctx,
		query,
		settings.UserID,
		settings.PhoneVisibility.String(),
		settings.BiometricEnabled,
		settings.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("error guardando ajustes de privacidad: %w", err)
	}
	return nil
}

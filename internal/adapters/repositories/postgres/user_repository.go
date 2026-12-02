package postgres

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

type userRepository struct {
	db DBExecutor
}

// NewUserRepository crea una nueva instancia del repositorio PostgreSQL para usuarios
func NewUserRepository(db DBExecutor) ports.UserRepository {
	return &userRepository{db: db}
}

func nullableTrimmedString(val string) sql.NullString {
	trimmed := strings.TrimSpace(val)
	if trimmed == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: trimmed, Valid: true}
}

func (r *userRepository) Create(ctx context.Context, user *domain.User) error {
	if !user.Provider.IsValid() || !user.Role.IsValid() || !user.KYCStatus.IsValid() {
		return fmt.Errorf("%w: atributos de proveedor, rol o estado KYC inválidos", domain.ErrInvalidStatus)
	}

	normalizedEmail := strings.ToLower(strings.TrimSpace(user.Email))

	query := `
		INSERT INTO users (
			id, email, first_name, last_name, phone, avatar_url,
			email_verified, password_hash,
			provider, provider_id, role, kyc_status, is_driver_active,
			created_at, updated_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
	`
	_, err := r.db.Exec(ctx, query,
		user.ID,
		normalizedEmail,
		user.FirstName,
		user.LastName,
		nullableTrimmedString(user.Phone),
		user.AvatarURL,
		user.EmailVerified,
		nullableTrimmedString(user.PasswordHash),
		user.Provider.String(),
		user.ProviderID,
		user.Role.String(),
		user.KYCStatus.String(),
		user.IsDriverActive,
		user.CreatedAt,
		user.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("error inserting user: %w", err)
	}
	return nil
}

func (r *userRepository) GetByID(ctx context.Context, id uuid.UUID) (*domain.User, error) {
	if id == uuid.Nil {
		return nil, domain.ErrUserNotFound
	}
	query := `
		SELECT id, email, first_name, last_name, phone, avatar_url,
		       email_verified, password_hash,
		       provider, provider_id, role, kyc_status, is_driver_active,
		       created_at, updated_at
		FROM users
		WHERE id = $1
	`
	return r.scanUser(r.db.QueryRow(ctx, query, id))
}

func (r *userRepository) GetByEmail(ctx context.Context, email string) (*domain.User, error) {
	normalized := strings.ToLower(strings.TrimSpace(email))
	if normalized == "" {
		return nil, domain.ErrUserNotFound
	}
	query := `
		SELECT id, email, first_name, last_name, phone, avatar_url,
		       email_verified, password_hash,
		       provider, provider_id, role, kyc_status, is_driver_active,
		       created_at, updated_at
		FROM users
		WHERE LOWER(email) = LOWER($1)
	`
	return r.scanUser(r.db.QueryRow(ctx, query, normalized))
}

func (r *userRepository) GetByProvider(ctx context.Context, provider domain.AuthProvider, providerID string) (*domain.User, error) {
	if !provider.IsValid() {
		return nil, fmt.Errorf("%w: proveedor %s", domain.ErrInvalidStatus, provider)
	}
	query := `
		SELECT id, email, first_name, last_name, phone, avatar_url,
		       email_verified, password_hash,
		       provider, provider_id, role, kyc_status, is_driver_active,
		       created_at, updated_at
		FROM users
		WHERE provider = $1 AND provider_id = $2
	`
	return r.scanUser(r.db.QueryRow(ctx, query, provider.String(), providerID))
}

func (r *userRepository) Update(ctx context.Context, user *domain.User) error {
	if !user.Role.IsValid() || !user.KYCStatus.IsValid() {
		return fmt.Errorf("%w: rol o estado KYC inválido", domain.ErrInvalidStatus)
	}
	normalizedEmail := strings.ToLower(strings.TrimSpace(user.Email))
	query := `
		UPDATE users
		SET email = $2,
		    first_name = $3,
		    last_name = $4,
		    phone = $5,
		    avatar_url = $6,
		    email_verified = $7,
		    password_hash = $8,
		    role = $9,
		    kyc_status = $10,
		    is_driver_active = $11,
		    updated_at = $12
		WHERE id = $1
	`
	tag, err := r.db.Exec(ctx, query,
		user.ID,
		normalizedEmail,
		user.FirstName,
		user.LastName,
		nullableTrimmedString(user.Phone),
		user.AvatarURL,
		user.EmailVerified,
		nullableTrimmedString(user.PasswordHash),
		user.Role.String(),
		user.KYCStatus.String(),
		user.IsDriverActive,
		user.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("error updating user: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrUserNotFound
	}
	return nil
}

func (r *userRepository) scanUser(row pgx.Row) (*domain.User, error) {
	var (
		u            domain.User
		phone        sql.NullString
		passwordHash sql.NullString
		providerStr  string
		roleStr      string
		kycStatusStr string
	)

	err := row.Scan(
		&u.ID,
		&u.Email,
		&u.FirstName,
		&u.LastName,
		&phone,
		&u.AvatarURL,
		&u.EmailVerified,
		&passwordHash,
		&providerStr,
		&u.ProviderID,
		&roleStr,
		&kycStatusStr,
		&u.IsDriverActive,
		&u.CreatedAt,
		&u.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrUserNotFound
		}
		return nil, fmt.Errorf("error scanning user row: %w", err)
	}

	if phone.Valid {
		u.Phone = phone.String
	}
	if passwordHash.Valid {
		u.PasswordHash = passwordHash.String
	}

	u.Provider = domain.AuthProvider(providerStr)
	u.Role = domain.UserRole(roleStr)
	u.KYCStatus = domain.KYCStatus(kycStatusStr)
	if !u.Provider.IsValid() || !u.Role.IsValid() || !u.KYCStatus.IsValid() {
		return nil, fmt.Errorf("%w: datos de proveedor, rol o estado KYC inválidos en base de datos", domain.ErrInvalidStatus)
	}

	return &u, nil
}

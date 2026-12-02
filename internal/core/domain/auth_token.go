package domain

import (
	"time"

	"github.com/google/uuid"
)

// AuthTokenPurpose distingue el propósito de un token de autenticación de un solo uso.
type AuthTokenPurpose string

const (
	TokenPurposeEmailVerification AuthTokenPurpose = "EMAIL_VERIFICATION"
	TokenPurposePasswordReset     AuthTokenPurpose = "PASSWORD_RESET"
)

// IsValid valida que el propósito del token pertenezca al conjunto admitido.
func (p AuthTokenPurpose) IsValid() bool {
	return p == TokenPurposeEmailVerification || p == TokenPurposePasswordReset
}

// AuthToken representa un token de un solo uso (verificación de correo o restablecimiento de contraseña)
// persistido exclusivamente mediante su hash criptográfico SHA-256.
type AuthToken struct {
	ID        uuid.UUID
	UserID    uuid.UUID
	Purpose   AuthTokenPurpose
	TokenHash string
	ExpiresAt time.Time
	UsedAt    *time.Time
	RevokedAt *time.Time
	CreatedAt time.Time
}

// NewAuthToken crea un nuevo token de un solo uso garantizando timestamps en UTC.
func NewAuthToken(id, userID uuid.UUID, purpose AuthTokenPurpose, tokenHash string, ttl time.Duration) *AuthToken {
	now := time.Now().UTC()
	return &AuthToken{
		ID:        id,
		UserID:    userID,
		Purpose:   purpose,
		TokenHash: tokenHash,
		ExpiresAt: now.Add(ttl),
		CreatedAt: now,
	}
}

// IsUsable indica si el token sigue vigente y no ha sido consumido ni revocado.
func (t *AuthToken) IsUsable(now time.Time) bool {
	if t == nil {
		return false
	}
	if t.UsedAt != nil || t.RevokedAt != nil {
		return false
	}
	return now.UTC().Before(t.ExpiresAt)
}

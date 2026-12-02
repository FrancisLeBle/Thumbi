package postgres

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

type authTokenRepository struct {
	db DBExecutor
}

// NewAuthTokenRepository crea un repositorio PostgreSQL para tokens hasheados de un solo uso.
func NewAuthTokenRepository(db DBExecutor) ports.AuthTokenRepository {
	return &authTokenRepository{db: db}
}

func resolveTokenTable(purpose domain.AuthTokenPurpose) (string, error) {
	switch purpose {
	case domain.TokenPurposeEmailVerification:
		return "email_verification_tokens", nil
	case domain.TokenPurposePasswordReset:
		return "password_reset_tokens", nil
	default:
		return "", fmt.Errorf("%w: propósito de token desconocido %q", domain.ErrInvalidInput, purpose)
	}
}

func (r *authTokenRepository) Create(ctx context.Context, token *domain.AuthToken) error {
	if token == nil || token.ID == uuid.Nil || token.UserID == uuid.Nil || token.TokenHash == "" {
		return fmt.Errorf("%w: token de autenticación incompleto", domain.ErrInvalidInput)
	}
	tableName, err := resolveTokenTable(token.Purpose)
	if err != nil {
		return err
	}

	query := fmt.Sprintf(`
		INSERT INTO %s (id, user_id, token_hash, expires_at, used_at, revoked_at, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, tableName)

	_, err = executor(ctx, r.db).Exec(ctx, query,
		token.ID,
		token.UserID,
		token.TokenHash,
		token.ExpiresAt,
		token.UsedAt,
		token.RevokedAt,
		token.CreatedAt,
	)
	if err != nil {
		return fmt.Errorf("error guardando token en %s: %w", tableName, err)
	}
	return nil
}

func (r *authTokenRepository) RevokeActiveByUser(ctx context.Context, userID uuid.UUID, purpose domain.AuthTokenPurpose, revokedAt time.Time) error {
	if userID == uuid.Nil {
		return fmt.Errorf("%w: user_id requerido", domain.ErrInvalidInput)
	}
	tableName, err := resolveTokenTable(purpose)
	if err != nil {
		return err
	}

	query := fmt.Sprintf(`
		UPDATE %s
		SET revoked_at = $2
		WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL
	`, tableName)

	if _, err := executor(ctx, r.db).Exec(ctx, query, userID, revokedAt.UTC()); err != nil {
		return fmt.Errorf("error revocando tokens activos en %s: %w", tableName, err)
	}
	return nil
}

// ConsumeByTokenHash marca el token como usado atómicamente en PostgreSQL evitando condiciones de carrera y replay.
func (r *authTokenRepository) ConsumeByTokenHash(ctx context.Context, purpose domain.AuthTokenPurpose, tokenHash string, now time.Time) (*domain.AuthToken, error) {
	if tokenHash == "" {
		return nil, domain.ErrInvalidToken
	}
	tableName, err := resolveTokenTable(purpose)
	if err != nil {
		return nil, err
	}

	nowUTC := now.UTC()
	updateQuery := fmt.Sprintf(`
		UPDATE %s
		SET used_at = $2
		WHERE token_hash = $1
		  AND used_at IS NULL
		  AND revoked_at IS NULL
		  AND expires_at > $2
		RETURNING id, user_id, token_hash, expires_at, used_at, revoked_at, created_at
	`, tableName)

	var (
		tok       domain.AuthToken
		usedAt    sql.NullTime
		revokedAt sql.NullTime
	)
	tok.Purpose = purpose

	err = executor(ctx, r.db).QueryRow(ctx, updateQuery, tokenHash, nowUTC).Scan(
		&tok.ID,
		&tok.UserID,
		&tok.TokenHash,
		&tok.ExpiresAt,
		&usedAt,
		&revokedAt,
		&tok.CreatedAt,
	)
	if err == nil {
		if usedAt.Valid {
			t := usedAt.Time
			tok.UsedAt = &t
		}
		if revokedAt.Valid {
			t := revokedAt.Time
			tok.RevokedAt = &t
		}
		return &tok, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("error consumiendo token en %s: %w", tableName, err)
	}

	// Inspeccionar motivo exacto si no se pudo consumir (expirado, ya usado/revocado o inexistente)
	checkQuery := fmt.Sprintf(`
		SELECT expires_at, used_at, revoked_at
		FROM %s
		WHERE token_hash = $1
	`, tableName)
	var (
		exp     time.Time
		chkUsed sql.NullTime
		chkRev  sql.NullTime
	)
	chkErr := executor(ctx, r.db).QueryRow(ctx, checkQuery, tokenHash).Scan(&exp, &chkUsed, &chkRev)
	if errors.Is(chkErr, pgx.ErrNoRows) {
		return nil, domain.ErrInvalidToken
	}
	if chkErr != nil {
		return nil, fmt.Errorf("error verificando estado de token en %s: %w", tableName, chkErr)
	}
	if chkUsed.Valid || chkRev.Valid {
		return nil, domain.ErrTokenAlreadyUsed
	}
	if !nowUTC.Before(exp) {
		return nil, domain.ErrTokenExpired
	}

	return nil, domain.ErrInvalidToken
}

var _ ports.AuthTokenRepository = (*authTokenRepository)(nil)

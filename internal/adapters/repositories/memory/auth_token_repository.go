package memory

import (
	"context"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

// AuthTokenRepository implementa ports.AuthTokenRepository en memoria para pruebas unitarias e HTTP.
type AuthTokenRepository struct {
	mu     sync.Mutex
	tokens map[string]*domain.AuthToken // key: purpose + ":" + tokenHash
}

func NewAuthTokenRepository() *AuthTokenRepository {
	return &AuthTokenRepository{
		tokens: make(map[string]*domain.AuthToken),
	}
}

func tokenKey(purpose domain.AuthTokenPurpose, tokenHash string) string {
	return string(purpose) + ":" + tokenHash
}

func (r *AuthTokenRepository) Create(ctx context.Context, token *domain.AuthToken) error {
	if token == nil || token.ID == uuid.Nil || token.UserID == uuid.Nil || token.TokenHash == "" || !token.Purpose.IsValid() {
		return domain.ErrInvalidInput
	}
	r.mu.Lock()
	defer r.mu.Unlock()

	cp := *token
	r.tokens[tokenKey(token.Purpose, token.TokenHash)] = &cp
	return nil
}

func (r *AuthTokenRepository) RevokeActiveByUser(ctx context.Context, userID uuid.UUID, purpose domain.AuthTokenPurpose, revokedAt time.Time) error {
	if userID == uuid.Nil || !purpose.IsValid() {
		return domain.ErrInvalidInput
	}
	r.mu.Lock()
	defer r.mu.Unlock()

	ts := revokedAt.UTC()
	for _, tok := range r.tokens {
		if tok.UserID == userID && tok.Purpose == purpose && tok.UsedAt == nil && tok.RevokedAt == nil {
			rev := ts
			tok.RevokedAt = &rev
		}
	}
	return nil
}

func (r *AuthTokenRepository) ConsumeByTokenHash(ctx context.Context, purpose domain.AuthTokenPurpose, tokenHash string, now time.Time) (*domain.AuthToken, error) {
	if tokenHash == "" || !purpose.IsValid() {
		return nil, domain.ErrInvalidToken
	}
	r.mu.Lock()
	defer r.mu.Unlock()

	tok, ok := r.tokens[tokenKey(purpose, tokenHash)]
	if !ok {
		return nil, domain.ErrInvalidToken
	}
	if tok.UsedAt != nil || tok.RevokedAt != nil {
		return nil, domain.ErrTokenAlreadyUsed
	}
	nowUTC := now.UTC()
	if !nowUTC.Before(tok.ExpiresAt) {
		return nil, domain.ErrTokenExpired
	}

	used := nowUTC
	tok.UsedAt = &used
	cp := *tok
	return &cp, nil
}

var _ ports.AuthTokenRepository = (*AuthTokenRepository)(nil)

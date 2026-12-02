package crypto

import (
	"fmt"

	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
	"golang.org/x/crypto/bcrypt"
)

const DefaultBcryptCost = 12

// BcryptHasher implementa ports.PasswordHasher usando bcrypt con costo adaptativo.
type BcryptHasher struct {
	cost int
}

// NewBcryptHasher crea una instancia de BcryptHasher validando el costo criptográfico.
func NewBcryptHasher(cost ...int) *BcryptHasher {
	c := DefaultBcryptCost
	if len(cost) > 0 && cost[0] >= bcrypt.MinCost && cost[0] <= bcrypt.MaxCost {
		c = cost[0]
	}
	return &BcryptHasher{cost: c}
}

func (h *BcryptHasher) Hash(password string) (string, error) {
	if len(password) < 8 {
		return "", fmt.Errorf("%w: la contraseña debe tener al menos 8 caracteres", domain.ErrWeakPassword)
	}
	// bcrypt trunca silenciosamente después de 72 bytes; se rechaza explícitamente para evitar confusión de entropía.
	if len([]byte(password)) > 72 {
		return "", fmt.Errorf("%w: la contraseña supera el máximo de 72 bytes permitido", domain.ErrWeakPassword)
	}
	hashed, err := bcrypt.GenerateFromPassword([]byte(password), h.cost)
	if err != nil {
		return "", fmt.Errorf("error generando hash de contraseña: %w", err)
	}
	return string(hashed), nil
}

func (h *BcryptHasher) Compare(hash, password string) error {
	if hash == "" || password == "" {
		return domain.ErrInvalidCredentials
	}
	if err := bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)); err != nil {
		return domain.ErrInvalidCredentials
	}
	return nil
}

var _ ports.PasswordHasher = (*BcryptHasher)(nil)

package oauth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/thumbi/backend/internal/core/domain"
)

func generateTestRSAKeypair(t *testing.T) (*rsa.PrivateKey, JWKSResponse) {
	t.Helper()
	privKey, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)

	nEnc := base64.RawURLEncoding.EncodeToString(privKey.PublicKey.N.Bytes())
	eBytes := big.NewInt(int64(privKey.PublicKey.E)).Bytes()
	eEnc := base64.RawURLEncoding.EncodeToString(eBytes)

	return privKey, JWKSResponse{
		Keys: []JWK{
			{
				Kty: "RSA",
				Kid: "test-kid-1",
				Use: "sig",
				Alg: "RS256",
				N:   nEnc,
				E:   eEnc,
			},
		},
	}
}

func startTestJWKSServer(t *testing.T, jwks JWKSResponse) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(jwks)
	}))
}

func signGoogleTestToken(t *testing.T, privKey *rsa.PrivateKey, claims GoogleClaims) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	tok.Header["kid"] = "test-kid-1"
	signed, err := tok.SignedString(privKey)
	require.NoError(t, err)
	return signed
}

func signAppleTestToken(t *testing.T, privKey *rsa.PrivateKey, claims AppleClaims) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	tok.Header["kid"] = "test-kid-1"
	signed, err := tok.SignedString(privKey)
	require.NoError(t, err)
	return signed
}

func TestGoogleOAuthProvider_ProductionBlocksMockAndSyntheticTokens(t *testing.T) {
	privKey, jwks := generateTestRSAKeypair(t)
	srv := startTestJWKSServer(t, jwks)
	defer srv.Close()

	provider := NewGoogleOAuthProviderWithOptions("google-prod-client.apps.googleusercontent.com", "production", srv.URL)
	ctx := context.Background()

	_, err := provider.ValidateToken(ctx, "mock-google-attacker")
	assert.ErrorIs(t, err, ErrMockTokensForbidden)

	_, err = provider.ValidateToken(ctx, "goog-attacker")
	assert.ErrorIs(t, err, ErrMockTokensForbidden)

	// Token sintético unsigned (alg: none) en formato JWT tampoco debe aceptarse en production
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`))
	payload := base64.RawURLEncoding.EncodeToString([]byte(`{"sub":"evil","email":"victim@example.com","email_verified":true}`))
	synthetic := header + "." + payload + ".sig"
	_, err = provider.ValidateToken(ctx, synthetic)
	assert.Error(t, err)
	assert.ErrorIs(t, err, ErrInvalidSocialToken)

	// Token HMAC tampoco debe aceptarse
	hmacTok := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sub":            "evil",
		"email":          "victim@example.com",
		"email_verified": true,
		"iss":            GoogleIssuerSecure,
		"aud":            "google-prod-client.apps.googleusercontent.com",
		"exp":            time.Now().Add(time.Hour).Unix(),
	})
	hmacSigned, err := hmacTok.SignedString([]byte("secret"))
	require.NoError(t, err)
	_, err = provider.ValidateToken(ctx, hmacSigned)
	assert.Error(t, err)
	_ = privKey
}

func TestGoogleOAuthProvider_JWKSVerificationAndClaims(t *testing.T) {
	privKey, jwks := generateTestRSAKeypair(t)
	srv := startTestJWKSServer(t, jwks)
	defer srv.Close()

	clientID := "thumbi-prod.apps.googleusercontent.com"
	provider := NewGoogleOAuthProviderWithOptions(clientID, "production", srv.URL)
	ctx := context.Background()
	now := time.Now().UTC()

	t.Run("acepta token RS256 válido con iss, aud, exp y email_verified=true", func(t *testing.T) {
		tok := signGoogleTestToken(t, privKey, GoogleClaims{
			Email:         "sofia@gmail.com",
			EmailVerified: flexibleBool(true),
			GivenName:     "Sofia",
			FamilyName:    "Fernandez",
			Picture:       "https://lh3.googleusercontent.com/avatar.png",
			RegisteredClaims: jwt.RegisteredClaims{
				Issuer:    GoogleIssuerSecure,
				Subject:   "google-sub-777",
				Audience:  jwt.ClaimStrings{clientID},
				ExpiresAt: jwt.NewNumericDate(now.Add(15 * time.Minute)),
				IssuedAt:  jwt.NewNumericDate(now),
			},
		})

		profile, err := provider.ValidateToken(ctx, tok)
		require.NoError(t, err)
		assert.Equal(t, domain.ProviderGoogle, profile.Provider)
		assert.Equal(t, "google-sub-777", profile.ProviderID)
		assert.Equal(t, "sofia@gmail.com", profile.Email)
		assert.True(t, profile.EmailVerified)
		assert.Equal(t, "Sofia", profile.FirstName)
		assert.Equal(t, "Fernandez", profile.LastName)
	})

	t.Run("rechaza token expirado", func(t *testing.T) {
		tok := signGoogleTestToken(t, privKey, GoogleClaims{
			Email:         "sofia@gmail.com",
			EmailVerified: flexibleBool(true),
			RegisteredClaims: jwt.RegisteredClaims{
				Issuer:    GoogleIssuerSecure,
				Subject:   "google-sub-777",
				Audience:  jwt.ClaimStrings{clientID},
				ExpiresAt: jwt.NewNumericDate(now.Add(-5 * time.Minute)),
			},
		})

		_, err := provider.ValidateToken(ctx, tok)
		assert.ErrorIs(t, err, ErrInvalidSocialToken)
	})

	t.Run("rechaza issuer no confiable", func(t *testing.T) {
		tok := signGoogleTestToken(t, privKey, GoogleClaims{
			Email:         "sofia@gmail.com",
			EmailVerified: flexibleBool(true),
			RegisteredClaims: jwt.RegisteredClaims{
				Issuer:    "https://evil-idp.example.com",
				Subject:   "google-sub-777",
				Audience:  jwt.ClaimStrings{clientID},
				ExpiresAt: jwt.NewNumericDate(now.Add(10 * time.Minute)),
			},
		})

		_, err := provider.ValidateToken(ctx, tok)
		assert.ErrorIs(t, err, ErrIssuerMismatch)
	})

	t.Run("rechaza audience incorrecta", func(t *testing.T) {
		tok := signGoogleTestToken(t, privKey, GoogleClaims{
			Email:         "sofia@gmail.com",
			EmailVerified: flexibleBool(true),
			RegisteredClaims: jwt.RegisteredClaims{
				Issuer:    GoogleIssuerPlain,
				Subject:   "google-sub-777",
				Audience:  jwt.ClaimStrings{"other-app.apps.googleusercontent.com"},
				ExpiresAt: jwt.NewNumericDate(now.Add(10 * time.Minute)),
			},
		})

		_, err := provider.ValidateToken(ctx, tok)
		assert.ErrorIs(t, err, ErrAudienceMismatch)
	})

	t.Run("rechaza email_verified=false", func(t *testing.T) {
		tok := signGoogleTestToken(t, privKey, GoogleClaims{
			Email:         "unverified@gmail.com",
			EmailVerified: flexibleBool(false),
			RegisteredClaims: jwt.RegisteredClaims{
				Issuer:    GoogleIssuerSecure,
				Subject:   "google-sub-888",
				Audience:  jwt.ClaimStrings{clientID},
				ExpiresAt: jwt.NewNumericDate(now.Add(10 * time.Minute)),
			},
		})

		_, err := provider.ValidateToken(ctx, tok)
		assert.ErrorIs(t, err, ErrUnverifiedEmail)
	})
}

func TestAppleOAuthProvider_JWKSVerificationAndMockIsolation(t *testing.T) {
	privKey, jwks := generateTestRSAKeypair(t)
	srv := startTestJWKSServer(t, jwks)
	defer srv.Close()

	clientID := "app.thumbi.carpooling.client"
	prodProvider := NewAppleOAuthProviderWithOptions(clientID, "production", srv.URL)
	devProvider := NewAppleOAuthProviderWithOptions(clientID, "development", srv.URL)
	ctx := context.Background()
	now := time.Now().UTC()

	// Producción bloquea mocks; desarrollo los permite
	_, err := prodProvider.ValidateToken(ctx, "mock-apple-user1")
	assert.ErrorIs(t, err, ErrMockTokensForbidden)

	devProfile, err := devProvider.ValidateToken(ctx, "mock-apple-user1")
	require.NoError(t, err)
	assert.True(t, devProfile.EmailVerified)

	// Token RS256 válido contra JWKS de Apple
	tok := signAppleTestToken(t, privKey, AppleClaims{
		Email:         "privaterelay@privaterelay.appleid.com",
		EmailVerified: flexibleBool(true),
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    AppleIssuer,
			Subject:   "001234.abcdef.9999",
			Audience:  jwt.ClaimStrings{clientID},
			ExpiresAt: jwt.NewNumericDate(now.Add(10 * time.Minute)),
		},
	})
	profile, err := prodProvider.ValidateToken(ctx, tok)
	require.NoError(t, err)
	assert.Equal(t, domain.ProviderApple, profile.Provider)
	assert.Equal(t, "001234.abcdef.9999", profile.ProviderID)
	assert.Equal(t, "privaterelay@privaterelay.appleid.com", profile.Email)

	// email_verified = false bloqueado
	unverifiedTok := signAppleTestToken(t, privKey, AppleClaims{
		Email:         "unverified@example.com",
		EmailVerified: flexibleBool(false),
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    AppleIssuer,
			Subject:   "001234.abcdef.0000",
			Audience:  jwt.ClaimStrings{clientID},
			ExpiresAt: jwt.NewNumericDate(now.Add(10 * time.Minute)),
		},
	})
	_, err = prodProvider.ValidateToken(ctx, unverifiedTok)
	assert.ErrorIs(t, err, ErrUnverifiedEmail)
}

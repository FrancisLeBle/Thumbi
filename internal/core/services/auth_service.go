package services

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/mail"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

const (
	opaqueTokenBytes       = 32 // 256 bits de entropía criptográfica para tokens opacos
	defaultEmailVerifyTTL  = 24 * time.Hour
	defaultPasswordResetTTL = 30 * time.Minute
	// Hash bcrypt sintético válido para igualar tiempos de respuesta cuando el correo no existe durante login.
	dummyBcryptHash = "$2a$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW"
)

func generateOpaqueToken() (string, error) {
	buf := make([]byte, opaqueTokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("error generando entropía para token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func hashActionToken(rawToken string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(rawToken)))
	return hex.EncodeToString(sum[:])
}

// AuthServiceOption configura dependencias opcionales para flujos de correo/contraseña sin romper compatibilidad.
type AuthServiceOption func(*AuthService)

// WithAuthTokenRepository inyecta el repositorio para tokens hasheados de un solo uso.
func WithAuthTokenRepository(repo ports.AuthTokenRepository) AuthServiceOption {
	return func(s *AuthService) {
		if repo != nil {
			s.authTokenRepo = repo
		}
	}
}

// WithEmailSender inyecta el adaptador de correo transaccional ($0 tier Brevo/Resend/Noop).
func WithEmailSender(sender ports.EmailSender) AuthServiceOption {
	return func(s *AuthService) {
		if sender != nil {
			s.emailSender = sender
		}
	}
}

// WithPasswordHasher inyecta el hasher de contraseñas (por ejemplo BcryptHasher).
func WithPasswordHasher(hasher ports.PasswordHasher) AuthServiceOption {
	return func(s *AuthService) {
		if hasher != nil {
			s.passwordHasher = hasher
		}
	}
}

// WithAuthAppURL configura la URL pública base para construir enlaces de verificación y recuperación.
func WithAuthAppURL(appURL string) AuthServiceOption {
	return func(s *AuthService) {
		trimmed := strings.TrimRight(strings.TrimSpace(appURL), "/")
		if trimmed != "" {
			s.appURL = trimmed
		}
	}
}

// WithAuthTokenTTLs configura la vigencia de tokens de verificación y restablecimiento.
func WithAuthTokenTTLs(emailVerifyTTL, passwordResetTTL time.Duration) AuthServiceOption {
	return func(s *AuthService) {
		if emailVerifyTTL > 0 {
			s.emailVerifyTTL = emailVerifyTTL
		}
		if passwordResetTTL > 0 {
			s.passwordResetTTL = passwordResetTTL
		}
	}
}

// AuthService implementa los casos de uso de autenticación dual (OAuth social + correo/contraseña)
// usando tokens opacos aleatorios respaldados por el almacén de sesiones.
type AuthService struct {
	userRepo         ports.UserRepository
	sessionRepo      ports.SessionRepository
	oauthProviders   map[domain.AuthProvider]ports.OAuthProvider
	identityRepo     ports.IdentityRepository
	authTokenRepo    ports.AuthTokenRepository
	emailSender      ports.EmailSender
	passwordHasher   ports.PasswordHasher
	appURL           string
	emailVerifyTTL   time.Duration
	passwordResetTTL time.Duration
}

// NewAuthService construye una nueva instancia inyectando las dependencias necesarias.
// Mantiene firma variádica para IdentityRepository y acepta AuthServiceOption mediante NewAuthServiceWithOptions.
func NewAuthService(
	userRepo ports.UserRepository,
	sessionRepo ports.SessionRepository,
	providers []ports.OAuthProvider,
	identityRepos ...ports.IdentityRepository,
) *AuthService {
	var identityRepo ports.IdentityRepository
	if len(identityRepos) > 0 && identityRepos[0] != nil {
		identityRepo = identityRepos[0]
	} else if ir, ok := userRepo.(ports.IdentityRepository); ok {
		identityRepo = ir
	}

	return NewAuthServiceWithOptions(userRepo, sessionRepo, providers, identityRepo)
}

// NewAuthServiceWithOptions construye AuthService con dependencias explícitas de correo, hashing y tokens.
func NewAuthServiceWithOptions(
	userRepo ports.UserRepository,
	sessionRepo ports.SessionRepository,
	providers []ports.OAuthProvider,
	identityRepo ports.IdentityRepository,
	opts ...AuthServiceOption,
) *AuthService {
	providerMap := make(map[domain.AuthProvider]ports.OAuthProvider)
	for _, p := range providers {
		if p != nil {
			providerMap[p.GetProviderName()] = p
		}
	}
	if identityRepo == nil {
		if ir, ok := userRepo.(ports.IdentityRepository); ok {
			identityRepo = ir
		}
	}

	svc := &AuthService{
		userRepo:         userRepo,
		sessionRepo:      sessionRepo,
		oauthProviders:   providerMap,
		identityRepo:     identityRepo,
		appURL:           "http://localhost:3000",
		emailVerifyTTL:   defaultEmailVerifyTTL,
		passwordResetTTL: defaultPasswordResetTTL,
	}
	for _, opt := range opts {
		if opt != nil {
			opt(svc)
		}
	}
	return svc
}

// LoginWithSocial maneja la autenticación social (Google/Apple)
// con vinculación segura de cuentas (Account Linking) basada en identidades explícitas
// y validación estricta de email_verified=true para prevenir secuestro de cuentas (Account Takeover).
func (s *AuthService) LoginWithSocial(ctx context.Context, input ports.SocialAuthInput) (*ports.AuthResult, error) {
	if !input.Provider.IsValid() || input.Provider == domain.ProviderEmail {
		return nil, fmt.Errorf("%w: proveedor social no soportado: %s", domain.ErrInvalidStatus, input.Provider)
	}
	provider, ok := s.oauthProviders[input.Provider]
	if !ok {
		return nil, fmt.Errorf("proveedor de autenticación no soportado: %s", input.Provider)
	}

	// 1. Validar token social con el proveedor externo
	socialProfile, err := provider.ValidateToken(ctx, input.IDToken)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", domain.ErrInvalidCredentials, err)
	}

	if socialProfile == nil || socialProfile.ProviderID == "" {
		return nil, fmt.Errorf("%w: perfil social o identificador de proveedor ausente", domain.ErrInvalidCredentials)
	}
	socialEmail := strings.ToLower(strings.TrimSpace(socialProfile.Email))

	// 2. Buscar si la identidad federada ya fue registrada previamente en la tabla de identidades
	var user *domain.User
	var identity *domain.UserIdentity
	isNewUser := false

	if s.identityRepo != nil {
		identity, err = s.identityRepo.GetByProviderAndID(ctx, socialProfile.Provider, socialProfile.ProviderID)
		if err != nil && !errors.Is(err, domain.ErrIdentityNotFound) && !errors.Is(err, domain.ErrUserNotFound) {
			return nil, fmt.Errorf("error al consultar identidad federada: %w", err)
		}
	}

	if identity != nil {
		// La identidad ya está vinculada a un usuario específico
		user, err = s.userRepo.GetByID(ctx, identity.UserID)
		if err != nil {
			return nil, fmt.Errorf("error al obtener usuario asociado a la identidad: %w", err)
		}
	} else {
		// Verificación de compatibilidad con usuarios registrados previamente por proveedor
		user, err = s.userRepo.GetByProvider(ctx, socialProfile.Provider, socialProfile.ProviderID)
		if err != nil && !errors.Is(err, domain.ErrUserNotFound) {
			return nil, fmt.Errorf("error al consultar usuario por proveedor: %w", err)
		}

		if user != nil && s.identityRepo != nil {
			linkedIdent := domain.NewUserIdentity(
				domain.NewUUIDv7(),
				user.ID,
				socialProfile.Provider,
				socialProfile.ProviderID,
				socialEmail,
				socialProfile.EmailVerified,
			)
			_ = s.identityRepo.Create(ctx, linkedIdent)
		}
	}

	// 3. Si no existe identidad para este (provider, provider_id):
	// Evaluación segura de vinculación a cuenta existente por correo o creación de nuevo usuario.
	if user == nil {
		if socialEmail == "" {
			return nil, fmt.Errorf("%w: el proveedor social no proporcionó una dirección de correo", domain.ErrInvalidInput)
		}

		// Consultar si ya existe una cuenta con este correo electrónico
		existingUser, err := s.userRepo.GetByEmail(ctx, socialEmail)
		if err != nil && !errors.Is(err, domain.ErrUserNotFound) {
			return nil, fmt.Errorf("error al verificar existencia previa por correo: %w", err)
		}

		if existingUser != nil {
			// CONTROL DE SEGURIDAD CRÍTICO: Prevenir Account Takeover
			if !socialProfile.EmailVerified {
				return nil, fmt.Errorf("%w: el correo '%s' no ha sido verificado por el proveedor %s, vinculación bloqueada por seguridad", domain.ErrUnverifiedEmail, socialEmail, socialProfile.Provider)
			}

			user = existingUser
			if !user.EmailVerified {
				user.EmailVerified = true
				user.UpdatedAt = time.Now().UTC()
				if err := s.userRepo.Update(ctx, user); err != nil {
					return nil, fmt.Errorf("error al marcar correo verificado en vinculación social: %w", err)
				}
			}
			if s.identityRepo != nil {
				newIdentity := domain.NewUserIdentity(
					domain.NewUUIDv7(),
					existingUser.ID,
					socialProfile.Provider,
					socialProfile.ProviderID,
					socialEmail,
					socialProfile.EmailVerified,
				)
				if err := s.identityRepo.Create(ctx, newIdentity); err != nil {
					return nil, fmt.Errorf("error al registrar vinculación de identidad federada: %w", err)
				}
			}
		} else {
			if !socialProfile.EmailVerified {
				return nil, fmt.Errorf("%w: no se permite registrar un nuevo usuario con correo no verificado", domain.ErrUnverifiedEmail)
			}

			isNewUser = true
			userID := domain.NewUUIDv7()
			user = domain.NewUser(
				userID,
				socialEmail,
				socialProfile.FirstName,
				socialProfile.LastName,
				socialProfile.AvatarURL,
				socialProfile.Provider,
				socialProfile.ProviderID,
			)
			user.EmailVerified = true

			if err := s.userRepo.Create(ctx, user); err != nil {
				return nil, fmt.Errorf("error al registrar nuevo usuario: %w", err)
			}

			if s.identityRepo != nil {
				newIdentity := domain.NewUserIdentity(
					domain.NewUUIDv7(),
					userID,
					socialProfile.Provider,
					socialProfile.ProviderID,
					socialEmail,
					true,
				)
				if err := s.identityRepo.Create(ctx, newIdentity); err != nil {
					return nil, fmt.Errorf("error al registrar identidad federada del nuevo usuario: %w", err)
				}
			}
		}
	} else {
		updated := false
		if socialProfile.AvatarURL != "" && user.AvatarURL != socialProfile.AvatarURL {
			user.AvatarURL = socialProfile.AvatarURL
			updated = true
		}
		if socialProfile.EmailVerified && !user.EmailVerified {
			user.EmailVerified = true
			updated = true
		}
		if updated {
			user.UpdatedAt = time.Now().UTC()
			_ = s.userRepo.Update(ctx, user)
		}
	}

	return s.issueSessionResult(ctx, user, input.UserAgent, input.ClientIP, isNewUser, false)
}

// RegisterWithEmail registra un nuevo usuario con correo/contraseña y envía correo de verificación $0.
func (s *AuthService) RegisterWithEmail(ctx context.Context, input ports.EmailRegisterInput) (*ports.AuthResult, error) {
	if s.passwordHasher == nil {
		return nil, fmt.Errorf("%w: password hasher no configurado", domain.ErrInternal)
	}

	normalizedEmail, err := normalizeAndValidateEmail(input.Email)
	if err != nil {
		return nil, fmt.Errorf("%w: correo electrónico inválido", domain.ErrInvalidInput)
	}

	firstName := strings.TrimSpace(input.FirstName)
	lastName := strings.TrimSpace(input.LastName)
	if firstName == "" || lastName == "" {
		return nil, fmt.Errorf("%w: nombre y apellido son obligatorios", domain.ErrInvalidInput)
	}

	targetRole := input.Role
	if targetRole == "" {
		targetRole = domain.RolePassenger
	}
	if targetRole != domain.RolePassenger && targetRole != domain.RoleDriver {
		return nil, fmt.Errorf("%w: el registro público solo admite PASSENGER o DRIVER", domain.ErrForbidden)
	}

	passwordHash, err := s.passwordHasher.Hash(input.Password)
	if err != nil {
		return nil, err
	}

	existingUser, err := s.userRepo.GetByEmail(ctx, normalizedEmail)
	if err != nil && !errors.Is(err, domain.ErrUserNotFound) {
		return nil, fmt.Errorf("error verificando correo duplicado: %w", err)
	}
	if existingUser != nil {
		return nil, domain.ErrUserAlreadyExists
	}

	userID := domain.NewUUIDv7()
	user := domain.NewUser(
		userID,
		normalizedEmail,
		firstName,
		lastName,
		"",
		domain.ProviderEmail,
		userID.String(),
	)
	user.EmailVerified = false
	user.PasswordHash = passwordHash
	user.Phone = strings.TrimSpace(input.Phone)
	user.Role = targetRole

	if err := s.userRepo.Create(ctx, user); err != nil {
		return nil, fmt.Errorf("error registrando usuario por correo: %w", err)
	}

	verificationSent := false
	if s.authTokenRepo != nil {
		if sentErr := s.issueAndSendVerificationEmail(ctx, user); sentErr != nil {
			log.Printf("[WARN] No se pudo enviar correo de verificación inicial para %s: %v", user.ID, sentErr)
		} else {
			verificationSent = true
		}
	}

	return s.issueSessionResult(ctx, user, input.UserAgent, input.ClientIP, true, verificationSent)
}

// LoginWithEmail autentica a un usuario mediante correo y contraseña con verificación en tiempo constante.
func (s *AuthService) LoginWithEmail(ctx context.Context, input ports.EmailLoginInput) (*ports.AuthResult, error) {
	if s.passwordHasher == nil {
		return nil, fmt.Errorf("%w: password hasher no configurado", domain.ErrInternal)
	}

	normalizedEmail, err := normalizeAndValidateEmail(input.Email)
	if err != nil || input.Password == "" {
		return nil, domain.ErrInvalidCredentials
	}

	user, err := s.userRepo.GetByEmail(ctx, normalizedEmail)
	if err != nil {
		if errors.Is(err, domain.ErrUserNotFound) {
			// Mitigar enumeración por diferencia de tiempo cuando el correo no existe
			_ = s.passwordHasher.Compare(dummyBcryptHash, input.Password)
			return nil, domain.ErrInvalidCredentials
		}
		return nil, fmt.Errorf("error consultando usuario por correo: %w", err)
	}
	if user == nil || strings.TrimSpace(user.PasswordHash) == "" {
		_ = s.passwordHasher.Compare(dummyBcryptHash, input.Password)
		return nil, domain.ErrInvalidCredentials
	}

	if err := s.passwordHasher.Compare(user.PasswordHash, input.Password); err != nil {
		return nil, domain.ErrInvalidCredentials
	}

	return s.issueSessionResult(ctx, user, input.UserAgent, input.ClientIP, false, false)
}

// VerifyEmail valida y consume atómicamente el token de un solo uso marcando email_verified=true.
func (s *AuthService) VerifyEmail(ctx context.Context, input ports.VerifyEmailInput) (*ports.UserDTO, error) {
	if s.authTokenRepo == nil {
		return nil, fmt.Errorf("%w: repositorio de tokens de autenticación no configurado", domain.ErrInternal)
	}

	rawToken := strings.TrimSpace(input.Token)
	if rawToken == "" {
		return nil, domain.ErrInvalidActionToken
	}

	consumed, err := s.authTokenRepo.ConsumeByTokenHash(
		ctx,
		domain.TokenPurposeEmailVerification,
		hashActionToken(rawToken),
		time.Now().UTC(),
	)
	if err != nil {
		return nil, mapTokenConsumeError(err)
	}

	user, err := s.userRepo.GetByID(ctx, consumed.UserID)
	if err != nil {
		return nil, err
	}

	if !user.EmailVerified {
		user.EmailVerified = true
		user.UpdatedAt = time.Now().UTC()
		if err := s.userRepo.Update(ctx, user); err != nil {
			return nil, fmt.Errorf("error actualizando estado email_verified: %w", err)
		}
	}

	return toUserDTO(user), nil
}

// ResendVerificationEmail revoca tokens de verificación previos del usuario y envía uno nuevo.
func (s *AuthService) ResendVerificationEmail(ctx context.Context, input ports.ResendVerificationInput) error {
	if input.UserID == uuid.Nil {
		return domain.ErrUnauthorized
	}
	if s.authTokenRepo == nil {
		return fmt.Errorf("%w: repositorio de tokens de autenticación no configurado", domain.ErrInternal)
	}

	user, err := s.userRepo.GetByID(ctx, input.UserID)
	if err != nil {
		return err
	}
	if user.EmailVerified {
		return nil
	}

	return s.issueAndSendVerificationEmail(ctx, user)
}

// ForgotPassword emite un token de un solo uso para restablecer contraseña sin revelar si el correo existe.
func (s *AuthService) ForgotPassword(ctx context.Context, input ports.ForgotPasswordInput) error {
	if s.authTokenRepo == nil {
		return fmt.Errorf("%w: repositorio de tokens de autenticación no configurado", domain.ErrInternal)
	}

	normalizedEmail, err := normalizeAndValidateEmail(input.Email)
	if err != nil {
		return fmt.Errorf("%w: correo electrónico inválido", domain.ErrInvalidInput)
	}

	user, err := s.userRepo.GetByEmail(ctx, normalizedEmail)
	if err != nil {
		if errors.Is(err, domain.ErrUserNotFound) {
			// Respuesta uniforme anti-enumeración
			return nil
		}
		return fmt.Errorf("error consultando usuario en forgot-password: %w", err)
	}

	rawToken, err := generateOpaqueToken()
	if err != nil {
		return err
	}

	now := time.Now().UTC()
	if err := s.authTokenRepo.RevokeActiveByUser(ctx, user.ID, domain.TokenPurposePasswordReset, now); err != nil {
		return fmt.Errorf("error revocando tokens previos de recuperación: %w", err)
	}

	tok := domain.NewAuthToken(
		domain.NewUUIDv7(),
		user.ID,
		domain.TokenPurposePasswordReset,
		hashActionToken(rawToken),
		s.passwordResetTTL,
	)
	if err := s.authTokenRepo.Create(ctx, tok); err != nil {
		return fmt.Errorf("error almacenando token de recuperación: %w", err)
	}

	if s.emailSender != nil {
		resetURL := buildActionURL(s.appURL, "reset_token", rawToken)
		if err := s.emailSender.SendPasswordResetEmail(ctx, user.Email, user.FirstName, resetURL, rawToken); err != nil {
			return fmt.Errorf("error enviando correo de recuperación: %w", err)
		}
	}

	return nil
}

// ResetPassword consume atómicamente un token de recuperación, actualiza la contraseña y revoca sesiones activas.
func (s *AuthService) ResetPassword(ctx context.Context, input ports.ResetPasswordInput) error {
	if s.authTokenRepo == nil || s.passwordHasher == nil {
		return fmt.Errorf("%w: dependencias de recuperación no configuradas", domain.ErrInternal)
	}

	rawToken := strings.TrimSpace(input.Token)
	if rawToken == "" {
		return domain.ErrInvalidActionToken
	}

	// Validar fortaleza de la nueva contraseña antes de consumir el token
	newHash, err := s.passwordHasher.Hash(input.NewPassword)
	if err != nil {
		return err
	}

	consumed, err := s.authTokenRepo.ConsumeByTokenHash(
		ctx,
		domain.TokenPurposePasswordReset,
		hashActionToken(rawToken),
		time.Now().UTC(),
	)
	if err != nil {
		return mapTokenConsumeError(err)
	}

	user, err := s.userRepo.GetByID(ctx, consumed.UserID)
	if err != nil {
		return err
	}

	user.PasswordHash = newHash
	user.UpdatedAt = time.Now().UTC()
	if err := s.userRepo.Update(ctx, user); err != nil {
		return fmt.Errorf("error actualizando contraseña tras reset: %w", err)
	}

	if bulkDeleter, ok := s.sessionRepo.(ports.SessionBulkDeleter); ok {
		_ = bulkDeleter.DeleteByUserID(ctx, user.ID)
	}

	return nil
}

// ChangePassword permite al usuario autenticado actualizar su contraseña verificando su credencial vigente.
func (s *AuthService) ChangePassword(ctx context.Context, input ports.ChangePasswordInput) error {
	if input.UserID == uuid.Nil {
		return domain.ErrUnauthorized
	}
	if s.passwordHasher == nil {
		return fmt.Errorf("%w: password hasher no configurado", domain.ErrInternal)
	}

	user, err := s.userRepo.GetByID(ctx, input.UserID)
	if err != nil {
		return err
	}

	if strings.TrimSpace(user.PasswordHash) != "" {
		if input.CurrentPassword == "" {
			return domain.ErrCurrentPasswordInvalid
		}
		if err := s.passwordHasher.Compare(user.PasswordHash, input.CurrentPassword); err != nil {
			return domain.ErrCurrentPasswordInvalid
		}
		if input.CurrentPassword == input.NewPassword {
			return domain.ErrSamePassword
		}
	}

	newHash, err := s.passwordHasher.Hash(input.NewPassword)
	if err != nil {
		return err
	}

	user.PasswordHash = newHash
	user.UpdatedAt = time.Now().UTC()
	if err := s.userRepo.Update(ctx, user); err != nil {
		return fmt.Errorf("error actualizando contraseña: %w", err)
	}

	return nil
}

func (s *AuthService) issueAndSendVerificationEmail(ctx context.Context, user *domain.User) error {
	rawToken, err := generateOpaqueToken()
	if err != nil {
		return err
	}

	now := time.Now().UTC()
	if err := s.authTokenRepo.RevokeActiveByUser(ctx, user.ID, domain.TokenPurposeEmailVerification, now); err != nil {
		return fmt.Errorf("error revocando tokens previos de verificación: %w", err)
	}

	tok := domain.NewAuthToken(
		domain.NewUUIDv7(),
		user.ID,
		domain.TokenPurposeEmailVerification,
		hashActionToken(rawToken),
		s.emailVerifyTTL,
	)
	if err := s.authTokenRepo.Create(ctx, tok); err != nil {
		return fmt.Errorf("error almacenando token de verificación: %w", err)
	}

	if s.emailSender != nil {
		verifyURL := buildActionURL(s.appURL, "verify_token", rawToken)
		if err := s.emailSender.SendVerificationEmail(ctx, user.Email, user.FirstName, verifyURL, rawToken); err != nil {
			return fmt.Errorf("error enviando correo de verificación: %w", err)
		}
	}

	return nil
}

func (s *AuthService) issueSessionResult(
	ctx context.Context,
	user *domain.User,
	userAgent, clientIP string,
	isNewUser, verificationEmailSent bool,
) (*ports.AuthResult, error) {
	accessToken, err := generateOpaqueToken()
	if err != nil {
		return nil, fmt.Errorf("error al generar token de acceso: %w", err)
	}

	sessionID := domain.NewUUIDv7()
	session := domain.NewSession(sessionID, user.ID, accessToken, userAgent, clientIP)
	if err := s.sessionRepo.Save(ctx, session, domain.SessionTTL); err != nil {
		return nil, fmt.Errorf("error al registrar sesión activa: %w", err)
	}

	return &ports.AuthResult{
		User:                  toUserDTO(user),
		SessionID:             session.ID,
		AccessToken:           accessToken,
		ExpiresIn:             int64(domain.SessionTTL.Seconds()),
		IsNewUser:             isNewUser,
		VerificationEmailSent: verificationEmailSent,
	}, nil
}

func mapTokenConsumeError(err error) error {
	switch {
	case errors.Is(err, domain.ErrTokenExpired):
		return domain.ErrActionTokenExpired
	case errors.Is(err, domain.ErrTokenAlreadyUsed):
		return domain.ErrTokenAlreadyUsed
	case errors.Is(err, domain.ErrInvalidToken):
		return domain.ErrInvalidActionToken
	default:
		return err
	}
}

func normalizeAndValidateEmail(raw string) (string, error) {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	if trimmed == "" || len(trimmed) > 254 {
		return "", domain.ErrInvalidInput
	}
	parsed, err := mail.ParseAddress(trimmed)
	if err != nil || !strings.EqualFold(parsed.Address, trimmed) {
		return "", domain.ErrInvalidInput
	}
	parts := strings.SplitN(trimmed, "@", 2)
	if len(parts) != 2 || parts[0] == "" || !strings.Contains(parts[1], ".") {
		return "", domain.ErrInvalidInput
	}
	return trimmed, nil
}

func buildActionURL(appURL, paramName, token string) string {
	base := strings.TrimRight(strings.TrimSpace(appURL), "/")
	if base == "" {
		base = "http://localhost:3000"
	}
	q := url.Values{}
	q.Set(paramName, token)
	return base + "/?" + q.Encode()
}

// RefreshSession rota el token opaco y extiende la sesión si la actual sigue activa (RF-05)
func (s *AuthService) RefreshSession(ctx context.Context, currentToken string, userAgent, clientIP string) (*ports.AuthResult, error) {
	trimmedToken := strings.TrimSpace(currentToken)
	if trimmedToken == "" {
		return nil, domain.ErrInvalidToken
	}

	session, err := s.sessionRepo.GetByToken(ctx, trimmedToken)
	if err != nil {
		if errors.Is(err, domain.ErrSessionExpired) {
			return nil, domain.ErrSessionExpired
		}
		return nil, fmt.Errorf("error al consultar sesión activa: %w", err)
	}
	if session == nil || session.IsExpired() {
		return nil, domain.ErrSessionExpired
	}
	if session.UserID == uuid.Nil {
		return nil, domain.ErrInvalidToken
	}

	user, err := s.userRepo.GetByID(ctx, session.UserID)
	if err != nil {
		if errors.Is(err, domain.ErrUserNotFound) {
			return nil, domain.ErrUserNotFound
		}
		return nil, fmt.Errorf("error al consultar usuario de la sesión: %w", err)
	}

	if err := s.sessionRepo.Delete(ctx, session.ID); err != nil {
		return nil, fmt.Errorf("error al invalidar sesión anterior: %w", err)
	}

	newToken, err := generateOpaqueToken()
	if err != nil {
		return nil, fmt.Errorf("error al emitir nuevo token: %w", err)
	}

	newSessionID := domain.NewUUIDv7()
	newSession := domain.NewSession(newSessionID, user.ID, newToken, userAgent, clientIP)
	if err := s.sessionRepo.Save(ctx, newSession, domain.SessionTTL); err != nil {
		return nil, fmt.Errorf("error al almacenar nueva sesión: %w", err)
	}

	return &ports.AuthResult{
		User:        toUserDTO(user),
		SessionID:   newSession.ID,
		AccessToken: newToken,
		ExpiresIn:   int64(domain.SessionTTL.Seconds()),
		IsNewUser:   false,
	}, nil
}

// InvalidateSession destruye la sesión activa para cerrar sesión o por expulsión (RF-06)
func (s *AuthService) InvalidateSession(ctx context.Context, sessionID uuid.UUID) error {
	return s.sessionRepo.Delete(ctx, sessionID)
}

// InvalidateSessionByToken destruye de inmediato la sesión asociada a un token opaco durante el logout (RF-06).
func (s *AuthService) InvalidateSessionByToken(ctx context.Context, token string) error {
	trimmed := strings.TrimSpace(token)
	if trimmed == "" {
		return nil
	}

	session, err := s.sessionRepo.GetByToken(ctx, trimmed)
	if err != nil {
		if errors.Is(err, domain.ErrSessionExpired) {
			return nil
		}
		return fmt.Errorf("error al localizar sesión por token: %w", err)
	}
	if session == nil {
		return nil
	}

	return s.sessionRepo.Delete(ctx, session.ID)
}

// ValidateToken valida el token opaco contra el almacén de sesiones y resuelve Role/KYCStatus frescos desde base de datos.
func (s *AuthService) ValidateToken(ctx context.Context, token string) (*domain.UserClaims, error) {
	trimmed := strings.TrimSpace(token)
	if trimmed == "" {
		return nil, domain.ErrInvalidToken
	}

	session, err := s.sessionRepo.GetByToken(ctx, trimmed)
	if err != nil {
		if errors.Is(err, domain.ErrSessionExpired) {
			return nil, domain.ErrSessionExpired
		}
		return nil, fmt.Errorf("error al consultar sesión activa: %w", err)
	}
	if session == nil || session.IsExpired() {
		return nil, domain.ErrSessionExpired
	}
	if session.UserID == uuid.Nil {
		return nil, domain.ErrInvalidToken
	}

	user, err := s.userRepo.GetByID(ctx, session.UserID)
	if err != nil {
		if errors.Is(err, domain.ErrUserNotFound) {
			return nil, domain.ErrUnauthorized
		}
		return nil, fmt.Errorf("error al consultar estado vigente del usuario: %w", err)
	}
	if !user.Role.IsValid() || !user.KYCStatus.IsValid() {
		return nil, domain.ErrInvalidStatus
	}

	return &domain.UserClaims{
		UserID:    user.ID,
		SessionID: session.ID,
		Email:     user.Email,
		Role:      user.Role,
		KYCStatus: user.KYCStatus,
		IssuedAt:  session.CreatedAt.Unix(),
		ExpiresAt: session.ExpiresAt.Unix(),
	}, nil
}

// GetCurrentUser recupera el perfil vigente del usuario autenticado como DTO a través de la capa de servicio
func (s *AuthService) GetCurrentUser(ctx context.Context, userID uuid.UUID) (*ports.UserDTO, error) {
	if userID == uuid.Nil {
		return nil, domain.ErrUnauthorized
	}

	user, err := s.userRepo.GetByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if user == nil {
		return nil, domain.ErrUserNotFound
	}

	return toUserDTO(user), nil
}

func formatTimeRFC3339(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func formatOptionalTimeRFC3339(t *time.Time) *string {
	if t == nil || t.IsZero() {
		return nil
	}
	formatted := t.UTC().Format(time.RFC3339)
	return &formatted
}

func toUserDTO(u *domain.User) *ports.UserDTO {
	if u == nil {
		return nil
	}
	return &ports.UserDTO{
		ID:              u.ID,
		Email:           u.Email,
		EmailVerified:   u.EmailVerified,
		FirstName:       u.FirstName,
		LastName:        u.LastName,
		Phone:           u.Phone,
		AvatarURL:       u.AvatarURL,
		Provider:        u.Provider,
		Role:            u.Role,
		KYCStatus:       u.KYCStatus,
		IsDriverActive:  u.IsDriverActive,
		RatingAvg:       u.RatingAvg,
		RatingCount:     u.RatingCount,
		CanBookRides:    u.CanBookRides(),
		CanPublishRides: u.CanPublishRides(),
		CreatedAt:       formatTimeRFC3339(u.CreatedAt),
		UpdatedAt:       formatTimeRFC3339(u.UpdatedAt),
	}
}

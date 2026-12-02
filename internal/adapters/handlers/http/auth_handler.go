package http

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/adapters/handlers/http/middleware"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

// AuthService define el contrato mínimo de autenticación requerido por AuthHandler (SOLID · ISP).
type AuthService interface {
	LoginWithSocial(ctx context.Context, input ports.SocialAuthInput) (*ports.AuthResult, error)
	RegisterWithEmail(ctx context.Context, input ports.EmailRegisterInput) (*ports.AuthResult, error)
	LoginWithEmail(ctx context.Context, input ports.EmailLoginInput) (*ports.AuthResult, error)
	VerifyEmail(ctx context.Context, input ports.VerifyEmailInput) (*ports.UserDTO, error)
	ResendVerificationEmail(ctx context.Context, input ports.ResendVerificationInput) error
	ForgotPassword(ctx context.Context, input ports.ForgotPasswordInput) error
	ResetPassword(ctx context.Context, input ports.ResetPasswordInput) error
	ChangePassword(ctx context.Context, input ports.ChangePasswordInput) error
	RefreshSession(ctx context.Context, currentToken string, userAgent, clientIP string) (*ports.AuthResult, error)
	InvalidateSessionByToken(ctx context.Context, token string) error
	GetCurrentUser(ctx context.Context, userID uuid.UUID) (*ports.UserDTO, error)
}

// AuthHandler gestiona los endpoints HTTP de autenticación dual y perfil vigente.
type AuthHandler struct {
	authService AuthService
}

// NewAuthHandler construye el controlador de autenticación HTTP
func NewAuthHandler(authService AuthService) *AuthHandler {
	return &AuthHandler{
		authService: authService,
	}
}

type SocialLoginRequest struct {
	Provider domain.AuthProvider `json:"provider" binding:"required"`
	IDToken  string              `json:"id_token" binding:"required"`
}

type EmailRegisterRequest struct {
	Email     string          `json:"email" binding:"required"`
	Password  string          `json:"password" binding:"required"`
	FirstName string          `json:"first_name" binding:"required"`
	LastName  string          `json:"last_name" binding:"required"`
	Phone     string          `json:"phone"`
	Role      domain.UserRole `json:"role"`
}

type EmailLoginRequest struct {
	Email    string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required"`
}

type VerifyEmailRequest struct {
	Token string `json:"token" binding:"required"`
}

type ForgotPasswordRequest struct {
	Email string `json:"email" binding:"required"`
}

type ResetPasswordRequest struct {
	Token       string `json:"token" binding:"required"`
	NewPassword string `json:"new_password" binding:"required"`
}

type ChangePasswordRequest struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password" binding:"required"`
}

type RefreshTokenRequest struct {
	Token string `json:"token"`
}

type AuthUserResponse struct {
	ID             uuid.UUID           `json:"id"`
	Email          string              `json:"email"`
	EmailVerified  bool                `json:"email_verified"`
	FirstName      string              `json:"first_name"`
	LastName       string              `json:"last_name"`
	Phone          string              `json:"phone,omitempty"`
	AvatarURL      string              `json:"avatar_url,omitempty"`
	Provider       domain.AuthProvider `json:"provider,omitempty"`
	Role           domain.UserRole     `json:"role"`
	KYCStatus      domain.KYCStatus    `json:"kyc_status"`
	IsDriverActive bool                `json:"is_driver_active"`
	RatingAvg      float64             `json:"rating_avg"`
	RatingCount    int                 `json:"rating_count"`
	CreatedAt      string              `json:"created_at,omitempty"`
	UpdatedAt      string              `json:"updated_at,omitempty"`
}

type SocialLoginResponse struct {
	Message               string            `json:"message"`
	AccessToken           string            `json:"access_token"`
	TokenType             string            `json:"token_type"`
	ExpiresIn             int64             `json:"expires_in"`
	IsNewUser             bool              `json:"is_new_user"`
	VerificationEmailSent bool              `json:"verification_email_sent,omitempty"`
	User                  *AuthUserResponse `json:"user"`
}

type RefreshSessionResponse struct {
	Message     string            `json:"message"`
	AccessToken string            `json:"access_token"`
	TokenType   string            `json:"token_type"`
	ExpiresIn   int64             `json:"expires_in"`
	User        *AuthUserResponse `json:"user"`
}

type AuthCapabilitiesResponse struct {
	CanBookRides    bool `json:"can_book_rides"`
	CanPublishRides bool `json:"can_publish_rides"`
}

type AuthMeResponse struct {
	User         *AuthUserResponse        `json:"user"`
	Capabilities AuthCapabilitiesResponse `json:"capabilities"`
}

type AuthMessageResponse struct {
	Message string            `json:"message"`
	User    *AuthUserResponse `json:"user,omitempty"`
}

type LogoutResponse struct {
	Message string `json:"message"`
}

func toAuthUserResponse(user *ports.UserDTO) *AuthUserResponse {
	if user == nil {
		return nil
	}
	return &AuthUserResponse{
		ID:             user.ID,
		Email:          user.Email,
		EmailVerified:  user.EmailVerified,
		FirstName:      user.FirstName,
		LastName:       user.LastName,
		Phone:          user.Phone,
		AvatarURL:      user.AvatarURL,
		Provider:       user.Provider,
		Role:           user.Role,
		KYCStatus:      user.KYCStatus,
		IsDriverActive: user.IsDriverActive,
		RatingAvg:      user.RatingAvg,
		RatingCount:    user.RatingCount,
		CreatedAt:      user.CreatedAt,
		UpdatedAt:      user.UpdatedAt,
	}
}

// SocialLogin maneja la autenticación social con Google y Apple
// POST /v1/auth/social-login
func (h *AuthHandler) SocialLogin(c *gin.Context) {
	var req SocialLoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "parámetros inválidos en la solicitud", "INVALID_REQUEST_PARAMETERS")
		return
	}

	if !req.Provider.IsValid() || req.Provider == domain.ProviderEmail {
		RespondBadRequest(c, "proveedor de autenticación inválido", "INVALID_PROVIDER")
		return
	}

	result, err := h.authService.LoginWithSocial(c.Request.Context(), ports.SocialAuthInput{
		Provider:  req.Provider,
		IDToken:   req.IDToken,
		UserAgent: c.Request.UserAgent(),
		ClientIP:  c.ClientIP(),
	})
	if err != nil {
		respondError(c, err)
		return
	}

	statusCode := http.StatusOK
	if result.IsNewUser {
		statusCode = http.StatusCreated
	}

	c.JSON(statusCode, SocialLoginResponse{
		Message:     "autenticación exitosa",
		AccessToken: result.AccessToken,
		TokenType:   "Bearer",
		ExpiresIn:   result.ExpiresIn,
		IsNewUser:   result.IsNewUser,
		User:        toAuthUserResponse(result.User),
	})
}

// Register registra un nuevo usuario con correo electrónico y contraseña
// POST /v1/auth/register
func (h *AuthHandler) Register(c *gin.Context) {
	var req EmailRegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "parámetros inválidos para el registro", "INVALID_REQUEST_PARAMETERS")
		return
	}

	result, err := h.authService.RegisterWithEmail(c.Request.Context(), ports.EmailRegisterInput{
		Email:     req.Email,
		Password:  req.Password,
		FirstName: req.FirstName,
		LastName:  req.LastName,
		Phone:     req.Phone,
		Role:      req.Role,
		UserAgent: c.Request.UserAgent(),
		ClientIP:  c.ClientIP(),
	})
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusCreated, SocialLoginResponse{
		Message:               "cuenta registrada exitosamente; revisá tu correo para verificarla",
		AccessToken:           result.AccessToken,
		TokenType:             "Bearer",
		ExpiresIn:             result.ExpiresIn,
		IsNewUser:             result.IsNewUser,
		VerificationEmailSent: result.VerificationEmailSent,
		User:                  toAuthUserResponse(result.User),
	})
}

// Login autentica a un usuario registrado con correo electrónico y contraseña
// POST /v1/auth/login
func (h *AuthHandler) Login(c *gin.Context) {
	var req EmailLoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "ingresá tu correo electrónico y contraseña", "INVALID_REQUEST_PARAMETERS")
		return
	}

	result, err := h.authService.LoginWithEmail(c.Request.Context(), ports.EmailLoginInput{
		Email:     req.Email,
		Password:  req.Password,
		UserAgent: c.Request.UserAgent(),
		ClientIP:  c.ClientIP(),
	})
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, SocialLoginResponse{
		Message:     "autenticación exitosa",
		AccessToken: result.AccessToken,
		TokenType:   "Bearer",
		ExpiresIn:   result.ExpiresIn,
		IsNewUser:   false,
		User:        toAuthUserResponse(result.User),
	})
}

// VerifyEmail confirma la verificación de correo electrónico mediante token de un solo uso
// POST /v1/auth/verify-email
func (h *AuthHandler) VerifyEmail(c *gin.Context) {
	var req VerifyEmailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "el código de verificación es obligatorio", "INVALID_REQUEST_PARAMETERS")
		return
	}

	user, err := h.authService.VerifyEmail(c.Request.Context(), ports.VerifyEmailInput{
		Token: req.Token,
	})
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, AuthMessageResponse{
		Message: "correo electrónico verificado exitosamente",
		User:    toAuthUserResponse(user),
	})
}

// ResendVerification reenvía el correo de verificación al usuario autenticado
// POST /v1/auth/resend-verification
func (h *AuthHandler) ResendVerification(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "no autenticado", "UNAUTHORIZED")
		return
	}

	if err := h.authService.ResendVerificationEmail(c.Request.Context(), ports.ResendVerificationInput{
		UserID: userID,
	}); err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, AuthMessageResponse{
		Message: "si tu correo aún no estaba verificado, enviamos un nuevo enlace de confirmación",
	})
}

// ForgotPassword inicia el restablecimiento de contraseña sin revelar si el correo existe
// POST /v1/auth/forgot-password
func (h *AuthHandler) ForgotPassword(c *gin.Context) {
	var req ForgotPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "ingresá un correo electrónico válido", "INVALID_REQUEST_PARAMETERS")
		return
	}

	if err := h.authService.ForgotPassword(c.Request.Context(), ports.ForgotPasswordInput{
		Email: req.Email,
	}); err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, AuthMessageResponse{
		Message: "si el correo existe en Thumbi, enviamos instrucciones para restablecer tu contraseña",
	})
}

// ResetPassword aplica una nueva contraseña utilizando un token de un solo uso
// POST /v1/auth/reset-password
func (h *AuthHandler) ResetPassword(c *gin.Context) {
	var req ResetPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "token y nueva contraseña válidos son obligatorios", "INVALID_REQUEST_PARAMETERS")
		return
	}

	if err := h.authService.ResetPassword(c.Request.Context(), ports.ResetPasswordInput{
		Token:       req.Token,
		NewPassword: req.NewPassword,
	}); err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, AuthMessageResponse{
		Message: "contraseña restablecida exitosamente; ya podés iniciar sesión",
	})
}

// ChangePassword permite al usuario autenticado actualizar su contraseña
// POST /v1/auth/change-password
func (h *AuthHandler) ChangePassword(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "no autenticado", "UNAUTHORIZED")
		return
	}

	var req ChangePasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "la nueva contraseña es obligatoria", "INVALID_REQUEST_PARAMETERS")
		return
	}

	if err := h.authService.ChangePassword(c.Request.Context(), ports.ChangePasswordInput{
		UserID:          userID,
		CurrentPassword: req.CurrentPassword,
		NewPassword:     req.NewPassword,
	}); err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, AuthMessageResponse{
		Message: "contraseña actualizada exitosamente",
	})
}

// Refresh maneja la renovación o re-autenticación de sesión (RF-05)
// POST /v1/auth/refresh
func (h *AuthHandler) Refresh(c *gin.Context) {
	var req RefreshTokenRequest
	_ = c.ShouldBindJSON(&req)

	currentToken := req.Token
	if currentToken == "" {
		authHeader := c.GetHeader("Authorization")
		parts := strings.SplitN(authHeader, " ", 2)
		if len(parts) == 2 && strings.EqualFold(parts[0], "Bearer") {
			currentToken = strings.TrimSpace(parts[1])
		}
	}

	if currentToken == "" {
		RespondBadRequest(c, "debe proporcionar el token actual a renovar", "MISSING_TOKEN")
		return
	}

	result, err := h.authService.RefreshSession(c.Request.Context(), currentToken, c.Request.UserAgent(), c.ClientIP())
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, RefreshSessionResponse{
		Message:     "sesión extendida exitosamente",
		AccessToken: result.AccessToken,
		TokenType:   "Bearer",
		ExpiresIn:   result.ExpiresIn,
		User:        toAuthUserResponse(result.User),
	})
}

// Me obtiene el perfil del usuario autenticado y su estado KYC a través de AuthService (RF-13)
// GET /v1/auth/me
func (h *AuthHandler) Me(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "no autenticado", "UNAUTHORIZED")
		return
	}

	user, err := h.authService.GetCurrentUser(c.Request.Context(), userID)
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, AuthMeResponse{
		User: toAuthUserResponse(user),
		Capabilities: AuthCapabilitiesResponse{
			CanBookRides:    user.CanBookRides,
			CanPublishRides: user.CanPublishRides,
		},
	})
}

// Logout destruye la sesión activa de forma inmediata por token opaco
// POST /v1/auth/logout
func (h *AuthHandler) Logout(c *gin.Context) {
	authHeader := c.GetHeader("Authorization")
	parts := strings.SplitN(authHeader, " ", 2)
	if len(parts) == 2 && strings.EqualFold(parts[0], "Bearer") && h.authService != nil {
		token := strings.TrimSpace(parts[1])
		_ = h.authService.InvalidateSessionByToken(c.Request.Context(), token)
	}

	c.JSON(http.StatusOK, LogoutResponse{
		Message: "sesión cerrada exitosamente",
	})
}

package http

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/adapters/handlers/http/middleware"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

// KYCService define el contrato mínimo requerido por KYCHandler (SOLID · ISP).
type KYCService interface {
	SubmitVerification(ctx context.Context, input ports.KYCSubmissionInput) (*ports.KYCDTO, error)
	GetStatus(ctx context.Context, userID uuid.UUID) (*ports.KYCDTO, error)
	ListPendingVerifications(ctx context.Context, limit, offset int) ([]*ports.KYCDTO, error)
	ResolveVerification(ctx context.Context, kycID, adminID uuid.UUID, approved bool, reason string) (*ports.KYCDTO, error)
}

type KYCHandler struct {
	kycService KYCService
}

func NewKYCHandler(kycService KYCService) *KYCHandler {
	return &KYCHandler{kycService: kycService}
}

type KYCSubmissionRequest struct {
	DocumentType     string `json:"document_type" binding:"required"` // DNI, PASAPORTE, CEDULA
	DocumentNumber   string `json:"document_number" binding:"required"`
	FrontImageBase64 string `json:"front_image_base64" binding:"required"`
	BackImageBase64  string `json:"back_image_base64" binding:"required"`
	Selfie3DBase64   string `json:"selfie_3d_base64" binding:"required"`
}

type KYCAdminResolutionRequest struct {
	Approved bool   `json:"approved"`
	Reason   string `json:"reason"`
}

type KYCAdminResponse struct {
	ID              uuid.UUID        `json:"id"`
	UserID          uuid.UUID        `json:"user_id"`
	DocumentType    string           `json:"document_type"`
	DocumentNumber  string           `json:"document_number"`
	FrontImageRef   string           `json:"front_image_ref,omitempty"`
	BackImageRef    string           `json:"back_image_ref,omitempty"`
	Selfie3DRef     string           `json:"selfie_3d_ref,omitempty"`
	Status          domain.KYCStatus `json:"status"`
	RejectionReason string           `json:"rejection_reason,omitempty"`
	ReviewedBy      *uuid.UUID       `json:"reviewed_by,omitempty"`
	ReviewedAt      *string          `json:"reviewed_at,omitempty"`
	CreatedAt       string           `json:"created_at"`
	UpdatedAt       string           `json:"updated_at"`
}

func toKYCAdminResponse(k *ports.KYCDTO) *KYCAdminResponse {
	if k == nil {
		return nil
	}
	return &KYCAdminResponse{
		ID:              k.ID,
		UserID:          k.UserID,
		DocumentType:    k.DocumentType,
		DocumentNumber:  k.DocumentNumber,
		FrontImageRef:   k.FrontImageURL,
		BackImageRef:    k.BackImageURL,
		Selfie3DRef:     k.Selfie3DURL,
		Status:          k.Status,
		RejectionReason: k.RejectionReason,
		ReviewedBy:      k.ReviewedBy,
		ReviewedAt:      k.ReviewedAt,
		CreatedAt:       k.CreatedAt,
		UpdatedAt:       k.UpdatedAt,
	}
}

// Submit procesa la carga de documentación de identidad y la envía a revisión manual piloto.
// POST /v1/kyc/submit
func (h *KYCHandler) Submit(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}

	var req KYCSubmissionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "datos de verificación documental incompletos o inválidos", "INVALID_KYC_PAYLOAD")
		return
	}

	kyc, err := h.kycService.SubmitVerification(c.Request.Context(), ports.KYCSubmissionInput{
		UserID:           userID,
		DocumentType:     req.DocumentType,
		DocumentNumber:   req.DocumentNumber,
		FrontImageBase64: req.FrontImageBase64,
		BackImageBase64:  req.BackImageBase64,
		Selfie3DBase64:   req.Selfie3DBase64,
	})

	if err != nil {
		switch {
		case errors.Is(err, domain.ErrKYCAlreadyApproved):
			c.JSON(http.StatusConflict, gin.H{
				"error":      "La identidad del usuario ya ha sido verificada y aprobada previamente",
				"code":       "KYC_ALREADY_APPROVED",
				"status":     domain.KYCStatusApproved,
				"request_id": middleware.GetRequestID(c),
			})
			return

		case errors.Is(err, domain.ErrKYCInManualReview):
			c.JSON(http.StatusLocked, gin.H{
				"error":      "Tu trámite se encuentra actualmente en revisión manual. Te notificaremos cuando se complete el análisis.",
				"code":       "PENDING_MANUAL_REVIEW",
				"status":     domain.KYCStatusPendingManualReview,
				"request_id": middleware.GetRequestID(c),
			})
			return

		default:
			respondError(c, err)
			return
		}
	}

	c.JSON(http.StatusCreated, gin.H{
		"message":         "Documentación enviada a revisión manual. Te notificaremos cuando finalice la validación.",
		"status":          kyc.Status,
		"kyc_id":          kyc.ID,
		"document_type":   kyc.DocumentType,
		"document_number": kyc.DocumentNumber,
		"updated_at":      kyc.UpdatedAt,
	})
}

// Status consulta el estado de la verificación KYC del usuario autenticado.
// GET /v1/kyc/status
func (h *KYCHandler) Status(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}

	kyc, err := h.kycService.GetStatus(c.Request.Context(), userID)
	if err != nil {
		if errors.Is(err, domain.ErrUserNotFound) || errors.Is(err, domain.ErrKYCNotFound) {
			c.JSON(http.StatusOK, gin.H{
				"status":    domain.KYCStatusNotStarted,
				"can_retry": true,
			})
			return
		}
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"kyc_id":            kyc.ID,
		"document_type":     kyc.DocumentType,
		"document_number":   kyc.DocumentNumber,
		"status":            kyc.Status,
		"retry_count":       kyc.RetryCount,
		"remaining_retries": kyc.RemainingRetries,
		"can_retry":         kyc.CanRetry,
		"rejection_reason":  kyc.RejectionReason,
		"reviewed_at":       kyc.ReviewedAt,
		"updated_at":        kyc.UpdatedAt,
	})
}

// ListPending devuelve la cola de verificaciones KYC pendientes de revisión manual (solo ADMIN).
// GET /v1/admin/kyc/pending
func (h *KYCHandler) ListPending(c *gin.Context) {
	limit, offset := parsePaginationParams(c)
	items, err := h.kycService.ListPendingVerifications(c.Request.Context(), limit, offset)
	if err != nil {
		respondError(c, err)
		return
	}

	res := make([]*KYCAdminResponse, 0, len(items))
	for _, item := range items {
		res = append(res, toKYCAdminResponse(item))
	}

	c.JSON(http.StatusOK, gin.H{
		"items": res,
		"count": len(res),
	})
}

// Resolve aprueba o rechaza manualmente una verificación KYC pendiente (solo ADMIN).
// POST /v1/admin/kyc/:id/resolve
func (h *KYCHandler) Resolve(c *gin.Context) {
	adminID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}

	rawID := strings.TrimSpace(c.Param("id"))
	kycID, err := domain.ParseUUID(rawID)
	if err != nil {
		RespondBadRequest(c, "id de verificación KYC inválido", "INVALID_KYC_ID")
		return
	}

	var req KYCAdminResolutionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "cuerpo de resolución KYC inválido", "INVALID_KYC_RESOLUTION_PAYLOAD")
		return
	}

	updated, err := h.kycService.ResolveVerification(c.Request.Context(), kycID, adminID, req.Approved, req.Reason)
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Resolución KYC registrada y usuario notificado.",
		"status":  updated.Status,
		"kyc":     toKYCAdminResponse(updated),
	})
}

func parsePaginationParams(c *gin.Context) (int, int) {
	limit := 50
	offset := 0
	if rawLimit := strings.TrimSpace(c.Query("limit")); rawLimit != "" {
		if parsed, err := strconv.Atoi(rawLimit); err == nil && parsed > 0 && parsed <= 100 {
			limit = parsed
		}
	}
	if rawOffset := strings.TrimSpace(c.Query("offset")); rawOffset != "" {
		if parsed, err := strconv.Atoi(rawOffset); err == nil && parsed >= 0 {
			offset = parsed
		}
	}
	return limit, offset
}

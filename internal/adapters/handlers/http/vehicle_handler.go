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

// VehicleService define el contrato mínimo requerido por VehicleHandler (SOLID · ISP).
type VehicleService interface {
	RegisterVehicle(ctx context.Context, input ports.VehicleRegistrationInput) (*ports.VehicleDTO, error)
	GetVehicleStatus(ctx context.Context, userID uuid.UUID) (*ports.VehicleDTO, error)
	ListUserVehicles(ctx context.Context, userID uuid.UUID) ([]*ports.VehicleDTO, error)
	SetActiveVehicle(ctx context.Context, userID, vehicleID uuid.UUID) ([]*ports.VehicleDTO, error)
	ListPendingVehicles(ctx context.Context, limit, offset int) ([]*ports.VehicleDTO, error)
	ResolveVehicle(ctx context.Context, vehicleID uuid.UUID, adminID *uuid.UUID, approved bool, reason string) (*ports.VehicleDTO, error)
	ProcessAsyncResolution(ctx context.Context, vehicleID uuid.UUID, approved bool, reason string) error
}

type VehicleHandler struct {
	vehicleService VehicleService
}

func NewVehicleHandler(vehicleService VehicleService) *VehicleHandler {
	return &VehicleHandler{vehicleService: vehicleService}
}

type VehicleRegistrationRequest struct {
	Brand               string `json:"brand" binding:"required"`
	Model               string `json:"model" binding:"required"`
	Year                int    `json:"year" binding:"required"`
	PlateNumber         string `json:"plate_number" binding:"required"`
	Color               string `json:"color" binding:"required"`
	SeatCapacity        int    `json:"seat_capacity" binding:"required,min=1,max=8"`
	DriverLicenseBase64 string `json:"driver_license_base64" binding:"required"`
	VehicleCedulaBase64 string `json:"vehicle_cedula_base64" binding:"required"`
	InsuranceBase64     string `json:"insurance_base64" binding:"required"`
}

type AsyncResolutionRequest struct {
	Approved bool   `json:"approved"`
	Reason   string `json:"reason"`
}

// VehicleResponse DTO HTTP con la proyección pública de un vehículo registrado
type VehicleResponse struct {
	ID                 uuid.UUID            `json:"id"`
	UserID             uuid.UUID            `json:"user_id"`
	Brand              string               `json:"brand"`
	Model              string               `json:"model"`
	Year               int                  `json:"year"`
	PlateNumber        string               `json:"plate_number"`
	Color              string               `json:"color"`
	SeatCapacity       int                  `json:"seat_capacity"`
	DriverLicenseURL   string               `json:"driver_license_url"`
	VehicleCedulaURL   string               `json:"vehicle_cedula_url"`
	InsurancePolicyURL string               `json:"insurance_policy_url,omitempty"`
	IsActive           bool                 `json:"is_active"`
	Status             domain.VehicleStatus `json:"status"`
	RejectionReason    string               `json:"rejection_reason,omitempty"`
	ReviewedBy         *uuid.UUID           `json:"reviewed_by,omitempty"`
	VerifiedAt         *string              `json:"verified_at,omitempty"`
	CreatedAt          string               `json:"created_at"`
	UpdatedAt          string               `json:"updated_at"`
}

func toVehicleResponse(v *ports.VehicleDTO) *VehicleResponse {
	if v == nil {
		return nil
	}
	return &VehicleResponse{
		ID:                 v.ID,
		UserID:             v.UserID,
		Brand:              v.Brand,
		Model:              v.Model,
		Year:               v.Year,
		PlateNumber:        v.PlateNumber,
		Color:              v.Color,
		SeatCapacity:       v.SeatCapacity,
		DriverLicenseURL:   v.DriverLicenseURL,
		VehicleCedulaURL:   v.VehicleCedulaURL,
		InsurancePolicyURL: v.InsurancePolicyURL,
		IsActive:           v.IsActive,
		Status:             v.Status,
		RejectionReason:    v.RejectionReason,
		ReviewedBy:         v.ReviewedBy,
		VerifiedAt:         v.VerifiedAt,
		CreatedAt:          v.CreatedAt,
		UpdatedAt:          v.UpdatedAt,
	}
}

// Register registra el vehículo en estado PENDING_VERIFICATION (RF-10, RF-11)
// POST /v1/vehicles/register
func (h *VehicleHandler) Register(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}

	var req VehicleRegistrationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "datos del vehículo o documentación incompletos", "INVALID_VEHICLE_PAYLOAD")
		return
	}

	vehicle, err := h.vehicleService.RegisterVehicle(c.Request.Context(), ports.VehicleRegistrationInput{
		UserID:              userID,
		Brand:               req.Brand,
		Model:               req.Model,
		Year:                req.Year,
		PlateNumber:         req.PlateNumber,
		Color:               req.Color,
		SeatCapacity:        req.SeatCapacity,
		DriverLicenseBase64: req.DriverLicenseBase64,
		VehicleCedulaBase64: req.VehicleCedulaBase64,
		InsuranceBase64:     req.InsuranceBase64,
	})
	if err != nil {
		respondError(c, err)
		return
	}

	// RF-11: Se registra en estado PENDING_VERIFICATION para revisión manual o webhook
	c.JSON(http.StatusCreated, gin.H{
		"message": "Solicitud de alta de vehículo registrada con éxito. La documentación ha ingresado en trámite de verificación.",
		"status":  vehicle.Status, // PENDING_VERIFICATION
		"vehicle": toVehicleResponse(vehicle),
	})
}

// Status consulta el estado de los vehículos del usuario (RF-13)
// GET /v1/vehicles/status
func (h *VehicleHandler) Status(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}

	vehicles, err := h.vehicleService.ListUserVehicles(c.Request.Context(), userID)
	if err != nil {
		respondError(c, err)
		return
	}
	if len(vehicles) == 0 {
		c.JSON(http.StatusOK, gin.H{
			"has_vehicle": false,
			"status":      "NONE",
			"vehicles":    []*VehicleResponse{},
		})
		return
	}

	primary := vehicles[0]
	for _, v := range vehicles {
		if v.IsActive {
			primary = v
			break
		}
	}

	responses := make([]*VehicleResponse, 0, len(vehicles))
	for _, v := range vehicles {
		responses = append(responses, toVehicleResponse(v))
	}

	c.JSON(http.StatusOK, gin.H{
		"has_vehicle": true,
		"status":      primary.Status,
		"vehicle":     toVehicleResponse(primary),
		"vehicles":    responses,
	})
}

// SetActive activa un vehículo aprobado del usuario autenticado.
// POST /v1/vehicles/:id/active
func (h *VehicleHandler) SetActive(c *gin.Context) {
	userID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}

	rawVehicleID := strings.TrimSpace(c.Param("id"))
	vehicleID, err := domain.ParseUUID(rawVehicleID)
	if err != nil {
		RespondBadRequest(c, "id de vehículo con formato UUID inválido", "INVALID_VEHICLE_ID")
		return
	}

	vehicles, err := h.vehicleService.SetActiveVehicle(c.Request.Context(), userID, vehicleID)
	if err != nil {
		respondError(c, err)
		return
	}

	responses := make([]*VehicleResponse, 0, len(vehicles))
	var activeResp *VehicleResponse
	for _, v := range vehicles {
		resp := toVehicleResponse(v)
		responses = append(responses, resp)
		if v.IsActive {
			activeResp = resp
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"message":  "Vehículo activo actualizado.",
		"vehicle":  activeResp,
		"vehicles": responses,
	})
}

// ListPending devuelve la cola de vehículos en estado PENDING_VERIFICATION para revisión manual (solo ADMIN).
// GET /v1/admin/vehicles/pending
func (h *VehicleHandler) ListPending(c *gin.Context) {
	limit, offset := parsePaginationParams(c)
	vehicles, err := h.vehicleService.ListPendingVehicles(c.Request.Context(), limit, offset)
	if err != nil {
		respondError(c, err)
		return
	}

	items := make([]*VehicleResponse, 0, len(vehicles))
	for _, v := range vehicles {
		items = append(items, toVehicleResponse(v))
	}

	c.JSON(http.StatusOK, gin.H{
		"items": items,
		"count": len(items),
	})
}

// Resolve aprueba o rechaza manualmente un vehículo pendiente de validación (solo ADMIN).
// POST /v1/admin/vehicles/:id/resolve
func (h *VehicleHandler) Resolve(c *gin.Context) {
	adminID, exists := middleware.GetUserID(c)
	if !exists {
		RespondUnauthorized(c, "usuario no autenticado", "UNAUTHORIZED")
		return
	}

	rawVehicleID := strings.TrimSpace(c.Param("id"))
	vehicleID, err := domain.ParseUUID(rawVehicleID)
	if err != nil {
		RespondBadRequest(c, "id de vehículo con formato UUID inválido", "INVALID_VEHICLE_ID")
		return
	}

	var req AsyncResolutionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "cuerpo de resolución inválido", "INVALID_RESOLUTION_PAYLOAD")
		return
	}

	reason := strings.TrimSpace(req.Reason)
	if !req.Approved && reason == "" {
		reason = "Documentación no aprobada en revisión manual"
	}

	updated, err := h.vehicleService.ResolveVehicle(c.Request.Context(), vehicleID, &adminID, req.Approved, reason)
	if err != nil {
		respondError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Resolución vehicular registrada y usuario notificado.",
		"status":  updated.Status,
		"vehicle": toVehicleResponse(updated),
	})
}

// ProcessResolution recibe la resolución asíncrona del trámite vía webhook firmado (RF-12, RF-13)
// POST /v1/vehicles/:id/resolution (protegido por WebhookAuthMiddleware)
func (h *VehicleHandler) ProcessResolution(c *gin.Context) {
	rawVehicleID := strings.TrimSpace(c.Param("id"))
	if rawVehicleID == "" {
		RespondBadRequest(c, "id de vehículo requerido", "MISSING_VEHICLE_ID")
		return
	}
	vehicleID, err := domain.ParseUUID(rawVehicleID)
	if err != nil {
		RespondBadRequest(c, "id de vehículo con formato UUID inválido", "INVALID_VEHICLE_ID")
		return
	}

	var req AsyncResolutionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		RespondBadRequest(c, "cuerpo de resolución inválido", "INVALID_RESOLUTION_PAYLOAD")
		return
	}

	reason := strings.TrimSpace(req.Reason)
	if !req.Approved && reason == "" {
		reason = "Documentación no aprobada en trámite de validación vehicular"
	}

	if err := h.vehicleService.ProcessAsyncResolution(c.Request.Context(), vehicleID, req.Approved, reason); err != nil {
		respondError(c, err)
		return
	}

	resolutionStatus := domain.VehicleStatusApproved
	if !req.Approved {
		resolutionStatus = domain.VehicleStatusRejected
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Resolución procesada y usuario notificado.",
		"status":  resolutionStatus,
	})
}

package domain

import (
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
)

// VehicleStatus define el estado de tramitación asíncrona del vehículo (RF-11, RF-12)
type VehicleStatus string

const (
	VehicleStatusPendingVerification VehicleStatus = "PENDING_VERIFICATION"
	VehicleStatusApproved            VehicleStatus = "APPROVED"
	VehicleStatusRejected            VehicleStatus = "REJECTED"
)

// IsValid verifica que el estado del vehículo pertenezca a los valores válidos del dominio.
func (s VehicleStatus) IsValid() bool {
	return s == VehicleStatusPendingVerification || s == VehicleStatusApproved || s == VehicleStatusRejected
}

// String retorna la representación textual del estado del vehículo.
func (s VehicleStatus) String() string {
	return string(s)
}

// NormalizeAndValidatePlate limpia espacios/guiones, convierte a mayúsculas y valida el formato alfanumérico de patente.
func NormalizeAndValidatePlate(raw string) (string, error) {
	trimmed := strings.ToUpper(strings.TrimSpace(raw))
	var builder strings.Builder
	for _, r := range trimmed {
		if r == ' ' || r == '-' {
			continue
		}
		if (r < 'A' || r > 'Z') && (r < '0' || r > '9') {
			return "", ErrInvalidVehicleData
		}
		builder.WriteRune(r)
	}
	normalized := builder.String()
	if len(normalized) < 6 || len(normalized) > 8 {
		return "", ErrInvalidVehicleData
	}
	hasLetter := false
	hasDigit := false
	for _, r := range normalized {
		if unicode.IsLetter(r) {
			hasLetter = true
		} else if unicode.IsDigit(r) {
			hasDigit = true
		}
	}
	if !hasLetter || !hasDigit {
		return "", ErrInvalidVehicleData
	}
	return normalized, nil
}

// Vehicle representa el automóvil y la documentación de conducción presentada (RF-10, RF-11, RF-12, RF-13)
type Vehicle struct {
	ID                 uuid.UUID     `json:"id"`
	UserID             uuid.UUID     `json:"user_id"`
	Brand              string        `json:"brand"`              // Ej: Toyota
	Model              string        `json:"model"`              // Ej: Corolla
	Year               int           `json:"year"`               // Ej: 2022
	PlateNumber        string        `json:"plate_number"`       // Ej: AB123CD
	Color              string        `json:"color"`              // Ej: Blanco
	SeatCapacity       int           `json:"seat_capacity"`      // Capacidad de pasajeros
	DriverLicenseURL   string        `json:"driver_license_url"` // Foto de Licencia de Conducir
	VehicleCedulaURL   string        `json:"vehicle_cedula_url"` // Cédula de Identificación del Vehículo
	InsurancePolicyURL string        `json:"insurance_policy_url,omitempty"`
	IsActive           bool          `json:"is_active"`
	Status             VehicleStatus `json:"status"`
	RejectionReason    string        `json:"rejection_reason,omitempty"`
	ReviewedBy         *uuid.UUID    `json:"reviewed_by,omitempty"`
	VerifiedAt         *time.Time    `json:"verified_at,omitempty"`
	CreatedAt          time.Time     `json:"created_at"`
	UpdatedAt          time.Time     `json:"updated_at"`
}

// NewVehicle crea una nueva solicitud de registro de vehículo en estado PENDING_VERIFICATION (RF-11)
func NewVehicle(id, userID uuid.UUID, brand, model string, year int, plate, color string, seats int, licenseURL, cedulaURL, insuranceURL string, isActive bool) *Vehicle {
	now := time.Now().UTC()
	return &Vehicle{
		ID:                 id,
		UserID:             userID,
		Brand:              brand,
		Model:              model,
		Year:               year,
		PlateNumber:        plate,
		Color:              color,
		SeatCapacity:       seats,
		DriverLicenseURL:   licenseURL,
		VehicleCedulaURL:   cedulaURL,
		InsurancePolicyURL: insuranceURL,
		IsActive:           isActive,
		Status:             VehicleStatusPendingVerification, // RF-11: Se registra en estado PENDING_VERIFICATION
		CreatedAt:          now,
		UpdatedAt:          now,
	}
}

// Approve marca la verificación del vehículo como aprobada (RF-12)
func (v *Vehicle) Approve() {
	v.ApproveByAdmin(nil)
}

// ApproveByAdmin marca la verificación del vehículo como aprobada dejando traza del revisor si fue manual.
func (v *Vehicle) ApproveByAdmin(adminID *uuid.UUID) {
	now := time.Now().UTC()
	v.Status = VehicleStatusApproved
	v.RejectionReason = ""
	v.ReviewedBy = adminID
	v.VerifiedAt = &now
	v.UpdatedAt = now
}

// Reject marca la verificación del vehículo como rechazada con su motivo (RF-12)
func (v *Vehicle) Reject(reason string) {
	v.RejectByAdmin(nil, reason)
}

// RejectByAdmin marca la verificación del vehículo como rechazada y desactiva el vehículo para publicar viajes.
func (v *Vehicle) RejectByAdmin(adminID *uuid.UUID, reason string) {
	now := time.Now().UTC()
	v.Status = VehicleStatusRejected
	v.IsActive = false
	v.RejectionReason = strings.TrimSpace(reason)
	v.ReviewedBy = adminID
	v.UpdatedAt = now
}

// IsReadyForPublishing confirma si el vehículo cuenta con la aprobación necesaria y está activo para publicar viajes
func (v *Vehicle) IsReadyForPublishing() bool {
	return v.Status == VehicleStatusApproved && v.IsActive
}

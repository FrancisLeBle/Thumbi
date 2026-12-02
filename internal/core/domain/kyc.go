package domain

import (
	"strings"
	"time"

	"github.com/google/uuid"
)

// MaxKYCRetries establece el límite estricto de reintentos automatizados permitidos (RF-08)
const MaxKYCRetries = 3

// LivenessScoreThreshold umbral mínimo de confianza para la selfie 3D
const LivenessScoreThreshold = 0.85

// NormalizeAndValidateDocumentType normaliza y valida los tipos de documento aceptados para KYC.
func NormalizeAndValidateDocumentType(docType string) (string, error) {
	normalized := strings.ToUpper(strings.TrimSpace(docType))
	switch normalized {
	case "DNI":
		return "DNI", nil
	case "PASAPORTE", "PASSPORT":
		return "PASAPORTE", nil
	case "CEDULA", "CÉDULA":
		return "CEDULA", nil
	default:
		return "", ErrInvalidInput
	}
}

// KYCVerification representa el proceso de validación documental y de identidad (RF-07, RF-08, RF-09)
type KYCVerification struct {
	ID              uuid.UUID  `json:"id"`
	UserID          uuid.UUID  `json:"user_id"`
	DocumentType    string     `json:"document_type"` // DNI, PASAPORTE, CEDULA
	DocumentNumber  string     `json:"document_number"`
	FrontImageURL   string     `json:"front_image_url"`
	BackImageURL    string     `json:"back_image_url"`
	Selfie3DURL     string     `json:"selfie_3d_url"`
	LivenessScore   float64    `json:"liveness_score"`
	RetryCount      int        `json:"retry_count"`
	Status          KYCStatus  `json:"status"`
	RejectionReason string     `json:"rejection_reason,omitempty"`
	ReviewedBy      *uuid.UUID `json:"reviewed_by,omitempty"`
	ReviewedAt      *time.Time `json:"reviewed_at,omitempty"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

// NewKYCVerification inicia una nueva solicitud de verificación en revisión manual piloto
func NewKYCVerification(id, userID uuid.UUID, docType, docNumber, frontURL, backURL, selfieURL string) *KYCVerification {
	now := time.Now().UTC()
	return &KYCVerification{
		ID:             id,
		UserID:         userID,
		DocumentType:   docType,
		DocumentNumber: docNumber,
		FrontImageURL:  frontURL,
		BackImageURL:   backURL,
		Selfie3DURL:    selfieURL,
		LivenessScore:  0.0,
		RetryCount:     0,
		Status:         KYCStatusPendingManualReview,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
}

// ResubmitForManualReview actualiza los documentos de un trámite rechazado para una nueva revisión manual.
func (k *KYCVerification) ResubmitForManualReview(docType, docNumber, frontURL, backURL, selfieURL string) {
	now := time.Now().UTC()
	k.DocumentType = docType
	k.DocumentNumber = docNumber
	k.FrontImageURL = frontURL
	k.BackImageURL = backURL
	k.Selfie3DURL = selfieURL
	k.Status = KYCStatusPendingManualReview
	k.RejectionReason = ""
	k.ReviewedBy = nil
	k.ReviewedAt = nil
	k.UpdatedAt = now
}

// Approve marca la verificación como exitosa
func (k *KYCVerification) Approve(score float64) {
	k.LivenessScore = score
	k.Status = KYCStatusApproved
	k.RejectionReason = ""
	k.UpdatedAt = time.Now().UTC()
}

// ApproveManual registra la aprobación manual emitida por un administrador.
func (k *KYCVerification) ApproveManual(adminID uuid.UUID) {
	now := time.Now().UTC()
	k.Status = KYCStatusApproved
	k.RejectionReason = ""
	k.ReviewedBy = &adminID
	k.ReviewedAt = &now
	k.UpdatedAt = now
}

// RejectManual registra el rechazo manual emitido por un administrador junto con su motivo.
func (k *KYCVerification) RejectManual(adminID uuid.UUID, reason string) {
	now := time.Now().UTC()
	k.Status = KYCStatusRejected
	k.RejectionReason = strings.TrimSpace(reason)
	k.ReviewedBy = &adminID
	k.ReviewedAt = &now
	k.UpdatedAt = now
}

// RecordFailure incrementa el contador de reintentos y determina si pasa a PENDING_MANUAL_REVIEW (RF-08, RF-09)
func (k *KYCVerification) RecordFailure(reason string, score float64) error {
	k.LivenessScore = score
	k.RetryCount++
	k.RejectionReason = reason
	k.UpdatedAt = time.Now().UTC()

	// RF-09: Al superar los 3 reintentos fallidos, marcar en PENDING_MANUAL_REVIEW
	if k.RetryCount >= MaxKYCRetries {
		k.Status = KYCStatusPendingManualReview
		return ErrMaxRetriesExceeded
	}

	// RF-08: Permitir reintentos manteniéndolo como REJECTED transitorio o PENDING
	k.Status = KYCStatusRejected
	return nil
}

// CanRetry verifica si el usuario aún puede realizar un intento automatizado
func (k *KYCVerification) CanRetry() bool {
	return k.RetryCount < MaxKYCRetries && k.Status != KYCStatusPendingManualReview && k.Status != KYCStatusApproved
}

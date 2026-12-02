package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

// KYCService implementa los casos de uso de verificación documental manual ($0 costo inicial) y resolución administrativa.
type KYCService struct {
	userRepo   ports.UserRepository
	kycRepo    ports.KYCRepository
	docStorage ports.DocumentStorage
	notifier   ports.Notifier
}

// NewKYCService construye una nueva instancia del servicio de KYC manual.
func NewKYCService(
	userRepo ports.UserRepository,
	kycRepo ports.KYCRepository,
	docStorage ports.DocumentStorage,
	notifier ports.Notifier,
) *KYCService {
	return &KYCService{
		userRepo:   userRepo,
		kycRepo:    kycRepo,
		docStorage: docStorage,
		notifier:   notifier,
	}
}

// SubmitVerification recibe DNI/documento + selfie del usuario, almacena los archivos en DocumentStorage ($0)
// y deja el trámite en estado PENDING_MANUAL_REVIEW para evaluación por un administrador.
func (s *KYCService) SubmitVerification(ctx context.Context, input ports.KYCSubmissionInput) (*ports.KYCDTO, error) {
	if s.docStorage == nil {
		return nil, fmt.Errorf("document storage no configurado")
	}

	user, err := s.userRepo.GetByID(ctx, input.UserID)
	if err != nil {
		return nil, domain.ErrUserNotFound
	}

	if !user.EmailVerified {
		return nil, domain.ErrEmailNotVerified
	}

	if user.KYCStatus == domain.KYCStatusApproved {
		return nil, domain.ErrKYCAlreadyApproved
	}

	if user.KYCStatus == domain.KYCStatusPendingManualReview || user.KYCStatus == domain.KYCStatusPending {
		return nil, domain.ErrKYCInManualReview
	}

	docType, err := domain.NormalizeAndValidateDocumentType(input.DocumentType)
	if err != nil {
		return nil, err
	}

	docNumber := strings.TrimSpace(input.DocumentNumber)
	if len(docNumber) < 5 {
		return nil, domain.ErrInvalidInput
	}

	existingKYC, err := s.kycRepo.GetLatestByUserID(ctx, input.UserID)
	if err != nil && !errors.Is(err, domain.ErrUserNotFound) && !errors.Is(err, domain.ErrKYCNotFound) {
		return nil, err
	}
	if existingKYC != nil {
		if existingKYC.Status == domain.KYCStatusApproved {
			return nil, domain.ErrKYCAlreadyApproved
		}
		if existingKYC.Status == domain.KYCStatusPendingManualReview || existingKYC.Status == domain.KYCStatusPending {
			return toKYCDTO(existingKYC), domain.ErrKYCInManualReview
		}
	}

	frontRef, err := s.docStorage.SaveDocument(ctx, "kyc", input.UserID, "front", input.FrontImageBase64)
	if err != nil {
		return nil, err
	}
	backRef, err := s.docStorage.SaveDocument(ctx, "kyc", input.UserID, "back", input.BackImageBase64)
	if err != nil {
		return nil, err
	}
	selfieRef, err := s.docStorage.SaveDocument(ctx, "kyc", input.UserID, "selfie", input.Selfie3DBase64)
	if err != nil {
		return nil, err
	}

	var kyc *domain.KYCVerification
	if existingKYC != nil {
		existingKYC.ResubmitForManualReview(docType, docNumber, frontRef, backRef, selfieRef)
		if err := s.kycRepo.Update(ctx, existingKYC); err != nil {
			return nil, fmt.Errorf("error al actualizar reenvío KYC: %w", err)
		}
		kyc = existingKYC
	} else {
		kycID := domain.NewUUIDv7()
		kyc = domain.NewKYCVerification(
			kycID,
			input.UserID,
			docType,
			docNumber,
			frontRef,
			backRef,
			selfieRef,
		)
		if err := s.kycRepo.Create(ctx, kyc); err != nil {
			return nil, fmt.Errorf("error al inicializar registro KYC: %w", err)
		}
	}

	user.KYCStatus = domain.KYCStatusPendingManualReview
	user.UpdatedAt = time.Now().UTC()
	if err := s.userRepo.Update(ctx, user); err != nil {
		return nil, err
	}

	if s.notifier != nil {
		_ = s.notifier.SendResolutionNotification(ctx, ports.NotificationPayload{
			UserID:  user.ID,
			Email:   user.Email,
			Title:   "Documentación de Identidad Recibida",
			Message: "Recibimos tu documento y selfie. Un administrador revisará tu identidad manualmente en breve.",
			Type:    "KYC_SUBMITTED",
			Metadata: map[string]string{
				"kyc_id": kyc.ID.String(),
			},
		})
	}

	return toKYCDTO(kyc), nil
}

// GetStatus retorna el estado de la verificación KYC de un usuario.
func (s *KYCService) GetStatus(ctx context.Context, userID uuid.UUID) (*ports.KYCDTO, error) {
	kyc, err := s.kycRepo.GetLatestByUserID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if kyc == nil {
		return nil, domain.ErrUserNotFound
	}
	return toKYCDTO(kyc), nil
}

// ListPendingVerifications devuelve las verificaciones KYC pendientes de revisión manual para la cola de administración.
func (s *KYCService) ListPendingVerifications(ctx context.Context, limit, offset int) ([]*ports.KYCDTO, error) {
	items, err := s.kycRepo.ListPending(ctx, limit, offset)
	if err != nil {
		return nil, err
	}
	res := make([]*ports.KYCDTO, 0, len(items))
	for _, item := range items {
		res = append(res, toKYCDTO(item))
	}
	return res, nil
}

// ResolveVerification permite a un administrador aprobar o rechazar manualmente una verificación KYC.
func (s *KYCService) ResolveVerification(ctx context.Context, kycID, adminID uuid.UUID, approved bool, reason string) (*ports.KYCDTO, error) {
	kyc, err := s.kycRepo.GetByID(ctx, kycID)
	if err != nil {
		if errors.Is(err, domain.ErrUserNotFound) {
			return nil, domain.ErrKYCNotFound
		}
		return nil, err
	}
	if kyc == nil {
		return nil, domain.ErrKYCNotFound
	}

	user, err := s.userRepo.GetByID(ctx, kyc.UserID)
	if err != nil {
		return nil, domain.ErrUserNotFound
	}

	if approved {
		kyc.ApproveManual(adminID)
		user.KYCStatus = domain.KYCStatusApproved
	} else {
		cleanReason := strings.TrimSpace(reason)
		if cleanReason == "" {
			cleanReason = "La documentación enviada no pudo ser validada en la revisión manual"
		}
		kyc.RejectManual(adminID, cleanReason)
		user.KYCStatus = domain.KYCStatusRejected
	}
	user.UpdatedAt = time.Now().UTC()

	if err := s.kycRepo.Update(ctx, kyc); err != nil {
		return nil, err
	}
	if err := s.userRepo.Update(ctx, user); err != nil {
		return nil, err
	}

	if s.notifier != nil {
		if approved {
			_ = s.notifier.SendResolutionNotification(ctx, ports.NotificationPayload{
				UserID:  user.ID,
				Email:   user.Email,
				Title:   "Identidad Verificada",
				Message: "Tu documentación de identidad fue aprobada manualmente. Ya puedes registrar un vehículo para conducir.",
				Type:    "KYC_APPROVED",
				Metadata: map[string]string{
					"kyc_id": kyc.ID.String(),
				},
			})
		} else {
			_ = s.notifier.SendResolutionNotification(ctx, ports.NotificationPayload{
				UserID:  user.ID,
				Email:   user.Email,
				Title:   "Verificación de Identidad Rechazada",
				Message: fmt.Sprintf("Tu verificación de identidad fue rechazada: %s. Puedes volver a enviar tus documentos.", kyc.RejectionReason),
				Type:    "KYC_REJECTED",
				Metadata: map[string]string{
					"kyc_id":           kyc.ID.String(),
					"rejection_reason": kyc.RejectionReason,
				},
			})
		}
	}

	return toKYCDTO(kyc), nil
}

func toKYCDTO(k *domain.KYCVerification) *ports.KYCDTO {
	if k == nil {
		return nil
	}
	remaining := domain.MaxKYCRetries - k.RetryCount
	if remaining < 0 {
		remaining = 0
	}
	return &ports.KYCDTO{
		ID:               k.ID,
		UserID:           k.UserID,
		DocumentType:     k.DocumentType,
		DocumentNumber:   k.DocumentNumber,
		FrontImageURL:    k.FrontImageURL,
		BackImageURL:     k.BackImageURL,
		Selfie3DURL:      k.Selfie3DURL,
		LivenessScore:    k.LivenessScore,
		RetryCount:       k.RetryCount,
		RemainingRetries: remaining,
		CanRetry:         k.CanRetry(),
		Status:           k.Status,
		RejectionReason:  k.RejectionReason,
		ReviewedBy:       k.ReviewedBy,
		ReviewedAt:       formatOptionalTimeRFC3339(k.ReviewedAt),
		CreatedAt:        formatTimeRFC3339(k.CreatedAt),
		UpdatedAt:        formatTimeRFC3339(k.UpdatedAt),
	}
}

package services_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
	"github.com/thumbi/backend/internal/core/services"
)

func TestKYCService_SubmitRequiresVerifiedEmail(t *testing.T) {
	ctx := context.Background()
	userRepo := new(MockUserRepository)
	kycRepo := new(MockKYCRepository)
	docStorage := new(MockDocumentStorage)
	notifier := new(MockNotifier)

	service := services.NewKYCService(userRepo, kycRepo, docStorage, notifier)

	userID := uuid.MustParse("01960000-0000-7000-8000-000000000120")
	user := domain.NewEmailUser(userID, "unverified@example.com", "Ana", "Perez", "+5491112345678", "hash")
	user.EmailVerified = false
	userRepo.On("GetByID", ctx, userID).Return(user, nil)

	res, err := service.SubmitVerification(ctx, ports.KYCSubmissionInput{
		UserID:           userID,
		DocumentType:     "DNI",
		DocumentNumber:   "35999888",
		FrontImageBase64: "data:image/png;base64,iVBORw0KGgo=",
		BackImageBase64:  "data:image/png;base64,iVBORw0KGgo=",
		Selfie3DBase64:   "data:image/png;base64,iVBORw0KGgo=",
	})

	assert.Nil(t, res)
	assert.ErrorIs(t, err, domain.ErrEmailNotVerified)
	docStorage.AssertNotCalled(t, "SaveDocument", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything)
}

func TestKYCService_SubmitEntersPendingManualReview(t *testing.T) {
	ctx := context.Background()
	userRepo := new(MockUserRepository)
	kycRepo := new(MockKYCRepository)
	docStorage := new(MockDocumentStorage)
	notifier := new(MockNotifier)

	service := services.NewKYCService(userRepo, kycRepo, docStorage, notifier)

	userID := uuid.MustParse("01960000-0000-7000-8000-000000000123")
	user := domain.NewUser(userID, "carlos@example.com", "Carlos", "Gomez", "", domain.ProviderGoogle, "g-1")
	user.EmailVerified = true

	userRepo.On("GetByID", ctx, userID).Return(user, nil)
	kycRepo.On("GetLatestByUserID", ctx, userID).Return(nil, domain.ErrUserNotFound)
	docStorage.On("SaveDocument", ctx, "kyc", userID, "front", "front-b64").Return("local://kyc/front.png", nil)
	docStorage.On("SaveDocument", ctx, "kyc", userID, "back", "back-b64").Return("local://kyc/back.png", nil)
	docStorage.On("SaveDocument", ctx, "kyc", userID, "selfie", "selfie-b64").Return("local://kyc/selfie.png", nil)
	kycRepo.On("Create", ctx, mock.MatchedBy(func(k *domain.KYCVerification) bool {
		return k.Status == domain.KYCStatusPendingManualReview &&
			k.DocumentType == "DNI" &&
			k.FrontImageURL == "local://kyc/front.png"
	})).Return(nil)
	userRepo.On("Update", ctx, mock.MatchedBy(func(u *domain.User) bool {
		return u.KYCStatus == domain.KYCStatusPendingManualReview
	})).Return(nil)
	notifier.On("SendResolutionNotification", ctx, mock.Anything).Return(nil)

	res, err := service.SubmitVerification(ctx, ports.KYCSubmissionInput{
		UserID:           userID,
		DocumentType:     "dni",
		DocumentNumber:   "35999888",
		FrontImageBase64: "front-b64",
		BackImageBase64:  "back-b64",
		Selfie3DBase64:   "selfie-b64",
	})

	require.NoError(t, err)
	require.NotNil(t, res)
	assert.Equal(t, domain.KYCStatusPendingManualReview, res.Status)
	assert.Equal(t, "DNI", res.DocumentType)
	assert.Equal(t, domain.KYCStatusPendingManualReview, user.KYCStatus)
}

func TestKYCService_AdminResolve_ApproveAndRejectResubmit(t *testing.T) {
	ctx := context.Background()
	userRepo := new(MockUserRepository)
	kycRepo := new(MockKYCRepository)
	docStorage := new(MockDocumentStorage)
	notifier := new(MockNotifier)

	service := services.NewKYCService(userRepo, kycRepo, docStorage, notifier)

	userID := uuid.MustParse("01960000-0000-7000-8000-000000000124")
	kycID := uuid.MustParse("01960000-0000-7000-8000-000000000456")
	adminID := uuid.MustParse("01960000-0000-7000-8000-000000000999")

	user := domain.NewUser(userID, "maria@example.com", "Maria", "Lopez", "", domain.ProviderGoogle, "g-2")
	user.EmailVerified = true
	user.KYCStatus = domain.KYCStatusPendingManualReview

	kyc := domain.NewKYCVerification(kycID, userID, "DNI", "35999888", "local://f.png", "local://b.png", "local://s.png")

	userRepo.On("GetByID", ctx, userID).Return(user, nil)
	kycRepo.On("GetByID", ctx, kycID).Return(kyc, nil)
	kycRepo.On("Update", ctx, mock.Anything).Return(nil)
	userRepo.On("Update", ctx, mock.Anything).Return(nil)
	notifier.On("SendResolutionNotification", ctx, mock.Anything).Return(nil)

	// 1. Admin rejects with reason
	rejected, err := service.ResolveVerification(ctx, kycID, adminID, false, "Foto borrosa en el dorso")
	require.NoError(t, err)
	assert.Equal(t, domain.KYCStatusRejected, rejected.Status)
	assert.Equal(t, "Foto borrosa en el dorso", rejected.RejectionReason)
	assert.Equal(t, domain.KYCStatusRejected, user.KYCStatus)

	// 2. User resubmits after rejection
	kycRepo.On("GetLatestByUserID", ctx, userID).Return(kyc, nil)
	docStorage.On("SaveDocument", ctx, "kyc", userID, "front", "new-f").Return("local://new-f.png", nil)
	docStorage.On("SaveDocument", ctx, "kyc", userID, "back", "new-b").Return("local://new-b.png", nil)
	docStorage.On("SaveDocument", ctx, "kyc", userID, "selfie", "new-s").Return("local://new-s.png", nil)

	resubmitted, err := service.SubmitVerification(ctx, ports.KYCSubmissionInput{
		UserID:           userID,
		DocumentType:     "DNI",
		DocumentNumber:   "35999888",
		FrontImageBase64: "new-f",
		BackImageBase64:  "new-b",
		Selfie3DBase64:   "new-s",
	})
	require.NoError(t, err)
	assert.Equal(t, domain.KYCStatusPendingManualReview, resubmitted.Status)
	assert.Empty(t, resubmitted.RejectionReason)

	// 3. Admin approves
	approved, err := service.ResolveVerification(ctx, kycID, adminID, true, "")
	require.NoError(t, err)
	assert.Equal(t, domain.KYCStatusApproved, approved.Status)
	assert.Equal(t, domain.KYCStatusApproved, user.KYCStatus)
}

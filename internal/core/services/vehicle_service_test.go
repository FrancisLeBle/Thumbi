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

func TestVehicleService_RegisterVehicle_RequiresKYC(t *testing.T) {
	ctx := context.Background()
	userRepo := new(MockUserRepository)
	vehicleRepo := new(MockVehicleRepository)
	docStorage := new(MockDocumentStorage)
	notifier := new(MockNotifier)

	service := services.NewVehicleService(userRepo, vehicleRepo, docStorage, notifier)

	userID := uuid.MustParse("01960000-0000-7000-8000-000000000001")
	user := domain.NewUser(userID, "user@example.com", "Laura", "Diaz", "", domain.ProviderGoogle, "g-2")
	user.KYCStatus = domain.KYCStatusPendingManualReview

	userRepo.On("GetByID", ctx, userID).Return(user, nil)

	_, err := service.RegisterVehicle(ctx, ports.VehicleRegistrationInput{
		UserID:       userID,
		Brand:        "Toyota",
		Model:        "Yaris",
		Year:         2021,
		PlateNumber:  "AD123EF",
		Color:        "Gris",
		SeatCapacity: 4,
	})

	assert.ErrorIs(t, err, domain.ErrDriverKYCRequired, "Debe exigir KYC aprobado antes de registrar vehículo")
}

func TestVehicleService_RegisterVehicle_SavesDocsAndStartsInactive(t *testing.T) {
	ctx := context.Background()
	userRepo := new(MockUserRepository)
	vehicleRepo := new(MockVehicleRepository)
	docStorage := new(MockDocumentStorage)
	notifier := new(MockNotifier)

	service := services.NewVehicleService(userRepo, vehicleRepo, docStorage, notifier)

	userID := uuid.MustParse("01960000-0000-7000-8000-000000000002")
	user := domain.NewUser(userID, "user2@example.com", "Laura", "Diaz", "+5491112345678", domain.ProviderGoogle, "g-3")
	user.KYCStatus = domain.KYCStatusApproved

	userRepo.On("GetByID", ctx, userID).Return(user, nil)
	vehicleRepo.On("GetByPlateNumber", ctx, "AD123EF").Return(nil, domain.ErrVehicleNotFound)
	docStorage.On("SaveDocument", ctx, "vehicles", userID, "license", "lic-b64").Return("local://vehicles/lic.png", nil)
	docStorage.On("SaveDocument", ctx, "vehicles", userID, "cedula", "ced-b64").Return("local://vehicles/ced.png", nil)
	docStorage.On("SaveDocument", ctx, "vehicles", userID, "insurance", "ins-b64").Return("local://vehicles/ins.png", nil)
	vehicleRepo.On("Create", ctx, mock.MatchedBy(func(v *domain.Vehicle) bool {
		return v.Status == domain.VehicleStatusPendingVerification &&
			!v.IsActive &&
			v.PlateNumber == "AD123EF" &&
			v.InsurancePolicyURL == "local://vehicles/ins.png"
	})).Return(nil)
	notifier.On("SendResolutionNotification", ctx, mock.Anything).Return(nil)

	res, err := service.RegisterVehicle(ctx, ports.VehicleRegistrationInput{
		UserID:              userID,
		Brand:               "Toyota",
		Model:               "Yaris",
		Year:                2021,
		PlateNumber:         " ad-123 ef ",
		Color:               "Gris",
		SeatCapacity:        4,
		DriverLicenseBase64: "lic-b64",
		VehicleCedulaBase64: "ced-b64",
		InsuranceBase64:     "ins-b64",
	})

	require.NoError(t, err)
	assert.Equal(t, domain.VehicleStatusPendingVerification, res.Status)
	assert.False(t, res.IsActive)
	assert.Equal(t, "AD123EF", res.PlateNumber)
}

func TestVehicleService_ProcessAsyncResolution_Approved(t *testing.T) {
	ctx := context.Background()
	userRepo := new(MockUserRepository)
	vehicleRepo := new(MockVehicleRepository)
	docStorage := new(MockDocumentStorage)
	notifier := new(MockNotifier)

	service := services.NewVehicleService(userRepo, vehicleRepo, docStorage, notifier)

	userID := uuid.MustParse("01960000-0000-7000-8000-000000000001")
	vehicleID := uuid.MustParse("01960000-0000-7000-8000-000000000100")

	user := domain.NewUser(userID, "user@example.com", "Laura", "Diaz", "", domain.ProviderGoogle, "g-2")
	user.KYCStatus = domain.KYCStatusApproved

	vehicle := domain.NewVehicle(vehicleID, userID, "Toyota", "Yaris", 2021, "AD123EF", "Gris", 4, "lic.jpg", "ced.jpg", "ins.jpg", false)

	vehicleRepo.On("GetByID", ctx, vehicleID).Return(vehicle, nil)
	userRepo.On("GetByID", ctx, userID).Return(user, nil)
	vehicleRepo.On("ListByUserID", ctx, userID).Return([]*domain.Vehicle{vehicle}, nil)
	vehicleRepo.On("Update", ctx, mock.MatchedBy(func(v *domain.Vehicle) bool {
		return v.Status == domain.VehicleStatusApproved && v.IsActive
	})).Return(nil)
	userRepo.On("Update", ctx, mock.MatchedBy(func(u *domain.User) bool {
		return u.Role == domain.RoleDriver && u.IsDriverActive
	})).Return(nil)
	notifier.On("SendResolutionNotification", ctx, mock.Anything).Return(nil)

	err := service.ProcessAsyncResolution(ctx, vehicleID, true, "")

	assert.NoError(t, err)
	assert.Equal(t, domain.VehicleStatusApproved, vehicle.Status, "RF-12: Estado actualizado a APPROVED")
	assert.True(t, vehicle.IsActive, "Primer vehículo aprobado debe quedar activo automáticamente")
	assert.Equal(t, domain.RoleDriver, user.Role, "Usuario promovido a DRIVER")
	assert.True(t, user.IsDriverActive)
}

func TestVehicleService_ProcessAsyncResolution_Rejected_RetainsPassenger(t *testing.T) {
	ctx := context.Background()
	userRepo := new(MockUserRepository)
	vehicleRepo := new(MockVehicleRepository)
	docStorage := new(MockDocumentStorage)
	notifier := new(MockNotifier)

	service := services.NewVehicleService(userRepo, vehicleRepo, docStorage, notifier)

	userID := uuid.MustParse("01960000-0000-7000-8000-000000000001")
	vehicleID := uuid.MustParse("01960000-0000-7000-8000-000000000100")

	user := domain.NewUser(userID, "user@example.com", "Laura", "Diaz", "", domain.ProviderGoogle, "g-2")
	user.KYCStatus = domain.KYCStatusApproved

	vehicle := domain.NewVehicle(vehicleID, userID, "Toyota", "Yaris", 2021, "AD123EF", "Gris", 4, "lic.jpg", "ced.jpg", "ins.jpg", false)

	vehicleRepo.On("GetByID", ctx, vehicleID).Return(vehicle, nil)
	userRepo.On("GetByID", ctx, userID).Return(user, nil)
	vehicleRepo.On("ListByUserID", ctx, userID).Return([]*domain.Vehicle{vehicle}, nil)
	vehicleRepo.On("Update", ctx, mock.MatchedBy(func(v *domain.Vehicle) bool {
		return v.Status == domain.VehicleStatusRejected && !v.IsActive && v.RejectionReason == "Licencia vencida"
	})).Return(nil)
	userRepo.On("Update", ctx, mock.MatchedBy(func(u *domain.User) bool {
		return u.Role == domain.RolePassenger && !u.IsDriverActive
	})).Return(nil)
	notifier.On("SendResolutionNotification", ctx, mock.Anything).Return(nil)

	err := service.ProcessAsyncResolution(ctx, vehicleID, false, "Licencia vencida")

	assert.NoError(t, err)
	assert.Equal(t, domain.VehicleStatusRejected, vehicle.Status)
	assert.False(t, vehicle.IsActive)
	assert.Equal(t, domain.RolePassenger, user.Role, "RF-13: Retiene 100% de capacidad como Pasajero")
	assert.False(t, user.IsDriverActive)
	assert.True(t, user.CanBookRides(), "RF-13: Puede continuar buscando y reservando viajes")
}

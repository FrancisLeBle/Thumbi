package services

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

// VehicleService implementa los casos de uso para el alta, activación y revisión documental de vehículos.
type VehicleService struct {
	userRepo    ports.UserRepository
	vehicleRepo ports.VehicleRepository
	docStorage  ports.DocumentStorage
	notifier    ports.Notifier
}

// NewVehicleService construye una nueva instancia inyectando repositorios, almacenamiento documental y notificador.
func NewVehicleService(
	userRepo ports.UserRepository,
	vehicleRepo ports.VehicleRepository,
	docStorage ports.DocumentStorage,
	notifier ports.Notifier,
) *VehicleService {
	return &VehicleService{
		userRepo:    userRepo,
		vehicleRepo: vehicleRepo,
		docStorage:  docStorage,
		notifier:    notifier,
	}
}

// RegisterVehicle inicia el trámite de registro de vehículo y licencias en estado PENDING_VERIFICATION (RF-10, RF-11).
func (s *VehicleService) RegisterVehicle(ctx context.Context, input ports.VehicleRegistrationInput) (*ports.VehicleDTO, error) {
	if s.docStorage == nil {
		return nil, fmt.Errorf("document storage no configurado")
	}

	// 1. Validar que el usuario exista y tenga la verificación de identidad aprobada
	user, err := s.userRepo.GetByID(ctx, input.UserID)
	if err != nil {
		return nil, domain.ErrUserNotFound
	}

	if user.KYCStatus != domain.KYCStatusApproved {
		return nil, domain.ErrDriverKYCRequired
	}

	// 2. Validar datos mínimos obligatorios del automóvil y normalizar patente
	brand := strings.TrimSpace(input.Brand)
	model := strings.TrimSpace(input.Model)
	color := strings.TrimSpace(input.Color)
	maxYear := time.Now().UTC().Year() + 1

	if brand == "" || model == "" || color == "" || input.SeatCapacity < 1 || input.SeatCapacity > 8 || input.Year < 1990 || input.Year > maxYear {
		return nil, domain.ErrInvalidVehicleData
	}

	normalizedPlate, err := domain.NormalizeAndValidatePlate(input.PlateNumber)
	if err != nil {
		return nil, err
	}

	if strings.TrimSpace(input.DriverLicenseBase64) == "" ||
		strings.TrimSpace(input.VehicleCedulaBase64) == "" ||
		strings.TrimSpace(input.InsuranceBase64) == "" {
		return nil, domain.ErrInvalidDocumentData
	}

	// 3. Validar si la patente ya se encuentra registrada
	existingVeh, err := s.vehicleRepo.GetByPlateNumber(ctx, normalizedPlate)
	if err == nil && existingVeh != nil {
		if existingVeh.Status == domain.VehicleStatusApproved {
			return nil, domain.ErrVehicleAlreadyVerified
		}
		if existingVeh.Status == domain.VehicleStatusPendingVerification || existingVeh.UserID != input.UserID {
			return nil, domain.ErrVehicleAlreadyExists
		}
	}

	// 4. Persistir documentación del conductor y vehículo en DocumentStorage ($0)
	licenseRef, err := s.docStorage.SaveDocument(ctx, "vehicles", input.UserID, "license", input.DriverLicenseBase64)
	if err != nil {
		return nil, err
	}
	cedulaRef, err := s.docStorage.SaveDocument(ctx, "vehicles", input.UserID, "cedula", input.VehicleCedulaBase64)
	if err != nil {
		return nil, err
	}
	insuranceRef, err := s.docStorage.SaveDocument(ctx, "vehicles", input.UserID, "insurance", input.InsuranceBase64)
	if err != nil {
		return nil, err
	}

	// 5. Crear registro en estado PENDING_VERIFICATION e inactivo hasta su aprobación (RF-11)
	vehID := domain.NewUUIDv7()
	vehicle := domain.NewVehicle(
		vehID,
		input.UserID,
		brand,
		model,
		input.Year,
		normalizedPlate,
		color,
		input.SeatCapacity,
		licenseRef,
		cedulaRef,
		insuranceRef,
		false,
	)

	if err := s.vehicleRepo.Create(ctx, vehicle); err != nil {
		return nil, fmt.Errorf("error al guardar trámite de vehículo: %w", err)
	}

	// 6. Notificar recepción del trámite
	if s.notifier != nil {
		_ = s.notifier.SendResolutionNotification(ctx, ports.NotificationPayload{
			UserID:  user.ID,
			Email:   user.Email,
			Title:   "Trámite de Vehículo en Proceso",
			Message: fmt.Sprintf("Hemos recibido la documentación de tu %s %s (%s). Un administrador la revisará y te notificaremos cuando concluya.", vehicle.Brand, vehicle.Model, vehicle.PlateNumber),
			Type:    "VEHICLE_PENDING_VERIFICATION",
			Metadata: map[string]string{
				"vehicle_id": vehicle.ID.String(),
			},
		})
	}

	return toVehicleDTO(vehicle), nil
}

// GetVehicleStatus consulta el estado del vehículo principal asociado al usuario.
func (s *VehicleService) GetVehicleStatus(ctx context.Context, userID uuid.UUID) (*ports.VehicleDTO, error) {
	vehicle, err := s.vehicleRepo.GetByUserID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if vehicle == nil {
		return nil, domain.ErrVehicleNotFound
	}
	return toVehicleDTO(vehicle), nil
}

// ListUserVehicles lista todos los vehículos registrados del usuario ordenados por estado activo y creación.
func (s *VehicleService) ListUserVehicles(ctx context.Context, userID uuid.UUID) ([]*ports.VehicleDTO, error) {
	vehicles, err := s.vehicleRepo.ListByUserID(ctx, userID)
	if err != nil {
		return nil, err
	}
	res := make([]*ports.VehicleDTO, 0, len(vehicles))
	for _, v := range vehicles {
		res = append(res, toVehicleDTO(v))
	}
	return res, nil
}

// SetActiveVehicle activa un vehículo aprobado perteneciente al usuario autenticado y desactiva los demás.
func (s *VehicleService) SetActiveVehicle(ctx context.Context, userID, vehicleID uuid.UUID) ([]*ports.VehicleDTO, error) {
	vehicles, err := s.vehicleRepo.SetActive(ctx, userID, vehicleID)
	if err != nil {
		return nil, err
	}
	res := make([]*ports.VehicleDTO, 0, len(vehicles))
	for _, v := range vehicles {
		res = append(res, toVehicleDTO(v))
	}
	return res, nil
}

// ListPendingVehicles retorna la cola de vehículos en estado PENDING_VERIFICATION para revisión manual.
func (s *VehicleService) ListPendingVehicles(ctx context.Context, limit, offset int) ([]*ports.VehicleDTO, error) {
	vehicles, err := s.vehicleRepo.ListPending(ctx, limit, offset)
	if err != nil {
		return nil, err
	}
	res := make([]*ports.VehicleDTO, 0, len(vehicles))
	for _, v := range vehicles {
		res = append(res, toVehicleDTO(v))
	}
	return res, nil
}

// ResolveVehicle aplica la resolución de aprobación o rechazo de un vehículo (vía administrador o webhook).
func (s *VehicleService) ResolveVehicle(ctx context.Context, vehicleID uuid.UUID, adminID *uuid.UUID, approved bool, reason string) (*ports.VehicleDTO, error) {
	vehicle, err := s.vehicleRepo.GetByID(ctx, vehicleID)
	if err != nil {
		return nil, err
	}
	if vehicle == nil {
		return nil, domain.ErrVehicleNotFound
	}

	user, err := s.userRepo.GetByID(ctx, vehicle.UserID)
	if err != nil {
		return nil, domain.ErrUserNotFound
	}

	userVehicles, err := s.vehicleRepo.ListByUserID(ctx, vehicle.UserID)
	if err != nil {
		return nil, err
	}

	if approved {
		hasOtherActiveApproved := false
		for _, other := range userVehicles {
			if other.ID != vehicle.ID && other.Status == domain.VehicleStatusApproved && other.IsActive {
				hasOtherActiveApproved = true
				break
			}
		}

		vehicle.ApproveByAdmin(adminID)
		if !hasOtherActiveApproved {
			vehicle.IsActive = true
		}

		if err := user.PromoteToDriver(); err != nil {
			return nil, err
		}

		if err := s.vehicleRepo.Update(ctx, vehicle); err != nil {
			return nil, err
		}
		if err := s.userRepo.Update(ctx, user); err != nil {
			return nil, err
		}

		if s.notifier != nil {
			_ = s.notifier.SendResolutionNotification(ctx, ports.NotificationPayload{
				UserID:  user.ID,
				Email:   user.Email,
				Title:   "¡Vehículo y Conductor Aprobados!",
				Message: fmt.Sprintf("Tu %s %s (%s) fue aprobado con éxito. Ya puedes publicar tus primeros viajes compartidos.", vehicle.Brand, vehicle.Model, vehicle.PlateNumber),
				Type:    "VEHICLE_APPROVED",
				Metadata: map[string]string{
					"vehicle_id": vehicle.ID.String(),
				},
			})
		}
	} else {
		cleanReason := strings.TrimSpace(reason)
		if cleanReason == "" {
			cleanReason = "Documentación no aprobada en trámite de validación vehicular"
		}
		vehicle.RejectByAdmin(adminID, cleanReason)

		hasOtherApprovedVehicle := false
		for _, other := range userVehicles {
			if other.ID != vehicle.ID && other.Status == domain.VehicleStatusApproved {
				hasOtherApprovedVehicle = true
				break
			}
		}

		// RF-13: Si no quedan otros vehículos aprobados, retiene 100% capacidad como pasajero
		if !hasOtherApprovedVehicle {
			user.Role = domain.RolePassenger
			user.IsDriverActive = false
			user.UpdatedAt = time.Now().UTC()
		}

		if err := s.vehicleRepo.Update(ctx, vehicle); err != nil {
			return nil, err
		}
		if err := s.userRepo.Update(ctx, user); err != nil {
			return nil, err
		}

		if s.notifier != nil {
			_ = s.notifier.SendResolutionNotification(ctx, ports.NotificationPayload{
				UserID:  user.ID,
				Email:   user.Email,
				Title:   "Documentación de Vehículo Rechazada",
				Message: fmt.Sprintf("La documentación de tu vehículo no pudo ser validada. Motivo: %s. Aún puedes buscar y reservar viajes como pasajero sin restricciones.", cleanReason),
				Type:    "VEHICLE_REJECTED",
				Metadata: map[string]string{
					"vehicle_id":       vehicle.ID.String(),
					"rejection_reason": cleanReason,
				},
			})
		}
	}

	return toVehicleDTO(vehicle), nil
}

// ProcessAsyncResolution procesa el resultado del trámite vía webhook firmado (RF-12, RF-13).
func (s *VehicleService) ProcessAsyncResolution(ctx context.Context, vehicleID uuid.UUID, approved bool, reason string) error {
	_, err := s.ResolveVehicle(ctx, vehicleID, nil, approved, reason)
	return err
}

func toVehicleDTO(v *domain.Vehicle) *ports.VehicleDTO {
	if v == nil {
		return nil
	}
	return &ports.VehicleDTO{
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
		VerifiedAt:         formatOptionalTimeRFC3339(v.VerifiedAt),
		CreatedAt:          formatTimeRFC3339(v.CreatedAt),
		UpdatedAt:          formatTimeRFC3339(v.UpdatedAt),
	}
}

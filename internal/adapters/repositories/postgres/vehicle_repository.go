package postgres

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

type vehicleRepository struct {
	db  DBExecutor
	uow TxUnitOfWork
}

// NewVehicleRepository crea una nueva instancia del repositorio PostgreSQL para vehículos
func NewVehicleRepository(db DBExecutor, optionalUOW ...TxUnitOfWork) ports.VehicleRepository {
	return &vehicleRepository{
		db:  db,
		uow: resolveTxUnitOfWork(db, optionalUOW...),
	}
}

func (r *vehicleRepository) Create(ctx context.Context, vehicle *domain.Vehicle) error {
	if !vehicle.Status.IsValid() {
		return fmt.Errorf("%w: estado de vehículo %s", domain.ErrInvalidStatus, vehicle.Status)
	}
	query := `
		INSERT INTO vehicles (
			id, user_id, brand, model, year, plate_number, color, seat_capacity,
			driver_license_url, vehicle_cedula_url, insurance_policy_url,
			is_active, status, rejection_reason, reviewed_by, verified_at, created_at, updated_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
	`
	var (
		rejectionReason sql.NullString
		insuranceURL    sql.NullString
		verifiedAt      sql.NullTime
	)

	if vehicle.RejectionReason != "" {
		rejectionReason = sql.NullString{String: vehicle.RejectionReason, Valid: true}
	}
	if vehicle.InsurancePolicyURL != "" {
		insuranceURL = sql.NullString{String: vehicle.InsurancePolicyURL, Valid: true}
	}
	if vehicle.VerifiedAt != nil {
		verifiedAt = sql.NullTime{Time: *vehicle.VerifiedAt, Valid: true}
	}

	exec := executor(ctx, r.db)
	_, err := exec.Exec(ctx, query,
		vehicle.ID,
		vehicle.UserID,
		vehicle.Brand,
		vehicle.Model,
		vehicle.Year,
		vehicle.PlateNumber,
		vehicle.Color,
		vehicle.SeatCapacity,
		vehicle.DriverLicenseURL,
		vehicle.VehicleCedulaURL,
		insuranceURL,
		vehicle.IsActive,
		vehicle.Status.String(),
		rejectionReason,
		vehicle.ReviewedBy,
		verifiedAt,
		vehicle.CreatedAt,
		vehicle.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("error inserting vehicle: %w", err)
	}
	return nil
}

func (r *vehicleRepository) GetByID(ctx context.Context, id uuid.UUID) (*domain.Vehicle, error) {
	if id == uuid.Nil {
		return nil, domain.ErrVehicleNotFound
	}
	query := `
		SELECT id, user_id, brand, model, year, plate_number, color, seat_capacity,
		       driver_license_url, vehicle_cedula_url, insurance_policy_url,
		       is_active, status, rejection_reason, reviewed_by, verified_at, created_at, updated_at
		FROM vehicles
		WHERE id = $1
	`
	exec := executor(ctx, r.db)
	return r.scanVehicle(exec.QueryRow(ctx, query, id))
}

func (r *vehicleRepository) GetByUserID(ctx context.Context, userID uuid.UUID) (*domain.Vehicle, error) {
	if userID == uuid.Nil {
		return nil, domain.ErrVehicleNotFound
	}
	query := `
		SELECT id, user_id, brand, model, year, plate_number, color, seat_capacity,
		       driver_license_url, vehicle_cedula_url, insurance_policy_url,
		       is_active, status, rejection_reason, reviewed_by, verified_at, created_at, updated_at
		FROM vehicles
		WHERE user_id = $1
		ORDER BY is_active DESC, (status = 'APPROVED') DESC, created_at DESC
		LIMIT 1
	`
	exec := executor(ctx, r.db)
	return r.scanVehicle(exec.QueryRow(ctx, query, userID))
}

func (r *vehicleRepository) ListByUserID(ctx context.Context, userID uuid.UUID) ([]*domain.Vehicle, error) {
	if userID == uuid.Nil {
		return []*domain.Vehicle{}, nil
	}
	exec := executor(ctx, r.db)
	return r.listByUserIDExec(exec, ctx, userID)
}

func (r *vehicleRepository) listByUserIDExec(exec DBExecutor, ctx context.Context, userID uuid.UUID) ([]*domain.Vehicle, error) {
	query := `
		SELECT id, user_id, brand, model, year, plate_number, color, seat_capacity,
		       driver_license_url, vehicle_cedula_url, insurance_policy_url,
		       is_active, status, rejection_reason, reviewed_by, verified_at, created_at, updated_at
		FROM vehicles
		WHERE user_id = $1
		ORDER BY is_active DESC, (status = 'APPROVED') DESC, created_at DESC
	`
	rows, err := exec.Query(ctx, query, userID)
	if err != nil {
		return nil, fmt.Errorf("error listing user vehicles: %w", err)
	}
	defer rows.Close()

	vehicles := make([]*domain.Vehicle, 0)
	for rows.Next() {
		v, err := r.scanVehicle(rows)
		if err != nil {
			return nil, err
		}
		vehicles = append(vehicles, v)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating user vehicles: %w", err)
	}
	return vehicles, nil
}

func (r *vehicleRepository) ListPending(ctx context.Context, limit, offset int) ([]*domain.Vehicle, error) {
	if limit <= 0 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	query := `
		SELECT id, user_id, brand, model, year, plate_number, color, seat_capacity,
		       driver_license_url, vehicle_cedula_url, insurance_policy_url,
		       is_active, status, rejection_reason, reviewed_by, verified_at, created_at, updated_at
		FROM vehicles
		WHERE status = 'PENDING_VERIFICATION'
		ORDER BY created_at ASC
		LIMIT $1 OFFSET $2
	`
	exec := executor(ctx, r.db)
	rows, err := exec.Query(ctx, query, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("error listing pending vehicles: %w", err)
	}
	defer rows.Close()

	vehicles := make([]*domain.Vehicle, 0)
	for rows.Next() {
		v, err := r.scanVehicle(rows)
		if err != nil {
			return nil, err
		}
		vehicles = append(vehicles, v)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating pending vehicles: %w", err)
	}
	return vehicles, nil
}

func (r *vehicleRepository) GetByPlateNumber(ctx context.Context, plateNumber string) (*domain.Vehicle, error) {
	query := `
		SELECT id, user_id, brand, model, year, plate_number, color, seat_capacity,
		       driver_license_url, vehicle_cedula_url, insurance_policy_url,
		       is_active, status, rejection_reason, reviewed_by, verified_at, created_at, updated_at
		FROM vehicles
		WHERE UPPER(REPLACE(REPLACE(plate_number, ' ', ''), '-', '')) = UPPER(REPLACE(REPLACE($1, ' ', ''), '-', ''))
		LIMIT 1
	`
	exec := executor(ctx, r.db)
	return r.scanVehicle(exec.QueryRow(ctx, query, plateNumber))
}

func (r *vehicleRepository) Update(ctx context.Context, vehicle *domain.Vehicle) error {
	if !vehicle.Status.IsValid() {
		return fmt.Errorf("%w: estado de vehículo %s", domain.ErrInvalidStatus, vehicle.Status)
	}
	query := `
		UPDATE vehicles
		SET status = $2,
		    rejection_reason = $3,
		    reviewed_by = $4,
		    verified_at = $5,
		    is_active = $6,
		    updated_at = $7
		WHERE id = $1
	`
	var (
		rejectionReason sql.NullString
		verifiedAt      sql.NullTime
	)

	if vehicle.RejectionReason != "" {
		rejectionReason = sql.NullString{String: vehicle.RejectionReason, Valid: true}
	}
	if vehicle.VerifiedAt != nil {
		verifiedAt = sql.NullTime{Time: *vehicle.VerifiedAt, Valid: true}
	}

	exec := executor(ctx, r.db)
	tag, err := exec.Exec(ctx, query,
		vehicle.ID,
		vehicle.Status.String(),
		rejectionReason,
		vehicle.ReviewedBy,
		verifiedAt,
		vehicle.IsActive,
		vehicle.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("error updating vehicle: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrVehicleNotFound
	}
	return nil
}

func (r *vehicleRepository) SetActive(ctx context.Context, userID, vehicleID uuid.UUID) ([]*domain.Vehicle, error) {
	if userID == uuid.Nil || vehicleID == uuid.Nil {
		return nil, domain.ErrVehicleNotFound
	}

	var result []*domain.Vehicle
	err := runInRepoTx(ctx, r.uow, func(tx pgx.Tx) error {
		var (
			ownerID   uuid.UUID
			statusStr string
		)
		err := tx.QueryRow(ctx, `SELECT user_id, status FROM vehicles WHERE id = $1 FOR UPDATE`, vehicleID).Scan(&ownerID, &statusStr)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return domain.ErrVehicleNotFound
			}
			return fmt.Errorf("error locking target vehicle: %w", err)
		}
		if ownerID != userID {
			return domain.ErrForbidden
		}
		if domain.VehicleStatus(statusStr) != domain.VehicleStatusApproved {
			return domain.ErrVehicleNotAvailable
		}

		now := time.Now().UTC()
		if _, err := tx.Exec(ctx, `UPDATE vehicles SET is_active = FALSE, updated_at = $2 WHERE user_id = $1 AND is_active = TRUE`, userID, now); err != nil {
			return fmt.Errorf("error deactivating previous active vehicles: %w", err)
		}
		if _, err := tx.Exec(ctx, `UPDATE vehicles SET is_active = TRUE, updated_at = $3 WHERE id = $1 AND user_id = $2`, vehicleID, userID, now); err != nil {
			return fmt.Errorf("error activating target vehicle: %w", err)
		}

		list, err := r.listByUserIDExec(tx, ctx, userID)
		if err != nil {
			return err
		}
		result = list
		return nil
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func (r *vehicleRepository) scanVehicle(row pgx.Row) (*domain.Vehicle, error) {
	var (
		v               domain.Vehicle
		statusStr       string
		rejectionReason sql.NullString
		insuranceURL    sql.NullString
		verifiedAt      sql.NullTime
	)

	err := row.Scan(
		&v.ID,
		&v.UserID,
		&v.Brand,
		&v.Model,
		&v.Year,
		&v.PlateNumber,
		&v.Color,
		&v.SeatCapacity,
		&v.DriverLicenseURL,
		&v.VehicleCedulaURL,
		&insuranceURL,
		&v.IsActive,
		&statusStr,
		&rejectionReason,
		&v.ReviewedBy,
		&verifiedAt,
		&v.CreatedAt,
		&v.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrVehicleNotFound
		}
		return nil, fmt.Errorf("error scanning vehicle row: %w", err)
	}

	v.Status = domain.VehicleStatus(statusStr)
	if !v.Status.IsValid() {
		return nil, fmt.Errorf("%w: estado de vehículo inválido %s", domain.ErrInvalidStatus, statusStr)
	}
	if rejectionReason.Valid {
		v.RejectionReason = rejectionReason.String
	}
	if insuranceURL.Valid {
		v.InsurancePolicyURL = insuranceURL.String
	}
	if verifiedAt.Valid {
		t := verifiedAt.Time
		v.VerifiedAt = &t
	}

	return &v, nil
}

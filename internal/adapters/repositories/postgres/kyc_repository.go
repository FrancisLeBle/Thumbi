package postgres

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
)

type kycRepository struct {
	db DBExecutor
}

// NewKYCRepository crea una nueva instancia del repositorio PostgreSQL para verificaciones KYC
func NewKYCRepository(db DBExecutor) ports.KYCRepository {
	return &kycRepository{db: db}
}

func (r *kycRepository) Create(ctx context.Context, kyc *domain.KYCVerification) error {
	if !kyc.Status.IsValid() {
		return fmt.Errorf("%w: estado KYC %s", domain.ErrInvalidStatus, kyc.Status)
	}
	query := `
		INSERT INTO kyc_verifications (
			id, user_id, document_type, document_number,
			front_image_url, back_image_url, selfie_3d_url,
			liveness_score, retry_count, status, rejection_reason,
			reviewed_by, reviewed_at, created_at, updated_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
	`
	var rejectionReason sql.NullString
	if kyc.RejectionReason != "" {
		rejectionReason = sql.NullString{String: kyc.RejectionReason, Valid: true}
	}

	exec := executor(ctx, r.db)
	_, err := exec.Exec(ctx, query,
		kyc.ID,
		kyc.UserID,
		kyc.DocumentType,
		kyc.DocumentNumber,
		kyc.FrontImageURL,
		kyc.BackImageURL,
		kyc.Selfie3DURL,
		kyc.LivenessScore,
		kyc.RetryCount,
		kyc.Status.String(),
		rejectionReason,
		kyc.ReviewedBy,
		kyc.ReviewedAt,
		kyc.CreatedAt,
		kyc.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("error inserting kyc verification: %w", err)
	}
	return nil
}

func (r *kycRepository) GetByID(ctx context.Context, id uuid.UUID) (*domain.KYCVerification, error) {
	if id == uuid.Nil {
		return nil, domain.ErrKYCNotFound
	}
	query := `
		SELECT id, user_id, document_type, document_number,
		       front_image_url, back_image_url, selfie_3d_url,
		       liveness_score, retry_count, status, rejection_reason,
		       reviewed_by, reviewed_at, created_at, updated_at
		FROM kyc_verifications
		WHERE id = $1
	`
	exec := executor(ctx, r.db)
	return r.scanKYC(exec.QueryRow(ctx, query, id))
}

func (r *kycRepository) GetLatestByUserID(ctx context.Context, userID uuid.UUID) (*domain.KYCVerification, error) {
	if userID == uuid.Nil {
		return nil, domain.ErrUserNotFound
	}
	query := `
		SELECT id, user_id, document_type, document_number,
		       front_image_url, back_image_url, selfie_3d_url,
		       liveness_score, retry_count, status, rejection_reason,
		       reviewed_by, reviewed_at, created_at, updated_at
		FROM kyc_verifications
		WHERE user_id = $1
		ORDER BY created_at DESC
		LIMIT 1
	`
	exec := executor(ctx, r.db)
	return r.scanKYC(exec.QueryRow(ctx, query, userID))
}

func (r *kycRepository) ListPending(ctx context.Context, limit, offset int) ([]*domain.KYCVerification, error) {
	if limit <= 0 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	query := `
		SELECT id, user_id, document_type, document_number,
		       front_image_url, back_image_url, selfie_3d_url,
		       liveness_score, retry_count, status, rejection_reason,
		       reviewed_by, reviewed_at, created_at, updated_at
		FROM kyc_verifications
		WHERE status IN ('PENDING_VERIFICATION', 'PENDING_MANUAL_REVIEW')
		ORDER BY created_at ASC
		LIMIT $1 OFFSET $2
	`
	exec := executor(ctx, r.db)
	rows, err := exec.Query(ctx, query, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("error listing pending kyc verifications: %w", err)
	}
	defer rows.Close()

	results := make([]*domain.KYCVerification, 0)
	for rows.Next() {
		item, err := r.scanKYC(rows)
		if err != nil {
			return nil, err
		}
		results = append(results, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating pending kyc rows: %w", err)
	}
	return results, nil
}

func (r *kycRepository) Update(ctx context.Context, kyc *domain.KYCVerification) error {
	if !kyc.Status.IsValid() {
		return fmt.Errorf("%w: estado KYC %s", domain.ErrInvalidStatus, kyc.Status)
	}
	query := `
		UPDATE kyc_verifications
		SET document_type = $2,
		    document_number = $3,
		    front_image_url = $4,
		    back_image_url = $5,
		    selfie_3d_url = $6,
		    liveness_score = $7,
		    retry_count = $8,
		    status = $9,
		    rejection_reason = $10,
		    reviewed_by = $11,
		    reviewed_at = $12,
		    updated_at = $13
		WHERE id = $1
	`
	var rejectionReason sql.NullString
	if kyc.RejectionReason != "" {
		rejectionReason = sql.NullString{String: kyc.RejectionReason, Valid: true}
	}

	exec := executor(ctx, r.db)
	tag, err := exec.Exec(ctx, query,
		kyc.ID,
		kyc.DocumentType,
		kyc.DocumentNumber,
		kyc.FrontImageURL,
		kyc.BackImageURL,
		kyc.Selfie3DURL,
		kyc.LivenessScore,
		kyc.RetryCount,
		kyc.Status.String(),
		rejectionReason,
		kyc.ReviewedBy,
		kyc.ReviewedAt,
		kyc.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("error updating kyc verification: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrKYCNotFound
	}
	return nil
}

func (r *kycRepository) scanKYC(row pgx.Row) (*domain.KYCVerification, error) {
	var (
		k               domain.KYCVerification
		statusStr       string
		rejectionReason sql.NullString
	)

	err := row.Scan(
		&k.ID,
		&k.UserID,
		&k.DocumentType,
		&k.DocumentNumber,
		&k.FrontImageURL,
		&k.BackImageURL,
		&k.Selfie3DURL,
		&k.LivenessScore,
		&k.RetryCount,
		&statusStr,
		&rejectionReason,
		&k.ReviewedBy,
		&k.ReviewedAt,
		&k.CreatedAt,
		&k.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrUserNotFound
		}
		return nil, fmt.Errorf("error scanning kyc row: %w", err)
	}

	k.Status = domain.KYCStatus(statusStr)
	if !k.Status.IsValid() {
		return nil, fmt.Errorf("%w: estado KYC inválido %s", domain.ErrInvalidStatus, statusStr)
	}
	if rejectionReason.Valid {
		k.RejectionReason = rejectionReason.String
	}

	return &k, nil
}
